using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Ediens.Api.Common.Errors;
using Ediens.Api.Features.Common;
using Ediens.Api.Features.Households;
using Microsoft.AspNetCore.Mvc.Testing;
using Xunit;

namespace Ediens.Tests;

public class AuthSecurityTests : IClassFixture<EdiensTestApplication>
{
    private readonly EdiensTestApplication _app;

    public AuthSecurityTests(EdiensTestApplication app)
    {
        _app = app;
    }

    [Theory]
    [InlineData("/api/v1/households")]
    [InlineData("/api/v1/meals")]
    [InlineData("/api/v1/nutrition/targets")]
    [InlineData("/api/v1/auth/me")]
    public async Task ProtectedEndpoints_WithoutToken_Return401WithProblemDetails(string path)
    {
        var client = _app.CreateAnonymousClient();

        var response = await client.GetAsync(path);

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);

        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        Assert.Equal(401, doc.RootElement.GetProperty("status").GetInt32());
        Assert.Equal(ErrorCodes.UnauthorizedAccess, doc.RootElement.GetProperty("errorCode").GetString());
    }

    [Fact]
    public async Task Spoofed_XUserIdHeader_IsIgnored_AndReturns401()
    {
        var client = _app.CreateAnonymousClient();
        client.DefaultRequestHeaders.Add("X-User-Id", DatabaseSeeder.OlegUserId.ToString());

        var response = await client.GetAsync("/api/v1/households");

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task Spoofed_XUserIdHeader_WithValidJwt_UsesJwtSubNotHeader()
    {
        var client = _app.CreateUserClient(DatabaseSeeder.StrangerUserId);
        client.DefaultRequestHeaders.Add("X-User-Id", DatabaseSeeder.OlegUserId.ToString());

        var response = await client.GetAsync("/api/v1/households");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var households = await response.Content.ReadFromJsonAsync<List<HouseholdSummaryResponse>>();
        Assert.NotNull(households);
        Assert.Contains(households, h => h.Id == DatabaseSeeder.StrangerHouseholdId);
        Assert.DoesNotContain(households, h => h.Id == DatabaseSeeder.MainHouseholdId);
    }

    [Fact]
    public async Task Register_Login_Me_And_RefreshRotation_SucceedsWithHttpOnlyCookie()
    {
        var email = $"auth-flow-{Guid.NewGuid():N}@ediens.app";
        const string password = "EdiensPassword2026!";

        var client = _app.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = true });
        client.DefaultRequestHeaders.Add("X-Forwarded-For", "198.51.100.10");

        // 1. Register
        var registerRes = await client.PostAsJsonAsync("/api/v1/auth/register", new
        {
            email,
            password,
            displayName = "Test User"
        });
        Assert.Equal(HttpStatusCode.Created, registerRes.StatusCode);

        var setCookieHeaders = registerRes.Headers.GetValues("Set-Cookie").ToList();
        Assert.Contains(setCookieHeaders, c =>
            c.Contains("ediens_refresh_token=", StringComparison.OrdinalIgnoreCase) &&
            c.Contains("httponly", StringComparison.OrdinalIgnoreCase) &&
            c.Contains("path=/api/v1/auth", StringComparison.OrdinalIgnoreCase));

        var registerJson = await registerRes.Content.ReadAsStringAsync();
        using var registerDoc = JsonDocument.Parse(registerJson);
        var accessToken1 = registerDoc.RootElement.GetProperty("accessToken").GetString();
        Assert.False(string.IsNullOrWhiteSpace(accessToken1));

        // 2. GET /auth/me with Bearer token
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", accessToken1);
        var meRes = await client.GetAsync("/api/v1/auth/me");
        Assert.Equal(HttpStatusCode.OK, meRes.StatusCode);

        var meJson = await meRes.Content.ReadAsStringAsync();
        using var meDoc = JsonDocument.Parse(meJson);
        Assert.Equal(email, meDoc.RootElement.GetProperty("user").GetProperty("email").GetString());
        Assert.True(meDoc.RootElement.GetProperty("households").GetArrayLength() >= 1);

        // 3. Login
        var loginRes = await client.PostAsJsonAsync("/api/v1/auth/login", new { email, password });
        Assert.Equal(HttpStatusCode.OK, loginRes.StatusCode);

        // 4. Refresh token rotation via HttpOnly cookie
        var refreshRes = await client.PostAsync("/api/v1/auth/refresh", content: null);
        Assert.Equal(HttpStatusCode.OK, refreshRes.StatusCode);

        var refreshJson = await refreshRes.Content.ReadAsStringAsync();
        using var refreshDoc = JsonDocument.Parse(refreshJson);
        var accessToken2 = refreshDoc.RootElement.GetProperty("accessToken").GetString();
        Assert.False(string.IsNullOrWhiteSpace(accessToken2));
    }

    [Fact]
    public async Task RefreshToken_Reuse_InvalidatesAllSessionsInFamily_Returns401()
    {
        var email = $"reuse-test-{Guid.NewGuid():N}@ediens.app";
        const string password = "EdiensPassword2026!";

        var rawClient = _app.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        rawClient.DefaultRequestHeaders.Add("X-Forwarded-For", "198.51.100.11");

        var registerRes = await rawClient.PostAsJsonAsync("/api/v1/auth/register", new { email, password });
        Assert.Equal(HttpStatusCode.Created, registerRes.StatusCode);
        var token1Cookie = ExtractCookiePair(registerRes, "ediens_refresh_token");

        // Rotate token1 -> token2
        var refreshReq1 = new HttpRequestMessage(HttpMethod.Post, "/api/v1/auth/refresh");
        refreshReq1.Headers.Add("Cookie", token1Cookie);
        var refreshRes1 = await rawClient.SendAsync(refreshReq1);
        Assert.Equal(HttpStatusCode.OK, refreshRes1.StatusCode);
        var token2Cookie = ExtractCookiePair(refreshRes1, "ediens_refresh_token");
        Assert.NotEqual(token1Cookie, token2Cookie);

        // Replay old revoked token1 -> triggers TOKEN_REUSE_DETECTED and revokes family
        var replayReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/auth/refresh");
        replayReq.Headers.Add("Cookie", token1Cookie);
        var replayRes = await rawClient.SendAsync(replayReq);
        Assert.Equal(HttpStatusCode.Unauthorized, replayRes.StatusCode);

        var replayJson = await replayRes.Content.ReadAsStringAsync();
        using var replayDoc = JsonDocument.Parse(replayJson);
        Assert.Equal(ErrorCodes.TokenReuseDetected, replayDoc.RootElement.GetProperty("errorCode").GetString());

        // Legitimate token2 in the same family must now also be invalidated
        var followUpReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/auth/refresh");
        followUpReq.Headers.Add("Cookie", token2Cookie);
        var followUpRes = await rawClient.SendAsync(followUpReq);
        Assert.Equal(HttpStatusCode.Unauthorized, followUpRes.StatusCode);
    }

    [Fact]
    public async Task Logout_RevokesRefreshToken_SubsequentRefreshReturns401()
    {
        var email = $"logout-test-{Guid.NewGuid():N}@ediens.app";
        const string password = "EdiensPassword2026!";

        var rawClient = _app.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        rawClient.DefaultRequestHeaders.Add("X-Forwarded-For", "198.51.100.12");

        var registerRes = await rawClient.PostAsJsonAsync("/api/v1/auth/register", new { email, password });
        Assert.Equal(HttpStatusCode.Created, registerRes.StatusCode);
        var refreshCookie = ExtractCookiePair(registerRes, "ediens_refresh_token");

        var logoutReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/auth/logout");
        logoutReq.Headers.Add("Cookie", refreshCookie);
        var logoutRes = await rawClient.SendAsync(logoutReq);
        Assert.Equal(HttpStatusCode.NoContent, logoutRes.StatusCode);

        var refreshAfterLogoutReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/auth/refresh");
        refreshAfterLogoutReq.Headers.Add("Cookie", refreshCookie);
        var refreshAfterLogoutRes = await rawClient.SendAsync(refreshAfterLogoutReq);
        Assert.Equal(HttpStatusCode.Unauthorized, refreshAfterLogoutRes.StatusCode);
    }

    [Fact]
    public async Task Login_BruteForce_ExceedingLimit_Returns429WithRetryAfter()
    {
        var client = _app.CreateAnonymousClient();
        client.DefaultRequestHeaders.Add("X-Forwarded-For", "203.0.113.77");

        bool rateLimited = false;
        for (int i = 0; i < 10; i++)
        {
            var res = await client.PostAsJsonAsync("/api/v1/auth/login", new
            {
                email = "oleg@ediens.app",
                password = "WrongPassword123!"
            });

            if (res.StatusCode == HttpStatusCode.TooManyRequests)
            {
                rateLimited = true;
                Assert.True(res.Headers.Contains("Retry-After"));
                Assert.Equal("5", res.Headers.GetValues("X-RateLimit-Limit").First());

                var json = await res.Content.ReadAsStringAsync();
                using var doc = JsonDocument.Parse(json);
                Assert.Equal(429, doc.RootElement.GetProperty("status").GetInt32());
                Assert.Equal(ErrorCodes.RateLimitExceeded, doc.RootElement.GetProperty("errorCode").GetString());
                Assert.Equal(5, doc.RootElement.GetProperty("extensions").GetProperty("limit").GetInt32());
                Assert.Equal("auth-login", doc.RootElement.GetProperty("extensions").GetProperty("rateLimitScope").GetString());
                break;
            }
        }

        Assert.True(rateLimited, "Expected 429 Too Many Requests after exceeding auth-login rate limit.");
    }

    [Fact]
    public async Task UpdateMe_UpdatesDisplayNameAndEmail_AndPersists()
    {
        var client = _app.CreateAnonymousClient();
        var originalEmail = $"profile-{Guid.NewGuid():N}@ediens.app";
        var registerRes = await client.PostAsJsonAsync("/api/v1/auth/register", new
        {
            email = originalEmail,
            password = "Password123!",
            displayName = "Original Name"
        });
        Assert.Equal(HttpStatusCode.Created, registerRes.StatusCode);

        var registerDoc = JsonDocument.Parse(await registerRes.Content.ReadAsStringAsync());
        var accessToken = registerDoc.RootElement.GetProperty("accessToken").GetString()!;
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);

        var updatedEmail = $"updated-{Guid.NewGuid():N}@ediens.app";
        var patchRes = await client.PatchAsJsonAsync("/api/v1/auth/me", new
        {
            email = updatedEmail,
            displayName = "Updated Name"
        });
        Assert.Equal(HttpStatusCode.OK, patchRes.StatusCode);

        var patchDoc = JsonDocument.Parse(await patchRes.Content.ReadAsStringAsync());
        Assert.Equal(updatedEmail, patchDoc.RootElement.GetProperty("email").GetString());
        Assert.Equal("Updated Name", patchDoc.RootElement.GetProperty("displayName").GetString());

        var meRes = await client.GetAsync("/api/v1/auth/me");
        Assert.Equal(HttpStatusCode.OK, meRes.StatusCode);
        var meDoc = JsonDocument.Parse(await meRes.Content.ReadAsStringAsync());
        var userEl = meDoc.RootElement.GetProperty("user");
        Assert.Equal(updatedEmail, userEl.GetProperty("email").GetString());
        Assert.Equal("Updated Name", userEl.GetProperty("displayName").GetString());
    }

    [Fact]
    public async Task UpdateMe_DuplicateEmail_Returns409Conflict()
    {
        var client = _app.CreateAnonymousClient();
        var existingEmail = $"existing-{Guid.NewGuid():N}@ediens.app";
        var otherEmail = $"other-{Guid.NewGuid():N}@ediens.app";

        var reg1 = await client.PostAsJsonAsync("/api/v1/auth/register", new
        {
            email = existingEmail,
            password = "Password123!"
        });
        Assert.Equal(HttpStatusCode.Created, reg1.StatusCode);

        var reg2 = await client.PostAsJsonAsync("/api/v1/auth/register", new
        {
            email = otherEmail,
            password = "Password123!"
        });
        Assert.Equal(HttpStatusCode.Created, reg2.StatusCode);

        var reg2Doc = JsonDocument.Parse(await reg2.Content.ReadAsStringAsync());
        var token2 = reg2Doc.RootElement.GetProperty("accessToken").GetString()!;
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token2);

        var patchRes = await client.PatchAsJsonAsync("/api/v1/auth/me", new
        {
            email = existingEmail
        });
        Assert.Equal(HttpStatusCode.Conflict, patchRes.StatusCode);
    }

    [Fact]
    public async Task UpdateMe_InvalidEmail_Returns400ValidationProblem()
    {
        var client = _app.CreateUserClient(DatabaseSeeder.OlegUserId);

        var patchRes = await client.PatchAsJsonAsync("/api/v1/auth/me", new
        {
            email = "not-an-email"
        });
        Assert.Equal(HttpStatusCode.BadRequest, patchRes.StatusCode);
    }

    private static string ExtractCookiePair(HttpResponseMessage response, string cookieName)
    {
        var setCookie = response.Headers.GetValues("Set-Cookie")
            .First(c => c.StartsWith($"{cookieName}=", StringComparison.OrdinalIgnoreCase));
        return setCookie.Split(';', 2)[0];
    }
}
