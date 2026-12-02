using System.Net;
using System.Net.Http.Json;
using Ediens.Api.Data;
using Ediens.Api.Entities;
using Ediens.Api.Features.Common;
using Ediens.Api.Features.Recipes;
using Ediens.Api.Features.ShoppingList;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Ediens.Tests;

public class ShoppingListStackingTests : IClassFixture<EdiensTestApplication>
{
    private readonly EdiensTestApplication _app;

    public ShoppingListStackingTests(EdiensTestApplication app)
    {
        _app = app;
    }

    private async Task<Guid> CreateIsolatedHouseholdAsync()
    {
        using var scope = _app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<EdiensDbContext>();

        var household = new Household
        {
            Id = Guid.NewGuid(),
            Name = $"Test Household {Guid.NewGuid():N}",
            InviteCode = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant()
        };
        db.Households.Add(household);
        db.HouseholdMembers.Add(new HouseholdMember
        {
            HouseholdId = household.Id,
            UserId = DatabaseSeeder.OlegUserId,
            Role = "Owner"
        });

        await db.SaveChangesAsync();
        return household.Id;
    }

    [Fact]
    public async Task SyncShoppingList_IdenticalUnpurchasedIngredients_StacksIntoSingleItem()
    {
        var householdId = await CreateIsolatedHouseholdAsync();
        var client = _app.CreateUserClient(DatabaseSeeder.OlegUserId);

        // 1. Two identical ingredients (with different IDs, whitespace, and casing) in the same sync batch
        var batchRequest = new ShoppingListSyncRequest(
            LastSyncTimestamp: DateTime.UtcNow.AddMinutes(-5),
            ClientChanges: new List<ShoppingListClientChange>
            {
                new(
                    Id: Guid.NewGuid(),
                    ProductName: "  Молоко 2.5% ",
                    Quantity: 500m,
                    Unit: "ml",
                    IsPurchased: false,
                    ClientUpdatedAt: DateTime.UtcNow
                ),
                new(
                    Id: Guid.NewGuid(),
                    ProductName: "молоко 2.5%",
                    Quantity: 300m,
                    Unit: "ML",
                    IsPurchased: false,
                    ClientUpdatedAt: DateTime.UtcNow.AddSeconds(1)
                )
            }
        );

        var firstResponse = await client.PostAsJsonAsync(
            $"/api/v1/households/{householdId}/shopping-list/sync", batchRequest);
        Assert.Equal(HttpStatusCode.OK, firstResponse.StatusCode);

        var firstResult = await firstResponse.Content.ReadFromJsonAsync<ShoppingListSyncResponse>();
        Assert.NotNull(firstResult);
        Assert.Single(firstResult.Items);
        Assert.Equal(800m, firstResult.Items[0].Quantity);

        // 2. Subsequent sync with a new client ID for the same normalized ProductName + Unit
        var followUpRequest = new ShoppingListSyncRequest(
            LastSyncTimestamp: DateTime.UtcNow.AddMinutes(-1),
            ClientChanges: new List<ShoppingListClientChange>
            {
                new(
                    Id: Guid.NewGuid(),
                    ProductName: "МОЛОКО 2.5%",
                    Quantity: 200m,
                    Unit: " ml ",
                    IsPurchased: false,
                    ClientUpdatedAt: DateTime.UtcNow.AddSeconds(5)
                )
            }
        );

        var secondResponse = await client.PostAsJsonAsync(
            $"/api/v1/households/{householdId}/shopping-list/sync", followUpRequest);
        Assert.Equal(HttpStatusCode.OK, secondResponse.StatusCode);

        var secondResult = await secondResponse.Content.ReadFromJsonAsync<ShoppingListSyncResponse>();
        Assert.NotNull(secondResult);
        Assert.Single(secondResult.Items);
        Assert.Equal(1000m, secondResult.Items[0].Quantity);
    }

