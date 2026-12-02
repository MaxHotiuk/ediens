using System.Net;
using System.Net.Http.Json;
using Ediens.Api.Data;
using Ediens.Api.Entities;
using Ediens.Api.Features.Common;
using Ediens.Api.Features.PreparedDishes;
using Ediens.Api.Features.Recipes;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Ediens.Tests;

public class PreparedDishStackingAndDetailTests : IClassFixture<EdiensTestApplication>
{
    private readonly EdiensTestApplication _app;

    public PreparedDishStackingAndDetailTests(EdiensTestApplication app)
    {
        _app = app;
    }

    private async Task<(Guid HouseholdId, Guid RecipeId, RecipeIngredient BaseIng, RecipeIngredient OptIng, RecipeIngredient OrA, RecipeIngredient OrB)>
        SetupScenarioAsync(DateTime batch1Expiry, DateTime batch2Expiry, DateTime optExpiry, DateTime orAExpiry, DateTime orBExpiry)
    {
        using var scope = _app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<EdiensDbContext>();

        var household = new Household
        {
            Id = Guid.NewGuid(),
            Name = $"DishStack {Guid.NewGuid():N}",
            InviteCode = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant()
        };
        db.Households.Add(household);
        db.HouseholdMembers.Add(new HouseholdMember
        {
            HouseholdId = household.Id,
            UserId = DatabaseSeeder.OlegUserId,
            Role = "Owner"
        });

        var baseProd = new Product { Id = Guid.NewGuid(), Name = "Рис басматі", CaloriesPer100g = 350, ProteinPer100g = 7, FatPer100g = 1, CarbsPer100g = 78 };
        var optProd = new Product { Id = Guid.NewGuid(), Name = "Кунжут", CaloriesPer100g = 573, ProteinPer100g = 17, FatPer100g = 50, CarbsPer100g = 23 };
        var orProdA = new Product { Id = Guid.NewGuid(), Name = "Соєвий соус", CaloriesPer100g = 53, ProteinPer100g = 8, FatPer100g = 0, CarbsPer100g = 5 };
        var orProdB = new Product { Id = Guid.NewGuid(), Name = "Теріякі соус", CaloriesPer100g = 89, ProteinPer100g = 6, FatPer100g = 0, CarbsPer100g = 16 };
        db.Products.AddRange(baseProd, optProd, orProdA, orProdB);

        var recipe = new Recipe
        {
            Id = Guid.NewGuid(),
            HouseholdId = household.Id,
            Title = "Боул з рисом",
            Instructions = "Зварити рис",
            PrepTimeMinutes = 20,
            TotalCalories = 350,
            TotalProtein = 7,
            TotalFat = 1,
            TotalCarbs = 78
        };
        db.Recipes.Add(recipe);

        var baseIng = new RecipeIngredient { Id = Guid.NewGuid(), RecipeId = recipe.Id, ProductId = baseProd.Id, Product = baseProd, Quantity = 100m, Unit = "g", SortOrder = 1 };
        var optIng = new RecipeIngredient { Id = Guid.NewGuid(), RecipeId = recipe.Id, ProductId = optProd.Id, Product = optProd, Quantity = 10m, Unit = "g", IsOptional = true, SortOrder = 2 };
        var orA = new RecipeIngredient { Id = Guid.NewGuid(), RecipeId = recipe.Id, ProductId = orProdA.Id, Product = orProdA, Quantity = 15m, Unit = "ml", OptionGroupKey = "sauce", GroupLabel = "Соус", SortOrder = 3 };
        var orB = new RecipeIngredient { Id = Guid.NewGuid(), RecipeId = recipe.Id, ProductId = orProdB.Id, Product = orProdB, Quantity = 15m, Unit = "ml", OptionGroupKey = "sauce", GroupLabel = "Соус", SortOrder = 4 };
        db.RecipeIngredients.AddRange(baseIng, optIng, orA, orB);

        db.InventoryItems.AddRange(
            new InventoryItem { Id = Guid.NewGuid(), HouseholdId = household.Id, ProductId = baseProd.Id, Quantity = 200m, Unit = "g", ExpiresAt = batch1Expiry, CreatedAt = DateTime.UtcNow.AddMinutes(-10) },
            new InventoryItem { Id = Guid.NewGuid(), HouseholdId = household.Id, ProductId = baseProd.Id, Quantity = 500m, Unit = "g", ExpiresAt = batch2Expiry, CreatedAt = DateTime.UtcNow.AddMinutes(-5) },
            new InventoryItem { Id = Guid.NewGuid(), HouseholdId = household.Id, ProductId = optProd.Id, Quantity = 200m, Unit = "g", ExpiresAt = optExpiry },
            new InventoryItem { Id = Guid.NewGuid(), HouseholdId = household.Id, ProductId = orProdA.Id, Quantity = 200m, Unit = "ml", ExpiresAt = orAExpiry },
            new InventoryItem { Id = Guid.NewGuid(), HouseholdId = household.Id, ProductId = orProdB.Id, Quantity = 200m, Unit = "ml", ExpiresAt = orBExpiry }
        );

        await db.SaveChangesAsync();
        return (household.Id, recipe.Id, baseIng, optIng, orA, orB);
    }

