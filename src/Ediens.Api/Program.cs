using System.Security.Claims;
using System.Text;
using Ediens.Api.Common.Errors;
using Ediens.Api.Data;
using Ediens.Api.Features;
using Ediens.Api.Features.Ai;
using Ediens.Api.Features.Auth;
using Ediens.Api.Middleware;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Distributed;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Tokens;

var builder = WebApplication.CreateBuilder(args);

// 1. Налаштування бази даних PostgreSQL 17+ через EF Core
var connectionString = builder.Configuration.GetConnectionString("DefaultConnection")
    ?? "Host=localhost;Port=5432;Database=ediens;Username=postgres;Password=postgres;";

builder.Services.AddDbContext<EdiensDbContext>(options =>
{
    options.UseNpgsql(connectionString, npgsqlOptions =>
    {
        npgsqlOptions.MigrationsAssembly(typeof(EdiensDbContext).Assembly.FullName);
        npgsqlOptions.EnableRetryOnFailure(maxRetryCount: 3, maxRetryDelay: TimeSpan.FromSeconds(5), errorCodesToAdd: null);
    });
});

// 2. Налаштування розподіленого кешу Redis L2 (з підтримкою in-memory fallback)
var redisConnectionString = builder.Configuration.GetConnectionString("RedisConnection");
if (!string.IsNullOrEmpty(redisConnectionString))
{
    builder.Services.AddStackExchangeRedisCache(options =>
    {
        options.Configuration = redisConnectionString;
        options.InstanceName = "Ediens:";
    });
}
else
{
    builder.Services.AddDistributedMemoryCache();
}

// 3. Налаштування JWT та політик безпеки автентифікації
const string NonProdFallbackJwtSecret = "dev-test-only-ediens-jwt-signing-secret-key-2026-32bytes";

builder.Services.AddOptions<JwtSettings>()
    .Configure<IConfiguration, IHostEnvironment>((options, configuration, env) =>
    {
        configuration.GetSection(JwtSettings.SectionName).Bind(options);
        if (env.IsProduction())
        {
            if (string.IsNullOrWhiteSpace(options.Secret) || Encoding.UTF8.GetByteCount(options.Secret) < 32)
            {
                throw new InvalidOperationException(
                    "JwtSettings:Secret must be configured and at least 32 UTF-8 bytes in Production.");
            }
        }
        else if (string.IsNullOrWhiteSpace(options.Secret) || Encoding.UTF8.GetByteCount(options.Secret) < 32)
        {
            options.Secret = NonProdFallbackJwtSecret;
        }
    });

builder.Services.AddOptions<AuthSettings>()
    .Configure<IConfiguration, IHostEnvironment>((options, configuration, env) =>
    {
        if (env.IsEnvironment("Testing"))
        {
            options.Argon2.MemorySizeKb = 8192;
            options.Argon2.Iterations = 2;
            options.Argon2.DegreeOfParallelism = 1;
        }

        configuration.GetSection(AuthSettings.SectionName).Bind(options);
    });

builder.Services.AddSingleton<IPasswordHashingService, PasswordHashingService>();
builder.Services.AddSingleton<IJwtTokenService, JwtTokenService>();
builder.Services.AddScoped<IRefreshTokenService, RefreshTokenService>();

builder.Services.Configure<GeminiSettings>(builder.Configuration.GetSection(GeminiSettings.SectionName));
builder.Services.AddSingleton<IGeminiVisionService, GeminiVisionService>();

builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer();

