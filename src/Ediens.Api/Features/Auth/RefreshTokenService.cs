using System.Security.Cryptography;
using System.Text;
using Ediens.Api.Data;
using Ediens.Api.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Distributed;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace Ediens.Api.Features.Auth;

public enum RefreshRotationStatus
{
    Success,
    InvalidOrNotFound,
    Expired,
    ReuseDetected
}

public sealed record RefreshRotationResult(
    RefreshRotationStatus Status,
    User? User = null,
    string? NewRawToken = null,
    RefreshToken? NewTokenEntity = null)
{
    public bool IsSuccess => Status == RefreshRotationStatus.Success;
    public bool IsReuseDetected => Status == RefreshRotationStatus.ReuseDetected;
}

/// <summary>
/// Контракт управління життєвим циклом refresh-токенів (випуск, ротація, виявлення повторного використання).
/// </summary>
public interface IRefreshTokenService
{
    Task<(string RawToken, RefreshToken Entity)> IssueAsync(
        Guid userId,
        Guid? familyId,
        string? ipAddress,
        string? userAgent,
        CancellationToken ct = default);

    Task<RefreshRotationResult> RotateAsync(
        string rawToken,
        string? ipAddress,
        string? userAgent,
        CancellationToken ct = default);

    Task RevokeByTokenAsync(
        string rawToken,
        string reason,
        CancellationToken ct = default);

    Task RevokeAllForUserAsync(
        User user,
        string reason,
        CancellationToken ct = default);
}

/// <summary>
/// Реалізація Refresh Token Rotation (RTR) з SHA-256 хешуванням та виявленням повторного використання сімейства.
/// </summary>
public sealed class RefreshTokenService : IRefreshTokenService
{
    private readonly EdiensDbContext _db;
    private readonly IDistributedCache? _cache;
    private readonly JwtSettings _jwtSettings;
    private readonly ILogger<RefreshTokenService> _logger;

    public RefreshTokenService(
        EdiensDbContext db,
        IOptions<JwtSettings> jwtOptions,
        ILogger<RefreshTokenService> logger,
        IDistributedCache? cache = null)
    {
        _db = db;
        _cache = cache;
        _jwtSettings = jwtOptions.Value;
        _logger = logger;
    }

    public async Task<(string RawToken, RefreshToken Entity)> IssueAsync(
        Guid userId,
        Guid? familyId,
        string? ipAddress,
        string? userAgent,
        CancellationToken ct = default)
    {
        var rawToken = GenerateRawToken();
        var entity = CreateEntity(userId, familyId ?? Guid.NewGuid(), HashToken(rawToken), ipAddress, userAgent);

        _db.RefreshTokens.Add(entity);
        await _db.SaveChangesAsync(ct);

        return (rawToken, entity);
    }

    public async Task<RefreshRotationResult> RotateAsync(
        string rawToken,
        string? ipAddress,
        string? userAgent,
        CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(rawToken))
        {
            return new RefreshRotationResult(RefreshRotationStatus.InvalidOrNotFound);
        }

        var tokenHash = HashToken(rawToken);
        var existing = await _db.RefreshTokens
            .Include(t => t.User)
            .FirstOrDefaultAsync(t => t.TokenHash == tokenHash, ct);

        if (existing == null)
        {
            return new RefreshRotationResult(RefreshRotationStatus.InvalidOrNotFound);
        }

        var now = DateTime.UtcNow;

        if (existing.RevokedAt != null)
        {
            await RevokeFamilyOnReuseAsync(existing.UserId, existing.FamilyId, now, ct);
            return new RefreshRotationResult(RefreshRotationStatus.ReuseDetected);
        }

        if (existing.ExpiresAt <= now)
        {
            return new RefreshRotationResult(RefreshRotationStatus.Expired);
        }

        var newRawToken = GenerateRawToken();
        var newHash = HashToken(newRawToken);
        var newEntity = CreateEntity(existing.UserId, existing.FamilyId, newHash, ipAddress, userAgent);

        existing.RevokedAt = now;
        existing.RevokedReason = "ROTATED";
        existing.ReplacedByTokenHash = newHash;

        _db.RefreshTokens.Add(newEntity);
        await _db.SaveChangesAsync(ct);

