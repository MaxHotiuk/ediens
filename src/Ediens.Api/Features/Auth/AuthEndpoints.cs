using System.Net.Mail;
using System.Security.Cryptography;
using Ediens.Api.Common.Errors;
using Ediens.Api.Data;
using Ediens.Api.Entities;
using Ediens.Api.Features.Common;
using Ediens.Api.Features.Households;
using Ediens.Api.Middleware;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Ediens.Api.Features.Auth;

/// <summary>
/// Ендпоінти автентифікації та управління сесіями (/api/v1/auth/*).
/// </summary>
public static class AuthEndpoints
{
    public const string RefreshCookieName = "ediens_refresh_token";

    public static IEndpointRouteBuilder MapAuthEndpoints(this IEndpointRouteBuilder endpoints)
    {
        var group = endpoints.MapGroup("/api/v1/auth")
            .WithTags("Auth");

        // 1. POST /api/v1/auth/register
        group.MapPost("/register", async (
            RegisterRequest request,
            HttpContext context,
            EdiensDbContext db,
            IPasswordHashingService passwordHasher,
            IJwtTokenService jwtTokenService,
            IRefreshTokenService refreshTokenService,
            CancellationToken ct) =>
        {
            var validationErrors = ValidateRegisterRequest(request);
            if (validationErrors.Count > 0)
            {
                return EdiensResults.ValidationProblem(context.Request.Path, errors: validationErrors);
            }

            var normalizedEmail = request.Email.Trim().ToLowerInvariant();
            if (await db.Users.AnyAsync(u => u.Email == normalizedEmail, ct))
            {
                return EdiensResults.ProblemDetails(
                    StatusCodes.Status409Conflict,
                    "Email already registered.",
                    "An account with this email address already exists.",
                    ErrorCodes.EmailAlreadyExists,
                    context.Request.Path);
            }

            Household? invitedHousehold = null;
            if (!string.IsNullOrWhiteSpace(request.InviteCode))
            {
                var cleanCode = request.InviteCode.Trim();
                invitedHousehold = await db.Households
                    .FirstOrDefaultAsync(h => h.InviteCode.ToUpper() == cleanCode.ToUpper(), ct);

                if (invitedHousehold == null)
                {
                    return EdiensResults.ValidationProblem(
                        context.Request.Path,
                        errors: new Dictionary<string, string[]>
                        {
                            ["inviteCode"] = new[] { "Household with the specified invite code was not found." }
                        });
                }
            }

            var now = DateTime.UtcNow;
            var user = new User
            {
                Id = Guid.NewGuid(),
                Email = normalizedEmail,
                PasswordHash = passwordHasher.HashPassword(request.Password),
                DisplayName = string.IsNullOrWhiteSpace(request.DisplayName) ? null : request.DisplayName.Trim(),
                SecurityStamp = Guid.NewGuid().ToString("N"),
                LastLoginAt = now,
                CreatedAt = now,
                UpdatedAt = now
            };

            db.Users.Add(user);

            if (invitedHousehold == null)
            {
                var defaultHousehold = new Household
                {
                    Id = Guid.NewGuid(),
                    Name = "Мій дім",
                    InviteCode = await GenerateUniqueInviteCodeAsync(db, ct),
                    CreatedAt = now,
                    UpdatedAt = now
                };
                db.Households.Add(defaultHousehold);
                db.HouseholdMembers.Add(new HouseholdMember
                {
                    HouseholdId = defaultHousehold.Id,
                    UserId = user.Id,
                    Role = HouseholdAccessValidator.RoleOwner,
                    JoinedAt = now
                });
            }
            else
            {
                db.HouseholdMembers.Add(new HouseholdMember
                {
                    HouseholdId = invitedHousehold.Id,
                    UserId = user.Id,
                    Role = HouseholdAccessValidator.RoleMember,
                    JoinedAt = now
                });
            }

            db.NutritionTargets.Add(new NutritionTarget
            {
                Id = Guid.NewGuid(),
                UserId = user.Id,
                TargetCalories = 2200m,
                TargetProtein = 150m,
                TargetFat = 70m,
                TargetCarbs = 240m,
                EffectiveFrom = DateOnly.FromDateTime(now),
                CreatedAt = now
            });

            try
            {
                await db.SaveChangesAsync(ct);
            }
            catch (DbUpdateException)
            {
                return EdiensResults.ProblemDetails(
                    StatusCodes.Status409Conflict,
                    "Email already registered.",
                    "An account with this email address already exists.",
                    ErrorCodes.EmailAlreadyExists,
                    context.Request.Path);
            }

            var response = await IssueSessionAsync(
                context,
                db,
                user,
                jwtTokenService,
                refreshTokenService,
                ct);

            return Results.Created("/api/v1/auth/me", response);
        })
        .AllowAnonymous()
        .RequireRateLimiting(RateLimiterExtensions.AuthSensitivePolicyName)
        .WithName("Register")
        .WithSummary("Реєстрація нового користувача");

        // 2. POST /api/v1/auth/login
        group.MapPost("/login", async (
            LoginRequest request,
            HttpContext context,
            EdiensDbContext db,
            IPasswordHashingService passwordHasher,
            IJwtTokenService jwtTokenService,
            IRefreshTokenService refreshTokenService,
            IOptions<AuthSettings> authOptions,
            CancellationToken ct) =>
        {
            var errors = ValidateLoginRequest(request);
            if (errors.Count > 0)
            {
                return EdiensResults.ValidationProblem(context.Request.Path, errors: errors);
            }

            var normalizedEmail = request.Email.Trim().ToLowerInvariant();
            var user = await db.Users.FirstOrDefaultAsync(u => u.Email == normalizedEmail, ct);

            if (user == null)
            {
                passwordHasher.VerifyDummy(request.Password);
                return InvalidCredentialsResult(context);
            }

            var now = DateTime.UtcNow;
            var authSettings = authOptions.Value;

            if (user.LockoutEndUtc.HasValue && user.LockoutEndUtc.Value > now)
            {
                var retryAfterSeconds = Math.Max(1, (int)Math.Ceiling((user.LockoutEndUtc.Value - now).TotalSeconds));
                context.Response.Headers.RetryAfter = retryAfterSeconds.ToString();
                return EdiensResults.RateLimitExceeded(
                    context.Request.Path,
                    retryAfterSeconds,
                    limit: authSettings.MaxFailedLoginAttempts,
                    windowSeconds: authSettings.LockoutMinutes * 60,
                    scope: "AccountLockout");
            }

            var verification = passwordHasher.VerifyPassword(request.Password, user.PasswordHash);
            if (!verification.IsValid)
            {
                user.FailedLoginAttempts += 1;
                if (user.FailedLoginAttempts >= authSettings.MaxFailedLoginAttempts)
                {
                    user.LockoutEndUtc = now.AddMinutes(authSettings.LockoutMinutes);
                }

                user.UpdatedAt = now;
                await db.SaveChangesAsync(ct);
                return InvalidCredentialsResult(context);
            }

            user.FailedLoginAttempts = 0;
            user.LockoutEndUtc = null;
            user.LastLoginAt = now;
            user.UpdatedAt = now;
            if (verification.RehashNeeded)
            {
                user.PasswordHash = passwordHasher.HashPassword(request.Password);
            }

            await db.SaveChangesAsync(ct);

            var response = await IssueSessionAsync(
                context,
                db,
                user,
                jwtTokenService,
                refreshTokenService,
                ct);

            return Results.Ok(response);
        })
        .AllowAnonymous()
        .RequireRateLimiting(RateLimiterExtensions.AuthLoginPolicyName)
        .WithName("Login")
        .WithSummary("Вхід користувача за email та паролем");

        // 3. POST /api/v1/auth/refresh
        group.MapPost("/refresh", async (
            HttpContext context,
            EdiensDbContext db,
            IJwtTokenService jwtTokenService,
            IRefreshTokenService refreshTokenService,
            CancellationToken ct) =>
        {
            if (!context.Request.Cookies.TryGetValue(RefreshCookieName, out var rawToken) ||
                string.IsNullOrWhiteSpace(rawToken))
            {
                DeleteRefreshCookie(context);
                return EdiensResults.Unauthorized(
                    context.Request.Path,
                    "Refresh token cookie is missing.",
                    canRefresh: false);
            }

            var ip = context.Connection.RemoteIpAddress?.ToString();
            var userAgent = context.Request.Headers.UserAgent.FirstOrDefault();

            var rotation = await refreshTokenService.RotateAsync(rawToken, ip, userAgent, ct);
            if (rotation.IsReuseDetected)
            {
                DeleteRefreshCookie(context);
                return EdiensResults.ProblemDetails(
                    StatusCodes.Status401Unauthorized,
                    "Refresh token reuse detected.",
                    "Refresh token reuse was detected and the session family has been revoked.",
                    ErrorCodes.TokenReuseDetected,
                    context.Request.Path);
            }

            if (!rotation.IsSuccess || rotation.User == null || rotation.NewTokenEntity == null || rotation.NewRawToken == null)
            {
                DeleteRefreshCookie(context);
                return EdiensResults.Unauthorized(
                    context.Request.Path,
                    "Refresh token is invalid or expired.",
                    canRefresh: false);
            }

            var (accessToken, expiresAt) = jwtTokenService.CreateAccessToken(rotation.User, rotation.NewTokenEntity.FamilyId);
            SetRefreshCookie(context, rotation.NewRawToken, rotation.NewTokenEntity.ExpiresAt);

            var households = await LoadUserHouseholdsAsync(db, rotation.User.Id, ct);
            var userDto = new AuthUserDto(rotation.User.Id, rotation.User.Email, rotation.User.DisplayName);

            return Results.Ok(new AuthResponse(accessToken, expiresAt, userDto, households));
        })
        .AllowAnonymous()
        .RequireRateLimiting(RateLimiterExtensions.AuthSensitivePolicyName)
        .WithName("RefreshToken")
        .WithSummary("Оновлення access-токена за допомогою HttpOnly refresh cookie");

        // 4. POST /api/v1/auth/logout
        group.MapPost("/logout", async (
            HttpContext context,
            IRefreshTokenService refreshTokenService,
            CancellationToken ct) =>
        {
            if (context.Request.Cookies.TryGetValue(RefreshCookieName, out var rawToken) &&
                !string.IsNullOrWhiteSpace(rawToken))
            {
                await refreshTokenService.RevokeByTokenAsync(rawToken, "LOGOUT", ct);
            }

            DeleteRefreshCookie(context);
            return Results.NoContent();
        })
        .AllowAnonymous()
        .RequireRateLimiting(RateLimiterExtensions.SlidingPolicyName)
        .WithName("Logout")
        .WithSummary("Вихід із поточної сесії та відкликання refresh cookie");

        // 5. POST /api/v1/auth/logout-all
        group.MapPost("/logout-all", async (
            HttpContext context,
            EdiensDbContext db,
            IRefreshTokenService refreshTokenService,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);
            var user = await db.Users.FirstOrDefaultAsync(u => u.Id == userId, ct);
            if (user != null)
            {
                await refreshTokenService.RevokeAllForUserAsync(user, "LOGOUT_ALL", ct);
            }

            DeleteRefreshCookie(context);
            return Results.NoContent();
        })
        .RequireAuthorization()
        .RequireRateLimiting(RateLimiterExtensions.SlidingPolicyName)
        .WithName("LogoutAll")
        .WithSummary("Відкликання всіх активних сесій користувача");