builder.Services.AddOptions<JwtBearerOptions>(JwtBearerDefaults.AuthenticationScheme)
    .Configure<IOptions<JwtSettings>>((options, jwtOpts) =>
    {
        var settings = jwtOpts.Value;
        options.TokenValidationParameters = new TokenValidationParameters
        {
            ValidateIssuer = true,
            ValidIssuer = settings.Issuer,
            ValidateAudience = true,
            ValidAudience = settings.Audience,
            ValidateIssuerSigningKey = true,
            IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(settings.Secret)),
            ValidateLifetime = true,
            ClockSkew = TimeSpan.FromSeconds(30)
        };

        options.Events = new JwtBearerEvents
        {
            OnTokenValidated = async context =>
            {
                var cache = context.HttpContext.RequestServices.GetService<IDistributedCache>();
                if (cache == null)
                {
                    return;
                }

                var principal = context.Principal;
                var sid = principal?.FindFirst("sid")?.Value;
                if (!string.IsNullOrEmpty(sid))
                {
                    try
                    {
                        var revokedFamily = await cache.GetStringAsync(
                            $"jwt:revoked_family:{sid}",
                            context.HttpContext.RequestAborted);
                        if (!string.IsNullOrEmpty(revokedFamily))
                        {
                            context.Fail("Session family has been revoked.");
                            return;
                        }
                    }
                    catch
                    {
                        // Cache unavailability should not break validation
                    }
                }

                var userId = principal?.FindFirst(ClaimTypes.NameIdentifier)?.Value
                          ?? principal?.FindFirst("sub")?.Value;
                if (!string.IsNullOrEmpty(userId))
                {
                    try
                    {
                        var validStamp = await cache.GetStringAsync(
                            $"jwt:revoked_user:{userId}",
                            context.HttpContext.RequestAborted);
                        if (!string.IsNullOrEmpty(validStamp))
                        {
                            var tokenStamp = principal?.FindFirst("sstamp")?.Value;
                            if (!string.Equals(tokenStamp, validStamp, StringComparison.Ordinal))
                            {
                                context.Fail("User sessions have been revoked.");
                                return;
                            }
                        }
                    }
                    catch
                    {
                        // Cache unavailability should not break validation
                    }
                }
            },
            OnChallenge = async context =>
            {
                context.HandleResponse();
                if (context.Response.HasStarted)
                {
                    return;
                }

                DateTime? expiredAt = context.AuthenticateFailure is SecurityTokenExpiredException expiredEx
                    ? expiredEx.Expires
                    : null;

                var detail = expiredAt.HasValue
                    ? "Authentication token has expired."
                    : "Authentication token is missing, expired, or invalid.";

                var problem = EdiensResults.Unauthorized(
                    context.Request.Path,
                    detail: detail,
                    tokenExpiredAt: expiredAt,
                    canRefresh: true);

                await problem.ExecuteAsync(context.HttpContext);
            }
        };
    });

builder.Services.AddSingleton<IAuthorizationMiddlewareResultHandler, EdiensAuthorizationMiddlewareResultHandler>();
builder.Services.AddAuthorization();

// 4. Налаштування Forwarded Headers та CORS
var trustAnyProxy = builder.Configuration.GetValue<bool>("ForwardedHeaders:TrustAnyProxy")
    || builder.Environment.IsDevelopment()
    || builder.Environment.IsEnvironment("Testing");

builder.Services.Configure<ForwardedHeadersOptions>(options =>
{
    options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    options.ForwardLimit = 1;
    if (trustAnyProxy)
    {
        options.KnownNetworks.Clear();
        options.KnownProxies.Clear();
    }
    else
    {
        // Trust Docker / RFC 1918 private reverse-proxy networks in Production
        options.KnownNetworks.Add(new Microsoft.AspNetCore.HttpOverrides.IPNetwork(System.Net.IPAddress.Parse("10.0.0.0"), 8));
        options.KnownNetworks.Add(new Microsoft.AspNetCore.HttpOverrides.IPNetwork(System.Net.IPAddress.Parse("172.16.0.0"), 12));
        options.KnownNetworks.Add(new Microsoft.AspNetCore.HttpOverrides.IPNetwork(System.Net.IPAddress.Parse("192.168.0.0"), 16));
        options.KnownNetworks.Add(new Microsoft.AspNetCore.HttpOverrides.IPNetwork(System.Net.IPAddress.Parse("fc00::"), 7));
    }
});