        return new RefreshRotationResult(RefreshRotationStatus.Success, existing.User, newRawToken, newEntity);
    }

    public async Task RevokeByTokenAsync(string rawToken, string reason, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(rawToken))
        {
            return;
        }

        var tokenHash = HashToken(rawToken);
        var existing = await _db.RefreshTokens
            .FirstOrDefaultAsync(t => t.TokenHash == tokenHash, ct);

        if (existing == null)
        {
            return;
        }

        var now = DateTime.UtcNow;
        var familyTokens = await _db.RefreshTokens
            .Where(t => t.FamilyId == existing.FamilyId && t.RevokedAt == null)
            .ToListAsync(ct);

        foreach (var token in familyTokens)
        {
            token.RevokedAt = now;
            token.RevokedReason = reason;
        }

        await _db.SaveChangesAsync(ct);
    }

    public async Task RevokeAllForUserAsync(User user, string reason, CancellationToken ct = default)
    {
        var now = DateTime.UtcNow;
        var activeTokens = await _db.RefreshTokens
            .Where(t => t.UserId == user.Id && t.RevokedAt == null)
            .ToListAsync(ct);

        foreach (var token in activeTokens)
        {
            token.RevokedAt = now;
            token.RevokedReason = reason;
        }

        user.SecurityStamp = Guid.NewGuid().ToString("N");
        user.UpdatedAt = now;

        await _db.SaveChangesAsync(ct);

        await WriteCacheRevocationAsync($"jwt:revoked_user:{user.Id}", user.SecurityStamp, ct);
    }

    private async Task RevokeFamilyOnReuseAsync(Guid userId, Guid familyId, DateTime now, CancellationToken ct)
    {
        _logger.LogCritical(
            "Refresh token reuse detected for user {UserId}, session family {FamilyId}. Revoking entire family.",
            userId,
            familyId);

        var familyTokens = await _db.RefreshTokens
            .Where(t => t.FamilyId == familyId && t.RevokedAt == null)
            .ToListAsync(ct);

        foreach (var token in familyTokens)
        {
            token.RevokedAt = now;
            token.RevokedReason = "REUSE_DETECTED";
        }

        await _db.SaveChangesAsync(ct);
        await WriteCacheRevocationAsync($"jwt:revoked_family:{familyId}", "1", ct);
    }

    private async Task WriteCacheRevocationAsync(string cacheKey, string value, CancellationToken ct)
    {
        if (_cache == null)
        {
            return;
        }

        var ttlMinutes = Math.Max(15, _jwtSettings.AccessTokenMinutes);
        try
        {
            await _cache.SetStringAsync(
                cacheKey,
                value,
                new DistributedCacheEntryOptions
                {
                    AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(ttlMinutes)
                },
                ct);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Failed to persist token revocation marker {CacheKey} in distributed cache.", cacheKey);
        }
    }

    private RefreshToken CreateEntity(Guid userId, Guid familyId, string tokenHash, string? ipAddress, string? userAgent)
    {
        var now = DateTime.UtcNow;
        var days = _jwtSettings.RefreshTokenDays > 0 ? _jwtSettings.RefreshTokenDays : 30;

        return new RefreshToken
        {
            Id = Guid.NewGuid(),
            UserId = userId,
            FamilyId = familyId,
            TokenHash = tokenHash,
            CreatedAt = now,
            ExpiresAt = now.AddDays(days),
            CreatedByIp = Truncate(ipAddress, 45),
            UserAgent = Truncate(userAgent, 512)
        };
    }

    private static string GenerateRawToken()
    {
        var bytes = RandomNumberGenerator.GetBytes(32);
        return Convert.ToBase64String(bytes)
            .Replace('+', '-')
            .Replace('/', '_')
            .TrimEnd('=');
    }

    public static string HashToken(string rawToken)
    {
        var hashBytes = SHA256.HashData(Encoding.UTF8.GetBytes(rawToken));
        return Convert.ToHexString(hashBytes).ToLowerInvariant();
    }

    private static string? Truncate(string? value, int maxLength)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return null;
        }

        var trimmed = value.Trim();
        return trimmed.Length <= maxLength ? trimmed : trimmed[..maxLength];
    }
}
