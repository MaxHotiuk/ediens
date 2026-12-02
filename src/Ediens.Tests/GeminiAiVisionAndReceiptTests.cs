using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Ediens.Api.Data;
using Ediens.Api.Entities;
using Ediens.Api.Features.Ai;
using Ediens.Api.Features.Common;
using Microsoft.AspNetCore.Hosting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Ediens.Tests;

public class GeminiAiVisionAndReceiptTests
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNameCaseInsensitive = true
    };

    private sealed class StubGeminiVisionService : IGeminiVisionService
    {
        public int MealCalls { get; private set; }
        public int ReceiptCalls { get; private set; }
        public Func<UploadedImageData, string?, MealPhotoAnalysisResponse>? OnMeal { get; set; }
        public Func<IReadOnlyList<UploadedImageData>, IReadOnlyList<ReceiptCatalogPromptItem>, IReadOnlyList<ReceiptShoppingPromptItem>, ReceiptRawExtractionResult>? OnReceipt { get; set; }

        public Task<MealPhotoAnalysisResponse> AnalyzeMealPhotoAsync(
            UploadedImageData image,
            string? hint,
            CancellationToken ct)
        {
            MealCalls++;
            if (OnMeal != null)
            {
                return Task.FromResult(OnMeal(image, hint));
            }

            return Task.FromResult(new MealPhotoAnalysisResponse(
                DishName: "Гречка з курячою котлетою",
                Quantity: 350m,
                Unit: "g",
                Calories: 510m,
                Protein: 35.5m,
                Fat: 14.2m,
                Carbs: 58.0m,
                Confidence: "high",
                SuggestedMealType: "Lunch",
                Assumptions: "Оцінка з урахуванням 1 ч.л. олії",
                Components:
                [
                    new MealPhotoComponentDto("Гречка відварна", 200m, "g", 220m, 8.5m, 2.2m, 42.0m),
                    new MealPhotoComponentDto("Куряча котлета", 150m, "g", 290m, 27.0m, 12.0m, 16.0m)
                ]));
        }

        public Task<ReceiptRawExtractionResult> AnalyzeReceiptPhotosAsync(
            IReadOnlyList<UploadedImageData> images,
            IReadOnlyList<ReceiptCatalogPromptItem> catalog,
            IReadOnlyList<ReceiptShoppingPromptItem> activeShoppingList,
            CancellationToken ct)
        {
            ReceiptCalls++;
            if (OnReceipt != null)
            {
                return Task.FromResult(OnReceipt(images, catalog, activeShoppingList));
            }

            var milkCatalog = catalog.FirstOrDefault(c => c.Id == DatabaseSeeder.MilkProductId);
            var milkShopping = activeShoppingList.FirstOrDefault(s =>
                s.ProductName.Contains("Молок", StringComparison.OrdinalIgnoreCase));

            return Task.FromResult(new ReceiptRawExtractionResult(
                StoreName: "Сільпо",
                Items:
                [
                    new ReceiptExtractedRawItem(
                        RawReceiptText: "МОЛ СЕЛЯНСЬКЕ 2,5% 900Г П/Е",
                        IsFood: true,
                        ProposedName: "Молоко Селянське 2.5%",
                        Brand: "Яготинське",
                        Barcode: null,
                        Quantity: 900m,
                        Unit: "ml",
                        MatchedCatalogIndex: milkCatalog?.Index,
                        MatchedShoppingListIndex: milkShopping?.Index,
                        MatchConfidence: "high",
                        SuggestedLocation: "Fridge",
                        SuggestedShelfLifeDays: 5,
                        CaloriesPer100g: 54m,
                        ProteinPer100g: 2.8m,
                        FatPer100g: 2.5m,
                        CarbsPer100g: 4.7m),
                    new ReceiptExtractedRawItem(
                        RawReceiptText: "ХУМУС КЛАСИЧНИЙ 200Г",
                        IsFood: true,
                        ProposedName: "Хумус класичний",
                        Brand: "Yofi",
                        Barcode: null,
                        Quantity: 200m,
                        Unit: "g",
                        MatchedCatalogIndex: null,
                        MatchedShoppingListIndex: null,
                        MatchConfidence: "medium",
                        SuggestedLocation: "Fridge",
                        SuggestedShelfLifeDays: 10,
                        CaloriesPer100g: 260m,
                        ProteinPer100g: 8.0m,
                        FatPer100g: 18.0m,
                        CarbsPer100g: 16.0m),
                    new ReceiptExtractedRawItem(
                        RawReceiptText: "ПАКЕТ МАЙКА СІЛЬПО 1ШТ",
                        IsFood: false,
                        ProposedName: "Пакет",
                        Brand: null,
                        Barcode: null,
                        Quantity: 1m,
                        Unit: "pcs",
                        MatchedCatalogIndex: null,
                        MatchedShoppingListIndex: null,
                        MatchConfidence: "high",
                        SuggestedLocation: null,
                        SuggestedShelfLifeDays: null,
                        CaloriesPer100g: 0m,
                        ProteinPer100g: 0m,
                        FatPer100g: 0m,
                        CarbsPer100g: 0m)
                ]));
        }
    }

    private sealed class GeminiTestFactory : EdiensTestApplication
    {
        public StubGeminiVisionService StubGemini { get; } = new();

        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            base.ConfigureWebHost(builder);
            builder.ConfigureServices(services =>
            {
                var existing = services.SingleOrDefault(d => d.ServiceType == typeof(IGeminiVisionService));
                if (existing != null)
                {
                    services.Remove(existing);
                }

                services.AddSingleton<IGeminiVisionService>(StubGemini);
            });
        }
    }

    private static MultipartFormDataContent CreateImageForm(string fieldName, string mimeType = "image/jpeg", byte[]? bytes = null, string? hint = null)
    {
        var form = new MultipartFormDataContent();
        var content = new ByteArrayContent(bytes ?? [0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10]);
        content.Headers.ContentType = new MediaTypeHeaderValue(mimeType);
        form.Add(content, fieldName, "sample.jpg");
        if (!string.IsNullOrWhiteSpace(hint))
        {
            form.Add(new StringContent(hint), "hint");
        }
        return form;
    }

    [Fact]
    public async Task AnalyzeMealPhoto_ReturnsStructuredMacros_CachesRepeatUploads_AndPhotoAiLogDoesNotPolluteCatalog()
    {
        await using var factory = new GeminiTestFactory();
        var client = factory.CreateUserClient(DatabaseSeeder.OlegUserId);

        int initialProductCount;
        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<EdiensDbContext>();
            initialProductCount = await db.Products.CountAsync();
        }

        // 1st call -> invokes Gemini
        using var form1 = CreateImageForm("image", hint: "без соусу");
        var resp1 = await client.PostAsync("/api/v1/ai/meals/analyze-photo", form1);
        Assert.Equal(HttpStatusCode.OK, resp1.StatusCode);

        var body1 = await resp1.Content.ReadFromJsonAsync<MealPhotoAnalysisResponse>(JsonOptions);
        Assert.NotNull(body1);
        Assert.Equal("Гречка з курячою котлетою", body1!.DishName);
        Assert.Equal(510m, body1.Calories);
        Assert.False(body1.IsCached);
        Assert.Equal(1, factory.StubGemini.MealCalls);

        // 2nd identical upload -> served from content-hash cache without calling Gemini again
        using var form2 = CreateImageForm("image", hint: "без соусу");
        var resp2 = await client.PostAsync("/api/v1/ai/meals/analyze-photo", form2);
        Assert.Equal(HttpStatusCode.OK, resp2.StatusCode);
        var body2 = await resp2.Content.ReadFromJsonAsync<MealPhotoAnalysisResponse>(JsonOptions);
        Assert.NotNull(body2);
        Assert.True(body2!.IsCached);
        Assert.Equal(1, factory.StubGemini.MealCalls);

        // Logging the prefilled PhotoAi meal does NOT create a new product in catalog
        var logResp = await client.PostAsJsonAsync("/api/v1/meals/log", new
        {
            mealType = "Lunch",
            loggedAt = DateTime.UtcNow,
            sourceType = "PhotoAi",
            items = new[]
            {
                new
                {
                    productName = body1.DishName,
                    quantity = body1.Quantity,
                    unit = body1.Unit,
                    calories = body1.Calories,
                    protein = body1.Protein,
                    fat = body1.Fat,
                    carbs = body1.Carbs
                }
            },
            calories = body1.Calories,
            protein = body1.Protein,
            fat = body1.Fat,
            carbs = body1.Carbs
        });
        Assert.Equal(HttpStatusCode.Created, logResp.StatusCode);

        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<EdiensDbContext>();
            var afterProductCount = await db.Products.CountAsync();
            Assert.Equal(initialProductCount, afterProductCount);
        }

        // Verify GET /api/v1/meals returns CustomProductName cleanly
        var mealsResp = await client.GetAsync("/api/v1/meals");
        Assert.Equal(HttpStatusCode.OK, mealsResp.StatusCode);
        var mealsJson = await mealsResp.Content.ReadAsStringAsync();
        Assert.Contains("Гречка з курячою котлетою", mealsJson);
    }

    [Fact]
    public async Task AnalyzeMealPhoto_WhenGeminiUnavailable_ReturnsRfc9457ServiceUnavailable()
    {
        await using var factory = new GeminiTestFactory();
        factory.StubGemini.OnMeal = (_, _) => throw new GeminiServiceUnavailableException("API key missing", "GEMINI_NOT_CONFIGURED");

        var client = factory.CreateUserClient(DatabaseSeeder.OlegUserId);
        using var form = CreateImageForm("image");
        var resp = await client.PostAsync("/api/v1/ai/meals/analyze-photo", form);

        Assert.Equal(HttpStatusCode.ServiceUnavailable, resp.StatusCode);
        var json = await resp.Content.ReadAsStringAsync();
        Assert.Contains("EXTERNAL_SERVICE_UNAVAILABLE", json);
        Assert.Contains("GEMINI_NOT_CONFIGURED", json);
    }

    [Fact]
    public async Task ReceiptPipeline_ReusesExistingProducts_ImportsInventory_CrossesOutShoppingListWithImportedFlag_AndLearnsAlias()
    {
        await using var factory = new GeminiTestFactory();
        var client = factory.CreateUserClient(DatabaseSeeder.OlegUserId);
        var householdId = DatabaseSeeder.MainHouseholdId;

        // Seed an active shopping list item for milk
        var addShoppingResp = await client.PostAsJsonAsync($"/api/v1/households/{householdId}/shopping-list/items", new
        {
            productName = "Молоко 2.5%",
            quantity = 1m,
            unit = "l"
        });
        Assert.Equal(HttpStatusCode.OK, addShoppingResp.StatusCode);
        using var shoppingDoc = JsonDocument.Parse(await addShoppingResp.Content.ReadAsStringAsync());
        var milkShoppingId = shoppingDoc.RootElement.GetProperty("id").GetGuid();

        // 1. Analyze receipt
        using var form = CreateImageForm("images", bytes: [1, 2, 3, 4, 5]);
        var analyzeResp = await client.PostAsync($"/api/v1/households/{householdId}/shopping-list/receipt/analyze", form);
        Assert.Equal(HttpStatusCode.OK, analyzeResp.StatusCode);

        var analysis = await analyzeResp.Content.ReadFromJsonAsync<ReceiptAnalyzeResponse>(JsonOptions);
        Assert.NotNull(analysis);
        Assert.Equal("Сільпо", analysis!.StoreName);
        Assert.Equal(2, analysis.Items.Count);
        Assert.Single(analysis.SkippedNonFoodItems); // Non-food bag filtered out

        var milkRow = analysis.Items.Single(i => i.RawReceiptText.Contains("СЕЛЯНСЬКЕ"));
        Assert.Equal("MatchedExisting", milkRow.MatchStatus);
        Assert.Equal(DatabaseSeeder.MilkProductId, milkRow.MatchedProductId);
        Assert.Equal(milkShoppingId, milkRow.MatchedShoppingListItemId);

        var hummusRow = analysis.Items.Single(i => i.RawReceiptText.Contains("ХУМУС"));
        Assert.Equal("NewProduct", hummusRow.MatchStatus);
        Assert.Null(hummusRow.MatchedProductId);

        // 2. Commit receipt atomically
        var commitReq = new ReceiptCommitRequest(
            Items: analysis.Items.Select(i => new ReceiptCommitItemRequest(
                RawReceiptText: i.RawReceiptText,
                MatchedProductId: i.MatchedProductId,
                ProductName: i.ProposedProduct.Name,
                Brand: i.ProposedProduct.Brand,
                Barcode: i.ProposedProduct.Barcode,
                CaloriesPer100g: i.ProposedProduct.CaloriesPer100g,
                ProteinPer100g: i.ProposedProduct.ProteinPer100g,
                FatPer100g: i.ProposedProduct.FatPer100g,
                CarbsPer100g: i.ProposedProduct.CarbsPer100g,
                Quantity: i.Quantity,
                Unit: i.Unit,
                Location: i.Location,
                ExpiresAt: DateTime.Parse(i.ExpiresAt).ToUniversalTime(),
                MatchedShoppingListItemId: i.MatchedShoppingListItemId)).ToList());

        var commitResp = await client.PostAsJsonAsync($"/api/v1/households/{householdId}/shopping-list/receipt/commit", commitReq);
        Assert.Equal(HttpStatusCode.OK, commitResp.StatusCode);

        var commitResult = await commitResp.Content.ReadFromJsonAsync<ReceiptCommitResponse>(JsonOptions);
        Assert.NotNull(commitResult);
        Assert.Equal(2, commitResult!.ImportedCount);
        Assert.Equal(1, commitResult.ReusedProductsCount);
        Assert.Equal(1, commitResult.CreatedProductsCount);
        // Milk was 900 ml vs 1000 ml (1 l) -> partially reduced to 0.1 l! Let's verify:
        Assert.Equal(1, commitResult.PartiallyReducedShoppingItemsCount);

        // Now add a fully-covered item (e.g. Hummus 200g) and commit again to verify full Option 2 cross-out + alias reuse!
        var addHummusShopping = await client.PostAsJsonAsync($"/api/v1/households/{householdId}/shopping-list/items", new
        {
            productName = "Хумус класичний",
            quantity = 200m,
            unit = "g"
        });
        Assert.Equal(HttpStatusCode.OK, addHummusShopping.StatusCode);
        using var hummusShopDoc = JsonDocument.Parse(await addHummusShopping.Content.ReadAsStringAsync());
        var hummusShoppingId = hummusShopDoc.RootElement.GetProperty("id").GetGuid();

        // Force Gemini to return NO catalog match on second scan -> alias cache MUST still match Hummus!
        factory.StubGemini.OnReceipt = (_, _, shopping) => new ReceiptRawExtractionResult(
            StoreName: "Сільпо",
            Items:
            [
                new ReceiptExtractedRawItem(
                    RawReceiptText: "ХУМУС КЛАСИЧНИЙ 200Г",
                    IsFood: true,
                    ProposedName: "Хумус 200г",
                    Brand: null,
                    Barcode: null,
                    Quantity: 200m,
                    Unit: "g",
                    MatchedCatalogIndex: null,
                    MatchedShoppingListIndex: shopping.FirstOrDefault(s => s.Id == hummusShoppingId)?.Index,
                    MatchConfidence: "medium",
                    SuggestedLocation: "Fridge",
                    SuggestedShelfLifeDays: 10,
                    CaloriesPer100g: 250m,
                    ProteinPer100g: 8m,
                    FatPer100g: 17m,
                    CarbsPer100g: 15m)
            ]);

        using var form2 = CreateImageForm("images", bytes: [9, 8, 7, 6, 5]);
        var analyze2Resp = await client.PostAsync($"/api/v1/households/{householdId}/shopping-list/receipt/analyze", form2);
        Assert.Equal(HttpStatusCode.OK, analyze2Resp.StatusCode);
        var analysis2 = await analyze2Resp.Content.ReadFromJsonAsync<ReceiptAnalyzeResponse>(JsonOptions);
        Assert.NotNull(analysis2);
        var aliasItem = Assert.Single(analysis2!.Items);
        Assert.Equal("MatchedExisting", aliasItem.MatchStatus);
        Assert.Equal("Alias", aliasItem.MatchSource);
        Assert.NotNull(aliasItem.MatchedProductId);

        // Commit second receipt -> Hummus shopping item gets IsPurchased = true AND IsImportedToInventory = true
        var commit2Resp = await client.PostAsJsonAsync($"/api/v1/households/{householdId}/shopping-list/receipt/commit",
            new ReceiptCommitRequest([
                new ReceiptCommitItemRequest(
                    RawReceiptText: aliasItem.RawReceiptText,
                    MatchedProductId: aliasItem.MatchedProductId,
                    ProductName: aliasItem.ProposedProduct.Name,
                    Brand: null,
                    Barcode: null,
                    CaloriesPer100g: null,
                    ProteinPer100g: null,
                    FatPer100g: null,
                    CarbsPer100g: null,
                    Quantity: 200m,
                    Unit: "g",
                    Location: "Fridge",
                    ExpiresAt: DateTime.UtcNow.AddDays(10),
                    MatchedShoppingListItemId: hummusShoppingId)
            ]));
        Assert.Equal(HttpStatusCode.OK, commit2Resp.StatusCode);
        var commit2Result = await commit2Resp.Content.ReadFromJsonAsync<ReceiptCommitResponse>(JsonOptions);
        Assert.Equal(1, commit2Result!.ReusedProductsCount);
        Assert.Equal(0, commit2Result.CreatedProductsCount);
        Assert.Equal(1, commit2Result.CrossedOutShoppingItemsCount);

        // Verify shopping list shows IsPurchased = true & IsImportedToInventory = true
        var listResp = await client.GetAsync($"/api/v1/households/{householdId}/shopping-list");
        Assert.Equal(HttpStatusCode.OK, listResp.StatusCode);
        using var listDoc = JsonDocument.Parse(await listResp.Content.ReadAsStringAsync());
        var hummusItemJson = listDoc.RootElement.GetProperty("items")
            .EnumerateArray()
            .Single(e => e.GetProperty("id").GetGuid() == hummusShoppingId);
        Assert.True(hummusItemJson.GetProperty("isPurchased").GetBoolean());
        Assert.True(hummusItemJson.GetProperty("isImportedToInventory").GetBoolean());

        // Verify calling transfer-to-inventory does NOT double-transfer already-imported Hummus
        var transferResp = await client.PostAsJsonAsync($"/api/v1/households/{householdId}/shopping-list/transfer-to-inventory", new { });
        Assert.Equal(HttpStatusCode.OK, transferResp.StatusCode);
        using var transferDoc = JsonDocument.Parse(await transferResp.Content.ReadAsStringAsync());
        var transferredNames = transferDoc.RootElement.GetProperty("transferredItems")
            .EnumerateArray()
            .Select(e => e.GetProperty("productName").GetString())
            .ToList();
        Assert.DoesNotContain("Хумус класичний", transferredNames);
    }

    [Fact]
    public async Task ReceiptAnalyze_ForbiddenForNonHouseholdMember()
    {
        await using var factory = new GeminiTestFactory();
        var strangerClient = factory.CreateUserClient(DatabaseSeeder.StrangerUserId);

        using var form = CreateImageForm("images");
        var resp = await strangerClient.PostAsync(
            $"/api/v1/households/{DatabaseSeeder.MainHouseholdId}/shopping-list/receipt/analyze",
            form);

        Assert.Equal(HttpStatusCode.Forbidden, resp.StatusCode);
    }
}