    [Fact]
    public async Task PreparedDish_SameDayExactMatchStacks_RetainsEarliestExpiry_AndDiffOptionalDoesNotStack()
    {
        var now = DateTime.UtcNow;
        var batch1Exp = now.AddDays(2);
        var batch2Exp = now.AddDays(6);
        var farExp = now.AddDays(10);

        var (householdId, recipeId, _, optIng, orA, orB) =
            await SetupScenarioAsync(batch1Exp, batch2Exp, farExp, farExp, farExp);

        var client = _app.CreateUserClient(DatabaseSeeder.OlegUserId);
        var baseUrl = $"/api/v1/households/{householdId}/prepared-dishes";

        var chosenAWithOpt = new List<ChosenIngredientSelection>
        {
            new(orA.Id, orA.ProductId, "Соєвий соус", orA.Quantity, orA.Unit, orA.OptionGroupKey, false),
            new(optIng.Id, optIng.ProductId, "Кунжут", optIng.Quantity, optIng.Unit, null, true)
        };

        // 1. Prepare 2 servings -> deducts entire batch1 (200g, expires in 2d) -> ExpiresAt ~= batch1Exp
        var res1 = await client.PostAsJsonAsync(baseUrl, new PrepareRecipeRequest(recipeId, Servings: 2, ChosenIngredients: chosenAWithOpt));
        Assert.Equal(HttpStatusCode.Created, res1.StatusCode);
        var dish1 = await res1.Content.ReadFromJsonAsync<PreparedDishDto>();
        Assert.NotNull(dish1);
        Assert.Equal(2, dish1.TotalServings);
        Assert.Equal(2, dish1.RemainingServings);
        Assert.True(Math.Abs((dish1.ExpiresAt - batch1Exp).TotalSeconds) < 5);

        // 2. Prepare 1 more serving with same choices (reversed order) -> deducts batch2 (expires in 6d), stacks into dish1, retains earliest ExpiresAt (batch1Exp)
        var chosenReversed = new List<ChosenIngredientSelection> { chosenAWithOpt[1], chosenAWithOpt[0] };
        var res2 = await client.PostAsJsonAsync(baseUrl, new PrepareRecipeRequest(recipeId, Servings: 1, ChosenIngredients: chosenReversed));
        Assert.Equal(HttpStatusCode.OK, res2.StatusCode);
        var stacked = await res2.Content.ReadFromJsonAsync<PreparedDishDto>();
        Assert.NotNull(stacked);
        Assert.Equal(dish1.Id, stacked.Id);
        Assert.Equal(3, stacked.TotalServings);
        Assert.Equal(3, stacked.RemainingServings);
        Assert.True(Math.Abs((stacked.ExpiresAt - batch1Exp).TotalSeconds) < 5);

        // 3. Prepare with different OR-variant (orB, no optional) -> creates separate PreparedDish
        var chosenB = new List<ChosenIngredientSelection>
        {
            new(orB.Id, orB.ProductId, "Теріякі соус", orB.Quantity, orB.Unit, orB.OptionGroupKey, false)
        };
        var res3 = await client.PostAsJsonAsync(baseUrl, new PrepareRecipeRequest(recipeId, Servings: 1, ChosenIngredients: chosenB));
        Assert.Equal(HttpStatusCode.Created, res3.StatusCode);
        var dish2 = await res3.Content.ReadFromJsonAsync<PreparedDishDto>();
        Assert.NotNull(dish2);
        Assert.NotEqual(dish1.Id, dish2.Id);
        Assert.Equal(1, dish2.TotalServings);

        // 4. List endpoint includes optionalOrChosenIngredients badges
        var list = await client.GetFromJsonAsync<PreparedDishListResponse>(baseUrl);
        Assert.NotNull(list);
        Assert.Equal(2, list.Items.Count);
        var listed1 = Assert.Single(list.Items, d => d.Id == dish1.Id);
        Assert.NotNull(listed1.OptionalOrChosenIngredients);
        Assert.Contains("Соєвий соус", listed1.OptionalOrChosenIngredients);
        Assert.Contains("Кунжут", listed1.OptionalOrChosenIngredients);

        // 5. GET single PreparedDish detail returns usedIngredients (base + chosen OR & optional)
        var detail = await client.GetFromJsonAsync<PreparedDishDto>($"{baseUrl}/{dish1.Id}");
        Assert.NotNull(detail);
        Assert.NotNull(detail.UsedIngredients);
        Assert.Equal(3, detail.UsedIngredients.Count);
        Assert.Contains(detail.UsedIngredients, u => u.ProductName == "Рис басматі" && !u.IsOptional && !u.IsVariant);
        Assert.Contains(detail.UsedIngredients, u => u.ProductName == "Соєвий соус" && !u.IsOptional && u.IsVariant && u.OptionGroupKey == "sauce");
        Assert.Contains(detail.UsedIngredients, u => u.ProductName == "Кунжут" && u.IsOptional && !u.IsVariant);
    }

