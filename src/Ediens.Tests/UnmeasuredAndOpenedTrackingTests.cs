using System.Net;
using System.Net.Http.Json;
using Ediens.Api.Features.Common;
using Ediens.Api.Features.Inventory;
using Ediens.Api.Features.Products;
using Ediens.Api.Features.Recipes;
using Ediens.Api.Features.ShoppingList;
using Xunit;

namespace Ediens.Tests;

public class UnmeasuredAndOpenedTrackingTests : IClassFixture<EdiensTestApplication>
{
    private readonly EdiensTestApplication _app;

    public UnmeasuredAndOpenedTrackingTests(EdiensTestApplication app)
    {
        _app = app;
    }

    [Fact]
    public async Task UnmeasuredIngredient_AutoOpensUnopenedWithoutDeduction_AndLeavesAlreadyOpenedUntouched()
    {
        var client = _app.CreateUserClient(DatabaseSeeder.OlegUserId);
        var householdId = DatabaseSeeder.MainHouseholdId;
        var uniqueSalt = $"Сіль_тест_{Guid.NewGuid():N}";

        // 1. Add unopened inventory batch for unmeasured ingredient
        var invResp = await client.PostAsJsonAsync("/api/v1/inventory/items", new CreateInventoryItemRequest(
            HouseholdId: householdId,
            ProductId: null,
            ProductName: uniqueSalt,
            Location: "Pantry",
            Quantity: 500m,
            Unit: "g",
            ExpiresAt: DateTime.UtcNow.AddDays(60)));
        Assert.Equal(HttpStatusCode.Created, invResp.StatusCode);
        var invItem = await invResp.Content.ReadFromJsonAsync<InventoryItemResponse>();
        Assert.NotNull(invItem);
        Assert.Null(invItem.OpenedAt);
        Assert.False(invItem.IsQuantityApproximate);

        // 2. Create recipe with unmeasured ingredient (null quantity -> 0 macros)
        var recipeResp = await client.PostAsJsonAsync("/api/v1/recipes", new CreateOrUpdateRecipeRequest(
            HouseholdId: householdId,
            Title: $"Unmeasured Recipe {Guid.NewGuid():N}",
            Instructions: "Add salt to taste",
            PrepTimeMinutes: 5,
            Ingredients: new List<RecipeIngredientRequest>
            {
                new(invItem.ProductId, uniqueSalt, null, "g", IsUnmeasured: true)
            }));
        Assert.Equal(HttpStatusCode.Created, recipeResp.StatusCode);
        var recipe = await recipeResp.Content.ReadFromJsonAsync<RecipeSummaryDto>();
        Assert.NotNull(recipe);
        Assert.Equal(0m, recipe.Calories);

        // 3. Cook #1: unopened batch -> auto-opened + IsQuantityApproximate=true, quantity unchanged (500g)
        var cook1 = await client.PostAsJsonAsync($"/api/v1/recipes/{recipe.Id}/cook", new CookRecipeRequest(householdId, 1, "Lunch"));
        Assert.Equal(HttpStatusCode.OK, cook1.StatusCode);

        var afterCook1 = await client.GetFromJsonAsync<InventoryItemResponse>($"/api/v1/inventory/items/{invItem.Id}");
        Assert.NotNull(afterCook1);
        Assert.NotNull(afterCook1.OpenedAt);
        Assert.True(afterCook1.IsQuantityApproximate);
        Assert.Equal(500m, afterCook1.Quantity);
        var firstOpenedAt = afterCook1.OpenedAt!.Value;

        // 4. Cook #2: already-opened batch -> untouched (OpenedAt & Quantity unchanged)
        await Task.Delay(20);
        var cook2 = await client.PostAsJsonAsync($"/api/v1/recipes/{recipe.Id}/cook", new CookRecipeRequest(householdId, 1, "Dinner"));
        Assert.Equal(HttpStatusCode.OK, cook2.StatusCode);

        var afterCook2 = await client.GetFromJsonAsync<InventoryItemResponse>($"/api/v1/inventory/items/{invItem.Id}");
        Assert.NotNull(afterCook2);
        Assert.Equal(firstOpenedAt, afterCook2.OpenedAt);
        Assert.Equal(500m, afterCook2.Quantity);
    }

