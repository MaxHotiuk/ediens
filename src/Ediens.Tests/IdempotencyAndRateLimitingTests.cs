using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Ediens.Api.Features.Common;
using Ediens.Api.Features.Meals;
using Ediens.Api.Features.Products;
using Xunit;

namespace Ediens.Tests;

public class IdempotencyAndRateLimitingTests : IClassFixture<EdiensTestApplication>
{
    private readonly EdiensTestApplication _app;

    public IdempotencyAndRateLimitingTests(EdiensTestApplication app)
    {
        _app = app;
    }

    [Fact]
    public async Task MealLog_WithIdempotencyKey_RepeatedRequestReturnsCachedResultWithoutDuplicate()
    {
        var client = _app.CreateUserClient(DatabaseSeeder.OlegUserId);
        var idempotencyKey = Guid.NewGuid().ToString();

        var mealRequest = new CreateMealLogRequest(
            MealType: "Breakfast",
            LoggedAt: DateTime.UtcNow,
            Items: new List<MealLogItemInput>
            {
                new(
                    ProductId: DatabaseSeeder.OatmealProductId,
                    ProductName: "Вівсяні пластівці 'Ніжні'",
                    Quantity: 80m,
                    Unit: "g"
                )
            }
        );

        // 1. Перший запит
        var request1 = new HttpRequestMessage(HttpMethod.Post, "/api/v1/meals/log")
        {
            Content = JsonContent.Create(mealRequest)
        };
        request1.Headers.Add("Idempotency-Key", idempotencyKey);

        var response1 = await client.SendAsync(request1);
        Assert.Equal(HttpStatusCode.Created, response1.StatusCode);
        var result1 = await response1.Content.ReadFromJsonAsync<MealLogResponse>();
        Assert.NotNull(result1);

        // 2. Повторний запит із тим самим Idempotency-Key (наприклад, після мережевого збою)
        var request2 = new HttpRequestMessage(HttpMethod.Post, "/api/v1/meals/log")
        {
            Content = JsonContent.Create(mealRequest)
        };
        request2.Headers.Add("Idempotency-Key", idempotencyKey);

        var response2 = await client.SendAsync(request2);
        Assert.True(response2.StatusCode == HttpStatusCode.Created || response2.StatusCode == HttpStatusCode.OK);

        // Повинно повернутися збережене тіло або заголовок реплею
        var result2 = await response2.Content.ReadFromJsonAsync<MealLogResponse>();
        Assert.NotNull(result2);
        Assert.Equal(result1.Id, result2.Id);
    }

    [Fact]
    public async Task BarcodeLookup_ValidCode_ReturnsProductNutritionalDetails()
    {
        var client = _app.CreateUserClient(DatabaseSeeder.OlegUserId);

        var response = await client.GetAsync("/api/v1/products/barcode/4820000112233");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var product = await response.Content.ReadFromJsonAsync<ProductBarcodeDetailsResponse>();
        Assert.NotNull(product);
        Assert.Equal("4820000112233", product.Barcode);
        Assert.Equal("Молоко 'Селянське' 2.5%", product.Name);
        Assert.Equal("LocalDatabase", product.DataSource);
    }