    [Fact]
    public async Task GetSmartShoppingList_AggregatesPlannedRecipesSubtractsInventoryAndCombinesManual()
    {
        var householdId = await CreateIsolatedHouseholdAsync();

        using (var scope = _app.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<EdiensDbContext>();

            var chicken = new Product { Id = Guid.NewGuid(), Name = "Куряче філе" };
            var rice = new Product { Id = Guid.NewGuid(), Name = "Рис басматі" };
            var garlic = new Product { Id = Guid.NewGuid(), Name = "Часник" };
            db.Products.AddRange(chicken, rice, garlic);

            var recipe1 = new Recipe
            {
                Id = Guid.NewGuid(),
                HouseholdId = householdId,
                Title = "Курка з рисом",
                Ingredients = new List<RecipeIngredient>
                {
                    new() { Id = Guid.NewGuid(), ProductId = chicken.Id, Quantity = 200m, Unit = "g" },
                    new() { Id = Guid.NewGuid(), ProductId = rice.Id, Quantity = 100m, Unit = "g" }
                }
            };

            var recipe2 = new Recipe
            {
                Id = Guid.NewGuid(),
                HouseholdId = householdId,
                Title = "Плов домашній",
                Ingredients = new List<RecipeIngredient>
                {
                    new() { Id = Guid.NewGuid(), ProductId = chicken.Id, Quantity = 150m, Unit = "g" },
                    new() { Id = Guid.NewGuid(), ProductId = garlic.Id, Quantity = 2m, Unit = "pcs" }
                }
            };
            db.Recipes.AddRange(recipe1, recipe2);

            // Servings: recipe1 x 2 -> chicken 400g, rice 200g; recipe2 x 1 -> chicken 150g, garlic 2pcs
            // Total planned: chicken 550g, rice 200g, garlic 2pcs
            db.PlannedRecipes.AddRange(
                new PlannedRecipe
                {
                    Id = Guid.NewGuid(),
                    HouseholdId = householdId,
                    RecipeId = recipe1.Id,
                    Servings = 2
                },
                new PlannedRecipe
                {
                    Id = Guid.NewGuid(),
                    HouseholdId = householdId,
                    RecipeId = recipe2.Id,
                    Servings = 1
                }
            );

            // Inventory: chicken 250g (missing 300g), rice 500g (missing 0g), garlic 0
            db.InventoryItems.AddRange(
                new InventoryItem
                {
                    Id = Guid.NewGuid(),
                    HouseholdId = householdId,
                    ProductId = chicken.Id,
                    Location = "Fridge",
                    Quantity = 250m,
                    Unit = "g",
                    ExpiresAt = DateTime.UtcNow.AddDays(3)
                },
                new InventoryItem
                {
                    Id = Guid.NewGuid(),
                    HouseholdId = householdId,
                    ProductId = rice.Id,
                    Location = "Pantry",
                    Quantity = 500m,
                    Unit = "g",
                    ExpiresAt = DateTime.UtcNow.AddDays(60)
                }
            );

            // Manual shopping list: chicken 100g (Combined -> 300 + 100 = 400g), coffee 250g (Manual)
            db.ShoppingListItems.AddRange(
                new ShoppingListItem
                {
                    Id = Guid.NewGuid(),
                    HouseholdId = householdId,
                    ProductId = chicken.Id,
                    ProductName = "куряче філе",
                    Quantity = 100m,
                    Unit = "g",
                    IsPurchased = false
                },
                new ShoppingListItem
                {
                    Id = Guid.NewGuid(),
                    HouseholdId = householdId,
                    ProductName = "Кава мелена",
                    Quantity = 250m,
                    Unit = "g",
                    IsPurchased = false
                }
            );

            await db.SaveChangesAsync();
        }

        var client = _app.CreateUserClient(DatabaseSeeder.OlegUserId);
        var response = await client.GetAsync($"/api/v1/households/{householdId}/shopping-list/smart");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var smartList = await response.Content.ReadFromJsonAsync<SmartShoppingListResponse>();
        Assert.NotNull(smartList);
        Assert.Equal(householdId, smartList.HouseholdId);
        Assert.Equal(2, smartList.PlannedRecipesCount);
        Assert.Equal(2, smartList.ManualItems.Count);

        // Rice has 0 missing and 0 manual -> excluded from Items (TotalToBuyQuantity == 0)
        Assert.DoesNotContain(smartList.Items, i => i.ProductName == "Рис басматі");

        var chickenItem = Assert.Single(smartList.Items, i => i.ProductName == "Куряче філе");
        Assert.Equal(550m, chickenItem.PlannedRequiredQuantity);
        Assert.Equal(250m, chickenItem.InStockQuantity);
        Assert.Equal(300m, chickenItem.MissingFromPlannedQuantity);
        Assert.Equal(100m, chickenItem.ManualQuantity);
        Assert.Equal(400m, chickenItem.TotalToBuyQuantity);
        Assert.Equal("Combined", chickenItem.Source);
        Assert.Contains("Курка з рисом", chickenItem.RecipeTitles);
        Assert.Contains("Плов домашній", chickenItem.RecipeTitles);

        var garlicItem = Assert.Single(smartList.Items, i => i.ProductName == "Часник");
        Assert.Equal(2m, garlicItem.PlannedRequiredQuantity);
        Assert.Equal(0m, garlicItem.InStockQuantity);
        Assert.Equal(2m, garlicItem.MissingFromPlannedQuantity);
        Assert.Equal(0m, garlicItem.ManualQuantity);
        Assert.Equal(2m, garlicItem.TotalToBuyQuantity);
        Assert.Equal("Planned", garlicItem.Source);

        var coffeeItem = Assert.Single(smartList.Items, i => i.ProductName == "Кава мелена");
        Assert.Equal(0m, coffeeItem.PlannedRequiredQuantity);
        Assert.Equal(250m, coffeeItem.ManualQuantity);
        Assert.Equal(250m, coffeeItem.TotalToBuyQuantity);
        Assert.Equal("Manual", coffeeItem.Source);
    }

