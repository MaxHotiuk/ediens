using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using Ediens.Api.Data;
using Ediens.Api.Entities;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Distributed;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.IdentityModel.Tokens;

namespace Ediens.Tests;

public class EdiensTestApplication : WebApplicationFactory<Program>
{
    public const string TestJwtIssuer = "https://api.ediens.app";
    public const string TestJwtAudience = "ediens-web";
    public const string TestJwtSecret = "EdiensTestSecretKeyAtLeast32BytesLong2026!";

    private readonly string _dbName = "EdiensTestDb_" + Guid.NewGuid().ToString("N");

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Testing");

        builder.ConfigureAppConfiguration((_, config) =>
        {
            config.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["JwtSettings:Issuer"] = TestJwtIssuer,
                ["JwtSettings:Audience"] = TestJwtAudience,
                ["JwtSettings:Secret"] = TestJwtSecret,
                ["JwtSettings:AccessTokenMinutes"] = "15",
                ["JwtSettings:RefreshTokenDays"] = "30",
                ["AuthSettings:Argon2:MemorySizeKb"] = "8192",
                ["AuthSettings:Argon2:Iterations"] = "2",
                ["AuthSettings:Argon2:DegreeOfParallelism"] = "1"
            });
        });

        builder.ConfigureServices(services =>
        {
            // 1. Замінюємо PostgreSQL на EF Core In-Memory провайдер для ізольованого тестування
            var dbContextDescriptor = services.SingleOrDefault(
                d => d.ServiceType == typeof(DbContextOptions<EdiensDbContext>));
            if (dbContextDescriptor != null)
            {
                services.Remove(dbContextDescriptor);
            }

            services.AddDbContext<EdiensDbContext>(options =>
            {
                options.UseInMemoryDatabase(_dbName);
            });

            // 2. Замінюємо Redis на In-Memory Distributed Cache
            var cacheDescriptor = services.SingleOrDefault(
                d => d.ServiceType == typeof(IDistributedCache));
            if (cacheDescriptor != null)
            {
                services.Remove(cacheDescriptor);
            }
            services.AddDistributedMemoryCache();
        });
    }

    public HttpClient CreateAnonymousClient()
    {
        return CreateClient(new WebApplicationFactoryClientOptions
        {
            HandleCookies = true
        });
    }

    public HttpClient CreateUserClient(Guid userId) => CreateUserClient(userId, email: null);

    public HttpClient CreateUserClient(Guid userId, string? email)
    {
        var client = CreateAnonymousClient();
        var token = MintTestJwt(userId, email);
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return client;
    }

    public Task<HttpClient> RegisterAndCreateClientAsync(string email, string password)
        => RegisterAndCreateClientAsync(email, password, displayName: null, inviteCode: null);

    public async Task<HttpClient> RegisterAndCreateClientAsync(
        string email,
        string password,
        string? displayName,
        string? inviteCode = null)
    {
        var client = CreateAnonymousClient();
        var response = await client.PostAsJsonAsync("/api/v1/auth/register", new
        {
            email,
            password,
            displayName,
            inviteCode
        });

        if (response.StatusCode != HttpStatusCode.Created)
        {
            var body = await response.Content.ReadAsStringAsync();
            throw new InvalidOperationException(
                $"Expected 201 Created from /api/v1/auth/register for '{email}', got {(int)response.StatusCode}: {body}");
        }

        var accessToken = await ExtractAccessTokenAsync(response);
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
        return client;
    }

    public async Task<HttpClient> LoginAndCreateClientAsync(string email, string password)
    {
        var client = CreateAnonymousClient();
        var response = await client.PostAsJsonAsync("/api/v1/auth/login", new
        {
            email,
            password
        });

        if (response.StatusCode != HttpStatusCode.OK)
        {
            var body = await response.Content.ReadAsStringAsync();
            throw new InvalidOperationException(
                $"Expected 200 OK from /api/v1/auth/login for '{email}', got {(int)response.StatusCode}: {body}");
        }

        var accessToken = await ExtractAccessTokenAsync(response);
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
        return client;
    }

    public static Guid GetUserIdFromClient(HttpClient client)
    {
        var token = client.DefaultRequestHeaders.Authorization?.Parameter
            ?? throw new InvalidOperationException("HttpClient does not have a Bearer Authorization header.");

        var handler = new JwtSecurityTokenHandler();
        var jwt = handler.ReadJwtToken(token);
        var sub = jwt.Claims.FirstOrDefault(c => c.Type == JwtRegisteredClaimNames.Sub || c.Type == ClaimTypes.NameIdentifier)?.Value;

        if (!Guid.TryParse(sub, out var userId))
        {
            throw new InvalidOperationException($"JWT sub claim '{sub}' is not a valid Guid.");
        }

        return userId;
    }

    private string MintTestJwt(Guid userId, string? emailOverride)
    {
        string resolvedEmail = emailOverride ?? $"{userId:N}@ediens.app";
        string resolvedStamp = Guid.NewGuid().ToString("N");

        using (var scope = Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<EdiensDbContext>();
            var user = db.Users.AsNoTracking().FirstOrDefault(u => u.Id == userId);
            if (user != null)
            {
                if (string.IsNullOrWhiteSpace(emailOverride) && !string.IsNullOrWhiteSpace(user.Email))
                {
                    resolvedEmail = user.Email;
                }

                // Читаємо SecurityStamp динамічно, щоб підтримати і старий і оновлений User entity
                var stampValue = typeof(User).GetProperty("SecurityStamp")?.GetValue(user) as string;
                if (!string.IsNullOrWhiteSpace(stampValue))
                {
                    resolvedStamp = stampValue;
                }
            }
        }

        var now = DateTime.UtcNow;
        var claims = new List<Claim>
        {
            new(JwtRegisteredClaimNames.Sub, userId.ToString()),
            new(JwtRegisteredClaimNames.Email, resolvedEmail),
            new(JwtRegisteredClaimNames.Jti, Guid.NewGuid().ToString()),
            new("sid", Guid.NewGuid().ToString()),
            new("sstamp", resolvedStamp)
        };

        var signingKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(TestJwtSecret));
        var credentials = new SigningCredentials(signingKey, SecurityAlgorithms.HmacSha256);

        var token = new JwtSecurityToken(
            issuer: TestJwtIssuer,
            audience: TestJwtAudience,
            claims: claims,
            notBefore: now,
            expires: now.AddMinutes(15),
            signingCredentials: credentials);

        return new JwtSecurityTokenHandler().WriteToken(token);
    }

    private static async Task<string> ExtractAccessTokenAsync(HttpResponseMessage response)
    {
        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        return doc.RootElement.GetProperty("accessToken").GetString()
            ?? throw new InvalidOperationException("Auth response did not include accessToken.");
    }
}
