using System.Collections.Concurrent;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Ediens.Api.Common.Errors;
using Ediens.Api.Data;
using Ediens.Api.Entities;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Distributed;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Ediens.Api.Middleware;

/// <summary>
/// Middleware для гарантії ідемпотентності мутуючих операцій (Idempotency-Key).
/// Ізолює записи за (UserId, Method, RequestPath, IdempotencyKey), перевіряє SHA-256 хеш тіла запиту
/// та зберігає стан у Redis (L2) і PostgreSQL (idempotency_records).
/// </summary>
public class IdempotencyMiddleware
{
    private readonly RequestDelegate _next;
    private readonly ILogger<IdempotencyMiddleware> _logger;
    private static readonly ConcurrentDictionary<string, byte> InFlightRequests = new();
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        WriteIndented = false
    };

    public const string IdempotencyHeader = "Idempotency-Key";
    public const string ReplayedHeader = "X-Idempotency-Replayed";

    public IdempotencyMiddleware(RequestDelegate next, ILogger<IdempotencyMiddleware> logger)
    {
        _next = next;
        _logger = logger;
    }

    public async Task InvokeAsync(HttpContext context, IServiceProvider serviceProvider)
    {
        // Ніколи не кешуємо та не перехоплюємо auth-маршрути (токени, кукі, refresh)
        // та stateless AI-аналіз фото/чеків (використовує власний content-hash кеш у Redis)
        if (context.Request.Path.StartsWithSegments("/api/v1/auth", StringComparison.OrdinalIgnoreCase) ||
            context.Request.Path.StartsWithSegments("/api/v1/ai", StringComparison.OrdinalIgnoreCase) ||
            (context.Request.Path.Value?.EndsWith("/receipt/analyze", StringComparison.OrdinalIgnoreCase) ?? false))
        {
            await _next(context);
            return;
        }

        if (!HttpMethods.IsPost(context.Request.Method) &&
            !HttpMethods.IsPatch(context.Request.Method) &&
            !HttpMethods.IsPut(context.Request.Method) &&
            !HttpMethods.IsDelete(context.Request.Method))
        {
            await _next(context);
            return;
        }

        if (!context.Request.Headers.TryGetValue(IdempotencyHeader, out var headerValues) ||
            string.IsNullOrWhiteSpace(headerValues.FirstOrDefault()))
        {
            await _next(context);
            return;
        }

        var idempotencyKey = headerValues.First()!.Trim();
        if (idempotencyKey.Length > 64)
        {
            var problem = EdiensResults.ValidationProblem(
                context.Request.Path,
                detail: "Idempotency-Key length exceeds 64 characters.",
                errors: new Dictionary<string, string[]>
                {
                    ["idempotencyKey"] = new[] { "Idempotency-Key length exceeds 64 characters." }
                });
            await problem.ExecuteAsync(context);
            return;
        }

        // Вимагаємо автентифікованого користувача з JWT Claims (без fallback на OlegUserId)
        if (!TryGetAuthenticatedUserId(context, out var userId))
        {
            await _next(context);
            return;
        }

        var method = context.Request.Method.ToUpperInvariant();
        var requestPath = context.Request.Path.Value ?? "/";
        var cacheKey = BuildCacheKey(userId, method, requestPath, idempotencyKey);
        var dbKey = ComputeSha256Hex($"{userId:D}:{method}:{requestPath}:{idempotencyKey}");
        var lockKey = $"idempotency:lock:{dbKey}";
        var requestHash = await ComputeRequestBodyHashAsync(context);

        using var scope = serviceProvider.CreateScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<EdiensDbContext>();
        var distributedCache = scope.ServiceProvider.GetService<IDistributedCache>();

        // 1. Перевірка кешу / БД на наявність вже виконаного запиту
        var existingEntry = await FindExistingEntryAsync(dbContext, distributedCache, cacheKey, dbKey, userId, context.RequestAborted);
        if (existingEntry != null)
        {
            if (!string.Equals(existingEntry.RequestHash, requestHash, StringComparison.OrdinalIgnoreCase))
            {
                _logger.LogWarning(
                    "Idempotency-Key {Key} reused with different payload by user {UserId} on {Method} {Path}",
                    idempotencyKey, userId, method, requestPath);
                var mismatchProblem = EdiensResults.IdempotencyPayloadMismatch(context.Request.Path, idempotencyKey);
                await mismatchProblem.ExecuteAsync(context);
                return;
            }

            _logger.LogInformation("Returning idempotent cached response for key {Key} (user {UserId})", idempotencyKey, userId);
            await WriteReplayedResponseAsync(context, existingEntry);
            return;
        }

        // 2. Захист від гонитви (локальний + розподілений in-flight lock)
        var acquiredLocks = await TryAcquireInFlightLockAsync(distributedCache, cacheKey, lockKey, context.RequestAborted);
        if (!acquiredLocks)
        {
            _logger.LogWarning("Concurrent request with in-flight key {Key} for user {UserId}", idempotencyKey, userId);
            var conflictProblem = EdiensResults.IdempotencyConflict(context.Request.Path, idempotencyKey);
            await conflictProblem.ExecuteAsync(context);
            return;
        }

        var originalBodyStream = context.Response.Body;
        using var memoryStream = new MemoryStream();
        context.Response.Body = memoryStream;

        try
        {
            await _next(context);

            memoryStream.Position = 0;
            var responseBody = await new StreamReader(memoryStream, Encoding.UTF8, leaveOpen: true).ReadToEndAsync();
            memoryStream.Position = 0;

            if (context.Response.StatusCode < 500)
            {
                var statusCode = context.Response.StatusCode;
                var contentType = ResolveRecordedContentType(context, statusCode);
                var etag = context.Response.Headers.ETag.FirstOrDefault();
                var location = context.Response.Headers.Location.FirstOrDefault();
                var expiresAt = DateTime.UtcNow.AddHours(24);

                var entry = new CachedIdempotencyEntry
                {
                    EnvelopeVersion = 2,
                    UserId = userId,
                    Method = method,
                    RequestPath = requestPath,
                    IdempotencyKey = idempotencyKey,
                    RequestHash = requestHash,
                    StatusCode = statusCode,
                    ContentType = contentType,
                    ETag = etag,
                    Location = location,
                    ResponseBody = statusCode == StatusCodes.Status204NoContent ? string.Empty : responseBody,
                    ExpiresAt = expiresAt
                };

                await SaveEntryAsync(dbContext, distributedCache, cacheKey, dbKey, entry, context.RequestAborted);
            }

            await memoryStream.CopyToAsync(originalBodyStream);
        }
        finally
        {
            context.Response.Body = originalBodyStream;
            await ReleaseInFlightLockAsync(distributedCache, cacheKey, lockKey);
        }
    }

    private static async Task<bool> TryAcquireInFlightLockAsync(
        IDistributedCache? distributedCache,
        string cacheKey,
        string lockKey,
        CancellationToken ct)
    {
        if (!InFlightRequests.TryAdd(cacheKey, 1))
        {
            return false;
        }

        if (distributedCache == null)
        {
            return true;
        }

        try
        {
            var existingLock = await distributedCache.GetStringAsync(lockKey, ct);
            if (!string.IsNullOrEmpty(existingLock))
            {
                InFlightRequests.TryRemove(cacheKey, out _);
                return false;
            }

            await distributedCache.SetStringAsync(
                lockKey,
                Environment.MachineName,
                new DistributedCacheEntryOptions
                {
                    AbsoluteExpirationRelativeToNow = TimeSpan.FromSeconds(30)
                },
                ct);
        }
        catch
        {
            // Збій Redis не блокує виконання за наявності локального lock
        }

        return true;
    }

    private static async Task ReleaseInFlightLockAsync(
        IDistributedCache? distributedCache,
        string cacheKey,
        string lockKey)
    {
        InFlightRequests.TryRemove(cacheKey, out _);

        if (distributedCache != null)
        {
            try
            {
                await distributedCache.RemoveAsync(lockKey);
            }
            catch
            {
                // Ігноруємо збій очищення Redis lock при завершенні
            }
        }
    }

    private static async Task<CachedIdempotencyEntry?> FindExistingEntryAsync(
        EdiensDbContext dbContext,
        IDistributedCache? distributedCache,
        string cacheKey,
        string dbKey,
        Guid userId,
        CancellationToken ct)
    {
        if (distributedCache != null)
        {
            try
            {
                var cachedJson = await distributedCache.GetStringAsync(cacheKey, ct);
                if (!string.IsNullOrEmpty(cachedJson))
                {
                    var cached = JsonSerializer.Deserialize<CachedIdempotencyEntry>(cachedJson, JsonOptions);
                    if (cached != null && cached.ExpiresAt > DateTime.UtcNow)
                    {
                        return cached;
                    }
                }
            }
            catch
            {
                // Помилка Redis не блокує перевірку в БД
            }
        }

        var record = await dbContext.IdempotencyRecords
            .AsNoTracking()
            .FirstOrDefaultAsync(r => r.IdempotencyKey == dbKey && r.UserId == userId && r.ExpiresAt > DateTime.UtcNow, ct);

        if (record == null)
        {
            return null;
        }

        try
        {
            var parsed = JsonSerializer.Deserialize<CachedIdempotencyEntry>(record.ResponseBody, JsonOptions);
            if (parsed != null && parsed.EnvelopeVersion == 2)
            {
                return parsed;
            }
        }
        catch
        {
            // Fallback для legacy-записів без обгортки
        }

        return new CachedIdempotencyEntry
        {
            EnvelopeVersion = 1,
            UserId = record.UserId,
            RequestPath = record.RequestPath,
            IdempotencyKey = record.IdempotencyKey,
            RequestHash = string.Empty,
            StatusCode = record.StatusCode,
            ContentType = record.StatusCode >= 400 ? EdiensResults.ProblemJsonContentType : "application/json; charset=utf-8",
            ResponseBody = record.StatusCode == StatusCodes.Status204NoContent ? string.Empty : record.ResponseBody,
            ExpiresAt = record.ExpiresAt
        };
    }

    private static async Task SaveEntryAsync(
        EdiensDbContext dbContext,
        IDistributedCache? distributedCache,
        string cacheKey,
        string dbKey,
        CachedIdempotencyEntry entry,
        CancellationToken ct)
    {
        var envelopeJson = JsonSerializer.Serialize(entry, JsonOptions);
        var scopedPath = $"{entry.Method}:{entry.RequestPath}";
        if (scopedPath.Length > 255)
        {
            scopedPath = scopedPath[..255];
        }

        try
        {
            var userExists = await dbContext.Users.AsNoTracking().AnyAsync(u => u.Id == entry.UserId, ct);
            if (userExists)
            {
                var record = new IdempotencyRecord
                {
                    IdempotencyKey = dbKey,
                    UserId = entry.UserId,
                    RequestPath = scopedPath,
                    StatusCode = entry.StatusCode,
                    ResponseBody = envelopeJson,
                    CreatedAt = DateTime.UtcNow,
                    ExpiresAt = entry.ExpiresAt
                };

                dbContext.IdempotencyRecords.Add(record);
                await dbContext.SaveChangesAsync(ct);
            }
        }
        catch (DbUpdateException)
        {
            // Ігноруємо дублювання первинного ключа при паралельному збереженні
        }

        if (distributedCache != null)
        {
            try
            {
                await distributedCache.SetStringAsync(
                    cacheKey,
                    envelopeJson,
                    new DistributedCacheEntryOptions
                    {
                        AbsoluteExpiration = entry.ExpiresAt
                    },
                    ct);
            }
            catch
            {
                // Не блокуємо відповідь клієнту при тимчасовому збої Redis
            }
        }
    }

    private static async Task WriteReplayedResponseAsync(HttpContext context, CachedIdempotencyEntry entry)
    {
        context.Response.StatusCode = entry.StatusCode;
        context.Response.Headers[ReplayedHeader] = "true";

        if (!string.IsNullOrEmpty(entry.ETag))
        {
            context.Response.Headers.ETag = entry.ETag;
        }

        if (!string.IsNullOrEmpty(entry.Location))
        {
            context.Response.Headers.Location = entry.Location;
        }

        if (entry.StatusCode == StatusCodes.Status204NoContent || string.IsNullOrEmpty(entry.ResponseBody))
        {
            return;
        }

        context.Response.ContentType = !string.IsNullOrEmpty(entry.ContentType)
            ? entry.ContentType
            : (entry.StatusCode >= 400 ? EdiensResults.ProblemJsonContentType : "application/json; charset=utf-8");

        await context.Response.WriteAsync(entry.ResponseBody, Encoding.UTF8);
    }

    private static string ResolveRecordedContentType(HttpContext context, int statusCode)
    {
        if (statusCode == StatusCodes.Status204NoContent)
        {
            return string.Empty;
        }

        if (!string.IsNullOrWhiteSpace(context.Response.ContentType))
        {
            return context.Response.ContentType;
        }

        return statusCode >= 400 ? EdiensResults.ProblemJsonContentType : "application/json; charset=utf-8";
    }

    private static async Task<string> ComputeRequestBodyHashAsync(HttpContext context)
    {
        context.Request.EnableBuffering();
        context.Request.Body.Position = 0;

        using var ms = new MemoryStream();
        await context.Request.Body.CopyToAsync(ms, context.RequestAborted);
        context.Request.Body.Position = 0;

        var hashBytes = SHA256.HashData(ms.ToArray());
        return Convert.ToHexString(hashBytes).ToLowerInvariant();
    }

    private static bool TryGetAuthenticatedUserId(HttpContext context, out Guid userId)
    {
        userId = Guid.Empty;
        if (!(context.User.Identity?.IsAuthenticated ?? false))
        {
            return false;
        }

        var sub = context.User.FindFirst(ClaimTypes.NameIdentifier)?.Value
               ?? context.User.FindFirst("sub")?.Value;

        return Guid.TryParse(sub, out userId);
    }

    private static string BuildCacheKey(Guid userId, string method, string path, string key)
        => $"idempotency:{userId:D}:{method}:{path}:{key}";

    private static string ComputeSha256Hex(string input)
    {
        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes(input));
        return Convert.ToHexString(bytes).ToLowerInvariant();
    }

    private sealed class CachedIdempotencyEntry
    {
        [JsonPropertyName("__ediensIdempotencyV2")]
        public int EnvelopeVersion { get; set; } = 2;

        [JsonPropertyName("userId")]
        public Guid UserId { get; set; }

        [JsonPropertyName("method")]
        public string Method { get; set; } = string.Empty;

        [JsonPropertyName("requestPath")]
        public string RequestPath { get; set; } = string.Empty;

        [JsonPropertyName("idempotencyKey")]
        public string IdempotencyKey { get; set; } = string.Empty;

        [JsonPropertyName("requestHash")]
        public string RequestHash { get; set; } = string.Empty;

        [JsonPropertyName("statusCode")]
        public int StatusCode { get; set; }

        [JsonPropertyName("contentType")]
        public string ContentType { get; set; } = string.Empty;

        [JsonPropertyName("etag")]
        public string? ETag { get; set; }

        [JsonPropertyName("location")]
        public string? Location { get; set; }

        [JsonPropertyName("responseBody")]
        public string ResponseBody { get; set; } = string.Empty;

        [JsonPropertyName("expiresAt")]
        public DateTime ExpiresAt { get; set; }
    }
}
