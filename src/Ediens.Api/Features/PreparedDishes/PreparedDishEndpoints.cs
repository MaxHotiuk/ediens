using System.Text.Json;
using Ediens.Api.Common.Domain;
using Ediens.Api.Common.Errors;
using Ediens.Api.Data;
using Ediens.Api.Entities;
using Ediens.Api.Features.Common;
using Ediens.Api.Features.Recipes;
using Ediens.Api.Features.ShoppingList;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;

namespace Ediens.Api.Features.PreparedDishes;

public static class PreparedDishEndpoints
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    public static IEndpointRouteBuilder MapPreparedDishEndpoints(this IEndpointRouteBuilder endpoints)
    {
        var group = endpoints.MapGroup("/api/v1/households/{id:guid}/prepared-dishes")
            .WithTags("PreparedDishes");

        // 1. GET /api/v1/households/{id}/prepared-dishes
        group.MapGet("", async (
            Guid id,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);
            if (!await HouseholdAccessValidator.IsMemberAsync(db, id, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    "You do not have access to this household.");
            }

            var dishes = await db.PreparedDishes
                .AsNoTracking()
                .Where(d => d.HouseholdId == id && d.RemainingServings > 0)
                .OrderByDescending(d => d.PreparedAt)
                .ToListAsync(ct);

            var items = dishes.Select(ToDto).ToList();
            return Results.Ok(new PreparedDishListResponse(id, items));
        })
        .WithName("GetPreparedDishes")
        .WithSummary("Отримати активні приготовані страви домогосподарства");

        // 2. POST /api/v1/households/{id}/prepared-dishes
        group.MapPost("", async (
            Guid id,
            PrepareRecipeRequest request,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);
            if (!await HouseholdAccessValidator.CanMutateAsync(db, id, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    "Only Owner or Member can prepare dishes in this household.");
            }

            if (request.Servings <= 0)
            {
                return EdiensResults.ValidationProblem(
                    context.Request.Path,
                    errors: new Dictionary<string, string[]>
                    {
                        ["servings"] = ["Servings must be greater than 0."]
                    });
            }

            var now = DateTime.UtcNow;
            var expiresAt = request.ExpiresAt.HasValue
                ? NormalizeUtc(request.ExpiresAt.Value)
                : now.AddDays(3);

            var recipe = await db.Recipes
                .Include(r => r.Ingredients)
                .ThenInclude(i => i.Product)
                .FirstOrDefaultAsync(r => r.Id == request.RecipeId, ct);

            if (recipe == null)
            {
                return EdiensResults.NotFound(
                    context.Request.Path,
                    $"Recipe with ID '{request.RecipeId}' was not found.",
                    resourceType: "Recipe",
                    resourceId: request.RecipeId.ToString());
            }

            if (recipe.HouseholdId.HasValue && recipe.HouseholdId.Value != id)
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    "You do not have access to this household recipe.");
            }

            PlannedRecipe? planned = null;
            if (request.PlannedRecipeId.HasValue)
            {
                planned = await db.PlannedRecipes
                    .FirstOrDefaultAsync(p => p.Id == request.PlannedRecipeId.Value && p.HouseholdId == id, ct);

                if (planned == null)
                {
                    return EdiensResults.NotFound(
                        context.Request.Path,
                        $"Planned recipe with ID '{request.PlannedRecipeId.Value}' was not found.",
                        resourceType: "PlannedRecipe",
                        resourceId: request.PlannedRecipeId.Value.ToString());
                }
            }

            var effectiveChosen = request.ChosenIngredients;
            if ((effectiveChosen == null || effectiveChosen.Count == 0) &&
                planned != null &&
                !string.IsNullOrWhiteSpace(planned.ChosenIngredientsJson))
            {
                effectiveChosen = DeserializeChosenIngredients(planned.ChosenIngredientsJson);
            }

            var (txError, createdDish) = await ExecuteInTransactionAsync<PreparedDish>(db, ct, async () =>
            {
                var resolvedIngredients = await ResolveRecipeIngredientsAsync(
                    db, id, recipe, request.Servings, effectiveChosen, now, ct);

                var (deductError, _) = await DeductIngredientsFefoAsync(
                    db, id, resolvedIngredients, request.Servings, recipe.Id, recipe.Title, context.Request.Path, now, ct);

                if (deductError != null)
                {
                    return (deductError, null);
                }

                var (calPerServing, protPerServing, fatPerServing, carbsPerServing) =
                    ComputePerServingMacros(resolvedIngredients, recipe);

                var chosenSnapshot = resolvedIngredients.Select(ing => new ChosenIngredientSelection(
                    RecipeIngredientId: ing.Id,
                    ProductId: ing.ProductId,
                    ProductName: ing.Product?.Name ?? string.Empty,
                    Quantity: ing.Quantity,
                    Unit: ing.Unit,
                    OptionGroupKey: ing.OptionGroupKey,
                    IsOptional: ing.IsOptional
                )).ToList();

                var dish = new PreparedDish
                {
                    Id = Guid.NewGuid(),
                    HouseholdId = id,
                    RecipeId = recipe.Id,
                    Name = recipe.Title,
                    TotalServings = request.Servings,
                    RemainingServings = request.Servings,
                    CaloriesPerServing = calPerServing,
                    ProteinPerServing = protPerServing,
                    FatPerServing = fatPerServing,
                    CarbsPerServing = carbsPerServing,
                    ChosenIngredientsJson = JsonSerializer.Serialize(chosenSnapshot, JsonOptions),
                    PreparedAt = now,
                    ExpiresAt = expiresAt,
                    PreparedByUserId = userId,
                    CreatedAt = now,
                    UpdatedAt = now
                };

                db.PreparedDishes.Add(dish);

                if (planned != null)
                {
                    planned.Servings -= request.Servings;
                    if (planned.Servings <= 0)
                    {
                        db.PlannedRecipes.Remove(planned);
                    }
                    else
                    {
                        planned.UpdatedAt = now;
                    }
                }

                await db.SaveChangesAsync(ct);
                await ShoppingListEndpoints.SyncFromPlannedInternalAsync(db, id, userId, ct);

                return (null, dish);
            });

            if (txError != null)
            {
                return txError;
            }

            var dto = ToDto(createdDish!);
            return Results.Created($"/api/v1/households/{id}/prepared-dishes/{dto.Id}", dto);
        })
        .WithName("PrepareRecipeDish")
        .WithSummary("Приготувати страву (заготовку) зі списанням інгредієнтів без створення запису в щоденнику харчування");

        // 3. PATCH /api/v1/households/{id}/prepared-dishes/{dishId}
        group.MapPatch("/{dishId:guid}", async (
            Guid id,
            Guid dishId,
            UpdatePreparedDishRequest request,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);
            if (!await HouseholdAccessValidator.CanMutateAsync(db, id, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    "Only Owner or Member can update prepared dishes in this household.");
            }

            var dish = await db.PreparedDishes
                .FirstOrDefaultAsync(d => d.Id == dishId && d.HouseholdId == id, ct);

            if (dish == null)
            {
                return EdiensResults.NotFound(
                    context.Request.Path,
                    $"Prepared dish with ID '{dishId}' was not found.",
                    resourceType: "PreparedDish",
                    resourceId: dishId.ToString());
            }

            if (request.RemainingServings < 0 || request.RemainingServings > dish.TotalServings)
            {
                return EdiensResults.ValidationProblem(
                    context.Request.Path,
                    errors: new Dictionary<string, string[]>
                    {
                        ["remainingServings"] = [$"RemainingServings must be between 0 and TotalServings ({dish.TotalServings})."]
                    });
            }

            dish.RemainingServings = request.RemainingServings;
            dish.UpdatedAt = DateTime.UtcNow;

            if (dish.RemainingServings == 0)
            {
                db.PreparedDishes.Remove(dish);
            }
            else if (!db.Database.IsRelational())
            {
                dish.Version += 1;
            }

            await db.SaveChangesAsync(ct);

            return Results.Ok(ToDto(dish));
        })
        .WithName("UpdatePreparedDish")
        .WithSummary("Оновити залишок порцій приготованої страви");

        // 4. DELETE /api/v1/households/{id}/prepared-dishes/{dishId}
        group.MapDelete("/{dishId:guid}", async (
            Guid id,
            Guid dishId,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);
            if (!await HouseholdAccessValidator.CanMutateAsync(db, id, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    "Only Owner or Member can delete prepared dishes in this household.");
            }

            var dish = await db.PreparedDishes
                .FirstOrDefaultAsync(d => d.Id == dishId && d.HouseholdId == id, ct);

            if (dish == null)
            {
                return EdiensResults.NotFound(
                    context.Request.Path,
                    $"Prepared dish with ID '{dishId}' was not found.",
                    resourceType: "PreparedDish",
                    resourceId: dishId.ToString());
            }

            db.PreparedDishes.Remove(dish);
            await db.SaveChangesAsync(ct);

            return Results.NoContent();
        })
        .WithName("DeletePreparedDish")
        .WithSummary("Видалити приготовану страву");

        return endpoints;
    }

    internal static async Task<List<RecipeIngredient>> ResolveRecipeIngredientsAsync(
        EdiensDbContext db,
        Guid householdId,
        Recipe recipe,
        decimal servings,
        List<ChosenIngredientSelection>? chosenIngredients,
        DateTime now,
        CancellationToken ct)
    {
        var chosenIds = chosenIngredients?
            .Select(c => c.RecipeIngredientId)
            .ToHashSet() ?? [];

        var hasOrGroups = recipe.Ingredients.Any(i => !string.IsNullOrWhiteSpace(i.OptionGroupKey));
        Dictionary<Guid, List<InventoryItem>>? stockByProduct = null;

        if (hasOrGroups)
        {
            var orProductIds = recipe.Ingredients
                .Where(i => !string.IsNullOrWhiteSpace(i.OptionGroupKey))
                .Select(i => i.ProductId)
                .Distinct()
                .ToList();

            var batches = await db.InventoryItems
                .AsNoTracking()
                .Where(i => i.HouseholdId == householdId && orProductIds.Contains(i.ProductId) && i.Quantity > 0 && i.ExpiresAt >= now)
                .ToListAsync(ct);

            stockByProduct = batches
                .GroupBy(b => b.ProductId)
                .ToDictionary(g => g.Key, g => g.ToList());
        }

        var blocks = recipe.Ingredients
            .GroupBy(i => string.IsNullOrWhiteSpace(i.OptionGroupKey)
                ? $"__single_{i.Id}"
                : i.OptionGroupKey.Trim().ToLowerInvariant());

        var resolved = new List<RecipeIngredient>();

        foreach (var block in blocks)
        {
            var items = block.OrderBy(i => i.SortOrder).ThenBy(i => i.ProductId).ToList();
            var isOrGroup = !string.IsNullOrWhiteSpace(items[0].OptionGroupKey);
            var blockIsOptional = items.All(i => i.IsOptional);

            if (!isOrGroup)
            {
                var single = items[0];
                if (!blockIsOptional || chosenIds.Contains(single.Id))
                {
                    resolved.Add(single);
                }
                continue;
            }

            // OR-group: check if caller explicitly selected one alternative
            var selected = items.FirstOrDefault(i => chosenIds.Contains(i.Id));
            if (selected != null)
            {
                resolved.Add(selected);
                continue;
            }

            if (blockIsOptional)
            {
                // Optional OR-group without explicit selection -> skip
                continue;
            }

            // Required OR-group without explicit selection -> pick first in-stock alternative, else first by SortOrder
            RecipeIngredient? defaultChoice = null;
            if (stockByProduct != null)
            {
                foreach (var candidate in items)
                {
                    if (!stockByProduct.TryGetValue(candidate.ProductId, out var productBatches))
                    {
                        continue;
                    }

                    var neededRaw = candidate.Quantity * servings;
                    if (!UnitHelper.TryNormalizeToBaseUnit(candidate.Unit, neededRaw, out var reqUnit, out var reqQty))
                    {
                        reqUnit = (candidate.Unit ?? "g").Trim().ToLowerInvariant();
                        reqQty = neededRaw;
                    }

                    decimal avail = 0m;
                    foreach (var b in productBatches)
                    {
                        if (UnitHelper.TryConvertQuantity(b.Quantity, b.Unit, reqUnit, out var conv))
                        {
                            avail += conv;
                        }
                    }

                    if (avail >= reqQty)
                    {
                        defaultChoice = candidate;
                        break;
                    }
                }
            }

            resolved.Add(defaultChoice ?? items[0]);
        }

        return resolved;
    }

    internal static async Task<(IResult? ErrorResult, List<CookedBatchDeduction> DeductedBatches)> DeductIngredientsFefoAsync(
        EdiensDbContext db,
        Guid householdId,
        List<RecipeIngredient> resolvedIngredients,
        decimal servings,
        Guid recipeId,
        string recipeTitle,
        PathString requestPath,
        DateTime now,
        CancellationToken ct)
    {
        var aggregated = new Dictionary<(Guid ProductId, string BaseUnit), (Product Product, decimal RequiredQty)>();

        foreach (var ing in resolvedIngredients)
        {
            var rawQty = ing.Quantity * servings;
            if (!UnitHelper.TryNormalizeToBaseUnit(ing.Unit, rawQty, out var baseUnit, out var baseQty))
            {
                baseUnit = (ing.Unit ?? "g").Trim().ToLowerInvariant();
                baseQty = rawQty;
            }

            var key = (ing.ProductId, baseUnit);
            if (aggregated.TryGetValue(key, out var existing))
            {
                aggregated[key] = (existing.Product, existing.RequiredQty + baseQty);
            }
            else
            {
                aggregated[key] = (ing.Product, baseQty);
            }
        }

        var missingList = new List<MissingIngredientItem>();
        var batchesByKey = new Dictionary<(Guid ProductId, string BaseUnit), List<InventoryItem>>();

        foreach (var (key, req) in aggregated)
        {
            var candidateBatches = await db.InventoryItems
                .Where(i => i.HouseholdId == householdId && i.ProductId == key.ProductId && i.Quantity > 0 && i.ExpiresAt >= now)
                .OrderBy(i => i.ExpiresAt)
                .ThenBy(i => i.CreatedAt)
                .ToListAsync(ct);

            batchesByKey[key] = candidateBatches;

            decimal availableInBaseUnit = 0m;
            foreach (var batch in candidateBatches)
            {
                if (UnitHelper.TryConvertQuantity(batch.Quantity, batch.Unit, key.BaseUnit, out var batchAvail))
                {
                    availableInBaseUnit += batchAvail;
                }
            }

            if (req.RequiredQty > 0m && availableInBaseUnit < req.RequiredQty)
            {
                missingList.Add(new MissingIngredientItem
                {
                    ProductId = key.ProductId,
                    ProductName = req.Product?.Name ?? "Продукт",
                    RequiredQuantity = Math.Round(req.RequiredQty, 2),
                    AvailableQuantity = Math.Round(availableInBaseUnit, 2),
                    Unit = key.BaseUnit,
                    Shortfall = Math.Round(req.RequiredQty - availableInBaseUnit, 2)
                });
            }
        }

        if (missingList.Count > 0)
        {
            return (
                EdiensResults.InsufficientInventory(
                    requestPath,
                    $"Cannot prepare '{recipeTitle}' for {servings} servings: missing {string.Join(", ", missingList.Select(m => $"{m.Shortfall}{m.Unit} {m.ProductName}"))}.",
                    recipeId,
                    (int)Math.Ceiling(servings),
                    missingList),
                []);
        }

        var deductedBatches = new List<CookedBatchDeduction>();

        foreach (var (key, req) in aggregated)
        {
            decimal remainingToDeduct = req.RequiredQty;
            var batches = batchesByKey[key];

            foreach (var batch in batches)
            {
                if (remainingToDeduct <= 0m) break;
                if (batch.Quantity <= 0m) continue;

                if (!UnitHelper.TryConvertQuantity(batch.Quantity, batch.Unit, key.BaseUnit, out var batchAvailInBase) || batchAvailInBase <= 0m)
                {
                    continue;
                }

                decimal takeInBase = Math.Min(batchAvailInBase, remainingToDeduct);
                if (!UnitHelper.TryConvertQuantity(takeInBase, key.BaseUnit, batch.Unit, out var deductInBatchUnit))
                {
                    continue;
                }

                deductInBatchUnit = Math.Min(batch.Quantity, Math.Round(deductInBatchUnit, 4));
                batch.Quantity -= deductInBatchUnit;
                batch.UpdatedAt = now;

                if (batch.Quantity <= 0m)
                {
                    batch.Quantity = 0m;
                    db.InventoryItems.Remove(batch);
                }
                else if (!db.Database.IsRelational())
                {
                    batch.Version += 1;
                }

                remainingToDeduct -= takeInBase;

                deductedBatches.Add(new CookedBatchDeduction(
                    BatchId: batch.Id,
                    ProductName: req.Product?.Name ?? "Продукт",
                    DeductedQuantity: Math.Round(deductInBatchUnit, 2),
                    RemainingQuantity: Math.Round(batch.Quantity, 2),
                    Unit: batch.Unit
                ));
            }
        }

        return (null, deductedBatches);
    }

    internal static (decimal Calories, decimal Protein, decimal Fat, decimal Carbs) ComputePerServingMacros(
        List<RecipeIngredient> resolvedIngredients,
        Recipe? fallbackRecipe = null)
    {
        if (resolvedIngredients.Count == 0 && fallbackRecipe != null)
        {
            return (
                Math.Round(fallbackRecipe.TotalCalories, 2),
                Math.Round(fallbackRecipe.TotalProtein, 2),
                Math.Round(fallbackRecipe.TotalFat, 2),
                Math.Round(fallbackRecipe.TotalCarbs, 2)
            );
        }

        decimal totalCal = 0m;
        decimal totalProt = 0m;
        decimal totalFat = 0m;
        decimal totalCarbs = 0m;

        foreach (var ing in resolvedIngredients)
        {
            if (ing.Product == null) continue;

            if (!UnitHelper.TryNormalizeToBaseUnit(ing.Unit, ing.Quantity, out var baseUnit, out var baseQty))
            {
                baseUnit = (ing.Unit ?? "g").Trim().ToLowerInvariant();
                baseQty = ing.Quantity;
            }

            decimal ratio = baseUnit == "pcs"
                ? baseQty * UnitHelper.GetPieceWeightRatio(ing.Product.Name)
                : baseQty / 100.0m;

            totalCal += ing.Product.CaloriesPer100g * ratio;
            totalProt += ing.Product.ProteinPer100g * ratio;
            totalFat += ing.Product.FatPer100g * ratio;
            totalCarbs += ing.Product.CarbsPer100g * ratio;
        }

        return (
            Math.Round(totalCal, 2),
            Math.Round(totalProt, 2),
            Math.Round(totalFat, 2),
            Math.Round(totalCarbs, 2)
        );
    }

    private static async Task<(IResult? ErrorResult, T? Result)> ExecuteInTransactionAsync<T>(
        EdiensDbContext db,
        CancellationToken ct,
        Func<Task<(IResult? ErrorResult, T? Result)>> operation)
        where T : class
    {
        if (!db.Database.IsRelational())
        {
            return await operation();
        }

        var strategy = db.Database.CreateExecutionStrategy();
        return await strategy.ExecuteAsync(async () =>
        {
            await using var transaction = await db.Database.BeginTransactionAsync(ct);
            var result = await operation();
            if (result.ErrorResult == null)
            {
                await transaction.CommitAsync(ct);
            }
            else
            {
                await transaction.RollbackAsync(ct);
            }
            return result;
        });
    }

    private static DateTime NormalizeUtc(DateTime dt) =>
        dt.Kind == DateTimeKind.Unspecified
            ? DateTime.SpecifyKind(dt, DateTimeKind.Utc)
            : dt.ToUniversalTime();

    private static List<ChosenIngredientSelection> DeserializeChosenIngredients(string? json)
    {
        if (string.IsNullOrWhiteSpace(json))
        {
            return [];
        }

        try
        {
            return JsonSerializer.Deserialize<List<ChosenIngredientSelection>>(json, JsonOptions) ?? [];
        }
        catch (JsonException)
        {
            return [];
        }
    }

    private static PreparedDishDto ToDto(PreparedDish dish) => new(
        Id: dish.Id,
        HouseholdId: dish.HouseholdId,
        RecipeId: dish.RecipeId,
        Name: dish.Name,
        TotalServings: dish.TotalServings,
        RemainingServings: dish.RemainingServings,
        CaloriesPerServing: dish.CaloriesPerServing,
        ProteinPerServing: dish.ProteinPerServing,
        FatPerServing: dish.FatPerServing,
        CarbsPerServing: dish.CarbsPerServing,
        ChosenIngredients: DeserializeChosenIngredients(dish.ChosenIngredientsJson),
        PreparedAt: dish.PreparedAt,
        ExpiresAt: dish.ExpiresAt,
        PreparedByUserId: dish.PreparedByUserId
    );
}