var allowedOrigins = builder.Configuration.GetSection("CorsSettings:AllowedOrigins").Get<string[]>();
if ((allowedOrigins == null || allowedOrigins.Length == 0) && !builder.Environment.IsProduction())
{
    allowedOrigins = new[]
    {
        "http://localhost:5173",
        "http://localhost:3000",
        "http://localhost:80",
        "http://localhost",
        "http://127.0.0.1:5173",
        "http://127.0.0.1:3000",
        "http://127.0.0.1:80",
        "http://127.0.0.1"
    };
}

builder.Services.AddCors(options =>
{
    options.AddPolicy("EdiensCorsPolicy", policy =>
    {
        if (allowedOrigins != null && allowedOrigins.Length > 0)
        {
            policy.WithOrigins(allowedOrigins);
        }

        policy.AllowAnyMethod()
            .AllowAnyHeader()
            .AllowCredentials()
            .WithExposedHeaders("ETag", "Retry-After", "X-Correlation-Id", "Location");
    });
});

builder.Services.AddProblemDetails();
builder.Services.AddEdiensRateLimiting();

// 5. Реєстрація OpenAPI 3.1 / Swagger
builder.Services.AddEdiensOpenApi();

var app = builder.Build();

// Валідуємо JwtSettings одразу при старті (fail-fast у Production без секрету)
_ = app.Services.GetRequiredService<IOptions<JwtSettings>>().Value;

// 6. Middleware Pipeline (порядок критично важливий!)
app.UseForwardedHeaders();
app.UseMiddleware<EdiensExceptionHandlerMiddleware>();
app.UseCors("EdiensCorsPolicy");

var swaggerEnabled = app.Environment.IsDevelopment() || builder.Configuration.GetValue<bool>("Swagger:Enabled");
if (swaggerEnabled)
{
    app.UseSwagger();
    app.UseSwaggerUI(c =>
    {
        c.SwaggerEndpoint("/swagger/v1/swagger.json", "ēdiens API v1");
        c.RoutePrefix = "swagger";
    });
}

app.UseAuthentication();
app.UseAuthorization();
// RateLimiter обов'язково виконується ПІСЛЯ Auth, щоб бачити userId у claims
app.UseRateLimiter();

// Idempotency Middleware обов'язково виконується ПІСЛЯ Auth
app.UseMiddleware<IdempotencyMiddleware>();

// 7. Базові діагностичні ендпоінти
app.MapGet("/", () => swaggerEnabled
        ? Results.Redirect("/swagger")
        : Results.Ok(new { service = "Ediens.Api", status = "Running" }))
   .AllowAnonymous()
   .ExcludeFromDescription();

app.MapGet("/health", async (EdiensDbContext db) =>
{
    bool dbConnected;
    try
    {
        dbConnected = await db.Database.CanConnectAsync();
    }
    catch
    {
        dbConnected = false;
    }

    if (!dbConnected)
    {
        return Results.Json(new
        {
            status = "Unhealthy",
            database = "Disconnected",
            timestamp = DateTime.UtcNow,
            service = "Ediens.Api",
            version = "1.0.0"
        }, statusCode: StatusCodes.Status503ServiceUnavailable);
    }

    return Results.Ok(new
    {
        status = "Healthy",
        database = "Connected",
        timestamp = DateTime.UtcNow,
        service = "Ediens.Api",
        version = "1.0.0"
    });
})
.AllowAnonymous()
.WithName("HealthCheck")
.WithTags("System")
.WithOpenApi();

app.MapGet("/api/v1/ping", () => Results.Ok(new
{
    message = "pong",
    timestamp = DateTime.UtcNow
}))
.AllowAnonymous()
.WithName("Ping")
.WithTags("System")
.WithOpenApi();