        // 6. GET /api/v1/auth/me
        group.MapGet("/me", async (
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);
            var user = await db.Users
                .AsNoTracking()
                .FirstOrDefaultAsync(u => u.Id == userId, ct);

            if (user == null)
            {
                return EdiensResults.Unauthorized(
                    context.Request.Path,
                    "Authenticated user does not exist.",
                    canRefresh: false);
            }

            var households = await LoadUserHouseholdsAsync(db, user.Id, ct);
            var userDto = new AuthUserDto(user.Id, user.Email, user.DisplayName);

            return Results.Ok(new AuthMeResponse(userDto, households));
        })
        .RequireAuthorization()
        .RequireRateLimiting(RateLimiterExtensions.SlidingPolicyName)
        .WithName("GetCurrentUser")
        .WithSummary("Отримати профіль поточного користувача та список його домогосподарств");

        // 7. PATCH /api/v1/auth/me
        group.MapPatch("/me", async (
            UpdateProfileRequest? request,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var validationErrors = ValidateUpdateProfileRequest(request);
            if (validationErrors.Count > 0)
            {
                return EdiensResults.ValidationProblem(context.Request.Path, errors: validationErrors);
            }

            var userId = UserContext.GetCurrentUserId(context);
            var user = await db.Users
                .FirstOrDefaultAsync(u => u.Id == userId, ct);

            if (user == null)
            {
                return EdiensResults.Unauthorized(
                    context.Request.Path,
                    "Authenticated user does not exist.",
                    canRefresh: false);
            }

            if (request!.Email != null)
            {
                var normalizedEmail = request.Email.Trim().ToLowerInvariant();
                if (!string.Equals(normalizedEmail, user.Email, StringComparison.Ordinal))
                {
                    var emailTaken = await db.Users.AnyAsync(
                        u => u.Email == normalizedEmail && u.Id != user.Id,
                        ct);

                    if (emailTaken)
                    {
                        return EdiensResults.ProblemDetails(
                            StatusCodes.Status409Conflict,
                            "Email already registered.",
                            "An account with this email address already exists.",
                            ErrorCodes.EmailAlreadyExists,
                            context.Request.Path);
                    }

                    user.Email = normalizedEmail;
                }
            }

            if (request.DisplayName != null)
            {
                user.DisplayName = string.IsNullOrWhiteSpace(request.DisplayName)
                    ? null
                    : request.DisplayName.Trim();
            }

            user.UpdatedAt = DateTime.UtcNow;

            try
            {
                await db.SaveChangesAsync(ct);
            }
            catch (DbUpdateException)
            {
                return EdiensResults.ProblemDetails(
                    StatusCodes.Status409Conflict,
                    "Email already registered.",
                    "An account with this email address already exists.",
                    ErrorCodes.EmailAlreadyExists,
                    context.Request.Path);
            }

            return Results.Ok(new AuthUserDto(user.Id, user.Email, user.DisplayName));
        })
        .RequireAuthorization()
        .RequireRateLimiting(RateLimiterExtensions.SlidingPolicyName)
        .WithName("UpdateCurrentUser")
        .WithSummary("Оновити персональні дані поточного користувача");

        return endpoints;
    }

    private static async Task<AuthResponse> IssueSessionAsync(
        HttpContext context,
        EdiensDbContext db,
        User user,
        IJwtTokenService jwtTokenService,
        IRefreshTokenService refreshTokenService,
        CancellationToken ct)
    {
        var ip = context.Connection.RemoteIpAddress?.ToString();
        var userAgent = context.Request.Headers.UserAgent.FirstOrDefault();

        var (rawRefresh, refreshEntity) = await refreshTokenService.IssueAsync(user.Id, null, ip, userAgent, ct);
        var (accessToken, expiresAt) = jwtTokenService.CreateAccessToken(user, refreshEntity.FamilyId);

        SetRefreshCookie(context, rawRefresh, refreshEntity.ExpiresAt);

        var households = await LoadUserHouseholdsAsync(db, user.Id, ct);
        var userDto = new AuthUserDto(user.Id, user.Email, user.DisplayName);

        return new AuthResponse(accessToken, expiresAt, userDto, households);
    }

    private static async Task<List<HouseholdSummaryResponse>> LoadUserHouseholdsAsync(
        EdiensDbContext db,
        Guid userId,
        CancellationToken ct)
    {
        return await db.HouseholdMembers
            .AsNoTracking()
            .Where(m => m.UserId == userId)
            .Select(m => new HouseholdSummaryResponse(
                m.Household.Id,
                m.Household.Name,
                m.Role == HouseholdAccessValidator.RoleGuest ? string.Empty : m.Household.InviteCode,
                m.Role,
                m.Household.Members.Count,
                m.Household.CreatedAt,
                m.Household.UpdatedAt))
            .ToListAsync(ct);
    }

    private static void SetRefreshCookie(HttpContext context, string rawToken, DateTime expiresAt)
    {
        context.Response.Cookies.Append(RefreshCookieName, rawToken, new CookieOptions
        {
            HttpOnly = true,
            SameSite = SameSiteMode.Strict,
            Path = "/api/v1/auth",
            Expires = expiresAt,
            Secure = context.Request.IsHttps
        });
    }

    private static void DeleteRefreshCookie(HttpContext context)
    {
        context.Response.Cookies.Delete(RefreshCookieName, new CookieOptions
        {
            HttpOnly = true,
            SameSite = SameSiteMode.Strict,
            Path = "/api/v1/auth",
            Secure = context.Request.IsHttps
        });
    }

    private static IResult InvalidCredentialsResult(HttpContext context) =>
        EdiensResults.ProblemDetails(
            StatusCodes.Status401Unauthorized,
            "Invalid credentials.",
            "Invalid email or password.",
            ErrorCodes.InvalidCredentials,
            context.Request.Path);

    private static Dictionary<string, string[]> ValidateRegisterRequest(RegisterRequest? request)
    {
        var errors = new Dictionary<string, string[]>();
        if (request == null)
        {
            errors["request"] = new[] { "Request body is required." };
            return errors;
        }

        if (string.IsNullOrWhiteSpace(request.Email) || !IsValidEmail(request.Email.Trim()))
        {
            errors["email"] = new[] { "A valid email address (max 255 characters) is required." };
        }

        if (string.IsNullOrEmpty(request.Password) || request.Password.Length < 8 || request.Password.Length > 128 ||
            !request.Password.Any(char.IsLetter) || !request.Password.Any(char.IsDigit))
        {
            errors["password"] = new[] { "Password must be 8-128 characters long and contain at least one letter and one digit." };
        }

        if (!string.IsNullOrWhiteSpace(request.DisplayName) && request.DisplayName.Trim().Length > 100)
        {
            errors["displayName"] = new[] { "Display name cannot exceed 100 characters." };
        }

        return errors;
    }

    private static Dictionary<string, string[]> ValidateLoginRequest(LoginRequest? request)
    {
        var errors = new Dictionary<string, string[]>();
        if (request == null)
        {
            errors["request"] = new[] { "Request body is required." };
            return errors;
        }

        if (string.IsNullOrWhiteSpace(request.Email))
        {
            errors["email"] = new[] { "Email is required." };
        }

        if (string.IsNullOrEmpty(request.Password))
        {
            errors["password"] = new[] { "Password is required." };
        }

        return errors;
    }

    private static Dictionary<string, string[]> ValidateUpdateProfileRequest(UpdateProfileRequest? request)
    {
        var errors = new Dictionary<string, string[]>();
        if (request == null)
        {
            errors["request"] = new[] { "Request body is required." };
            return errors;
        }

        if (request.Email != null)
        {
            var trimmedEmail = request.Email.Trim();
            if (string.IsNullOrWhiteSpace(trimmedEmail) || !IsValidEmail(trimmedEmail))
            {
                errors["email"] = new[] { "A valid email address (max 255 characters) is required." };
            }
        }

        if (!string.IsNullOrWhiteSpace(request.DisplayName) && request.DisplayName.Trim().Length > 100)
        {
            errors["displayName"] = new[] { "Display name cannot exceed 100 characters." };
        }

        return errors;
    }

    private static bool IsValidEmail(string email)
    {
        if (email.Length > 255)
        {
            return false;
        }

        try
        {
            var addr = new MailAddress(email);
            return string.Equals(addr.Address, email, StringComparison.OrdinalIgnoreCase);
        }
        catch
        {
            return false;
        }
    }

    private static async Task<string> GenerateUniqueInviteCodeAsync(EdiensDbContext db, CancellationToken ct)
    {
        const string alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

        for (var attempt = 0; attempt < 10; attempt++)
        {
            var chars = new char[8];
            for (var i = 0; i < chars.Length; i++)
            {
                chars[i] = alphabet[RandomNumberGenerator.GetInt32(alphabet.Length)];
            }

            var code = new string(chars);
            if (!await db.Households.AnyAsync(h => h.InviteCode == code, ct))
            {
                return code;
            }
        }

        return Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
    }
}
