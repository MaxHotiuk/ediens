using System.Net;
using System.Net.Http.Json;
using Ediens.Api.Features.Common;
using Ediens.Api.Features.Inventory;
using Ediens.Api.Features.Recipes;
using Ediens.Api.Features.ShoppingList;
using Xunit;

namespace Ediens.Tests;

public class AutoSyncAndPlannedClearTests : IClassFixture<EdiensTestApplication>
{
    private readonly EdiensTestApplication _app;

    public AutoSyncAndPlannedClearTests(EdiensTestApplication app)
    {
        _app = app;
    }

    [Fact]
    public async Task PostAndPatchPlannedRecipe_AutoSyncsMissingIngredientsToShoppingList()
    {
        var client = _app.CreateUserClient(DatabaseSeeder.OlegUserId);
        var uniqueIngredient = $"Кіноа-тест-{Guid.NewGuid():N}";

        // 1. Create a recipe with an ingredient not in inventory
        var createRecipeResp = await client.PostAsJsonAsync("/api/v1/recipes", new CreateOrUpdateRecipeRequest(
            HouseholdId: DatabaseSeeder.MainHouseholdId,
            Title: $"Салат з кіноа {Guid.NewGuid():N}",
            Instructions: "Змішати все",
            PrepTimeMinutes: 15,
            Ingredients: new List<RecipeIngredientRequest>
            {
                new(null, uniqueIngredient, 150m, "g")
            }));
        Assert.Equal(HttpStatusCode.Created, createRecipeResp.StatusCode);
        var recipe = await createRecipeResp.Content.ReadFromJsonAsync<RecipeSummaryDto>();
        Assert.NotNull(recipe);

        // 2. Plan 2 servings -> should auto-sync 300g into ShoppingListItems
        var plannedBaseUrl = $"/api/v1/households/{DatabaseSeeder.MainHouseholdId}/planned-recipes";
        var planResp = await client.PostAsJsonAsync(plannedBaseUrl, new CreatePlannedRecipeRequest(
            RecipeId: recipe.Id,
            Servings: 2));
        Assert.Equal(HttpStatusCode.Created, planResp.StatusCode);
        var planned = await planResp.Content.ReadFromJsonAsync<PlannedRecipeDto>();
        Assert.NotNull(planned);

        var shoppingListResp = await client.GetFromJsonAsync<ShoppingListSyncResponse>(
            $"/api/v1/households/{DatabaseSeeder.MainHouseholdId}/shopping-list");
        Assert.NotNull(shoppingListResp);
        var syncedItem = shoppingListResp.Items.FirstOrDefault(i => i.ProductName == uniqueIngredient && !i.IsPurchased);
        Assert.NotNull(syncedItem);
        Assert.Equal(300m, syncedItem.Quantity);
        Assert.Equal("g", syncedItem.Unit);

        // 3. Patch planned recipe to 3 servings -> should auto-sync 450g
        var patchResp = await client.PatchAsJsonAsync($"{plannedBaseUrl}/{planned.Id}", new UpdatePlannedRecipeRequest(
            Servings: 3));
        Assert.Equal(HttpStatusCode.OK, patchResp.StatusCode);

        var shoppingListAfterPatch = await client.GetFromJsonAsync<ShoppingListSyncResponse>(
            $"/api/v1/households/{DatabaseSeeder.MainHouseholdId}/shopping-list");
        Assert.NotNull(shoppingListAfterPatch);
        var updatedItem = shoppingListAfterPatch.Items.FirstOrDefault(i => i.ProductName == uniqueIngredient && !i.IsPurchased);
        Assert.NotNull(updatedItem);
        Assert.Equal(450m, updatedItem.Quantity);

        // Cleanup
        await client.DeleteAsync($"{plannedBaseUrl}/{planned.Id}");
    }