    [Fact]
    public async Task PreparedDish_DifferentDay_DoesNotStack()
    {
        var now = DateTime.UtcNow;
        var exp = now.AddDays(5);
        var (householdId, recipeId, baseIng, _, orA, _) = await SetupScenarioAsync(exp, exp, exp, exp, exp);

        // Seed yesterday's active PreparedDish with the exact same canonical signature
        var yesterdaySnapshot = new List<ChosenIngredientSelection>
        {
            new(baseIng.Id, baseIng.ProductId, "Рис басматі", baseIng.Quantity, baseIng.Unit, null, false),
            new(orA.Id, orA.ProductId, "Соєвий соус", orA.Quantity, orA.Unit, orA.OptionGroupKey, false)
        };
        Guid yesterdayDishId;
        using (var scope = _app.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<EdiensDbContext>();
            var yesterdayDish = new PreparedDish
            {
                Id = Guid.NewGuid(),
                HouseholdId = householdId,
                RecipeId = recipeId,
                Name = "Боул з рисом",
                TotalServings = 2,
                RemainingServings = 2,
                ChosenIngredientsJson = System.Text.Json.JsonSerializer.Serialize(yesterdaySnapshot, new System.Text.Json.JsonSerializerOptions(System.Text.Json.JsonSerializerDefaults.Web)),
                PreparedAt = now.AddDays(-1),
                ExpiresAt = now.AddDays(2),
                PreparedByUserId = DatabaseSeeder.OlegUserId
            };
            yesterdayDishId = yesterdayDish.Id;
            db.PreparedDishes.Add(yesterdayDish);
            await db.SaveChangesAsync();
        }

        var client = _app.CreateUserClient(DatabaseSeeder.OlegUserId);
        var chosen = new List<ChosenIngredientSelection>
        {
            new(orA.Id, orA.ProductId, "Соєвий соус", orA.Quantity, orA.Unit, orA.OptionGroupKey, false)
        };
        var res = await client.PostAsJsonAsync(
            $"/api/v1/households/{householdId}/prepared-dishes",
            new PrepareRecipeRequest(recipeId, Servings: 1, ChosenIngredients: chosen));

        Assert.Equal(HttpStatusCode.Created, res.StatusCode);
        var created = await res.Content.ReadFromJsonAsync<PreparedDishDto>();
        Assert.NotNull(created);
        Assert.NotEqual(yesterdayDishId, created.Id);
    }

    [Fact]
    public async Task PlannedRecipe_ExactMatchStacks_AndIncludesOptionalOrChosenBadges()
    {
        var exp = DateTime.UtcNow.AddDays(5);
        var (householdId, recipeId, _, optIng, orA, orB) = await SetupScenarioAsync(exp, exp, exp, exp, exp);

        var client = _app.CreateUserClient(DatabaseSeeder.OlegUserId);
        var url = $"/api/v1/households/{householdId}/planned-recipes";

        var chosen1 = new List<ChosenIngredientSelection>
        {
            new(orA.Id, orA.ProductId, "Соєвий соус", orA.Quantity, orA.Unit, orA.OptionGroupKey, false),
            new(optIng.Id, optIng.ProductId, "Кунжут", optIng.Quantity, optIng.Unit, null, true)
        };

        var add1 = await client.PostAsJsonAsync(url, new CreatePlannedRecipeRequest(recipeId, Servings: 2, ChosenIngredients: chosen1));
        Assert.Equal(HttpStatusCode.Created, add1.StatusCode);
        var p1 = await add1.Content.ReadFromJsonAsync<PlannedRecipeDto>();
        Assert.NotNull(p1);
        Assert.Equal(2, p1.Servings);
        Assert.NotNull(p1.OptionalOrChosenIngredients);
        Assert.Contains("Соєвий соус", p1.OptionalOrChosenIngredients);
        Assert.Contains("Кунжут", p1.OptionalOrChosenIngredients);

        // Same canonical ingredients in different order -> stacks
        var chosen1Reordered = new List<ChosenIngredientSelection> { chosen1[1], chosen1[0] };
        var add2 = await client.PostAsJsonAsync(url, new CreatePlannedRecipeRequest(recipeId, Servings: 3, ChosenIngredients: chosen1Reordered));
        Assert.Equal(HttpStatusCode.OK, add2.StatusCode);
        var p2 = await add2.Content.ReadFromJsonAsync<PlannedRecipeDto>();
        Assert.NotNull(p2);
        Assert.Equal(p1.Id, p2.Id);
        Assert.Equal(5, p2.Servings);

        // Different OR-variant -> separate PlannedRecipe
        var chosen2 = new List<ChosenIngredientSelection>
        {
            new(orB.Id, orB.ProductId, "Теріякі соус", orB.Quantity, orB.Unit, orB.OptionGroupKey, false)
        };
        var add3 = await client.PostAsJsonAsync(url, new CreatePlannedRecipeRequest(recipeId, Servings: 1, ChosenIngredients: chosen2));
        Assert.Equal(HttpStatusCode.Created, add3.StatusCode);
        var p3 = await add3.Content.ReadFromJsonAsync<PlannedRecipeDto>();
        Assert.NotNull(p3);
        Assert.NotEqual(p1.Id, p3.Id);
    }
}