    [Fact]
    public async Task SyncFromPlanned_CreatesStackedMissingItemsWithoutDuplicates()
    {
        var householdId = await CreateIsolatedHouseholdAsync();

        using (var scope = _app.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<EdiensDbContext>();

            var oats = new Product { Id = Guid.NewGuid(), Name = "Вівсянка" };
            var milk = new Product { Id = Guid.NewGuid(), Name = "Молоко" };
            db.Products.AddRange(oats, milk);

            var breakfast1 = new Recipe
            {
                Id = Guid.NewGuid(),
                HouseholdId = householdId,
                Title = "Вівсяна каша",
                Ingredients = new List<RecipeIngredient>
                {
                    new() { Id = Guid.NewGuid(), ProductId = oats.Id, Quantity = 80m, Unit = "g" },
                    new() { Id = Guid.NewGuid(), ProductId = milk.Id, Quantity = 200m, Unit = "ml" }
                }
            };

            var breakfast2 = new Recipe
            {
                Id = Guid.NewGuid(),
                HouseholdId = householdId,
                Title = "Смузі боул",
                Ingredients = new List<RecipeIngredient>
                {
                    new() { Id = Guid.NewGuid(), ProductId = oats.Id, Quantity = 40m, Unit = "g" },
                    new() { Id = Guid.NewGuid(), ProductId = milk.Id, Quantity = 150m, Unit = "ml" }
                }
            };
            db.Recipes.AddRange(breakfast1, breakfast2);

            db.PlannedRecipes.AddRange(
                new PlannedRecipe
                {
                    Id = Guid.NewGuid(),
                    HouseholdId = householdId,
                    RecipeId = breakfast1.Id,
                    Servings = 2 // oats 160g, milk 400ml
                },
                new PlannedRecipe
                {
                    Id = Guid.NewGuid(),
                    HouseholdId = householdId,
                    RecipeId = breakfast2.Id,
                    Servings = 1 // oats 40g, milk 150ml
                }
            );

            // Inventory has 50g oats (missing 150g), 0 milk (missing 550ml)
            db.InventoryItems.Add(new InventoryItem
            {
                Id = Guid.NewGuid(),
                HouseholdId = householdId,
                ProductId = oats.Id,
                Location = "Pantry",
                Quantity = 50m,
                Unit = "g",
                ExpiresAt = DateTime.UtcNow.AddDays(30)
            });

            // Existing unpurchased milk item with 300ml (should be updated to max(300, 550) = 550ml without duplicate)
            db.ShoppingListItems.Add(new ShoppingListItem
            {
                Id = Guid.NewGuid(),
                HouseholdId = householdId,
                ProductName = " молоко ",
                Quantity = 300m,
                Unit = "ML",
                IsPurchased = false
            });

            await db.SaveChangesAsync();
        }

        var client = _app.CreateUserClient(DatabaseSeeder.OlegUserId);

        // First sync-from-planned
        var firstSync = await client.PostAsync(
            $"/api/v1/households/{householdId}/shopping-list/sync-from-planned", null);
        Assert.Equal(HttpStatusCode.OK, firstSync.StatusCode);

        var firstResult = await firstSync.Content.ReadFromJsonAsync<ShoppingListSyncResponse>();
        Assert.NotNull(firstResult);
        Assert.Equal(2, firstResult.Items.Count);

        var oatsItem = Assert.Single(firstResult.Items, i => i.ProductName == "Вівсянка");
        Assert.Equal(150m, oatsItem.Quantity);
        Assert.Equal("g", oatsItem.Unit);

        var milkItem = Assert.Single(firstResult.Items, i => i.ProductName.Trim().Equals("молоко", StringComparison.OrdinalIgnoreCase));
        Assert.Equal(550m, milkItem.Quantity);

        // Second sync-from-planned (idempotent, no duplicate rows)
        var secondSync = await client.PostAsync(
            $"/api/v1/households/{householdId}/shopping-list/sync-from-planned", null);
        Assert.Equal(HttpStatusCode.OK, secondSync.StatusCode);

        var secondResult = await secondSync.Content.ReadFromJsonAsync<ShoppingListSyncResponse>();
        Assert.NotNull(secondResult);
        Assert.Equal(2, secondResult.Items.Count);
    }