    [Fact]
    public async Task BarcodeLookup_InvalidCode_Returns400ValidationError()
    {
        var client = _app.CreateUserClient(DatabaseSeeder.OlegUserId);

        var response = await client.GetAsync("/api/v1/products/barcode/invalid_code");
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);

        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        Assert.Equal(400, doc.RootElement.GetProperty("status").GetInt32());
        Assert.Equal("VALIDATION_FAILED", doc.RootElement.GetProperty("errorCode").GetString());
    }

    [Fact]
    public async Task IdempotencyReplay_Preserves204EmptyBody_And4xxProblemJsonContentType_AndLocation()
    {
        var client = _app.CreateUserClient(DatabaseSeeder.OlegUserId);

        // 1. 201 Created preserves Location + ETag on replay
        var createKey = Guid.NewGuid().ToString();
        var invPayload = new
        {
            householdId = DatabaseSeeder.MainHouseholdId,
            productName = "Тест Ідемпотентність Кефір",
            location = "Fridge",
            quantity = 500m,
            unit = "ml",
            expiresAt = DateTime.UtcNow.AddDays(5)
        };

        var createReq1 = new HttpRequestMessage(HttpMethod.Post, "/api/v1/inventory/items")
        {
            Content = JsonContent.Create(invPayload)
        };
        createReq1.Headers.Add("Idempotency-Key", createKey);
        var createRes1 = await client.SendAsync(createReq1);
        Assert.Equal(HttpStatusCode.Created, createRes1.StatusCode);
        var createdLocation = createRes1.Headers.Location?.ToString();
        var createdEtag = createRes1.Headers.ETag?.ToString();
        Assert.False(string.IsNullOrEmpty(createdLocation));

        var createReq2 = new HttpRequestMessage(HttpMethod.Post, "/api/v1/inventory/items")
        {
            Content = JsonContent.Create(invPayload)
        };
        createReq2.Headers.Add("Idempotency-Key", createKey);
        var createRes2 = await client.SendAsync(createReq2);
        Assert.Equal(HttpStatusCode.Created, createRes2.StatusCode);
        Assert.Equal("true", createRes2.Headers.GetValues("X-Idempotency-Replayed").First());
        Assert.Equal(createdLocation, createRes2.Headers.Location?.ToString());
        Assert.Equal(createdEtag, createRes2.Headers.ETag?.ToString());

        // 2. 204 No Content replay must NOT return "{}" body
        var itemId = createdLocation!.Split('/').Last();
        var deleteKey = Guid.NewGuid().ToString();
        var delReq1 = new HttpRequestMessage(HttpMethod.Delete, $"/api/v1/inventory/items/{itemId}");
        delReq1.Headers.Add("Idempotency-Key", deleteKey);
        var delRes1 = await client.SendAsync(delReq1);
        Assert.Equal(HttpStatusCode.NoContent, delRes1.StatusCode);

        var delReq2 = new HttpRequestMessage(HttpMethod.Delete, $"/api/v1/inventory/items/{itemId}");
        delReq2.Headers.Add("Idempotency-Key", deleteKey);
        var delRes2 = await client.SendAsync(delReq2);
        Assert.Equal(HttpStatusCode.NoContent, delRes2.StatusCode);
        Assert.Equal("true", delRes2.Headers.GetValues("X-Idempotency-Replayed").First());
        var delBody2 = await delRes2.Content.ReadAsStringAsync();
        Assert.Equal(string.Empty, delBody2);

        // 3. 4xx replay preserves application/problem+json Content-Type
        var badKey = Guid.NewGuid().ToString();
        var badPayload = new
        {
            householdId = DatabaseSeeder.MainHouseholdId,
            productName = "X",
            location = "InvalidRoom",
            quantity = -5m,
            unit = "g",
            expiresAt = DateTime.UtcNow.AddDays(1)
        };
        var badReq1 = new HttpRequestMessage(HttpMethod.Post, "/api/v1/inventory/items")
        {
            Content = JsonContent.Create(badPayload)
        };
        badReq1.Headers.Add("Idempotency-Key", badKey);
        var badRes1 = await client.SendAsync(badReq1);
        Assert.Equal(HttpStatusCode.BadRequest, badRes1.StatusCode);

        var badReq2 = new HttpRequestMessage(HttpMethod.Post, "/api/v1/inventory/items")
        {
            Content = JsonContent.Create(badPayload)
        };
        badReq2.Headers.Add("Idempotency-Key", badKey);
        var badRes2 = await client.SendAsync(badReq2);
        Assert.Equal(HttpStatusCode.BadRequest, badRes2.StatusCode);
        Assert.Equal("application/problem+json", badRes2.Content.Headers.ContentType?.MediaType);
    }

    [Fact]
    public async Task MalformedJson_And_MethodNotAllowed_ReturnRfc9457WithExtensions()
    {
        var client = _app.CreateUserClient(DatabaseSeeder.OlegUserId);

        var badJsonReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/households")
        {
            Content = new StringContent("{invalid-json", System.Text.Encoding.UTF8, "application/json")
        };
        var badJsonRes = await client.SendAsync(badJsonReq);
        Assert.Equal(HttpStatusCode.BadRequest, badJsonRes.StatusCode);
        var badJsonBody = await badJsonRes.Content.ReadAsStringAsync();
        using var badDoc = JsonDocument.Parse(badJsonBody);
        Assert.True(badDoc.RootElement.GetProperty("extensions").TryGetProperty("errors", out _));

        var methodRes = await client.PutAsync("/api/v1/households", JsonContent.Create(new { name = "Test" }));
        Assert.Equal(HttpStatusCode.MethodNotAllowed, methodRes.StatusCode);
        var methodBody = await methodRes.Content.ReadAsStringAsync();
        using var methodDoc = JsonDocument.Parse(methodBody);
        Assert.True(methodDoc.RootElement.GetProperty("extensions").TryGetProperty("errors", out _));
    }
}

public class SlidingWindowRateLimitingTests : IClassFixture<EdiensTestApplication>
{
    private readonly EdiensTestApplication _app;

    public SlidingWindowRateLimitingTests(EdiensTestApplication app)
    {
        _app = app;
    }

    [Fact]
    public async Task BarcodeLookup_RapidRequests_TriggersSlidingWindowRateLimiting()
    {
        var client = _app.CreateUserClient(DatabaseSeeder.OlegUserId);
        bool rateLimitHit = false;

        // Політика баркодів налаштована на 30 запитів/хв
        for (int i = 0; i < 40; i++)
        {
            var response = await client.GetAsync("/api/v1/products/barcode/4820000112233");
            if (response.StatusCode == HttpStatusCode.TooManyRequests)
            {
                rateLimitHit = true;
                Assert.True(response.Headers.Contains("Retry-After"));
                Assert.Equal("30", response.Headers.GetValues("X-RateLimit-Limit").First());

                var json = await response.Content.ReadAsStringAsync();
                using var doc = JsonDocument.Parse(json);
                Assert.Equal(429, doc.RootElement.GetProperty("status").GetInt32());
                Assert.Equal("RATE_LIMIT_EXCEEDED", doc.RootElement.GetProperty("errorCode").GetString());
                Assert.Equal(30, doc.RootElement.GetProperty("extensions").GetProperty("limit").GetInt32());
                Assert.Equal("barcode", doc.RootElement.GetProperty("extensions").GetProperty("rateLimitScope").GetString());
                break;
            }
        }

        Assert.True(rateLimitHit, "Rate limiter should reject requests exceeding sliding window permit limit.");
    }
}
