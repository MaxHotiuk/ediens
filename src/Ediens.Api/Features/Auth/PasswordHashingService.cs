using System.Security.Cryptography;
using System.Text;
using Konscious.Security.Cryptography;
using Microsoft.Extensions.Options;

namespace Ediens.Api.Features.Auth;

/// <summary>
/// Результат перевірки пароля з ознакою необхідності повторного хешування.
/// </summary>
public readonly record struct PasswordVerificationResult(bool IsValid, bool RehashNeeded);

/// <summary>
/// Контракт сервісу криптографічного хешування та перевірки паролів (Argon2id).
/// </summary>
public interface IPasswordHashingService
{
    string HashPassword(string password);
    PasswordVerificationResult VerifyPassword(string password, string storedHash);
    void VerifyDummy(string password);
}

/// <summary>
/// Сервіс хешування паролів Argon2id у стандартному PHC-форматі з порівнянням у сталому часі.
/// </summary>
public sealed class PasswordHashingService : IPasswordHashingService
{
    private const int SaltBytes = 16;
    private const int HashBytes = 32;
    private readonly Argon2Settings _settings;
    private readonly string _dummyHash;

    public PasswordHashingService(IOptions<AuthSettings> authSettings)
    {
        _settings = authSettings.Value.Argon2;
        _dummyHash = HashWithParams("ediens-dummy-timing-pad", _settings.MemorySizeKb, _settings.Iterations, _settings.DegreeOfParallelism);
    }

    public string HashPassword(string password)
    {
        ArgumentException.ThrowIfNullOrEmpty(password);
        return HashWithParams(password, _settings.MemorySizeKb, _settings.Iterations, _settings.DegreeOfParallelism);
    }

    public PasswordVerificationResult VerifyPassword(string password, string storedHash)
    {
        if (string.IsNullOrEmpty(password) || string.IsNullOrWhiteSpace(storedHash))
        {
            return new PasswordVerificationResult(false, false);
        }

        if (!TryParsePhcHash(storedHash, out var m, out var t, out var p, out var salt, out var expectedHash))
        {
            return new PasswordVerificationResult(false, false);
        }

        var computedHash = ComputeArgon2id(password, salt, m, t, p, expectedHash.Length);
        var isValid = CryptographicOperations.FixedTimeEquals(computedHash, expectedHash);
        var rehashNeeded = isValid &&
                           (m < _settings.MemorySizeKb ||
                            t < _settings.Iterations ||
                            p < _settings.DegreeOfParallelism);

        return new PasswordVerificationResult(isValid, rehashNeeded);
    }

    public void VerifyDummy(string password)
    {
        _ = VerifyPassword(string.IsNullOrEmpty(password) ? "dummy" : password, _dummyHash);
    }

    private static string HashWithParams(string password, int memorySizeKb, int iterations, int parallelism)
    {
        var salt = RandomNumberGenerator.GetBytes(SaltBytes);
        var hash = ComputeArgon2id(password, salt, memorySizeKb, iterations, parallelism, HashBytes);

        return $"$argon2id$v=19$m={memorySizeKb},t={iterations},p={parallelism}${ToUnpaddedBase64(salt)}${ToUnpaddedBase64(hash)}";
    }

    private static byte[] ComputeArgon2id(
        string password,
        byte[] salt,
        int memorySizeKb,
        int iterations,
        int parallelism,
        int outputLength)
    {
        using var argon2 = new Argon2id(Encoding.UTF8.GetBytes(password))
        {
            Salt = salt,
            MemorySize = memorySizeKb,
            Iterations = iterations,
            DegreeOfParallelism = parallelism
        };

        return argon2.GetBytes(outputLength);
    }

    private static bool TryParsePhcHash(
        string phc,
        out int memorySizeKb,
        out int iterations,
        out int parallelism,
        out byte[] salt,
        out byte[] hash)
    {
        memorySizeKb = 0;
        iterations = 0;
        parallelism = 0;
        salt = Array.Empty<byte>();
        hash = Array.Empty<byte>();

        // Format: $argon2id$v=19$m=65536,t=3,p=4$<salt>$<hash>
        var parts = phc.Split('$', StringSplitOptions.RemoveEmptyEntries);
        if (parts.Length != 5 ||
            !string.Equals(parts[0], "argon2id", StringComparison.Ordinal) ||
            !string.Equals(parts[1], "v=19", StringComparison.Ordinal))
        {
            return false;
        }

        foreach (var param in parts[2].Split(',', StringSplitOptions.RemoveEmptyEntries))
        {
            var kv = param.Split('=', 2);
            if (kv.Length != 2 || !int.TryParse(kv[1], out var val))
            {
                return false;
            }

            switch (kv[0])
            {
                case "m":
                    memorySizeKb = val;
                    break;
                case "t":
                    iterations = val;
                    break;
                case "p":
                    parallelism = val;
                    break;
                default:
                    return false;
            }
        }

        if (memorySizeKb is < 1024 or > 1048576 || iterations is < 1 or > 32 || parallelism is < 1 or > 32)
        {
            return false;
        }

        try
        {
            salt = FromFlexibleBase64(parts[3]);
            hash = FromFlexibleBase64(parts[4]);
            return salt.Length >= 8 && hash.Length >= 16;
        }
        catch (FormatException)
        {
            return false;
        }
    }

    private static string ToUnpaddedBase64(byte[] bytes) =>
        Convert.ToBase64String(bytes).TrimEnd('=');

    private static byte[] FromFlexibleBase64(string value)
    {
        var mod = value.Length % 4;
        var padded = mod == 0 ? value : value + new string('=', 4 - mod);
        return Convert.FromBase64String(padded);
    }
}