    [Fact]
    public async Task AddAndSyncShoppingList_CompatibleUnitsAndPurchasedToggle_MergeWithoutDuplicates()
    {
        var householdId = await CreateIsolatedHouseholdAsync();
        var client = _app.CreateUserClient(DatabaseSeeder.OlegUserId);

        // 1. Add 500 g of Цукор via POST /items
        var addFirst = await client.PostAsJsonAsync(
            $"/api/v1/households/{householdId}/shopping-list/items",
            new AddShoppingListItemRequest("Цукор", 500m, "g"));
        Assert.Equal(HttpStatusCode.OK, addFirst.StatusCode);

        // 2. Add 1 kg of цукор via POST /items -> should convert to 1000 g and sum to 1500 g
        var addSecond = await client.PostAsJsonAsync(
            $"/api/v1/households/{householdId}/shopping-list/items",
            new AddShoppingListItemRequest("  цукор ", 1m, "kg"));
        Assert.Equal(HttpStatusCode.OK, addSecond.StatusCode);

        var secondItem = await addSecond.Content.ReadFromJsonAsync<ShoppingListItemResponse>();
        Assert.NotNull(secondItem);
        Assert.Equal(1500m, secondItem.Quantity);
        Assert.Equal("g", secondItem.Unit);

        // 3. Add a purchased item and then uncheck it while an unpurchased item exists -> should merge, no duplicate
        var purchasedSync = await client.PostAsJsonAsync(
            $"/api/v1/households/{householdId}/shopping-list/sync",
            new ShoppingListSyncRequest(
                DateTime.UtcNow.AddMinutes(-1),
                new List<ShoppingListClientChange>
                {
                    new(Guid.NewGuid(), "Цукор", 250m, "g", true, DateTime.UtcNow)
                }));
        Assert.Equal(HttpStatusCode.OK, purchasedSync.StatusCode);
        var purchasedList = await purchasedSync.Content.ReadFromJsonAsync<ShoppingListSyncResponse>();
        Assert.NotNull(purchasedList);
        var purchasedRow = Assert.Single(purchasedList.Items, i => i.IsPurchased);

        var uncheckSync = await client.PostAsJsonAsync(
            $"/api/v1/households/{householdId}/shopping-list/sync",
            new ShoppingListSyncRequest(
                DateTime.UtcNow,
                new List<ShoppingListClientChange>
                {
                    new(purchasedRow.Id, "Цукор", 250m, "g", false, DateTime.UtcNow.AddSeconds(2))
                }));
        Assert.Equal(HttpStatusCode.OK, uncheckSync.StatusCode);
        var mergedList = await uncheckSync.Content.ReadFromJsonAsync<ShoppingListSyncResponse>();
        Assert.NotNull(mergedList);
        var onlyRow = Assert.Single(mergedList.Items);
        Assert.Equal(1750m, onlyRow.Quantity);
        Assert.False(onlyRow.IsPurchased);
    }

