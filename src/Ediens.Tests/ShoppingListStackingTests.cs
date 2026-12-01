using System.Net;
using System.Net.Http.Json;
using Ediens.Api.Data;
using Ediens.Api.Entities;
using Ediens.Api.Features.Common;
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
}