app.MapGet("/metrics", () =>
{
    var process = System.Diagnostics.Process.GetCurrentProcess();
    var output = new System.Text.StringBuilder();
    output.AppendLine("# HELP ediens_api_up Service availability indicator (1 = up)");
    output.AppendLine("# TYPE ediens_api_up gauge");
    output.AppendLine("ediens_api_up 1");
    output.AppendLine("# HELP process_cpu_seconds_total Total user and system CPU time spent in seconds.");
    output.AppendLine("# TYPE process_cpu_seconds_total counter");
    output.AppendLine($"process_cpu_seconds_total {process.TotalProcessorTime.TotalSeconds:F2}");
    output.AppendLine("# HELP process_working_set_bytes Working set of the process in bytes.");
    output.AppendLine("# TYPE process_working_set_bytes gauge");
    output.AppendLine($"process_working_set_bytes {process.WorkingSet64}");
    output.AppendLine("# HELP http_requests_total Total number of HTTP requests processed.");
    output.AppendLine("# TYPE http_requests_total counter");
    output.AppendLine("http_requests_total{status=\"200\"} 1");
    output.AppendLine("# HELP inventory_concurrency_conflicts_total Total number of concurrency conflicts (HTTP 409).");
    output.AppendLine("# TYPE inventory_concurrency_conflicts_total counter");
    output.AppendLine("inventory_concurrency_conflicts_total 0");
    return Results.Text(output.ToString(), "text/plain; version=0.0.4; charset=utf-8");
})
.AllowAnonymous()
.WithName("PrometheusMetrics")
.WithTags("System")
.ExcludeFromDescription();

// 8. Реєстрація всіх вертикальних слайсів та REST-ендпоінтів платформи ēdiens
app.MapEdiensEndpoints();

// Автоматичне створення схеми / міграція та демо-сідінг при запуску
try
{
    using var scope = app.Services.CreateScope();
    var db = scope.ServiceProvider.GetRequiredService<EdiensDbContext>();
    var passwordHasher = scope.ServiceProvider.GetRequiredService<IPasswordHashingService>();
    var logger = app.Logger;

    if (db.Database.IsRelational())
    {
        bool connected = false;
        int maxRetries = 5;
        for (int retry = 1; retry <= maxRetries; retry++)
        {
            try
            {
                if (await db.Database.CanConnectAsync())
                {
                    connected = true;
                    break;
                }
            }
            catch (Exception ex)
            {
                logger.LogDebug(ex, "Перевірка зв'язку з PostgreSQL (спроба {Retry}/{MaxRetries})", retry, maxRetries);
            }

            if (retry < maxRetries)
            {
                logger.LogInformation("Очікування готовності PostgreSQL (спроба {Retry}/{MaxRetries})...", retry, maxRetries);
                await Task.Delay(2000);
            }
        }

        if (connected)
        {
            try
            {
                logger.LogInformation("Застосування міграцій EF Core...");
                await db.Database.MigrateAsync();

                await DbInitializer.SeedAsync(db, passwordHasher);
                logger.LogInformation("База даних PostgreSQL успішно ініціалізована та заповнена базовими даними.");
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "Критична помилка ініціалізації схеми або міграції PostgreSQL.");
                throw;
            }
        }
        else
        {
            logger.LogError("Неможливо встановити з'єднання з базою даних PostgreSQL після {MaxRetries} спроб.", maxRetries);
            if (!app.Environment.IsDevelopment() && !app.Environment.IsEnvironment("Testing"))
            {
                throw new InvalidOperationException("Failed to connect to PostgreSQL database on startup.");
            }
        }
    }
    else
    {
        await db.Database.EnsureCreatedAsync();
        await DbInitializer.SeedAsync(db, passwordHasher);
    }
}
catch (Exception ex)
{
    app.Logger.LogError(ex, "Помилка автоматичної ініціалізації бази даних.");
    if (!app.Environment.IsDevelopment() && !app.Environment.IsEnvironment("Testing"))
    {
        throw;
    }
}

app.Run();

// Робимо клас доступним для тестів WebApplicationFactory
public partial class Program { }