    [Fact]
    public async Task DeleteAllPlannedRecipes_ClearsPlannedWithoutTouchingInventory()
    {
        var client = _app.CreateUserClient(DatabaseSeeder.OlegUserId);
        var uniqueIngredient = $"Авокадо-тест-{Guid.NewGuid():N}";

        // Add inventory item
        var invResp = await client.PostAsJsonAsync("/api/v1/inventory/items", new CreateInventoryItemRequest(
            HouseholdId: DatabaseSeeder.MainHouseholdId,
            ProductId: null,
            ProductName: uniqueIngredient,
            Location: "Fridge",
            Quantity: 500m,
            Unit: "g",
            ExpiresAt: DateTime.UtcNow.AddDays(5)));
        Assert.Equal(HttpStatusCode.Created, invResp.StatusCode);
        var createdInv = await invResp.Content.ReadFromJsonAsync<InventoryItemResponse>();
        Assert.NotNull(createdInv);

        // Create recipe and plan it
        var recipeResp = await client.PostAsJsonAsync("/api/v1/recipes", new CreateOrUpdateRecipeRequest(
            HouseholdId: DatabaseSeeder.MainHouseholdId,
            Title: $"Тост з авокадо {Guid.NewGuid():N}",
            PrepTimeMinutes: 5,
            Ingredients: new List<RecipeIngredientRequest>
            {
                new(createdInv.ProductId, uniqueIngredient, 100m, "g")
            }));
        Assert.Equal(HttpStatusCode.Created, recipeResp.StatusCode);
        var recipe = await recipeResp.Content.ReadFromJsonAsync<RecipeSummaryDto>();
        Assert.NotNull(recipe);

        var plannedBaseUrl = $"/api/v1/households/{DatabaseSeeder.MainHouseholdId}/planned-recipes";
        var planResp = await client.PostAsJsonAsync(plannedBaseUrl, new CreatePlannedRecipeRequest(
            RecipeId: recipe.Id,
            Servings: 2));
        Assert.Equal(HttpStatusCode.Created, planResp.StatusCode);

        // Clear all planned recipes
        var clearResp = await client.DeleteAsync(plannedBaseUrl);
        Assert.Equal(HttpStatusCode.NoContent, clearResp.StatusCode);

        var plannedList = await client.GetFromJsonAsync<List<PlannedRecipeDto>>(plannedBaseUrl);
        Assert.NotNull(plannedList);
        Assert.Empty(plannedList);

        // Verify inventory item is completely untouched (still 500g)
        var invList = await client.GetFromJsonAsync<InventoryItemListResponse>(
            $"/api/v1/inventory/items?householdId={DatabaseSeeder.MainHouseholdId}");
        Assert.NotNull(invList);
        var invItem = invList.Items.FirstOrDefault(i => i.Id == createdInv.Id);
        Assert.NotNull(invItem);
        Assert.Equal(500m, invItem.Quantity);
    }