    [Fact]
    public async Task ExactRecipe_WhenBatchMarkedOpenedWithoutQuantity_ReturnsAvailableUncertainAndZeroMissing()
    {
        var client = _app.CreateUserClient(DatabaseSeeder.OlegUserId);
        var householdId = DatabaseSeeder.MainHouseholdId;
        var uniqueOats = $"Вівсянка_тест_{Guid.NewGuid():N}";

        var invResp = await client.PostAsJsonAsync("/api/v1/inventory/items", new CreateInventoryItemRequest(
            HouseholdId: householdId,
            ProductId: null,
            ProductName: uniqueOats,
            Location: "Pantry",
            Quantity: 300m,
            Unit: "g",
            ExpiresAt: DateTime.UtcNow.AddDays(30)));
        Assert.Equal(HttpStatusCode.Created, invResp.StatusCode);
        var invItem = await invResp.Content.ReadFromJsonAsync<InventoryItemResponse>();
        Assert.NotNull(invItem);

        // Mark opened without specifying quantity -> IsQuantityApproximate = true
        var patchReq = new HttpRequestMessage(HttpMethod.Patch, $"/api/v1/inventory/items/{invItem.Id}")
        {
            Content = JsonContent.Create(new UpdateInventoryItemRequest(MarkOpened: true))
        };
        patchReq.Headers.TryAddWithoutValidation("If-Match", invItem.Etag);
        var patchResp = await client.SendAsync(patchReq);
        Assert.Equal(HttpStatusCode.OK, patchResp.StatusCode);
        var patched = await patchResp.Content.ReadFromJsonAsync<InventoryItemResponse>();
        Assert.NotNull(patched);
        Assert.NotNull(patched.OpenedAt);
        Assert.True(patched.IsQuantityApproximate);

        // Create exact recipe needing 100g
        var recipeTitle = $"Uncertain Exact {Guid.NewGuid():N}";
        var recipeResp = await client.PostAsJsonAsync("/api/v1/recipes", new CreateOrUpdateRecipeRequest(
            HouseholdId: householdId,
            Title: recipeTitle,
            Instructions: "Cook oats",
            PrepTimeMinutes: 10,
            Ingredients: new List<RecipeIngredientRequest>
            {
                new(invItem.ProductId, uniqueOats, 100m, "g", IsUnmeasured: false)
            }));
        Assert.Equal(HttpStatusCode.Created, recipeResp.StatusCode);
        var recipe = await recipeResp.Content.ReadFromJsonAsync<RecipeSummaryDto>();
        Assert.NotNull(recipe);

        // Check recommendations -> AvailabilityStatus == "AvailableUncertain", IsAvailable == true, MissingIngredientsCount == 0
        var recs = await client.GetFromJsonAsync<RecipeRecommendationListResponse>(
            $"/api/v1/recipes/recommendations?householdId={householdId}&limit=50");
        Assert.NotNull(recs);
        var rec = recs.Recommendations.FirstOrDefault(r => r.RecipeId == recipe.Id);
        Assert.NotNull(rec);
        Assert.Equal(0, rec.MissingIngredientsCount);
        Assert.True(rec.CanCookImmediately);
        Assert.Single(rec.Ingredients);
        Assert.Equal("AvailableUncertain", rec.Ingredients[0].AvailabilityStatus);
        Assert.True(rec.Ingredients[0].IsAvailable);
    }

    [Fact]
    public async Task PlannedSync_IgnoresAvailableUncertainItems_AndAddsMissingUnmeasuredAs1Pcs()
    {
        var client = _app.CreateUserClient(DatabaseSeeder.OlegUserId);
        var householdId = DatabaseSeeder.MainHouseholdId;
        var uncertainProd = $"Сметана_тест_{Guid.NewGuid():N}";
        var missingUnmeasuredProd = $"Перець_тест_{Guid.NewGuid():N}";

        // Add inventory for uncertainProd and markOpened=true (IsQuantityApproximate=true)
        var invResp = await client.PostAsJsonAsync("/api/v1/inventory/items", new CreateInventoryItemRequest(
            HouseholdId: householdId,
            ProductId: null,
            ProductName: uncertainProd,
            Location: "Fridge",
            Quantity: 200m,
            Unit: "g",
            ExpiresAt: DateTime.UtcNow.AddDays(10)));
        Assert.Equal(HttpStatusCode.Created, invResp.StatusCode);
        var invItem = await invResp.Content.ReadFromJsonAsync<InventoryItemResponse>();
        Assert.NotNull(invItem);

        var patchReq = new HttpRequestMessage(HttpMethod.Patch, $"/api/v1/inventory/items/{invItem.Id}")
        {
            Content = JsonContent.Create(new UpdateInventoryItemRequest(MarkOpened: true))
        };
        patchReq.Headers.TryAddWithoutValidation("If-Match", invItem.Etag);
        var patchResp = await client.SendAsync(patchReq);
        Assert.Equal(HttpStatusCode.OK, patchResp.StatusCode);

        // Create recipe with 1 uncertain exact ingredient + 1 missing unmeasured ingredient
        var recipeResp = await client.PostAsJsonAsync("/api/v1/recipes", new CreateOrUpdateRecipeRequest(
            HouseholdId: householdId,
            Title: $"Planned Sync Test {Guid.NewGuid():N}",
            Instructions: "Mix",
            PrepTimeMinutes: 5,
            Ingredients: new List<RecipeIngredientRequest>
            {
                new(invItem.ProductId, uncertainProd, 100m, "g", IsUnmeasured: false),
                new(null, missingUnmeasuredProd, null, "g", IsUnmeasured: true)
            }));
        Assert.Equal(HttpStatusCode.Created, recipeResp.StatusCode);
        var recipe = await recipeResp.Content.ReadFromJsonAsync<RecipeSummaryDto>();
        Assert.NotNull(recipe);

        // Plan the recipe (auto-syncs shopping list)
        var planResp = await client.PostAsJsonAsync($"/api/v1/households/{householdId}/planned-recipes",
            new CreatePlannedRecipeRequest(recipe.Id, Servings: 1));
        Assert.Equal(HttpStatusCode.Created, planResp.StatusCode);

        var shoppingList = await client.GetFromJsonAsync<ShoppingListSyncResponse>($"/api/v1/households/{householdId}/shopping-list");
        Assert.NotNull(shoppingList);
        Assert.DoesNotContain(shoppingList.Items, i => i.ProductName.Equals(uncertainProd, StringComparison.OrdinalIgnoreCase));
        var addedPepper = shoppingList.Items.FirstOrDefault(i => i.ProductName.Equals(missingUnmeasuredProd, StringComparison.OrdinalIgnoreCase));
        Assert.NotNull(addedPepper);
        Assert.Equal(1m, addedPepper.Quantity);
        Assert.Equal("pcs", addedPepper.Unit);
    }

