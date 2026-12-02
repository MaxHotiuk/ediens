using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Ediens.Api.Data;
using Ediens.Api.Features.Common;
using Ediens.Api.Features.Households;
using Ediens.Api.Features.Inventory;
using Ediens.Api.Features.Nutrition;
using Ediens.Api.Features.Recipes;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Ediens.Tests;

public class RefinementLifecycleTests : IClassFixture<EdiensTestApplication>
{
    private readonly EdiensTestApplication _app;

    public RefinementLifecycleTests(EdiensTestApplication app)
    {
        _app = app;
    }

    private async Task<(HttpClient OwnerClient, Guid OwnerId, Guid HouseholdId, string InviteCode)> CreateIsolatedHouseholdAsync()
    {
        var ownerClient = await _app.RegisterAndCreateClientAsync(
            $"owner-{Guid.NewGuid():N}@ediens.app",
            "EdiensTest2026!",
            "Тест Власник");
        var ownerId = EdiensTestApplication.GetUserIdFromClient(ownerClient);

        var createHouseholdResponse = await ownerClient.PostAsJsonAsync("/api/v1/households", new
        {
            name = $"Тест Дім {Guid.NewGuid():N}"[..24]
        });
        Assert.Equal(HttpStatusCode.Created, createHouseholdResponse.StatusCode);

        var household = await createHouseholdResponse.Content.ReadFromJsonAsync<HouseholdSummaryResponse>();
        Assert.NotNull(household);

        return (ownerClient, ownerId, household.Id, household.InviteCode);
    }

    private async Task<(HttpClient MemberClient, Guid MemberId)> JoinHouseholdAsMemberAsync(string inviteCode, string displayName)
    {
        var memberClient = await _app.RegisterAndCreateClientAsync(
            $"member-{Guid.NewGuid():N}@ediens.app",
            "EdiensTest2026!",
            displayName);
        var memberId = EdiensTestApplication.GetUserIdFromClient(memberClient);

        var joinResponse = await memberClient.PostAsJsonAsync("/api/v1/households/join", new
        {
            inviteCode
        });
        Assert.Equal(HttpStatusCode.OK, joinResponse.StatusCode);

        return (memberClient, memberId);
    }

