using System.Security.Claims;
using System.Threading.RateLimiting;
using Ediens.Api.Common.Errors;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace Ediens.Api.Middleware;

/// <summary>
/// Налаштування партиціонованого SlidingWindowRateLimiter з формуванням RFC 9457 відповідей.
/// </summary>
public static class RateLimiterExtensions
{
    public const string SlidingPolicyName = "sliding";
    public const string BarcodePolicyName = "barcode";
    public const string AiVisionPolicyName = "ai-vision";
    public const string AuthLoginPolicyName = "auth-login";
    public const string AuthSensitivePolicyName = "auth-sensitive";

    public static IServiceCollection AddEdiensRateLimiting(this IServiceCollection services)
    {
        services.AddRateLimiter(_ => { });

        services.AddOptions<RateLimiterOptions>()
            .Configure<IConfiguration>((options, configuration) =>
            {
                var windowSeconds = Math.Max(1, configuration.GetValue("RateLimiting:WindowSeconds", 60));
                var authLoginLimit = Math.Max(1, configuration.GetValue("RateLimiting:AuthLoginPermitLimit", 5));
                var authSensitiveLimit = Math.Max(1, configuration.GetValue("RateLimiting:AuthSensitivePermitLimit", 15));
                var barcodeLimit = Math.Max(1, configuration.GetValue("RateLimiting:BarcodePermitLimit", 30));
                var aiVisionLimit = Math.Max(1, configuration.GetValue("RateLimiting:AiVisionPermitLimit", 15));
                var slidingLimit = Math.Max(1, configuration.GetValue("RateLimiting:SlidingPermitLimit", 120));

                var window = TimeSpan.FromSeconds(windowSeconds);

                options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;

                // 1. Жорсткий ліміт для входу в систему (5 запитів / 60с на IP)
                options.AddPolicy(AuthLoginPolicyName, httpContext =>
                {
                    var clientIp = GetClientIp(httpContext);
                    return CreateSlidingPartition($"auth-login:{clientIp}", authLoginLimit, window);
                });

                // 2. Чутливі auth-операції (/auth/register, /auth/refresh) (15 запитів / 60с на IP)
                options.AddPolicy(AuthSensitivePolicyName, httpContext =>
                {
                    var clientIp = GetClientIp(httpContext);
                    return CreateSlidingPartition($"auth-sensitive:{clientIp}", authSensitiveLimit, window);
                });

                // 3. Сканування штрих-кодів (30 запитів / 60с на userId або IP)
                options.AddPolicy(BarcodePolicyName, httpContext =>
                {
                    var identityKey = GetUserOrIpPartitionKey(httpContext);
                    return CreateSlidingPartition($"barcode:{identityKey}", barcodeLimit, window);
                });

                // 3b. Gemini Vision AI аналіз фото страв та чеків (15 запитів / 60с на userId або IP)
                options.AddPolicy(AiVisionPolicyName, httpContext =>
                {
                    var identityKey = GetUserOrIpPartitionKey(httpContext);
                    return CreateSlidingPartition($"ai-vision:{identityKey}", aiVisionLimit, window);
                });

                // 4. Загальний API ліміт (120 запитів / 60с на userId або IP)
                options.AddPolicy(SlidingPolicyName, httpContext =>
                {
                    var identityKey = GetUserOrIpPartitionKey(httpContext);
                    return CreateSlidingPartition($"sliding:{identityKey}", slidingLimit, window);
                });

                options.OnRejected = async (context, cancellationToken) =>
                {
                    int retryAfterSeconds = windowSeconds;
                    if (context.Lease.TryGetMetadata(MetadataName.RetryAfter, out var retryAfterSpan))
                    {
                        retryAfterSeconds = (int)Math.Max(1, Math.Ceiling(retryAfterSpan.TotalSeconds));
                    }

                    var policyName = ResolvePolicyName(context.HttpContext);
                    var (limit, scope) = policyName switch
                    {
                        AuthLoginPolicyName => (authLoginLimit, AuthLoginPolicyName),
                        AuthSensitivePolicyName => (authSensitiveLimit, AuthSensitivePolicyName),
                        BarcodePolicyName => (barcodeLimit, BarcodePolicyName),
                        AiVisionPolicyName => (aiVisionLimit, AiVisionPolicyName),
                        _ => (slidingLimit, SlidingPolicyName)
                    };

                    context.HttpContext.Response.StatusCode = StatusCodes.Status429TooManyRequests;
                    context.HttpContext.Response.Headers.RetryAfter = retryAfterSeconds.ToString();
                    context.HttpContext.Response.Headers["X-RateLimit-Limit"] = limit.ToString();
                    context.HttpContext.Response.Headers["X-RateLimit-Remaining"] = "0";
                    context.HttpContext.Response.Headers["X-RateLimit-Reset"] = retryAfterSeconds.ToString();

                    var problem = EdiensResults.RateLimitExceeded(
                        context.HttpContext.Request.Path,
                        retryAfterSeconds,
                        limit: limit,
                        windowSeconds: windowSeconds,
                        scope: scope);

                    await problem.ExecuteAsync(context.HttpContext);
                };
            });

        return services;
    }

    private static RateLimitPartition<string> CreateSlidingPartition(string partitionKey, int permitLimit, TimeSpan window)
    {
        return RateLimitPartition.GetSlidingWindowLimiter(partitionKey, _ => new SlidingWindowRateLimiterOptions
        {
            PermitLimit = permitLimit,
            Window = window,
            SegmentsPerWindow = 6,
            QueueProcessingOrder = QueueProcessingOrder.OldestFirst,
            QueueLimit = 0,
            AutoReplenishment = true
        });
    }

    private static string ResolvePolicyName(HttpContext context)
    {
        var policyFromMetadata = context.GetEndpoint()?.Metadata
            .GetMetadata<EnableRateLimitingAttribute>()?.PolicyName;

        if (!string.IsNullOrWhiteSpace(policyFromMetadata))
        {
            return policyFromMetadata;
        }

        var path = context.Request.Path;
        if (path.StartsWithSegments("/api/v1/auth/login", StringComparison.OrdinalIgnoreCase))
        {
            return AuthLoginPolicyName;
        }

        if (path.StartsWithSegments("/api/v1/auth", StringComparison.OrdinalIgnoreCase))
        {
            return AuthSensitivePolicyName;
        }

        if (path.StartsWithSegments("/api/v1/products/barcode", StringComparison.OrdinalIgnoreCase))
        {
            return BarcodePolicyName;
        }

        if (path.StartsWithSegments("/api/v1/ai", StringComparison.OrdinalIgnoreCase) ||
            (path.Value?.Contains("/receipt/analyze", StringComparison.OrdinalIgnoreCase) ?? false))
        {
            return AiVisionPolicyName;
        }

        return SlidingPolicyName;
    }

    private static string GetUserOrIpPartitionKey(HttpContext context)
    {
        if (context.User.Identity?.IsAuthenticated == true)
        {
            var userId = context.User.FindFirst(ClaimTypes.NameIdentifier)?.Value
                      ?? context.User.FindFirst("sub")?.Value;
            if (!string.IsNullOrWhiteSpace(userId))
            {
                return $"user:{userId}";
            }
        }

        return $"ip:{GetClientIp(context)}";
    }

    private static string GetClientIp(HttpContext context)
    {
        return context.Connection.RemoteIpAddress?.ToString() ?? "unknown";
    }
}
