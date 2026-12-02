using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Text;
using Ediens.Api.Entities;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Tokens;

namespace Ediens.Api.Features.Auth;

/// <summary>
/// Контракт генерації підписаних JWT access-токенів.
/// </summary>
public interface IJwtTokenService
{
    (string Token, DateTime ExpiresAt) CreateAccessToken(User user, Guid familyId);
}

/// <summary>
/// Генератор HS256 JWT access-токенів з claims sub, email, jti, sid та sstamp.
/// </summary>
public sealed class JwtTokenService : IJwtTokenService
{
    private readonly JwtSettings _settings;
    private readonly JwtSecurityTokenHandler _tokenHandler = new();

    public JwtTokenService(IOptions<JwtSettings> options)
    {
        _settings = options.Value;
    }

    public (string Token, DateTime ExpiresAt) CreateAccessToken(User user, Guid familyId)
    {
        if (string.IsNullOrWhiteSpace(_settings.Secret) || Encoding.UTF8.GetByteCount(_settings.Secret) < 32)
        {
            throw new InvalidOperationException("JwtSettings:Secret must be configured and at least 32 UTF-8 bytes.");
        }

        var now = DateTime.UtcNow;
        var expiresAt = now.AddMinutes(_settings.AccessTokenMinutes > 0 ? _settings.AccessTokenMinutes : 15);

        var claims = new List<Claim>
        {
            new(JwtRegisteredClaimNames.Sub, user.Id.ToString()),
            new(JwtRegisteredClaimNames.Email, user.Email),
            new(JwtRegisteredClaimNames.Jti, Guid.NewGuid().ToString()),
            new("sid", familyId.ToString()),
            new("sstamp", user.SecurityStamp)
        };

        var signingKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(_settings.Secret));
        var credentials = new SigningCredentials(signingKey, SecurityAlgorithms.HmacSha256);

        var token = new JwtSecurityToken(
            issuer: _settings.Issuer,
            audience: _settings.Audience,
            claims: claims,
            notBefore: now,
            expires: expiresAt,
            signingCredentials: credentials);

        return (_tokenHandler.WriteToken(token), expiresAt);
    }
}
