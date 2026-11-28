using System.Net;
using System.Net.Http.Json;
using Ediens.Api.Features.Common;
using Ediens.Api.Features.Inventory;
using Ediens.Api.Features.Recipes;
using Xunit;

namespace Ediens.Tests;

public class PlannedRecipesAndCrudTests : IClassFixture<EdiensTestApplication>
{
    private readonly EdiensTestApplication _app;

    public PlannedRecipesAndCrudTests(EdiensTestApplication app)
    {
        _app = app;
    }

    [Fact]
    public async Task RecipeCrud_CreateListUpdateDelete_WorksEndToEnd()
    {
        var client = _app.CreateUserClient(DatabaseSeeder.OlegUserId);

        // 1. Create
        var createRequest = new CreateOrUpdateRecipeRequest(
            HouseholdId: DatabaseSeeder.MainHouseholdId,
            Title: "Вівсянка з ягодами",
            Description: "Швидкий сніданок",
            Instructions: "Залити окропом та додати ягоди",
            PrepTimeMinutes: 10,
            Calories: null,
            Protein: null,
            Fat: null,
            Carbs: null,
            Ingredients: new List<RecipeIngredientRequest>
            {
                new(null, "Вівсяні пластівці", 80m, "g"),
                new(null, "Чорниця", 50m, "g")
            });

        var createResponse = await client.PostAsJsonAsync("/api/v1/recipes", createRequest);
        Assert.Equal(HttpStatusCode.Created, createResponse.StatusCode);

        var created = await createResponse.Content.ReadFromJsonAsync<RecipeSummaryDto>();
        Assert.NotNull(created);
        Assert.Equal("Вівсянка з ягодами", created.Title);
        Assert.Equal(10, created.PrepTimeMinutes);
        Assert.Equal(2, created.Ingredients.Count);
        Assert.True(created.Calories > 0);

        // 2. List
        var listResponse = await client.GetAsync($"/api/v1/recipes?householdId={DatabaseSeeder.MainHouseholdId}");
        Assert.Equal(HttpStatusCode.OK, listResponse.StatusCode);

        var list = await listResponse.Content.ReadFromJsonAsync<List<RecipeSummaryDto>>();
        Assert.NotNull(list);
        Assert.Contains(list, r => r.Id == created.Id);

        // 3. Update
        var updateRequest = new CreateOrUpdateRecipeRequest(
            HouseholdId: DatabaseSeeder.MainHouseholdId,
            Title: "Вівсянка з медом",
            Description: "Оновлений сніданок",
            Instructions: "Варити 5 хвилин",
            PrepTimeMinutes: 15,
            Calories: 410m,
            Protein: 12m,
            Fat: 8m,
            Carbs: 70m,
            Ingredients: new List<RecipeIngredientRequest>
            {
                new(null, "Вівсяні пластівці", 100m, "g")
            });

        var updateResponse = await client.PutAsJsonAsync($"/api/v1/recipes/{created.Id}", updateRequest);
        Assert.Equal(HttpStatusCode.OK, updateResponse.StatusCode);

        var updated = await updateResponse.Content.ReadFromJsonAsync<RecipeSummaryDto>();
        Assert.NotNull(updated);
        Assert.Equal("Вівсянка з медом", updated.Title);
        Assert.Equal(15, updated.PrepTimeMinutes);
        Assert.Equal(410m, updated.Calories);
        Assert.Single(updated.Ingredients);

        // 4. Delete
        var deleteResponse = await client.DeleteAsync($"/api/v1/recipes/{created.Id}?householdId={DatabaseSeeder.MainHouseholdId}");
        Assert.Equal(HttpStatusCode.NoContent, deleteResponse.StatusCode);

        var listAfterDelete = await client.GetFromJsonAsync<List<RecipeSummaryDto>>(
            $"/api/v1/recipes?householdId={DatabaseSeeder.MainHouseholdId}");
        Assert.NotNull(listAfterDelete);
        Assert.DoesNotContain(listAfterDelete, r => r.Id == created.Id);
    }

