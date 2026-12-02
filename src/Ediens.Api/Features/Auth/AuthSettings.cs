namespace Ediens.Api.Features.Auth;

/// <summary>
/// Налаштування підписання та валідації JWT access-токенів.
/// </summary>
public sealed class JwtSettings
{
    public const string SectionName = "JwtSettings";

    public string Issuer { get; set; } = "https://api.ediens.app";
    public string Audience { get; set; } = "ediens-web";
    public string Secret { get; set; } = string.Empty;
    public int AccessTokenMinutes { get; set; } = 15;
    public int RefreshTokenDays { get; set; } = 30;
}

/// <summary>
/// Налаштування політик автентифікації, Argon2id та блокування облікового запису.
/// </summary>
public sealed class AuthSettings
{
    public const string SectionName = "AuthSettings";

    public Argon2Settings Argon2 { get; set; } = new();
    public int MaxFailedLoginAttempts { get; set; } = 10;
    public int LockoutMinutes { get; set; } = 15;
}

/// <summary>
/// Параметри алгоритму хешування паролів Argon2id.
/// </summary>
public sealed class Argon2Settings
{
    public int MemorySizeKb { get; set; } = 65536;
    public int Iterations { get; set; } = 3;
    public int DegreeOfParallelism { get; set; } = 4;
}