    [Fact]
    public async Task PlannedRecipes_ReserveInventoryAndSyncShoppingListOnAddAndRemove()
    {
        var householdId = await CreateIsolatedHouseholdAsync();

        Guid recipeAId;
        Guid recipeBId;

        using (var scope = _app.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<EdiensDbContext>();

            var chicken = new Product
            {
                Id = Guid.NewGuid(),
                Name = "Куряче філе",
                CaloriesPer100g = 110m,
                ProteinPer100g = 23m,
                FatPer100g = 1.5m,
                CarbsPer100g = 0m
            };
            db.Products.Add(chicken);

            // Inventory has 200g of chicken
            db.InventoryItems.Add(new InventoryItem
            {
                Id = Guid.NewGuid(),
                HouseholdId = householdId,
                ProductId = chicken.Id,
                Location = "Fridge",
                Quantity = 200m,
                Unit = "g",
                ExpiresAt = DateTime.UtcNow.AddDays(5)
            });

            var recipeA = new Recipe
            {
                Id = Guid.NewGuid(),
                HouseholdId = householdId,
                Title = "Курка гриль",
                Instructions = "Смажити",
                PrepTimeMinutes = 20,
                Ingredients = new List<RecipeIngredient>
                {
                    new() { Id = Guid.NewGuid(), ProductId = chicken.Id, Quantity = 150m, Unit = "g" }
                }
            };
            var recipeB = new Recipe
            {
                Id = Guid.NewGuid(),
                HouseholdId = householdId,
                Title = "Курка в соусі",
                Instructions = "Тушкувати",
                PrepTimeMinutes = 25,
                Ingredients = new List<RecipeIngredient>
                {
                    new() { Id = Guid.NewGuid(), ProductId = chicken.Id, Quantity = 150m, Unit = "g" }
                }
            };
            db.Recipes.AddRange(recipeA, recipeB);
            recipeAId = recipeA.Id;
            recipeBId = recipeB.Id;

            await db.SaveChangesAsync();
        }

        var client = _app.CreateUserClient(DatabaseSeeder.OlegUserId);

        // 1. Add Recipe A (2 servings = 300g needed, 200g in stock -> 100g missing in shopping list)
        var addARes = await client.PostAsJsonAsync(
            $"/api/v1/households/{householdId}/planned-recipes",
            new CreatePlannedRecipeRequest(recipeAId, 2));
        Assert.Equal(HttpStatusCode.Created, addARes.StatusCode);
        var plannedA = await addARes.Content.ReadFromJsonAsync<PlannedRecipeDto>();
        Assert.NotNull(plannedA);

        // Check recommendations: Recipe B should see 0g remaining available (since 200g is fully reserved by Recipe A)
        var recsRes = await client.GetAsync($"/api/v1/recipes/recommendations?householdId={householdId}&limit=50");
        Assert.Equal(HttpStatusCode.OK, recsRes.StatusCode);
        var recs = await recsRes.Content.ReadFromJsonAsync<RecipeRecommendationListResponse>();
        Assert.NotNull(recs);
        var recB = Assert.Single(recs.Recommendations, r => r.RecipeId == recipeBId);
        var recBIng = Assert.Single(recB.Ingredients);
        Assert.Equal(0m, recBIng.AvailableQuantity);
        Assert.False(recBIng.IsAvailable);

        // Check shopping list: should have 100g chicken
        var listAfterA = await client.GetFromJsonAsync<ShoppingListSyncResponse>(
            $"/api/v1/households/{householdId}/shopping-list");
        Assert.NotNull(listAfterA);
        var chickenAfterA = Assert.Single(listAfterA.Items, i => i.ProductName == "Куряче філе");
        Assert.Equal(100m, chickenAfterA.Quantity);

        // 2. Add Recipe B (1 serving = 150g needed -> total 450g needed -> 250g missing)
        var addBRes = await client.PostAsJsonAsync(
            $"/api/v1/households/{householdId}/planned-recipes",
            new CreatePlannedRecipeRequest(recipeBId, 1));
        Assert.Equal(HttpStatusCode.Created, addBRes.StatusCode);
        var plannedB = await addBRes.Content.ReadFromJsonAsync<PlannedRecipeDto>();
        Assert.NotNull(plannedB);

        var listAfterB = await client.GetFromJsonAsync<ShoppingListSyncResponse>(
            $"/api/v1/households/{householdId}/shopping-list");
        Assert.NotNull(listAfterB);
        var chickenAfterB = Assert.Single(listAfterB.Items, i => i.ProductName == "Куряче філе");
        Assert.Equal(250m, chickenAfterB.Quantity);

        // 3. Remove Recipe B -> shopping list should drop back to 100g
        var delBRes = await client.DeleteAsync(
            $"/api/v1/households/{householdId}/planned-recipes/{plannedB.Id}");
        Assert.Equal(HttpStatusCode.NoContent, delBRes.StatusCode);

        var listAfterDelB = await client.GetFromJsonAsync<ShoppingListSyncResponse>(
            $"/api/v1/households/{householdId}/shopping-list");
        Assert.NotNull(listAfterDelB);
        var chickenAfterDelB = Assert.Single(listAfterDelB.Items, i => i.ProductName == "Куряче філе");
        Assert.Equal(100m, chickenAfterDelB.Quantity);

        // 4. Remove Recipe A -> chicken should be completely removed from shopping list
        var delARes = await client.DeleteAsync(
            $"/api/v1/households/{householdId}/planned-recipes/{plannedA.Id}");
        Assert.Equal(HttpStatusCode.NoContent, delARes.StatusCode);

        var listAfterDelA = await client.GetFromJsonAsync<ShoppingListSyncResponse>(
            $"/api/v1/households/{householdId}/shopping-list");
        Assert.NotNull(listAfterDelA);
        Assert.Empty(listAfterDelA.Items);
    }