    [Fact]
    public async Task ConsumePlannedRecipe_DeductsFefoInventoryAndDecrementsOrRemovesPlanned()
    {
        var client = _app.CreateUserClient(DatabaseSeeder.OlegUserId);
        var uniqueIngredient = $"Лосось-тест-{Guid.NewGuid():N}";

        // Add two batches: older expires in 1 day (120g), newer expires in 5 days (200g)
        var olderBatchResp = await client.PostAsJsonAsync("/api/v1/inventory/items", new CreateInventoryItemRequest(
            HouseholdId: DatabaseSeeder.MainHouseholdId,
            ProductId: null,
            ProductName: uniqueIngredient,
            Location: "Fridge",
            Quantity: 120m,
            Unit: "g",
            ExpiresAt: DateTime.UtcNow.AddDays(1)));
        Assert.Equal(HttpStatusCode.Created, olderBatchResp.StatusCode);
        var olderBatch = await olderBatchResp.Content.ReadFromJsonAsync<InventoryItemResponse>();
        Assert.NotNull(olderBatch);

        var newerBatchResp = await client.PostAsJsonAsync("/api/v1/inventory/items", new CreateInventoryItemRequest(
            HouseholdId: DatabaseSeeder.MainHouseholdId,
            ProductId: olderBatch.ProductId,
            ProductName: uniqueIngredient,
            Location: "Fridge",
            Quantity: 200m,
            Unit: "g",
            ExpiresAt: DateTime.UtcNow.AddDays(5)));
        Assert.Equal(HttpStatusCode.Created, newerBatchResp.StatusCode);
        var newerBatch = await newerBatchResp.Content.ReadFromJsonAsync<InventoryItemResponse>();
        Assert.NotNull(newerBatch);

        // Create recipe requiring 100g per serving
        var recipeResp = await client.PostAsJsonAsync("/api/v1/recipes", new CreateOrUpdateRecipeRequest(
            HouseholdId: DatabaseSeeder.MainHouseholdId,
            Title: $"Стейк лосося {Guid.NewGuid():N}",
            PrepTimeMinutes: 20,
            Ingredients: new List<RecipeIngredientRequest>
            {
                new(olderBatch.ProductId, uniqueIngredient, 100m, "g")
            }));
        Assert.Equal(HttpStatusCode.Created, recipeResp.StatusCode);
        var recipe = await recipeResp.Content.ReadFromJsonAsync<RecipeSummaryDto>();
        Assert.NotNull(recipe);

        // Verify GET /api/v1/recipes/{id}?householdId=... returns availability & expiring count
        var detailResp = await client.GetAsync($"/api/v1/recipes/{recipe.Id}?householdId={DatabaseSeeder.MainHouseholdId}");
        Assert.Equal(HttpStatusCode.OK, detailResp.StatusCode);
        var detail = await detailResp.Content.ReadFromJsonAsync<RecipeSummaryDto>();
        Assert.NotNull(detail);
        Assert.Equal(1, detail.ExpiringIngredientsCount);
        Assert.Single(detail.Ingredients);
        Assert.True(detail.Ingredients[0].IsAvailable);
        Assert.Equal(320m, detail.Ingredients[0].AvailableQuantity);

        // Plan 3 servings
        var plannedBaseUrl = $"/api/v1/households/{DatabaseSeeder.MainHouseholdId}/planned-recipes";
        var planResp = await client.PostAsJsonAsync(plannedBaseUrl, new CreatePlannedRecipeRequest(
            RecipeId: recipe.Id,
            Servings: 3));
        Assert.Equal(HttpStatusCode.Created, planResp.StatusCode);
        var planned = await planResp.Content.ReadFromJsonAsync<PlannedRecipeDto>();
        Assert.NotNull(planned);

        // 1. Consume 1 serving (100g from older batch -> 20g left in older, 200g in newer, 2 planned servings left)
        var consume1Resp = await client.PostAsJsonAsync($"{plannedBaseUrl}/{planned.Id}/consume",
            new ConsumePlannedRecipeRequest(Servings: 1, MealType: "Lunch"));
        Assert.Equal(HttpStatusCode.OK, consume1Resp.StatusCode);
        var consume1 = await consume1Resp.Content.ReadFromJsonAsync<ConsumePlannedRecipeResponse>();
        Assert.NotNull(consume1);
        Assert.Equal(recipe.Id, consume1.RecipeId);
        Assert.Equal(1, consume1.ServingsConsumed);
        Assert.Equal(2, consume1.RemainingPlannedServings);
        Assert.Equal("Lunch", consume1.MealType);

        var invAfter1 = await client.GetFromJsonAsync<InventoryItemListResponse>(
            $"/api/v1/inventory/items?householdId={DatabaseSeeder.MainHouseholdId}");
        Assert.NotNull(invAfter1);
        Assert.Equal(20m, invAfter1.Items.First(i => i.Id == olderBatch.Id).Quantity);
        Assert.Equal(200m, invAfter1.Items.First(i => i.Id == newerBatch.Id).Quantity);

        // 2. Consume remaining 2 servings (200g: 20g from older -> 0, 180g from newer -> 20g; planned recipe removed)
        var consume2Resp = await client.PostAsJsonAsync($"{plannedBaseUrl}/{planned.Id}/consume",
            new ConsumePlannedRecipeRequest());
        Assert.Equal(HttpStatusCode.OK, consume2Resp.StatusCode);
        var consume2 = await consume2Resp.Content.ReadFromJsonAsync<ConsumePlannedRecipeResponse>();
        Assert.NotNull(consume2);
        Assert.Equal(2, consume2.ServingsConsumed);
        Assert.Equal(0, consume2.RemainingPlannedServings);
        Assert.Equal("Dinner", consume2.MealType);

        var invAfter2 = await client.GetFromJsonAsync<InventoryItemListResponse>(
            $"/api/v1/inventory/items?householdId={DatabaseSeeder.MainHouseholdId}");
        Assert.NotNull(invAfter2);
        Assert.DoesNotContain(invAfter2.Items, i => i.Id == olderBatch.Id && i.Quantity > 0);
        Assert.Equal(20m, invAfter2.Items.First(i => i.Id == newerBatch.Id).Quantity);

        var plannedAfter2 = await client.GetFromJsonAsync<List<PlannedRecipeDto>>(plannedBaseUrl);
        Assert.NotNull(plannedAfter2);
        Assert.DoesNotContain(plannedAfter2, p => p.Id == planned.Id);
    }
}