    [Fact]
    public async Task DeleteProduct_Returns204WhenUnused_And409WhenReferenced()
    {
        var client = _app.CreateUserClient(DatabaseSeeder.OlegUserId);
        var householdId = DatabaseSeeder.MainHouseholdId;

        // 1. Create unused product -> DELETE returns 204 NoContent
        var unusedResp = await client.PostAsJsonAsync("/api/v1/products", new CreateProductRequest(
            Name: $"UnusedProd_{Guid.NewGuid():N}",
            Barcode: null,
            Brand: null,
            CaloriesPer100g: 50m,
            ProteinPer100g: 2m,
            FatPer100g: 1m,
            CarbsPer100g: 8m));
        Assert.Equal(HttpStatusCode.Created, unusedResp.StatusCode);
        var unusedProduct = await unusedResp.Content.ReadFromJsonAsync<ProductDto>();
        Assert.NotNull(unusedProduct);

        var delUnusedResp = await client.DeleteAsync($"/api/v1/products/{unusedProduct.Id}");
        Assert.Equal(HttpStatusCode.NoContent, delUnusedResp.StatusCode);

        // 2. Create used product (referenced by inventory) -> DELETE returns 409 Conflict
        var usedResp = await client.PostAsJsonAsync("/api/v1/products", new CreateProductRequest(
            Name: $"UsedProd_{Guid.NewGuid():N}",
            Barcode: null,
            Brand: null,
            CaloriesPer100g: 100m,
            ProteinPer100g: 5m,
            FatPer100g: 2m,
            CarbsPer100g: 15m));
        Assert.Equal(HttpStatusCode.Created, usedResp.StatusCode);
        var usedProduct = await usedResp.Content.ReadFromJsonAsync<ProductDto>();
        Assert.NotNull(usedProduct);

        var invResp = await client.PostAsJsonAsync("/api/v1/inventory/items", new CreateInventoryItemRequest(
            HouseholdId: householdId,
            ProductId: usedProduct.Id,
            ProductName: usedProduct.Name,
            Location: "Pantry",
            Quantity: 100m,
            Unit: "g",
            ExpiresAt: DateTime.UtcNow.AddDays(30)));
        Assert.Equal(HttpStatusCode.Created, invResp.StatusCode);

        var delUsedResp = await client.DeleteAsync($"/api/v1/products/{usedProduct.Id}");
        Assert.Equal(HttpStatusCode.Conflict, delUsedResp.StatusCode);
    }

    [Fact]
    public async Task DeleteGlobalSeededRecipe_AllowsHouseholdMember()
    {
        var client = _app.CreateUserClient(DatabaseSeeder.OlegUserId);
        var householdId = DatabaseSeeder.MainHouseholdId;

        var recipes = await client.GetFromJsonAsync<List<RecipeSummaryDto>>($"/api/v1/recipes?householdId={householdId}");
        Assert.NotNull(recipes);
        var globalRecipe = recipes!.FirstOrDefault(r => r.HouseholdId == null);
        Assert.NotNull(globalRecipe);

        var deleteResp = await client.DeleteAsync($"/api/v1/recipes/{globalRecipe!.Id}?householdId={householdId}");
        Assert.Equal(HttpStatusCode.NoContent, deleteResp.StatusCode);

        var getResp = await client.GetAsync($"/api/v1/recipes/{globalRecipe.Id}?householdId={householdId}");
        Assert.Equal(HttpStatusCode.NotFound, getResp.StatusCode);
    }
}