    [Fact]
    public async Task SeededChickenRecipes_SumChickenAcrossPlannedRecipesAndServings()
    {
        var householdId = await CreateIsolatedHouseholdAsync();
        var client = _app.CreateUserClient(DatabaseSeeder.OlegUserId);

        // 1. Add "Куряче філе з гречкою та шпинатом" (1 serving = 200g chicken)
        var add1 = await client.PostAsJsonAsync(
            $"/api/v1/households/{householdId}/planned-recipes",
            new CreatePlannedRecipeRequest(DatabaseSeeder.ChickenDinnerRecipeId, 1));
        Assert.Equal(HttpStatusCode.Created, add1.StatusCode);

        var list1 = await client.GetFromJsonAsync<ShoppingListSyncResponse>(
            $"/api/v1/households/{householdId}/shopping-list");
        Assert.NotNull(list1);
        var chicken1 = Assert.Single(list1.Items, i => i.ProductName == "Куряче філе охолоджене");
        Assert.Equal(200m, chicken1.Quantity);

        // 2. Add "Паста з курячим філе та томатами" (1 serving = 150g chicken) -> total 350g
        var add2 = await client.PostAsJsonAsync(
            $"/api/v1/households/{householdId}/planned-recipes",
            new CreatePlannedRecipeRequest(DatabaseSeeder.ChickenPastaRecipeId, 1));
        Assert.Equal(HttpStatusCode.Created, add2.StatusCode);
        var planned2 = await add2.Content.ReadFromJsonAsync<PlannedRecipeDto>();
        Assert.NotNull(planned2);

        var list2 = await client.GetFromJsonAsync<ShoppingListSyncResponse>(
            $"/api/v1/households/{householdId}/shopping-list");
        Assert.NotNull(list2);
        var chicken2 = Assert.Single(list2.Items, i => i.ProductName == "Куряче філе охолоджене");
        Assert.Equal(350m, chicken2.Quantity);

        // 3. Update "Паста з курячим філе та томатами" to 2 servings (300g) -> total 500g
        var patch2 = await client.PatchAsJsonAsync(
            $"/api/v1/households/{householdId}/planned-recipes/{planned2.Id}",
            new UpdatePlannedRecipeRequest(2));
        Assert.Equal(HttpStatusCode.OK, patch2.StatusCode);

        var list3 = await client.GetFromJsonAsync<ShoppingListSyncResponse>(
            $"/api/v1/households/{householdId}/shopping-list");
        Assert.NotNull(list3);
        var chicken3 = Assert.Single(list3.Items, i => i.ProductName == "Куряче філе охолоджене");
        Assert.Equal(500m, chicken3.Quantity);
    }
}