    [Fact]
    public async Task RecipeCreate_InvalidInput_Returns400ValidationProblem()
    {
        var client = _app.CreateUserClient(DatabaseSeeder.OlegUserId);

        var invalidRequest = new CreateOrUpdateRecipeRequest(
            HouseholdId: DatabaseSeeder.MainHouseholdId,
            Title: "   ",
            Description: null,
            Instructions: null,
            PrepTimeMinutes: 0,
            Calories: null,
            Protein: null,
            Fat: null,
            Carbs: null,
            Ingredients: new List<RecipeIngredientRequest>());

        var response = await client.PostAsJsonAsync("/api/v1/recipes", invalidRequest);
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task PlannedRecipes_AddStackUpdateDelete_WorksEndToEnd()
    {
        var client = _app.CreateUserClient(DatabaseSeeder.OlegUserId);
        var baseUrl = $"/api/v1/households/{DatabaseSeeder.MainHouseholdId}/planned-recipes";

        // 1. Add planned recipe (2 servings)
        var addResp1 = await client.PostAsJsonAsync(baseUrl, new CreatePlannedRecipeRequest(
            RecipeId: DatabaseSeeder.ChickenDinnerRecipeId,
            Servings: 2,
            PlannedDate: DateTime.UtcNow.AddDays(1),
            Notes: "На вечерю"));

        Assert.Equal(HttpStatusCode.Created, addResp1.StatusCode);
        var planned1 = await addResp1.Content.ReadFromJsonAsync<PlannedRecipeDto>();
        Assert.NotNull(planned1);
        Assert.Equal(2, planned1.Servings);
        Assert.Equal("На вечерю", planned1.Notes);
        Assert.NotEmpty(planned1.Ingredients);

        // 2. Add same recipe again -> stacks servings (2 + 3 = 5) and returns 200 OK
        var addResp2 = await client.PostAsJsonAsync(baseUrl, new CreatePlannedRecipeRequest(
            RecipeId: DatabaseSeeder.ChickenDinnerRecipeId,
            Servings: 3));

        Assert.Equal(HttpStatusCode.OK, addResp2.StatusCode);
        var stacked = await addResp2.Content.ReadFromJsonAsync<PlannedRecipeDto>();
        Assert.NotNull(stacked);
        Assert.Equal(planned1.Id, stacked.Id);
        Assert.Equal(5, stacked.Servings);

        // 3. List planned recipes
        var listResp = await client.GetAsync(baseUrl);
        Assert.Equal(HttpStatusCode.OK, listResp.StatusCode);
        var list = await listResp.Content.ReadFromJsonAsync<List<PlannedRecipeDto>>();
        Assert.NotNull(list);
        Assert.Contains(list, p => p.Id == planned1.Id && p.Servings == 5);

        // 4. Patch planned recipe
        var patchResp = await client.PatchAsJsonAsync($"{baseUrl}/{planned1.Id}", new UpdatePlannedRecipeRequest(
            Servings: 4,
            Notes: "Оновлена примітка"));

        Assert.Equal(HttpStatusCode.OK, patchResp.StatusCode);
        var patched = await patchResp.Content.ReadFromJsonAsync<PlannedRecipeDto>();
        Assert.NotNull(patched);
        Assert.Equal(4, patched.Servings);
        Assert.Equal("Оновлена примітка", patched.Notes);

        // 5. Delete planned recipe
        var delResp = await client.DeleteAsync($"{baseUrl}/{planned1.Id}");
        Assert.Equal(HttpStatusCode.NoContent, delResp.StatusCode);

        var listAfter = await client.GetFromJsonAsync<List<PlannedRecipeDto>>(baseUrl);
        Assert.NotNull(listAfter);
        Assert.DoesNotContain(listAfter, p => p.Id == planned1.Id);
    }

    [Fact]
    public async Task GetRecipeRecommendations_ExpiringOnlyFilter_ReturnsOnlyRecipesWithExpiringIngredients()
    {
        var client = _app.CreateUserClient(DatabaseSeeder.OlegUserId);

        // Додаємо шпинат, термін якого збігає через 24 години (< 72 годин)
        await client.PostAsJsonAsync("/api/v1/inventory/items", new CreateInventoryItemRequest(
            HouseholdId: DatabaseSeeder.MainHouseholdId,
            ProductId: DatabaseSeeder.SpinachProductId,
            ProductName: "Шпинат свіжий 'Верес'",
            Location: "Fridge",
            Quantity: 100m,
            Unit: "g",
            ExpiresAt: DateTime.UtcNow.AddHours(24)));

        var response = await client.GetAsync(
            $"/api/v1/recipes/recommendations?householdId={DatabaseSeeder.MainHouseholdId}&expiringOnly=true");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var result = await response.Content.ReadFromJsonAsync<RecipeRecommendationListResponse>();
        Assert.NotNull(result);
        Assert.NotEmpty(result.Recommendations);
        Assert.All(result.Recommendations, r => Assert.True(r.ExpiringIngredientsCount > 0));
    }
}