    [Fact]
    public async Task RecipeAndOrOptional_MissingFirstOrdering_AndSelectiveShoppingListSync()
    {
        var (client, _, householdId, _) = await CreateIsolatedHouseholdAsync();

        // Поповнюємо інвентар лише частиною інгредієнтів:
        // - Шпинат (обов'язковий AND): 100г в наявності
        // - Гречана крупа (обов'язкова OR-група "side-grain"): 200г в наявності
        // - Куряче філе (обов'язковий AND): ВІДСУТНЄ -> Tier 0 (Missing Required)
        // - Рис (обов'язкова OR-група "side-grain"): ВІДСУТНІЙ
        // - Мед (опціональний standalone): ВІДСУТНІЙ -> Tier 2 (Missing Optional)
        await client.PostAsJsonAsync("/api/v1/inventory/items", new CreateInventoryItemRequest(
            HouseholdId: householdId,
            ProductId: DatabaseSeeder.SpinachProductId,
            ProductName: "Шпинат свіжий 'Верес'",
            Location: "Fridge",
            Quantity: 100m,
            Unit: "g",
            ExpiresAt: DateTime.UtcNow.AddDays(5)));

        await client.PostAsJsonAsync("/api/v1/inventory/items", new CreateInventoryItemRequest(
            HouseholdId: householdId,
            ProductId: DatabaseSeeder.BuckwheatProductId,
            ProductName: "Гречана крупа",
            Location: "Pantry",
            Quantity: 200m,
            Unit: "g",
            ExpiresAt: DateTime.UtcNow.AddDays(60)));

        var createRecipeResponse = await client.PostAsJsonAsync("/api/v1/recipes", new CreateOrUpdateRecipeRequest(
            HouseholdId: householdId,
            Title: "Боул з вибором гарніру",
            Instructions: "Приготувати курку та обраний гарнір",
            PrepTimeMinutes: 20,
            Ingredients: new List<RecipeIngredientRequest>
            {
                // Навмисно передаємо у зворотному порядку: спочатку optional, потім in-stock, потім missing
                new(DatabaseSeeder.HoneyProductId, "Мед натуральний", 15m, "g", IsOptional: true, OptionGroupKey: null, GroupLabel: null, SortOrder: 1),
                new(DatabaseSeeder.SpinachProductId, "Шпинат свіжий 'Верес'", 50m, "g", IsOptional: false, OptionGroupKey: null, GroupLabel: null, SortOrder: 2),
                new(DatabaseSeeder.RiceProductId, "Рис басматі", 80m, "g", IsOptional: false, OptionGroupKey: "side-grain", GroupLabel: "Гарнір на вибір", SortOrder: 1),
                new(DatabaseSeeder.BuckwheatProductId, "Гречана крупа", 80m, "g", IsOptional: false, OptionGroupKey: "side-grain", GroupLabel: "Гарнір на вибір", SortOrder: 2),
                new(DatabaseSeeder.ChickenProductId, "Куряче філе охолоджене", 200m, "g", IsOptional: false, OptionGroupKey: null, GroupLabel: null, SortOrder: 3)
            }));

        Assert.Equal(HttpStatusCode.Created, createRecipeResponse.StatusCode);
        var createdRecipe = await createRecipeResponse.Content.ReadFromJsonAsync<RecipeSummaryDto>();
        Assert.NotNull(createdRecipe);

        // Перевіряємо missing-first сортування через GET /api/v1/recipes/{id}?householdId=...
        var getRecipeResponse = await client.GetAsync($"/api/v1/recipes/{createdRecipe.Id}?householdId={householdId}");
        Assert.Equal(HttpStatusCode.OK, getRecipeResponse.StatusCode);

        var recipe = await getRecipeResponse.Content.ReadFromJsonAsync<RecipeSummaryDto>();
        Assert.NotNull(recipe);
        Assert.Equal(5, recipe.Ingredients.Count);

        // Tier 0 (Required Missing): Куряче філе має бути першим!
        Assert.Equal(DatabaseSeeder.ChickenProductId, recipe.Ingredients[0].ProductId);
        Assert.False(recipe.Ingredients[0].IsAvailable);

        // Tier 2 (Optional Missing): Мед має бути останнім!
        Assert.Equal(DatabaseSeeder.HoneyProductId, recipe.Ingredients[4].ProductId);
        Assert.True(recipe.Ingredients[4].IsOptional);

        // Всередині OR-групи "side-grain": в наявності (Гречана крупа) має йти перед відсутнім (Рис басматі)
        var orGroup = recipe.Ingredients.Where(i => i.OptionGroupKey == "side-grain").ToList();
        Assert.Equal(2, orGroup.Count);
        Assert.Equal(DatabaseSeeder.BuckwheatProductId, orGroup[0].ProductId);
        Assert.True(orGroup[0].IsAvailable);
        Assert.Equal(DatabaseSeeder.RiceProductId, orGroup[1].ProductId);
        Assert.False(orGroup[1].IsAvailable);

        // Дістаємо RecipeIngredient.Id з БД для формування ChosenIngredientSelection
        Guid riceIngredientId;
        using (var scope = _app.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<EdiensDbContext>();
            riceIngredientId = await db.RecipeIngredients
                .Where(ri => ri.RecipeId == createdRecipe.Id && ri.ProductId == DatabaseSeeder.RiceProductId)
                .Select(ri => ri.Id)
                .SingleAsync();
        }

        // Плануємо рецепт, явно обираючи Рис з OR-групи та НЕ обираючи опціональний Мед
        var planResponse = await client.PostAsJsonAsync($"/api/v1/households/{householdId}/planned-recipes", new CreatePlannedRecipeRequest(
            RecipeId: createdRecipe.Id,
            Servings: 1,
            ChosenIngredients: new List<ChosenIngredientSelection>
            {
                new(riceIngredientId, DatabaseSeeder.RiceProductId, "Рис басматі", 80m, "g", "side-grain", false)
            }));
        Assert.Equal(HttpStatusCode.Created, planResponse.StatusCode);

        // Перевіряємо список покупок:
        // Мають бути: Куряче філе (200г) та обраний Рис басматі (80г).
        // НЕ мають бути: Гречана крупа (не обрана з OR-групи) та Мед (опціональний, не обраний).
        var shoppingListResponse = await client.GetAsync($"/api/v1/households/{householdId}/shopping-list");
        Assert.Equal(HttpStatusCode.OK, shoppingListResponse.StatusCode);

        using var slDoc = JsonDocument.Parse(await shoppingListResponse.Content.ReadAsStringAsync());
        var items = slDoc.RootElement.GetProperty("items").EnumerateArray().ToList();

        Assert.Contains(items, i => i.GetProperty("productName").GetString()!.Contains("Куряче філе", StringComparison.OrdinalIgnoreCase));
        Assert.Contains(items, i => i.GetProperty("productName").GetString()!.Contains("Рис басматі", StringComparison.OrdinalIgnoreCase));
        Assert.DoesNotContain(items, i => i.GetProperty("productName").GetString()!.Contains("Гречана крупа", StringComparison.OrdinalIgnoreCase));
        Assert.DoesNotContain(items, i => i.GetProperty("productName").GetString()!.Contains("Мед", StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public async Task PreparedDish_And_MultiMemberEatSplit_UpdatesRemainingAndIsolatesHistory()
    {
        var (olegClient, olegId, householdId, inviteCode) = await CreateIsolatedHouseholdAsync();
        var (annaClient, annaId) = await JoinHouseholdAsMemberAsync(inviteCode, "Анна");

        // Поповнюємо інвентар для ChickenDinnerRecipeId (потрібно на 1 порцію: 200г філе, 50г шпинату, 80г гречки)
        // Готуватимемо 3 порції: 600г філе, 150г шпинату, 240г гречки.
        // Розділимо філе на 2 партії для перевірки FEFO: 250г (2 дні) + 500г (6 днів) -> перша партія спишеться повністю, з другої 350г.
        await olegClient.PostAsJsonAsync("/api/v1/inventory/items", new CreateInventoryItemRequest(
            HouseholdId: householdId,
            ProductId: DatabaseSeeder.ChickenProductId,
            ProductName: "Куряче філе охолоджене",
            Location: "Fridge",
            Quantity: 250m,
            Unit: "g",
            ExpiresAt: DateTime.UtcNow.AddDays(2)));

        await olegClient.PostAsJsonAsync("/api/v1/inventory/items", new CreateInventoryItemRequest(
            HouseholdId: householdId,
            ProductId: DatabaseSeeder.ChickenProductId,
            ProductName: "Куряче філе охолоджене",
            Location: "Fridge",
            Quantity: 500m,
            Unit: "g",
            ExpiresAt: DateTime.UtcNow.AddDays(6)));

        await olegClient.PostAsJsonAsync("/api/v1/inventory/items", new CreateInventoryItemRequest(
            HouseholdId: householdId,
            ProductId: DatabaseSeeder.SpinachProductId,
            ProductName: "Шпинат свіжий 'Верес'",
            Location: "Fridge",
            Quantity: 200m,
            Unit: "g",
            ExpiresAt: DateTime.UtcNow.AddDays(4)));

        await olegClient.PostAsJsonAsync("/api/v1/inventory/items", new CreateInventoryItemRequest(
            HouseholdId: householdId,
            ProductId: DatabaseSeeder.BuckwheatProductId,
            ProductName: "Гречана крупа",
            Location: "Pantry",
            Quantity: 300m,
            Unit: "g",
            ExpiresAt: DateTime.UtcNow.AddDays(90)));

        // 1. Готуємо заготовку на 3 порції (POST /prepared-dishes)
        var prepareResponse = await olegClient.PostAsJsonAsync($"/api/v1/households/{householdId}/prepared-dishes", new
        {
            recipeId = DatabaseSeeder.ChickenDinnerRecipeId,
            servings = 3
        });
        Assert.Equal(HttpStatusCode.Created, prepareResponse.StatusCode);

        using var dishDoc = JsonDocument.Parse(await prepareResponse.Content.ReadAsStringAsync());
        var dishId = dishDoc.RootElement.GetProperty("id").GetGuid();
        Assert.Equal(3, dishDoc.RootElement.GetProperty("totalServings").GetInt32());
        Assert.Equal(3, dishDoc.RootElement.GetProperty("remainingServings").GetInt32());

        // Перевіряємо, що заготовка з'явилась у GET /prepared-dishes
        var listDishesResponse = await olegClient.GetAsync($"/api/v1/households/{householdId}/prepared-dishes");
        Assert.Equal(HttpStatusCode.OK, listDishesResponse.StatusCode);
        using var listDishesDoc = JsonDocument.Parse(await listDishesResponse.Content.ReadAsStringAsync());
        Assert.Single(listDishesDoc.RootElement.GetProperty("items").EnumerateArray());

        // Перевіряємо FEFO списання філе: залишилась лише 1 партія з 150г (250 + 500 - 600 = 150)
        var invResponse = await olegClient.GetAsync($"/api/v1/inventory/items?householdId={householdId}");
        Assert.Equal(HttpStatusCode.OK, invResponse.StatusCode);
        using var invDoc = JsonDocument.Parse(await invResponse.Content.ReadAsStringAsync());
        var chickenBatches = invDoc.RootElement.GetProperty("items").EnumerateArray()
            .Where(b => b.GetProperty("productId").GetGuid() == DatabaseSeeder.ChickenProductId)
            .ToList();
        Assert.Single(chickenBatches);
        Assert.Equal(150m, chickenBatches[0].GetProperty("quantity").GetDecimal());

        // КРИТИЧНО: приготування заготовки НЕ повинно створювати MealLog
        var todayStr = DateOnly.FromDateTime(DateTime.UtcNow).ToString("yyyy-MM-dd");
        var olegHistoryBeforeEat = await olegClient.GetFromJsonAsync<NutritionHistoryResponse>(
            $"/api/v1/nutrition/history?from={todayStr}&to={todayStr}");
        Assert.NotNull(olegHistoryBeforeEat);
        Assert.Single(olegHistoryBeforeEat.Days);
        Assert.Equal(0, olegHistoryBeforeEat.Days[0].MealsCount);
        Assert.Equal(0m, olegHistoryBeforeEat.Days[0].Totals.Calories);

        // 2. Споживаємо заготовку зі сплітом: 1 порція Олегу + 1 порція Анні (POST /meals/eat)
        var eatResponse = await olegClient.PostAsJsonAsync($"/api/v1/households/{householdId}/meals/eat", new
        {
            sourceType = "PreparedDish",
            mealType = "Dinner",
            preparedDishId = dishId,
            consumers = new[]
            {
                new { userId = olegId, amount = 1m },
                new { userId = annaId, amount = 1m }
            }
        });
        Assert.True(
            eatResponse.StatusCode is HttpStatusCode.Created or HttpStatusCode.OK,
            $"Expected 201 or 200 from /meals/eat, got {(int)eatResponse.StatusCode}");

        using var eatDoc = JsonDocument.Parse(await eatResponse.Content.ReadAsStringAsync());
        Assert.Equal(1, eatDoc.RootElement.GetProperty("remainingServings").GetInt32());
        Assert.Equal(2, eatDoc.RootElement.GetProperty("createdLogs").GetArrayLength());

        // Перевіряємо, що Олег та Анна бачать ЛИШЕ свою 1 порцію в GET /api/v1/nutrition/history
        var olegHistoryAfter = await olegClient.GetFromJsonAsync<NutritionHistoryResponse>(
            $"/api/v1/nutrition/history?from={todayStr}&to={todayStr}");
        var annaHistoryAfter = await annaClient.GetFromJsonAsync<NutritionHistoryResponse>(
            $"/api/v1/nutrition/history?from={todayStr}&to={todayStr}");

        Assert.NotNull(olegHistoryAfter);
        Assert.NotNull(annaHistoryAfter);
        Assert.Equal(1, olegHistoryAfter.Days[0].MealsCount);
        Assert.Equal(1, annaHistoryAfter.Days[0].MealsCount);
        Assert.Equal(495.5m, olegHistoryAfter.Days[0].Totals.Calories);
        Assert.Equal(495.5m, annaHistoryAfter.Days[0].Totals.Calories);
    }

    [Fact]
    public async Task EatMeal_RejectsNonMemberAndGuestConsumers_With403Forbidden()
    {
        var (ownerClient, ownerId, householdId, inviteCode) = await CreateIsolatedHouseholdAsync();
        var (_, guestId) = await JoinHouseholdAsMemberAsync(inviteCode, "Гість");

        // Понижуємо нового учасника до ролі Guest
        var roleUpdateResponse = await ownerClient.PatchAsJsonAsync(
            $"/api/v1/households/{householdId}/members/{guestId}",
            new { role = "Guest" });
        Assert.Equal(HttpStatusCode.OK, roleUpdateResponse.StatusCode);

        // Додаємо продукт, щоб проблема була саме в авторизації учасників, а не у відсутності товару
        await ownerClient.PostAsJsonAsync("/api/v1/inventory/items", new CreateInventoryItemRequest(
            HouseholdId: householdId,
            ProductId: DatabaseSeeder.OatmealProductId,
            ProductName: "Вівсяні пластівці",
            Location: "Pantry",
            Quantity: 500m,
            Unit: "g",
            ExpiresAt: DateTime.UtcNow.AddDays(30)));

        // 1. Спроба вказати стороннього користувача (StrangerUserId) у consumers -> 403 Forbidden
        var strangerEatResponse = await ownerClient.PostAsJsonAsync($"/api/v1/households/{householdId}/meals/eat", new
        {
            sourceType = "DirectProduct",
            mealType = "Breakfast",
            productId = DatabaseSeeder.OatmealProductId,
            unit = "g",
            consumers = new[]
            {
                new { userId = ownerId, amount = 50m },
                new { userId = DatabaseSeeder.StrangerUserId, amount = 50m }
            }
        });
        Assert.Equal(HttpStatusCode.Forbidden, strangerEatResponse.StatusCode);

        // 2. Спроба вказати Guest у consumers -> 403 Forbidden
        var guestEatResponse = await ownerClient.PostAsJsonAsync($"/api/v1/households/{householdId}/meals/eat", new
        {
            sourceType = "DirectProduct",
            mealType = "Breakfast",
            productId = DatabaseSeeder.OatmealProductId,
            unit = "g",
            consumers = new[]
            {
                new { userId = guestId, amount = 50m }
            }
        });
        Assert.Equal(HttpStatusCode.Forbidden, guestEatResponse.StatusCode);
    }

    [Fact]
    public async Task EatMeal_DirectProduct_DeductsInventory_AndLogsToNutritionHistory()
    {
        var (client, userId, householdId, _) = await CreateIsolatedHouseholdAsync();

        var addInvResponse = await client.PostAsJsonAsync("/api/v1/inventory/items", new CreateInventoryItemRequest(
            HouseholdId: householdId,
            ProductId: DatabaseSeeder.OatmealProductId,
            ProductName: "Вівсяні пластівці",
            Location: "Pantry",
            Quantity: 200m,
            Unit: "g",
            ExpiresAt: DateTime.UtcNow.AddDays(60)));
        Assert.Equal(HttpStatusCode.Created, addInvResponse.StatusCode);

        using var invItemDoc = JsonDocument.Parse(await addInvResponse.Content.ReadAsStringAsync());
        var inventoryItemId = invItemDoc.RootElement.GetProperty("id").GetGuid();

        var eatResponse = await client.PostAsJsonAsync($"/api/v1/households/{householdId}/meals/eat", new
        {
            sourceType = "DirectProduct",
            mealType = "Breakfast",
            inventoryItemId,
            productId = DatabaseSeeder.OatmealProductId,
            unit = "g",
            deductFromStock = true,
            consumers = new[]
            {
                new { userId, amount = 80m }
            }
        });
        Assert.True(
            eatResponse.StatusCode is HttpStatusCode.Created or HttpStatusCode.OK,
            $"Expected 201 or 200 from /meals/eat, got {(int)eatResponse.StatusCode}");

        // Перевіряємо, що залишок партії зменшився з 200г до 120г
        var getInvResponse = await client.GetAsync($"/api/v1/inventory/items/{inventoryItemId}");
        Assert.Equal(HttpStatusCode.OK, getInvResponse.StatusCode);
        using var getInvDoc = JsonDocument.Parse(await getInvResponse.Content.ReadAsStringAsync());
        Assert.Equal(120m, getInvDoc.RootElement.GetProperty("quantity").GetDecimal());

        // Перевіряємо, що прийом їжі зафіксовано в історії
        var todayStr = DateOnly.FromDateTime(DateTime.UtcNow).ToString("yyyy-MM-dd");
        var history = await client.GetFromJsonAsync<NutritionHistoryResponse>(
            $"/api/v1/nutrition/history?from={todayStr}&to={todayStr}");
        Assert.NotNull(history);
        Assert.Single(history.Days);
        Assert.Equal(1, history.Days[0].MealsCount);
        Assert.True(history.Days[0].Totals.Calories > 0m);
        Assert.Single(history.Days[0].Meals);
    }

    [Fact]
    public async Task NutritionHistory_MultiDayPersistenceAndDateRangeRetrieval_WorksCorrectly()
    {
        var (client, userId, householdId, _) = await CreateIsolatedHouseholdAsync();

        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        var threeDaysAgo = today.AddDays(-3);
        var twoDaysAgo = today.AddDays(-2);
        var oneDayAgo = today.AddDays(-1);

        // Логуємо прямі продукти на дві різні дати в минулому (без списання зі складу)
        var eatDay1 = await client.PostAsJsonAsync($"/api/v1/households/{householdId}/meals/eat", new
        {
            sourceType = "DirectProduct",
            mealType = "Lunch",
            loggedAt = twoDaysAgo.ToDateTime(new TimeOnly(12, 0), DateTimeKind.Utc),
            productId = DatabaseSeeder.OatmealProductId,
            unit = "g",
            deductFromStock = false,
            calories = 350m,
            protein = 12m,
            fat = 6m,
            carbs = 60m,
            consumers = new[] { new { userId, amount = 100m } }
        });
        Assert.True(eatDay1.StatusCode is HttpStatusCode.Created or HttpStatusCode.OK);

        var eatDay2 = await client.PostAsJsonAsync($"/api/v1/households/{householdId}/meals/eat", new
        {
            sourceType = "DirectProduct",
            mealType = "Dinner",
            loggedAt = oneDayAgo.ToDateTime(new TimeOnly(19, 0), DateTimeKind.Utc),
            productId = DatabaseSeeder.ChickenProductId,
            unit = "g",
            deductFromStock = false,
            calories = 480m,
            protein = 50m,
            fat = 10m,
            carbs = 20m,
            consumers = new[] { new { userId, amount = 200m } }
        });
        Assert.True(eatDay2.StatusCode is HttpStatusCode.Created or HttpStatusCode.OK);

        var historyResponse = await client.GetAsync(
            $"/api/v1/nutrition/history?from={threeDaysAgo:yyyy-MM-dd}&to={today:yyyy-MM-dd}");
        Assert.Equal(HttpStatusCode.OK, historyResponse.StatusCode);

        var history = await historyResponse.Content.ReadFromJsonAsync<NutritionHistoryResponse>();
        Assert.NotNull(history);
        Assert.Equal(threeDaysAgo.ToString("yyyy-MM-dd"), history.From);
        Assert.Equal(today.ToString("yyyy-MM-dd"), history.To);
        Assert.Equal(4, history.Days.Count);

        var dayThreeAgo = history.Days.Single(d => d.Date == threeDaysAgo.ToString("yyyy-MM-dd"));
        var dayTwoAgo = history.Days.Single(d => d.Date == twoDaysAgo.ToString("yyyy-MM-dd"));
        var dayOneAgo = history.Days.Single(d => d.Date == oneDayAgo.ToString("yyyy-MM-dd"));
        var dayToday = history.Days.Single(d => d.Date == today.ToString("yyyy-MM-dd"));

        Assert.Equal(0, dayThreeAgo.MealsCount);
        Assert.Equal(0m, dayThreeAgo.Totals.Calories);

        Assert.Equal(1, dayTwoAgo.MealsCount);
        Assert.True(dayTwoAgo.Totals.Calories > 0m);
        Assert.Single(dayTwoAgo.Meals);

        Assert.Equal(1, dayOneAgo.MealsCount);
        Assert.True(dayOneAgo.Totals.Calories > 0m);
        Assert.Single(dayOneAgo.Meals);

        Assert.Equal(0, dayToday.MealsCount);
    }
}
