using System.Text.Json;
using Ediens.Api.Common.Domain;
using Ediens.Api.Common.Errors;
using Ediens.Api.Data;
using Ediens.Api.Entities;
using Ediens.Api.Features.Common;
using Ediens.Api.Features.Meals;
using Ediens.Api.Features.ShoppingList;
using Ediens.Api.Middleware;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;

namespace Ediens.Api.Features.Recipes;

public static class RecipeEndpoints
{
    private static readonly string[] ValidMealTypes = ["Breakfast", "Lunch", "Dinner", "Snack"];

    public static IEndpointRouteBuilder MapRecipeEndpoints(this IEndpointRouteBuilder endpoints)
    {
        var group = endpoints.MapGroup("/api/v1/recipes")
            .WithTags("Recipes");

        // 1. GET /api/v1/recipes/recommendations
        group.MapGet("/recommendations", async (
            Guid householdId,
            int? maxPrepTimeMinutes,
            int? limit,
            bool? expiringOnly,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);

            if (!await HouseholdAccessValidator.IsMemberAsync(db, householdId, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user is not a registered member of household '{householdId}'.",
                    householdId: householdId,
                    requiredRole: HouseholdAccessValidator.RoleMember);
            }

            var limitCount = (limit.HasValue && limit.Value > 0) ? Math.Min(limit.Value, 50) : 10;
            var now = DateTime.UtcNow;

            // Завантажуємо лише не прострочені активні запаси та вже заплановані рецепти
            var inventoryItems = await db.InventoryItems
                .Include(i => i.Product)
                .Where(i => i.HouseholdId == householdId && i.Quantity > 0 && i.ExpiresAt >= now)
                .ToListAsync(ct);

            var plannedRecipes = await db.PlannedRecipes
                .Include(p => p.Recipe)
                .ThenInclude(r => r.Ingredients)
                .ThenInclude(i => i.Product)
                .Where(p => p.HouseholdId == householdId)
                .ToListAsync(ct);

            var reservationTracker = new InventoryReservationTracker(inventoryItems, now);
            reservationTracker.ReservePlannedRecipes(plannedRecipes);

            // Залишок добового макро-бюджету користувача для SRS FR-07 MacroBudgetFit
            var remainingBudget = await GetRemainingMacroBudgetAsync(db, userId, now, ct);

            // Завантажуємо рецепти з їхніми інгредієнтами
            var query = db.Recipes
                .Include(r => r.Ingredients)
                .ThenInclude(ing => ing.Product)
                .Where(r => r.HouseholdId == null || r.HouseholdId == householdId);

            if (maxPrepTimeMinutes.HasValue && maxPrepTimeMinutes.Value > 0)
            {
                query = query.Where(r => r.PrepTimeMinutes <= maxPrepTimeMinutes.Value);
            }

            var allRecipes = await query.ToListAsync(ct);
            var recommendations = new List<RecipeRecommendationItem>();

            foreach (var recipe in allRecipes)
            {
                int expiringCount = 0;
                decimal expiringWeightSum = 0m;
                var ingredientPairs = new List<(RecipeIngredient Entity, RecipeIngredientDto Dto)>();

                foreach (var ingredient in recipe.Ingredients)
                {
                    var (availableQty, hasExpiring, hasCriticalExpiring, availabilityStatus) = reservationTracker.CheckAndReserve(
                        ingredient.ProductId,
                        ingredient.Product?.Name,
                        ingredient.Unit,
                        ingredient.Quantity,
                        reserve: false,
                        isUnmeasured: ingredient.IsUnmeasured);

                    bool isAvailable = availabilityStatus != "Missing";

                    ingredientPairs.Add((ingredient, new RecipeIngredientDto(
                        ProductId: ingredient.ProductId,
                        ProductName: ingredient.Product?.Name ?? "Інгредієнт",
                        Quantity: ingredient.Quantity,
                        Unit: ingredient.Unit,
                        IsAvailable: isAvailable,
                        AvailableQuantity: availableQty,
                        IsOptional: ingredient.IsOptional,
                        OptionGroupKey: ingredient.OptionGroupKey,
                        GroupLabel: ingredient.GroupLabel,
                        SortOrder: ingredient.SortOrder,
                        IsUnmeasured: ingredient.IsUnmeasured,
                        AvailabilityStatus: availabilityStatus
                    )));

                    // Пріоритезуємо партії < 24 год (подвійна вага) та < 72 год
                    if (hasExpiring)
                    {
                        expiringCount++;
                        expiringWeightSum += hasCriticalExpiring ? 2.0m : 1.0m;
                    }
                }

                var (ingredientDtos, missingCount) = SortIngredientsMissingFirst(ingredientPairs);
                bool canCookImmediately = (missingCount == 0);

                decimal expiringStockMatch = recipe.Ingredients.Count > 0
                    ? Math.Min(1.0m, expiringWeightSum / recipe.Ingredients.Count)
                    : 0m;

                decimal macroBudgetFit = ComputeMacroBudgetFit(recipe, remainingBudget);

                // Формула SRS FR-07: w1 = 0.45 (ExpiringStockMatch), w2 = 0.35 (MacroBudgetFit), w3 = 0.20 (MissingIngredientsCount)
                decimal rawScore = 20.0m + (45.0m * expiringStockMatch) + (35.0m * macroBudgetFit) - (20.0m * missingCount);
                decimal matchScore = Math.Clamp(rawScore, 5.0m, 99.5m);

                recommendations.Add(new RecipeRecommendationItem(
                    RecipeId: recipe.Id,
                    Title: recipe.Title,
                    Instructions: recipe.Instructions,
                    PrepTimeMinutes: recipe.PrepTimeMinutes,
                    Calories: recipe.TotalCalories,
                    Protein: recipe.TotalProtein,
                    Fat: recipe.TotalFat,
                    Carbs: recipe.TotalCarbs,
                    MatchScore: Math.Round(matchScore, 1),
                    ExpiringIngredientsCount: expiringCount,
                    MissingIngredientsCount: missingCount,
                    CanCookImmediately: canCookImmediately,
                    Ingredients: ingredientDtos,
                    MacroBudgetFitScore: Math.Round(macroBudgetFit * 100.0m, 1)
                ));
            }

            var orderedQuery = expiringOnly == true
                ? recommendations
                    .Where(r => r.ExpiringIngredientsCount > 0)
                    .OrderByDescending(r => r.ExpiringIngredientsCount)
                    .ThenByDescending(r => r.MatchScore)
                : recommendations
                    .OrderByDescending(r => r.MatchScore);

            var orderedList = orderedQuery
                .Take(limitCount)
                .ToList();

            var response = new RecipeRecommendationListResponse(
                HouseholdId: householdId,
                GeneratedAt: DateTime.UtcNow,
                Recommendations: orderedList
            );

            return Results.Ok(response);
        })
        .RequireRateLimiting(RateLimiterExtensions.SlidingPolicyName)
        .WithName("GetRecipeRecommendations")
        .WithSummary("Отримати рекомендації страв на основі FEFO-запасів та КБЖВ");

        // 2. POST /api/v1/recipes/{id}/cook
        group.MapPost("/{id:guid}/cook", async (
            Guid id,
            CookRecipeRequest request,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);

            if (request.Servings < 1 || request.Servings > 20)
            {
                return EdiensResults.ValidationProblem(
                    context.Request.Path,
                    errors: new Dictionary<string, string[]>
                    {
                        ["servings"] = ["Servings must be between 1 and 20."]
                    });
            }

            if (!TryNormalizeMealType(request.MealType, out var normalizedMealType))
            {
                return EdiensResults.ValidationProblem(
                    context.Request.Path,
                    errors: new Dictionary<string, string[]>
                    {
                        ["mealType"] = [$"MealType '{request.MealType}' is invalid. Permitted: Breakfast, Lunch, Dinner, Snack."]
                    });
            }

            var recipe = await db.Recipes
                .Include(r => r.Ingredients)
                .ThenInclude(ing => ing.Product)
                .FirstOrDefaultAsync(r => r.Id == id, ct);

            if (recipe == null)
            {
                return EdiensResults.NotFound(
                    context.Request.Path,
                    $"Recipe '{id}' could not be found.",
                    resourceType: "Recipe",
                    resourceId: id.ToString());
            }

            if (recipe.HouseholdId.HasValue && recipe.HouseholdId.Value != request.HouseholdId)
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"Recipe '{id}' belongs to another household.",
                    householdId: recipe.HouseholdId.Value);
            }

            if (!await HouseholdAccessValidator.CanMutateAsync(db, request.HouseholdId, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user cannot mutate inventory in household '{request.HouseholdId}'.",
                    householdId: request.HouseholdId,
                    requiredRole: HouseholdAccessValidator.RoleMember);
            }

            var (cookError, response) = await ExecuteInTransactionAsync(db, ct, async () =>
            {
                var (error, cookResp) = await TryCookRecipeAsync(
                    db, recipe, request.HouseholdId, userId, request.Servings, normalizedMealType, context.Request.Path, ct);

                if (error != null)
                {
                    return (error, (CookRecipeResponse?)null);
                }

                await db.SaveChangesAsync(ct);
                return (null, cookResp);
            });

            if (cookError != null)
            {
                return cookError;
            }

            return Results.Ok(response);
        })
        .WithName("CookRecipe")
        .WithSummary("Атомарне приготування страви (1-Click Cook: FEFO списання + MealLog)");

        // 3. GET /api/v1/recipes/{id}
        group.MapGet("/{id:guid}", async (
            Guid id,
            Guid? householdId,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);

            var recipe = await db.Recipes
                .Include(r => r.Ingredients)
                .ThenInclude(i => i.Product)
                .FirstOrDefaultAsync(r => r.Id == id, ct);

            if (recipe == null)
            {
                return EdiensResults.NotFound(
                    context.Request.Path,
                    $"Recipe '{id}' could not be found.",
                    resourceType: "Recipe",
                    resourceId: id.ToString());
            }

            if (recipe.HouseholdId.HasValue &&
                !await HouseholdAccessValidator.IsMemberAsync(db, recipe.HouseholdId.Value, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user is not a registered member of household '{recipe.HouseholdId.Value}'.",
                    householdId: recipe.HouseholdId.Value,
                    requiredRole: HouseholdAccessValidator.RoleMember);
            }

            if (householdId.HasValue &&
                !await HouseholdAccessValidator.IsMemberAsync(db, householdId.Value, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user is not a registered member of household '{householdId.Value}'.",
                    householdId: householdId.Value,
                    requiredRole: HouseholdAccessValidator.RoleMember);
            }

            InventoryReservationTracker? reservationTracker = null;
            if (householdId.HasValue)
            {
                reservationTracker = await BuildReservationTrackerAsync(db, householdId.Value, recipe.Id, ct);
            }

            return Results.Ok(ToSummaryDto(recipe, reservationTracker));
        })
        .WithName("GetRecipeById")
        .WithSummary("Отримати деталі рецепту за ідентифікатором");

        // 4. GET /api/v1/recipes
        group.MapGet("", async (
            Guid? householdId,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);

            if (householdId.HasValue &&
                !await HouseholdAccessValidator.IsMemberAsync(db, householdId.Value, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user is not a registered member of household '{householdId.Value}'.",
                    householdId: householdId.Value,
                    requiredRole: HouseholdAccessValidator.RoleMember);
            }

            var recipes = await db.Recipes
                .Include(r => r.Ingredients)
                .ThenInclude(i => i.Product)
                .Where(r => r.HouseholdId == null || (householdId.HasValue && r.HouseholdId == householdId.Value))
                .OrderByDescending(r => r.CreatedAt)
                .ToListAsync(ct);

            if (!householdId.HasValue)
            {
                return Results.Ok(recipes.Select(r => ToSummaryDto(r)).ToList());
            }

            var (inventoryItems, plannedRecipes, now) =
                await LoadHouseholdInventoryAndPlannedAsync(db, householdId.Value, excludeRecipeId: null, ct);

            var plannedRecipeIds = plannedRecipes.Select(p => p.RecipeId).ToHashSet();
            var defaultTracker = new InventoryReservationTracker(inventoryItems, now);
            defaultTracker.ReservePlannedRecipes(plannedRecipes);

            var result = recipes.Select(r =>
            {
                if (!plannedRecipeIds.Contains(r.Id))
                {
                    return ToSummaryDto(r, defaultTracker);
                }

                // Evaluate planned recipe against reservations from OTHER planned recipes only
                var recipeTracker = new InventoryReservationTracker(inventoryItems, now);
                recipeTracker.ReservePlannedRecipes(plannedRecipes.Where(p => p.RecipeId != r.Id));
                return ToSummaryDto(r, recipeTracker);
            }).ToList();

            return Results.Ok(result);
        })
        .WithName("GetRecipes")
        .WithSummary("Отримати список рецептів");

        // 5. POST /api/v1/recipes
        group.MapPost("", async (
            CreateOrUpdateRecipeRequest request,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);

            var validationErrors = ValidateRecipeRequest(request, requireHouseholdId: true);
            if (validationErrors.Count > 0)
            {
                return EdiensResults.ValidationProblem(context.Request.Path, errors: validationErrors);
            }

            var householdId = request.HouseholdId!.Value;
            if (!await HouseholdAccessValidator.CanMutateAsync(db, householdId, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user cannot create recipes in household '{householdId}'.",
                    householdId: householdId,
                    requiredRole: HouseholdAccessValidator.RoleMember);
            }

            var now = DateTime.UtcNow;
            var recipe = new Recipe
            {
                Id = Guid.NewGuid(),
                HouseholdId = householdId,
                Title = request.Title.Trim(),
                Instructions = request.Instructions?.Trim() ?? string.Empty,
                PrepTimeMinutes = request.PrepTimeMinutes ?? 0,
                CreatedAt = now,
                UpdatedAt = now
            };

            var (ingredients, computedCalories, computedProtein, computedFat, computedCarbs) =
                await BuildIngredientsAndMacrosAsync(db, recipe.Id, request.Ingredients, ct);

            foreach (var ing in ingredients)
            {
                recipe.Ingredients.Add(ing);
            }

            recipe.TotalCalories = computedCalories;
            recipe.TotalProtein = computedProtein;
            recipe.TotalFat = computedFat;
            recipe.TotalCarbs = computedCarbs;

            db.Recipes.Add(recipe);
            await db.SaveChangesAsync(ct);

            return Results.Created($"/api/v1/recipes/{recipe.Id}", ToSummaryDto(recipe));
        })
        .WithName("CreateRecipe")
        .WithSummary("Створити новий рецепт");

        // 6. PUT /api/v1/recipes/{id}
        group.MapPut("/{id:guid}", async (
            Guid id,
            CreateOrUpdateRecipeRequest request,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);

            var validationErrors = ValidateRecipeRequest(request, requireHouseholdId: false);
            if (validationErrors.Count > 0)
            {
                return EdiensResults.ValidationProblem(context.Request.Path, errors: validationErrors);
            }

            var recipe = await db.Recipes
                .Include(r => r.Ingredients)
                .ThenInclude(i => i.Product)
                .FirstOrDefaultAsync(r => r.Id == id, ct);

            if (recipe == null)
            {
                return EdiensResults.NotFound(
                    context.Request.Path,
                    $"Recipe '{id}' could not be found.",
                    resourceType: "Recipe",
                    resourceId: id.ToString());
            }

            if (recipe.HouseholdId == null)
            {
                return EdiensResults.ProblemDetails(
                    StatusCodes.Status403Forbidden,
                    "Action forbidden.",
                    "Global seeded recipes are read-only and cannot be modified.",
                    ErrorCodes.ForbiddenAction,
                    context.Request.Path);
            }

            if (!await HouseholdAccessValidator.CanMutateAsync(db, recipe.HouseholdId.Value, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user cannot update recipes in household '{recipe.HouseholdId.Value}'.",
                    householdId: recipe.HouseholdId.Value,
                    requiredRole: HouseholdAccessValidator.RoleMember);
            }

            if (request.HouseholdId.HasValue && request.HouseholdId.Value != recipe.HouseholdId.Value)
            {
                return EdiensResults.ValidationProblem(
                    context.Request.Path,
                    errors: new Dictionary<string, string[]>
                    {
                        ["householdId"] = ["Changing HouseholdId of an existing recipe is not permitted."]
                    });
            }

            db.RecipeIngredients.RemoveRange(recipe.Ingredients);
            recipe.Ingredients.Clear();

            var (ingredients, computedCalories, computedProtein, computedFat, computedCarbs) =
                await BuildIngredientsAndMacrosAsync(db, recipe.Id, request.Ingredients, ct);

            foreach (var ing in ingredients)
            {
                recipe.Ingredients.Add(ing);
                db.RecipeIngredients.Add(ing);
            }

            recipe.Title = request.Title.Trim();
            recipe.Instructions = request.Instructions?.Trim() ?? string.Empty;
            recipe.PrepTimeMinutes = request.PrepTimeMinutes ?? 0;
            recipe.TotalCalories = computedCalories;
            recipe.TotalProtein = computedProtein;
            recipe.TotalFat = computedFat;
            recipe.TotalCarbs = computedCarbs;
            recipe.UpdatedAt = DateTime.UtcNow;

            await db.SaveChangesAsync(ct);

            InventoryReservationTracker? reservationTracker = recipe.HouseholdId.HasValue
                ? await BuildReservationTrackerAsync(db, recipe.HouseholdId.Value, recipe.Id, ct)
                : null;

            return Results.Ok(ToSummaryDto(recipe, reservationTracker));
        })
        .WithName("UpdateRecipe")
        .WithSummary("Оновити рецепт");

        // 7. DELETE /api/v1/recipes/{id}
        group.MapDelete("/{id:guid}", async (
            Guid id,
            Guid? householdId,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);

            var recipe = await db.Recipes.FirstOrDefaultAsync(r => r.Id == id, ct);
            if (recipe == null)
            {
                return EdiensResults.NotFound(
                    context.Request.Path,
                    $"Recipe '{id}' could not be found.",
                    resourceType: "Recipe",
                    resourceId: id.ToString());
            }

            if (recipe.HouseholdId == null)
            {
                var canMutateHousehold = householdId.HasValue
                    ? await HouseholdAccessValidator.CanMutateAsync(db, householdId.Value, userId, ct)
                    : await db.HouseholdMembers.AnyAsync(
                        m => m.UserId == userId &&
                             (m.Role == HouseholdAccessValidator.RoleOwner || m.Role == HouseholdAccessValidator.RoleMember),
                        ct);

                if (!canMutateHousehold)
                {
                    return EdiensResults.Forbidden(
                        context.Request.Path,
                        "Only household members can delete recipes.",
                        householdId: householdId,
                        requiredRole: HouseholdAccessValidator.RoleMember);
                }
            }
            else
            {
                if (householdId.HasValue && householdId.Value != recipe.HouseholdId.Value)
                {
                    return EdiensResults.Forbidden(
                        context.Request.Path,
                        $"Recipe '{id}' does not belong to household '{householdId.Value}'.",
                        householdId: householdId.Value);
                }

                if (!await HouseholdAccessValidator.CanMutateAsync(db, recipe.HouseholdId.Value, userId, ct))
                {
                    return EdiensResults.Forbidden(
                        context.Request.Path,
                        $"The authenticated user cannot delete recipes in household '{recipe.HouseholdId.Value}'.",
                        householdId: recipe.HouseholdId.Value,
                        requiredRole: HouseholdAccessValidator.RoleMember);
                }
            }

            db.Recipes.Remove(recipe);
            await db.SaveChangesAsync(ct);

            return Results.NoContent();
        })
        .WithName("DeleteRecipe")
        .WithSummary("Видалити рецепт");

        // 8. Planned Recipes group: /api/v1/households/{id}/planned-recipes
        var plannedGroup = endpoints.MapGroup("/api/v1/households/{id:guid}/planned-recipes")
            .WithTags("PlannedRecipes");

        plannedGroup.MapGet("", async (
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
                    $"The authenticated user is not a registered member of household '{id}'.",
                    householdId: id,
                    requiredRole: HouseholdAccessValidator.RoleMember);
            }

            var planned = await db.PlannedRecipes
                .Include(p => p.Recipe)
                .ThenInclude(r => r.Ingredients)
                .ThenInclude(i => i.Product)
                .Where(p => p.HouseholdId == id)
                .OrderBy(p => p.PlannedDate ?? DateTime.MaxValue)
                .ThenByDescending(p => p.CreatedAt)
                .ToListAsync(ct);

            var now = DateTime.UtcNow;
            var inventoryItems = await db.InventoryItems
                .Include(i => i.Product)
                .Where(i => i.HouseholdId == id && i.Quantity > 0 && i.ExpiresAt >= now)
                .ToListAsync(ct);

            var result = ToPlannedRecipeDtos(planned, inventoryItems, now);
            return Results.Ok(result);
        })
        .WithName("GetPlannedRecipes")
        .WithSummary("Отримати заплановані рецепти домогосподарства");

        plannedGroup.MapPost("", async (
            Guid id,
            CreatePlannedRecipeRequest request,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);

            if (!await HouseholdAccessValidator.CanMutateAsync(db, id, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user cannot plan recipes in household '{id}'.",
                    householdId: id,
                    requiredRole: HouseholdAccessValidator.RoleMember);
            }

            var plannedValidationErrors = ValidatePlannedRecipeFields(request.Servings, servingsRequired: true, request.Notes);
            if (plannedValidationErrors.Count > 0)
            {
                return EdiensResults.ValidationProblem(context.Request.Path, errors: plannedValidationErrors);
            }

            var recipe = await db.Recipes
                .Include(r => r.Ingredients)
                .ThenInclude(i => i.Product)
                .FirstOrDefaultAsync(r => r.Id == request.RecipeId, ct);

            if (recipe == null)
            {
                return EdiensResults.NotFound(
                    context.Request.Path,
                    $"Recipe '{request.RecipeId}' could not be found.",
                    resourceType: "Recipe",
                    resourceId: request.RecipeId.ToString());
            }

            if (recipe.HouseholdId.HasValue && recipe.HouseholdId.Value != id)
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"Recipe '{request.RecipeId}' belongs to another household.",
                    householdId: recipe.HouseholdId.Value);
            }

            var now = DateTime.UtcNow;
            var inventoryItems = await db.InventoryItems
                .Include(i => i.Product)
                .Where(i => i.HouseholdId == id && i.Quantity > 0 && i.ExpiresAt >= now)
                .ToListAsync(ct);

            var existingCandidates = await db.PlannedRecipes
                .Include(p => p.Recipe)
                .ThenInclude(r => r.Ingredients)
                .ThenInclude(i => i.Product)
                .Where(p => p.HouseholdId == id && p.RecipeId == request.RecipeId)
                .ToListAsync(ct);

            var existing = existingCandidates.FirstOrDefault(p =>
                AreChosenIngredientsEqual(p.ChosenIngredientsJson, request.ChosenIngredients));

            if (existing != null)
            {
                existing.Servings += request.Servings;
                if (request.PlannedDate.HasValue)
                {
                    existing.PlannedDate = request.PlannedDate.Value.ToUniversalTime();
                }
                if (request.Notes != null)
                {
                    existing.Notes = request.Notes.Trim();
                }
                existing.UpdatedAt = now;

                await db.SaveChangesAsync(ct);
                await ShoppingListEndpoints.SyncFromPlannedInternalAsync(db, id, userId, ct);

                var allPlanned = await db.PlannedRecipes
                    .Include(p => p.Recipe)
                    .ThenInclude(r => r.Ingredients)
                    .ThenInclude(i => i.Product)
                    .Where(p => p.HouseholdId == id)
                    .ToListAsync(ct);
                var updatedDto = ToPlannedRecipeDtos(allPlanned, inventoryItems, now)
                    .First(p => p.Id == existing.Id);
                return Results.Ok(updatedDto);
            }

            var planned = new PlannedRecipe
            {
                Id = Guid.NewGuid(),
                HouseholdId = id,
                RecipeId = request.RecipeId,
                Recipe = recipe,
                Servings = request.Servings,
                PlannedDate = request.PlannedDate?.ToUniversalTime(),
                Notes = request.Notes?.Trim(),
                ChosenIngredientsJson = SerializeChosenIngredients(request.ChosenIngredients),
                CreatedAt = now,
                UpdatedAt = now
            };

            db.PlannedRecipes.Add(planned);
            await db.SaveChangesAsync(ct);
            await ShoppingListEndpoints.SyncFromPlannedInternalAsync(db, id, userId, ct);

            var allPlannedAfterAdd = await db.PlannedRecipes
                .Include(p => p.Recipe)
                .ThenInclude(r => r.Ingredients)
                .ThenInclude(i => i.Product)
                .Where(p => p.HouseholdId == id)
                .ToListAsync(ct);
            var createdDto = ToPlannedRecipeDtos(allPlannedAfterAdd, inventoryItems, now)
                .First(p => p.Id == planned.Id);

            return Results.Created(
                $"/api/v1/households/{id}/planned-recipes/{planned.Id}",
                createdDto);
        })
        .WithName("AddPlannedRecipe")
        .WithSummary("Додати рецепт до плану харчування");

        plannedGroup.MapPatch("/{plannedId:guid}", async (
            Guid id,
            Guid plannedId,
            UpdatePlannedRecipeRequest request,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);

            if (!await HouseholdAccessValidator.CanMutateAsync(db, id, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user cannot update planned recipes in household '{id}'.",
                    householdId: id,
                    requiredRole: HouseholdAccessValidator.RoleMember);
            }

            var plannedValidationErrors = ValidatePlannedRecipeFields(request.Servings, servingsRequired: false, request.Notes);
            if (plannedValidationErrors.Count > 0)
            {
                return EdiensResults.ValidationProblem(context.Request.Path, errors: plannedValidationErrors);
            }

            var planned = await db.PlannedRecipes
                .Include(p => p.Recipe)
                .ThenInclude(r => r.Ingredients)
                .ThenInclude(i => i.Product)
                .FirstOrDefaultAsync(p => p.Id == plannedId && p.HouseholdId == id, ct);

            if (planned == null)
            {
                return EdiensResults.NotFound(
                    context.Request.Path,
                    $"Planned recipe '{plannedId}' could not be found.",
                    resourceType: "PlannedRecipe",
                    resourceId: plannedId.ToString());
            }

            if (request.Servings.HasValue)
            {
                planned.Servings = request.Servings.Value;
            }
            if (request.PlannedDate.HasValue)
            {
                planned.PlannedDate = request.PlannedDate.Value.ToUniversalTime();
            }
            if (request.Notes != null)
            {
                planned.Notes = request.Notes.Trim();
            }
            if (request.ChosenIngredients != null)
            {
                planned.ChosenIngredientsJson = SerializeChosenIngredients(request.ChosenIngredients);
            }
            planned.UpdatedAt = DateTime.UtcNow;

            await db.SaveChangesAsync(ct);
            await ShoppingListEndpoints.SyncFromPlannedInternalAsync(db, id, userId, ct);

            var now = DateTime.UtcNow;
            var inventoryItems = await db.InventoryItems
                .Include(i => i.Product)
                .Where(i => i.HouseholdId == id && i.Quantity > 0 && i.ExpiresAt >= now)
                .ToListAsync(ct);

            var allPlanned = await db.PlannedRecipes
                .Include(p => p.Recipe)
                .ThenInclude(r => r.Ingredients)
                .ThenInclude(i => i.Product)
                .Where(p => p.HouseholdId == id)
                .ToListAsync(ct);

            var updatedDto = ToPlannedRecipeDtos(allPlanned, inventoryItems, now)
                .First(p => p.Id == planned.Id);

            return Results.Ok(updatedDto);
        })
        .WithName("UpdatePlannedRecipe")
        .WithSummary("Оновити запланований рецепт");

        plannedGroup.MapDelete("/{plannedId:guid}", async (
            Guid id,
            Guid plannedId,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);

            if (!await HouseholdAccessValidator.CanMutateAsync(db, id, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user cannot delete planned recipes in household '{id}'.",
                    householdId: id,
                    requiredRole: HouseholdAccessValidator.RoleMember);
            }

            var planned = await db.PlannedRecipes
                .FirstOrDefaultAsync(p => p.Id == plannedId && p.HouseholdId == id, ct);

            if (planned == null)
            {
                return EdiensResults.NotFound(
                    context.Request.Path,
                    $"Planned recipe '{plannedId}' could not be found.",
                    resourceType: "PlannedRecipe",
                    resourceId: plannedId.ToString());
            }

            db.PlannedRecipes.Remove(planned);
            await db.SaveChangesAsync(ct);
            await ShoppingListEndpoints.SyncFromPlannedInternalAsync(db, id, userId, ct);

            return Results.NoContent();
        })
        .WithName("DeletePlannedRecipe")
        .WithSummary("Видалити запланований рецепт");

        plannedGroup.MapDelete("", async (
            Guid id,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);

            if (!await HouseholdAccessValidator.CanMutateAsync(db, id, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user cannot clear planned recipes in household '{id}'.",
                    householdId: id,
                    requiredRole: HouseholdAccessValidator.RoleMember);
            }

            var planned = await db.PlannedRecipes
                .Where(p => p.HouseholdId == id)
                .ToListAsync(ct);

            if (planned.Count > 0)
            {
                db.PlannedRecipes.RemoveRange(planned);
                await db.SaveChangesAsync(ct);
                await ShoppingListEndpoints.SyncFromPlannedInternalAsync(db, id, userId, ct);
            }

            return Results.NoContent();
        })
        .WithName("ClearPlannedRecipes")
        .WithSummary("Очистити всі заплановані рецепти домогосподарства без списання запасів");

        plannedGroup.MapPost("/{plannedId:guid}/consume", async (
            Guid id,
            Guid plannedId,
            ConsumePlannedRecipeRequest? request,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);

            if (!await HouseholdAccessValidator.CanMutateAsync(db, id, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user cannot consume planned recipes in household '{id}'.",
                    householdId: id,
                    requiredRole: HouseholdAccessValidator.RoleMember);
            }

            var requestedMealType = string.IsNullOrWhiteSpace(request?.MealType) ? "Dinner" : request.MealType;
            if (!TryNormalizeMealType(requestedMealType, out var normalizedMealType))
            {
                return EdiensResults.ValidationProblem(
                    context.Request.Path,
                    errors: new Dictionary<string, string[]>
                    {
                        ["mealType"] = [$"MealType '{request?.MealType}' is invalid. Permitted: Breakfast, Lunch, Dinner, Snack."]
                    });
            }

            var (consumeError, response) = await ExecuteInTransactionAsync(db, ct, async () =>
            {
                var planned = await db.PlannedRecipes
                    .Include(p => p.Recipe)
                    .ThenInclude(r => r.Ingredients)
                    .ThenInclude(i => i.Product)
                    .FirstOrDefaultAsync(p => p.Id == plannedId && p.HouseholdId == id, ct);

                if (planned == null)
                {
                    return (
                        EdiensResults.NotFound(
                            context.Request.Path,
                            $"Planned recipe '{plannedId}' could not be found.",
                            resourceType: "PlannedRecipe",
                            resourceId: plannedId.ToString()),
                        (ConsumePlannedRecipeResponse?)null);
                }

                int servingsToConsume = request?.Servings ?? planned.Servings;
                if (servingsToConsume < 1 || servingsToConsume > planned.Servings)
                {
                    return (
                        EdiensResults.ValidationProblem(
                            context.Request.Path,
                            errors: new Dictionary<string, string[]>
                            {
                                ["servings"] = [$"Servings must be between 1 and {planned.Servings}."]
                            }),
                        (ConsumePlannedRecipeResponse?)null);
                }

                var (cookError, cookResponse) = await TryCookRecipeAsync(
                    db, planned.Recipe, id, userId, servingsToConsume, normalizedMealType, context.Request.Path, ct);

                if (cookError != null)
                {
                    return (cookError, (ConsumePlannedRecipeResponse?)null);
                }

                int remainingPlannedServings = Math.Max(0, planned.Servings - servingsToConsume);
                if (servingsToConsume >= planned.Servings)
                {
                    db.PlannedRecipes.Remove(planned);
                }
                else
                {
                    planned.Servings = remainingPlannedServings;
                    planned.UpdatedAt = DateTime.UtcNow;
                }

                await db.SaveChangesAsync(ct);
                await ShoppingListEndpoints.SyncFromPlannedInternalAsync(db, id, userId, ct);

                return (
                    null,
                    new ConsumePlannedRecipeResponse(
                        RecipeId: planned.RecipeId,
                        ServingsConsumed: servingsToConsume,
                        RemainingPlannedServings: remainingPlannedServings,
                        MealType: normalizedMealType,
                        LoggedMacros: cookResponse!.LoggedMacros));
            });

            if (consumeError != null)
            {
                return consumeError;
            }

            return Results.Ok(response);
        })
        .WithName("ConsumePlannedRecipe")
        .WithSummary("Приготувати та списати порції запланованого рецепту за принципом FEFO");

        return endpoints;
    }

    private static async Task<(IResult? ErrorResult, T? Result)> ExecuteInTransactionAsync<T>(
        EdiensDbContext db,
        CancellationToken ct,
        Func<Task<(IResult? ErrorResult, T? Result)>> operation)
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

    private sealed class IngredientRequirement
    {
        public Guid ProductId { get; init; }
        public string Unit { get; init; } = "g";
        public Product Product { get; init; } = null!;
        public decimal RequiredQuantity { get; set; }
        public decimal TotalDesiredQuantity { get; set; }
    }

    private static async Task<(IResult? ErrorResult, CookRecipeResponse? Response)> TryCookRecipeAsync(
        EdiensDbContext db,
        Recipe recipe,
        Guid householdId,
        Guid userId,
        int servings,
        string mealType,
        PathString requestPath,
        CancellationToken ct)
    {
        var now = DateTime.UtcNow;
        var aggregated = new Dictionary<(Guid ProductId, string BaseUnit), IngredientRequirement>();
        var unmeasuredByProduct = new Dictionary<Guid, (Product Product, bool IsRequired)>();

        foreach (var ing in recipe.Ingredients)
        {
            if (ing.IsUnmeasured)
            {
                if (unmeasuredByProduct.TryGetValue(ing.ProductId, out var existingU))
                {
                    unmeasuredByProduct[ing.ProductId] = (existingU.Product, existingU.IsRequired || !ing.IsOptional);
                }
                else
                {
                    unmeasuredByProduct[ing.ProductId] = (ing.Product, !ing.IsOptional);
                }
                continue;
            }

            var rawQty = (ing.Quantity ?? 0m) * servings;
            string baseUnit;
            decimal baseQty;
            if (!UnitHelper.TryNormalizeToBaseUnit(ing.Unit, rawQty, out baseUnit, out baseQty))
            {
                baseUnit = (ing.Unit ?? "g").Trim().ToLowerInvariant();
                baseQty = rawQty;
            }

            var key = (ing.ProductId, baseUnit);
            if (!aggregated.TryGetValue(key, out var req))
            {
                req = new IngredientRequirement
                {
                    ProductId = ing.ProductId,
                    Unit = baseUnit,
                    Product = ing.Product
                };
                aggregated[key] = req;
            }

            req.TotalDesiredQuantity += baseQty;
            if (!ing.IsOptional)
            {
                req.RequiredQuantity += baseQty;
            }
        }

        var missingList = new List<MissingIngredientItem>();
        var batchesByKey = new Dictionary<(Guid ProductId, string BaseUnit), List<InventoryItem>>();
        var unmeasuredBatchesByProduct = new Dictionary<Guid, List<InventoryItem>>();

        foreach (var (productId, req) in unmeasuredByProduct)
        {
            var candidateBatches = await db.InventoryItems
                .Where(i => i.HouseholdId == householdId && i.ProductId == productId && i.Quantity > 0 && i.ExpiresAt >= now)
                .OrderBy(i => i.ExpiresAt)
                .ThenBy(i => i.CreatedAt)
                .ToListAsync(ct);

            unmeasuredBatchesByProduct[productId] = candidateBatches;

            if (candidateBatches.Count == 0 && req.IsRequired)
            {
                missingList.Add(new MissingIngredientItem
                {
                    ProductId = productId,
                    ProductName = req.Product.Name,
                    RequiredQuantity = 1m,
                    AvailableQuantity = 0m,
                    Unit = "pcs",
                    Shortfall = 1m
                });
            }
        }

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
                if (UnitHelper.TryConvertQuantity(batch.Quantity, batch.Unit, req.Unit, out var batchAvail))
                {
                    availableInBaseUnit += batchAvail;
                }
            }

            if (req.RequiredQuantity > 0m && availableInBaseUnit < req.RequiredQuantity)
            {
                missingList.Add(new MissingIngredientItem
                {
                    ProductId = key.ProductId,
                    ProductName = req.Product.Name,
                    RequiredQuantity = Math.Round(req.RequiredQuantity, 2),
                    AvailableQuantity = Math.Round(availableInBaseUnit, 2),
                    Unit = req.Unit,
                    Shortfall = Math.Round(req.RequiredQuantity - availableInBaseUnit, 2)
                });
            }
        }

        if (missingList.Count > 0)
        {
            return (
                EdiensResults.InsufficientInventory(
                    requestPath,
                    $"Cannot cook recipe '{recipe.Title}' for {servings} servings: missing {string.Join(", ", missingList.Select(m => $"{m.Shortfall}{m.Unit} {m.ProductName}"))}.",
                    recipe.Id,
                    servings,
                    missingList),
                null);
        }

        var deductedBatches = new List<CookedBatchDeduction>();
        var actualDeductedByKey = new Dictionary<(Guid ProductId, string BaseUnit), decimal>();

        foreach (var (_, batches) in unmeasuredBatchesByProduct)
        {
            if (batches.Count == 0) continue;
            if (batches.Any(b => b.OpenedAt != null)) continue;

            var targetBatch = batches[0];
            targetBatch.OpenedAt = now;
            targetBatch.IsQuantityApproximate = true;
            targetBatch.UpdatedAt = now;
            if (!db.Database.IsRelational())
            {
                targetBatch.Version += 1;
            }
        }

        foreach (var (key, req) in aggregated)
        {
            decimal remainingToDeduct = req.TotalDesiredQuantity;
            decimal actualDeducted = 0m;
            var batches = batchesByKey[key];

            foreach (var batch in batches)
            {
                if (remainingToDeduct <= 0m) break;
                if (batch.Quantity <= 0m) continue;

                if (!UnitHelper.TryConvertQuantity(batch.Quantity, batch.Unit, req.Unit, out var batchAvailInBase) || batchAvailInBase <= 0m)
                {
                    continue;
                }

                decimal takeInBase = Math.Min(batchAvailInBase, remainingToDeduct);
                if (!UnitHelper.TryConvertQuantity(takeInBase, req.Unit, batch.Unit, out var deductInBatchUnit))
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
                actualDeducted += takeInBase;

                deductedBatches.Add(new CookedBatchDeduction(
                    BatchId: batch.Id,
                    ProductName: req.Product.Name,
                    DeductedQuantity: Math.Round(deductInBatchUnit, 2),
                    RemainingQuantity: Math.Round(batch.Quantity, 2),
                    Unit: batch.Unit
                ));
            }

            actualDeductedByKey[key] = actualDeducted;
        }

        decimal mealCalories = Math.Round(recipe.TotalCalories * servings, 1);
        decimal mealProtein = Math.Round(recipe.TotalProtein * servings, 1);
        decimal mealFat = Math.Round(recipe.TotalFat * servings, 1);
        decimal mealCarbs = Math.Round(recipe.TotalCarbs * servings, 1);

        var mealLogId = Guid.NewGuid();
        var mealLog = new MealLog
        {
            Id = mealLogId,
            UserId = userId,
            MealType = mealType,
            LoggedAt = now,
            Calories = mealCalories,
            Protein = mealProtein,
            Fat = mealFat,
            Carbs = mealCarbs,
            CreatedAt = now
        };

        foreach (var (key, req) in aggregated)
        {
            var actualQty = actualDeductedByKey.GetValueOrDefault(key, 0m);
            if (actualQty <= 0m)
            {
                continue;
            }

            decimal ratio = req.Unit.Equals("pcs", StringComparison.OrdinalIgnoreCase)
                ? actualQty * UnitHelper.GetPieceWeightRatio(req.Product.Name)
                : actualQty / 100.0m;

            mealLog.Items.Add(new MealLogItem
            {
                Id = Guid.NewGuid(),
                MealLogId = mealLogId,
                ProductId = key.ProductId,
                Quantity = Math.Round(actualQty, 2),
                Unit = req.Unit,
                Calories = Math.Round(req.Product.CaloriesPer100g * ratio, 1),
                Protein = Math.Round(req.Product.ProteinPer100g * ratio, 1),
                Fat = Math.Round(req.Product.FatPer100g * ratio, 1),
                Carbs = Math.Round(req.Product.CarbsPer100g * ratio, 1)
            });
        }

        db.MealLogs.Add(mealLog);

        return (
            null,
            new CookRecipeResponse(
                RecipeId: recipe.Id,
                MealLogId: mealLogId,
                ServingsCooked: servings,
                DeductedBatches: deductedBatches,
                LoggedMacros: new MacroBudgetValues(mealCalories, mealProtein, mealFat, mealCarbs),
                MealType: mealType));
    }

    private static bool TryNormalizeMealType(string? mealType, out string normalized)
    {
        var match = ValidMealTypes.FirstOrDefault(
            t => string.Equals(t, mealType?.Trim(), StringComparison.OrdinalIgnoreCase));
        if (match == null)
        {
            normalized = string.Empty;
            return false;
        }
        normalized = match;
        return true;
    }

    private static async Task<(decimal Calories, decimal Protein, decimal Fat, decimal Carbs, decimal RemCalories, decimal RemProtein, decimal RemFat, decimal RemCarbs)>
        GetRemainingMacroBudgetAsync(EdiensDbContext db, Guid userId, DateTime now, CancellationToken ct)
    {
        var today = DateOnly.FromDateTime(now);
        var target = await db.NutritionTargets
            .Where(t => t.UserId == userId && t.EffectiveFrom <= today)
            .OrderByDescending(t => t.EffectiveFrom)
            .ThenByDescending(t => t.CreatedAt)
            .FirstOrDefaultAsync(ct);

        decimal targetCal = target?.TargetCalories ?? 2200m;
        decimal targetProt = target?.TargetProtein ?? 160m;
        decimal targetFat = target?.TargetFat ?? 65m;
        decimal targetCarbs = target?.TargetCarbs ?? 240m;

        var dayStart = now.Date;
        var dayEnd = dayStart.AddDays(1);
        var mealsToday = await db.MealLogs
            .Where(m => m.UserId == userId && m.LoggedAt >= dayStart && m.LoggedAt < dayEnd)
            .ToListAsync(ct);

        decimal remCal = Math.Max(0m, targetCal - mealsToday.Sum(m => m.Calories));
        decimal remProt = Math.Max(0m, targetProt - mealsToday.Sum(m => m.Protein));
        decimal remFat = Math.Max(0m, targetFat - mealsToday.Sum(m => m.Fat));
        decimal remCarbs = Math.Max(0m, targetCarbs - mealsToday.Sum(m => m.Carbs));

        return (targetCal, targetProt, targetFat, targetCarbs, remCal, remProt, remFat, remCarbs);
    }

    private static decimal ComputeMacroBudgetFit(
        Recipe recipe,
        (decimal Calories, decimal Protein, decimal Fat, decimal Carbs, decimal RemCalories, decimal RemProtein, decimal RemFat, decimal RemCarbs) budget)
    {
        double dE = budget.Calories > 0 ? (double)(budget.RemCalories - recipe.TotalCalories) / (double)budget.Calories : 0.0;
        double dP = budget.Protein > 0 ? (double)(budget.RemProtein - recipe.TotalProtein) / (double)budget.Protein : 0.0;
        double dF = budget.Fat > 0 ? (double)(budget.RemFat - recipe.TotalFat) / (double)budget.Fat : 0.0;
        double dC = budget.Carbs > 0 ? (double)(budget.RemCarbs - recipe.TotalCarbs) / (double)budget.Carbs : 0.0;

        double rms = Math.Sqrt(0.25 * (dE * dE + dP * dP + dF * dF + dC * dC));
        return (decimal)Math.Max(0.0, 1.0 - Math.Min(1.0, rms));
    }

    private static Dictionary<string, string[]> ValidateRecipeRequest(CreateOrUpdateRecipeRequest request, bool requireHouseholdId)
    {
        var errors = new Dictionary<string, string[]>();

        if (requireHouseholdId && (!request.HouseholdId.HasValue || request.HouseholdId.Value == Guid.Empty))
        {
            errors["householdId"] = ["HouseholdId is required."];
        }

        if (string.IsNullOrWhiteSpace(request.Title))
        {
            errors["title"] = ["Title is required and cannot be empty."];
        }
        else if (request.Title.Trim().Length > 255)
        {
            errors["title"] = ["Title cannot exceed 255 characters."];
        }

        if (request.PrepTimeMinutes.HasValue && request.PrepTimeMinutes.Value < 0)
        {
            errors["prepTimeMinutes"] = ["PrepTimeMinutes cannot be negative."];
        }

        if (request.Ingredients != null)
        {
            var groupOptionality = new Dictionary<string, bool>(StringComparer.Ordinal);
            for (int i = 0; i < request.Ingredients.Count; i++)
            {
                var ing = request.Ingredients[i];
                if (ing.IsUnmeasured)
                {
                    if (ing.Quantity.HasValue && ing.Quantity.Value <= 0)
                    {
                        errors[$"ingredients[{i}].quantity"] = ["Ingredient quantity must be greater than 0 when specified."];
                    }
                }
                else if (!ing.Quantity.HasValue || ing.Quantity.Value <= 0)
                {
                    errors[$"ingredients[{i}].quantity"] = ["Ingredient quantity must be greater than 0."];
                }

                if ((!ing.ProductId.HasValue || ing.ProductId.Value == Guid.Empty) && string.IsNullOrWhiteSpace(ing.ProductName))
                {
                    errors[$"ingredients[{i}].productName"] = ["Ingredient must specify a ProductId or ProductName."];
                }
                else if (!string.IsNullOrWhiteSpace(ing.ProductName) && ing.ProductName.Trim().Length > 255)
                {
                    errors[$"ingredients[{i}].productName"] = ["Ingredient productName cannot exceed 255 characters."];
                }

                var unitToValidate = ing.IsUnmeasured && string.IsNullOrWhiteSpace(ing.Unit) ? "g" : ing.Unit;
                if (!UnitHelper.TryNormalizeToBaseUnit(unitToValidate, ing.Quantity ?? 1m, out _, out _))
                {
                    errors[$"ingredients[{i}].unit"] = [$"Unit '{ing.Unit}' is invalid. Supported: {string.Join(", ", UnitHelper.SupportedShoppingUnits)}."];
                }

                if (!string.IsNullOrWhiteSpace(ing.OptionGroupKey))
                {
                    var normalizedGroupKey = ing.OptionGroupKey.Trim().ToLowerInvariant();
                    if (normalizedGroupKey.Length > 64)
                    {
                        errors[$"ingredients[{i}].optionGroupKey"] = ["OptionGroupKey cannot exceed 64 characters."];
                    }
                    else if (groupOptionality.TryGetValue(normalizedGroupKey, out var existingIsOptional) &&
                             existingIsOptional != ing.IsOptional)
                    {
                        errors[$"ingredients[{i}].isOptional"] = [$"All ingredients in optionGroupKey '{normalizedGroupKey}' must have the same isOptional value."];
                    }
                    else
                    {
                        groupOptionality[normalizedGroupKey] = ing.IsOptional;
                    }
                }

                if (!string.IsNullOrWhiteSpace(ing.GroupLabel) && ing.GroupLabel.Trim().Length > 100)
                {
                    errors[$"ingredients[{i}].groupLabel"] = ["GroupLabel cannot exceed 100 characters."];
                }
            }
        }

        return errors;
    }

    private static Dictionary<string, string[]> ValidatePlannedRecipeFields(int? servings, bool servingsRequired, string? notes)
    {
        var errors = new Dictionary<string, string[]>();

        if ((servingsRequired && (!servings.HasValue || servings.Value <= 0)) ||
            (!servingsRequired && servings.HasValue && servings.Value <= 0))
        {
            errors["servings"] = ["Servings must be greater than 0."];
        }

        if (notes != null && notes.Length > 500)
        {
            errors["notes"] = ["Notes cannot exceed 500 characters."];
        }

        return errors;
    }

    private static async Task<(List<InventoryItem> InventoryItems, List<PlannedRecipe> PlannedRecipes, DateTime Now)>
        LoadHouseholdInventoryAndPlannedAsync(
            EdiensDbContext db,
            Guid householdId,
            Guid? excludeRecipeId,
            CancellationToken ct)
    {
        var now = DateTime.UtcNow;
        var inventoryItems = await db.InventoryItems
            .Include(i => i.Product)
            .Where(i => i.HouseholdId == householdId && i.Quantity > 0 && i.ExpiresAt >= now)
            .ToListAsync(ct);

        var plannedQuery = db.PlannedRecipes
            .Include(p => p.Recipe)
            .ThenInclude(r => r.Ingredients)
            .ThenInclude(i => i.Product)
            .Where(p => p.HouseholdId == householdId);

        if (excludeRecipeId.HasValue)
        {
            plannedQuery = plannedQuery.Where(p => p.RecipeId != excludeRecipeId.Value);
        }

        var plannedRecipes = await plannedQuery.ToListAsync(ct);
        return (inventoryItems, plannedRecipes, now);
    }

    private static async Task<InventoryReservationTracker> BuildReservationTrackerAsync(
        EdiensDbContext db,
        Guid householdId,
        Guid? excludeRecipeId,
        CancellationToken ct)
    {
        var (inventoryItems, plannedRecipes, now) =
            await LoadHouseholdInventoryAndPlannedAsync(db, householdId, excludeRecipeId, ct);

        var tracker = new InventoryReservationTracker(inventoryItems, now);
        tracker.ReservePlannedRecipes(plannedRecipes);
        return tracker;
    }

    private static async Task<(List<RecipeIngredient> Ingredients, decimal Calories, decimal Protein, decimal Fat, decimal Carbs)>
        BuildIngredientsAndMacrosAsync(
            EdiensDbContext db,
            Guid recipeId,
            List<RecipeIngredientRequest>? ingredientRequests,
            CancellationToken ct)
    {
        var result = new List<RecipeIngredient>();
        decimal totalCalories = 0m;
        decimal totalProtein = 0m;
        decimal totalFat = 0m;
        decimal totalCarbs = 0m;

        if (ingredientRequests == null || ingredientRequests.Count == 0)
        {
            return (result, 0m, 0m, 0m, 0m);
        }

        var newlyCreatedByName = new Dictionary<string, Product>(StringComparer.OrdinalIgnoreCase);

        foreach (var ingReq in ingredientRequests)
        {
            var rawUnit = ingReq.IsUnmeasured && string.IsNullOrWhiteSpace(ingReq.Unit) ? "g" : ingReq.Unit;
            string unit;
            decimal? quantity;
            if (ingReq.IsUnmeasured && !ingReq.Quantity.HasValue)
            {
                UnitHelper.TryNormalizeToBaseUnit(rawUnit, 1m, out unit, out _);
                quantity = null;
            }
            else
            {
                UnitHelper.TryNormalizeToBaseUnit(rawUnit, ingReq.Quantity ?? 0m, out unit, out var normQty);
                quantity = normQty;
            }

            Product? product = null;
            if (ingReq.ProductId.HasValue && ingReq.ProductId.Value != Guid.Empty)
            {
                product = await db.Products.FindAsync(new object[] { ingReq.ProductId.Value }, ct);
            }

            var trimmedName = ingReq.ProductName?.Trim() ?? string.Empty;
            if (product == null && !string.IsNullOrEmpty(trimmedName))
            {
                if (!newlyCreatedByName.TryGetValue(trimmedName, out product))
                {
                    product = await db.Products.FirstOrDefaultAsync(
                        p => p.Name.ToLower() == trimmedName.ToLower(), ct);

                    if (product == null)
                    {
                        var now = DateTime.UtcNow;
                        product = new Product
                        {
                            Id = Guid.NewGuid(),
                            Name = trimmedName,
                            CaloriesPer100g = 100m,
                            ProteinPer100g = 5m,
                            FatPer100g = 3m,
                            CarbsPer100g = 15m,
                            CreatedAt = now,
                            UpdatedAt = now
                        };
                        db.Products.Add(product);
                        newlyCreatedByName[trimmedName] = product;
                    }
                }
            }

            if (product == null)
            {
                continue;
            }

            var normalizedGroupKey = string.IsNullOrWhiteSpace(ingReq.OptionGroupKey)
                ? null
                : ingReq.OptionGroupKey.Trim().ToLowerInvariant();
            var normalizedGroupLabel = string.IsNullOrWhiteSpace(ingReq.GroupLabel)
                ? null
                : ingReq.GroupLabel.Trim();

            result.Add(new RecipeIngredient
            {
                Id = Guid.NewGuid(),
                RecipeId = recipeId,
                ProductId = product.Id,
                Product = product,
                Quantity = quantity,
                Unit = unit,
                IsUnmeasured = ingReq.IsUnmeasured,
                IsOptional = ingReq.IsOptional,
                OptionGroupKey = normalizedGroupKey,
                GroupLabel = normalizedGroupLabel,
                SortOrder = ingReq.SortOrder
            });
        }

        // Обчислюємо КБЖВ рецепту на 1 порцію: обов'язкові окремі інгредієнти + перша альтернатива кожної обов'язкової OR-групи
        var macroIngredients = result
            .Where(i => i.OptionGroupKey == null && !i.IsOptional)
            .Concat(
                result
                    .Where(i => i.OptionGroupKey != null && !i.IsOptional)
                    .GroupBy(i => i.OptionGroupKey!)
                    .Select(g => g.OrderBy(i => i.SortOrder).ThenBy(i => i.ProductId).First())
            );

        foreach (var ing in macroIngredients)
        {
            if (!ing.Quantity.HasValue || ing.Quantity.Value <= 0m)
            {
                continue;
            }

            decimal ratio = ing.Unit.Equals("pcs", StringComparison.OrdinalIgnoreCase)
                ? ing.Quantity.Value * UnitHelper.GetPieceWeightRatio(ing.Product.Name)
                : ing.Quantity.Value / 100.0m;

            totalCalories += ing.Product.CaloriesPer100g * ratio;
            totalProtein += ing.Product.ProteinPer100g * ratio;
            totalFat += ing.Product.FatPer100g * ratio;
            totalCarbs += ing.Product.CarbsPer100g * ratio;
        }

        return (
            result,
            Math.Round(totalCalories, 1),
            Math.Round(totalProtein, 1),
            Math.Round(totalFat, 1),
            Math.Round(totalCarbs, 1));
    }

    private static RecipeSummaryDto ToSummaryDto(Recipe recipe) =>
        ToSummaryDto(recipe, null);

    private static RecipeSummaryDto ToSummaryDto(Recipe recipe, InventoryReservationTracker? reservationTracker)
    {
        int expiringCount = 0;

        var ingredientPairs = recipe.Ingredients
            .Select(i =>
            {
                if (reservationTracker == null)
                {
                    return (i, new RecipeIngredientDto(
                        ProductId: i.ProductId,
                        ProductName: i.Product?.Name ?? "Інгредієнт",
                        Quantity: i.Quantity,
                        Unit: i.Unit,
                        IsAvailable: false,
                        AvailableQuantity: 0m,
                        IsOptional: i.IsOptional,
                        OptionGroupKey: i.OptionGroupKey,
                        GroupLabel: i.GroupLabel,
                        SortOrder: i.SortOrder,
                        IsUnmeasured: i.IsUnmeasured,
                        AvailabilityStatus: "Missing"));
                }

                var (availableQty, hasExpiring, _, availabilityStatus) = reservationTracker.CheckAndReserve(
                    i.ProductId,
                    i.Product?.Name,
                    i.Unit,
                    i.Quantity,
                    reserve: false,
                    isUnmeasured: i.IsUnmeasured);

                if (hasExpiring)
                {
                    expiringCount++;
                }

                return (i, new RecipeIngredientDto(
                    ProductId: i.ProductId,
                    ProductName: i.Product?.Name ?? "Інгредієнт",
                    Quantity: i.Quantity,
                    Unit: i.Unit,
                    IsAvailable: availabilityStatus != "Missing",
                    AvailableQuantity: availableQty,
                    IsOptional: i.IsOptional,
                    OptionGroupKey: i.OptionGroupKey,
                    GroupLabel: i.GroupLabel,
                    SortOrder: i.SortOrder,
                    IsUnmeasured: i.IsUnmeasured,
                    AvailabilityStatus: availabilityStatus));
            })
            .ToList();

        var (ingredients, _) = SortIngredientsMissingFirst(ingredientPairs);

        return new RecipeSummaryDto(
            Id: recipe.Id,
            HouseholdId: recipe.HouseholdId,
            Title: recipe.Title,
            Instructions: recipe.Instructions,
            PrepTimeMinutes: recipe.PrepTimeMinutes,
            Calories: recipe.TotalCalories,
            Protein: recipe.TotalProtein,
            Fat: recipe.TotalFat,
            Carbs: recipe.TotalCarbs,
            Ingredients: ingredients,
            CreatedAt: recipe.CreatedAt,
            UpdatedAt: recipe.UpdatedAt,
            ExpiringIngredientsCount: expiringCount);
    }

    private static List<PlannedRecipeDto> ToPlannedRecipeDtos(
        List<PlannedRecipe> plannedRecipes,
        List<InventoryItem> inventoryItems,
        DateTime now)
    {
        var tracker = new InventoryReservationTracker(inventoryItems, now);
        var dtosById = new Dictionary<Guid, PlannedRecipeDto>(plannedRecipes.Count);

        var chronological = plannedRecipes
            .OrderBy(p => p.PlannedDate ?? DateTime.MaxValue)
            .ThenBy(p => p.CreatedAt);

        foreach (var planned in chronological)
        {
            dtosById[planned.Id] = ToPlannedRecipeDto(planned, tracker);
        }

        return plannedRecipes.Select(p => dtosById[p.Id]).ToList();
    }

    private static PlannedRecipeDto ToPlannedRecipeDto(PlannedRecipe planned, InventoryReservationTracker tracker)
    {
        var servings = planned.Servings > 0 ? planned.Servings : 1;
        var resolved = ResolvePlannedIngredients(planned, tracker);
        var resolvedByIngId = resolved.ToDictionary(r => r.Ingredient.Id);

        var ingredientPairs = planned.Recipe.Ingredients
            .Select(i =>
            {
                var isResolved = resolvedByIngId.TryGetValue(i.Id, out var res);
                var isUnmeasured = isResolved ? res!.IsUnmeasured : i.IsUnmeasured;
                decimal? requiredQty = isResolved
                    ? (isUnmeasured && !i.Quantity.HasValue ? null : res!.RequiredQuantity)
                    : (i.Quantity.HasValue ? i.Quantity.Value * servings : null);
                var unit = isResolved ? res!.Unit : i.Unit;
                var productId = isResolved ? res!.ProductId : i.ProductId;
                var productName = isResolved ? res!.ProductName : (i.Product?.Name ?? "Інгредієнт");

                var (availableQty, _, _, availabilityStatus) = tracker.CheckAndReserve(
                    productId,
                    productName,
                    unit,
                    requiredQty,
                    reserve: isResolved,
                    isUnmeasured: isUnmeasured);

                return (i, new RecipeIngredientDto(
                    ProductId: productId,
                    ProductName: string.IsNullOrWhiteSpace(productName) ? "Інгредієнт" : productName,
                    Quantity: requiredQty,
                    Unit: unit,
                    IsAvailable: availabilityStatus != "Missing",
                    AvailableQuantity: availableQty,
                    IsOptional: i.IsOptional,
                    OptionGroupKey: i.OptionGroupKey,
                    GroupLabel: i.GroupLabel,
                    SortOrder: i.SortOrder,
                    IsUnmeasured: isUnmeasured,
                    AvailabilityStatus: availabilityStatus));
            })
            .ToList();

        var (ingredients, _) = SortIngredientsMissingFirst(ingredientPairs);

        var optionalOrChosen = resolved
            .Where(r => r.Ingredient.IsOptional || !string.IsNullOrWhiteSpace(r.Ingredient.OptionGroupKey))
            .Select(r => r.ProductName)
            .Where(n => !string.IsNullOrWhiteSpace(n))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();

        return new PlannedRecipeDto(
            Id: planned.Id,
            HouseholdId: planned.HouseholdId,
            RecipeId: planned.RecipeId,
            RecipeTitle: planned.Recipe.Title,
            PrepTimeMinutes: planned.Recipe.PrepTimeMinutes,
            Calories: Math.Round(planned.Recipe.TotalCalories * planned.Servings, 1),
            Protein: Math.Round(planned.Recipe.TotalProtein * planned.Servings, 1),
            Fat: Math.Round(planned.Recipe.TotalFat * planned.Servings, 1),
            Carbs: Math.Round(planned.Recipe.TotalCarbs * planned.Servings, 1),
            Servings: planned.Servings,
            PlannedDate: planned.PlannedDate,
            Notes: planned.Notes,
            Ingredients: ingredients,
            CreatedAt: planned.CreatedAt,
            UpdatedAt: planned.UpdatedAt,
            ChosenIngredients: DeserializeChosenIngredients(planned.ChosenIngredientsJson),
            OptionalOrChosenIngredients: optionalOrChosen);
    }

    internal sealed record ResolvedPlannedIngredient(
        RecipeIngredient Ingredient,
        Guid ProductId,
        string ProductName,
        decimal RequiredQuantity,
        string Unit,
        bool IsUnmeasured = false);

    internal static List<ResolvedPlannedIngredient> ResolvePlannedIngredients(
        PlannedRecipe planned,
        InventoryReservationTracker? tracker)
    {
        if (planned.Recipe?.Ingredients == null || planned.Recipe.Ingredients.Count == 0)
        {
            return [];
        }

        var servings = planned.Servings > 0 ? planned.Servings : 1;
        var selections = DeserializeChosenIngredients(planned.ChosenIngredientsJson);
        var resolved = new List<ResolvedPlannedIngredient>();

        var blocks = planned.Recipe.Ingredients
            .GroupBy(i => string.IsNullOrWhiteSpace(i.OptionGroupKey)
                ? $"__single_{i.Id}"
                : i.OptionGroupKey.Trim().ToLowerInvariant());

        foreach (var block in blocks)
        {
            var items = block.OrderBy(i => i.SortOrder).ThenBy(i => i.ProductId).ToList();
            var isOrGroup = !string.IsNullOrWhiteSpace(items[0].OptionGroupKey);
            var blockIsOptional = isOrGroup ? items.All(i => i.IsOptional) : items[0].IsOptional;

            if (!isOrGroup)
            {
                var ing = items[0];
                var sel = FindMatchingSelection(selections, ing);
                if (blockIsOptional && sel == null)
                {
                    continue;
                }

                resolved.Add(ToResolvedPlannedIngredient(ing, sel, servings));
                continue;
            }

            RecipeIngredient? chosenIng = null;
            ChosenIngredientSelection? chosenSel = null;
            if (selections != null)
            {
                foreach (var ing in items)
                {
                    var sel = FindMatchingSelection(selections, ing);
                    if (sel != null)
                    {
                        chosenIng = ing;
                        chosenSel = sel;
                        break;
                    }
                }
            }

            if (chosenIng != null)
            {
                resolved.Add(ToResolvedPlannedIngredient(chosenIng, chosenSel, servings));
            }
            else if (!blockIsOptional)
            {
                string GetStatus(RecipeIngredient i)
                {
                    if (tracker == null) return "Missing";
                    var requiredQty = (i.Quantity ?? 0m) * servings;
                    var (_, _, _, status) = tracker.CheckAndReserve(
                        i.ProductId,
                        i.Product?.Name,
                        i.Unit,
                        requiredQty,
                        reserve: false,
                        isUnmeasured: i.IsUnmeasured);
                    return status;
                }

                var defaultIng = items.FirstOrDefault(i => GetStatus(i) == "Available")
                    ?? items.FirstOrDefault(i => GetStatus(i) == "AvailableUncertain")
                    ?? items[0];

                resolved.Add(ToResolvedPlannedIngredient(defaultIng, null, servings));
            }
        }

        return resolved;
    }

    private static ResolvedPlannedIngredient ToResolvedPlannedIngredient(
        RecipeIngredient ing,
        ChosenIngredientSelection? sel,
        int servings)
    {
        var isUnmeasured = sel?.IsUnmeasured ?? ing.IsUnmeasured;
        var baseQty = sel != null && sel.Quantity.HasValue && sel.Quantity.Value > 0m
            ? sel.Quantity.Value
            : (ing.Quantity ?? 0m);
        var unit = sel != null && !string.IsNullOrWhiteSpace(sel.Unit) ? sel.Unit.Trim() : ing.Unit;
        var productId = sel != null && sel.ProductId != Guid.Empty ? sel.ProductId : ing.ProductId;
        var productName = sel != null && !string.IsNullOrWhiteSpace(sel.ProductName)
            ? sel.ProductName.Trim()
            : (ing.Product?.Name ?? string.Empty);

        return new ResolvedPlannedIngredient(
            Ingredient: ing,
            ProductId: productId,
            ProductName: productName,
            RequiredQuantity: baseQty * servings,
            Unit: unit,
            IsUnmeasured: isUnmeasured);
    }

    private static ChosenIngredientSelection? FindMatchingSelection(
        List<ChosenIngredientSelection>? selections,
        RecipeIngredient ing)
    {
        if (selections == null || selections.Count == 0)
        {
            return null;
        }

        var byId = selections.FirstOrDefault(s => s.RecipeIngredientId != Guid.Empty && s.RecipeIngredientId == ing.Id);
        if (byId != null)
        {
            return byId;
        }

        var ingGroupKey = string.IsNullOrWhiteSpace(ing.OptionGroupKey)
            ? null
            : ing.OptionGroupKey.Trim().ToLowerInvariant();

        return selections.FirstOrDefault(s =>
            s.RecipeIngredientId == Guid.Empty &&
            s.ProductId != Guid.Empty &&
            s.ProductId == ing.ProductId &&
            string.Equals(
                string.IsNullOrWhiteSpace(s.OptionGroupKey) ? null : s.OptionGroupKey.Trim().ToLowerInvariant(),
                ingGroupKey,
                StringComparison.Ordinal));
    }

    private static (List<RecipeIngredientDto> SortedDtos, int MissingBlockCount) SortIngredientsMissingFirst(
        IEnumerable<(RecipeIngredient Entity, RecipeIngredientDto Dto)> items)
    {
        var itemList = items.ToList();
        if (itemList.Count == 0)
        {
            return ([], 0);
        }

        int missingBlockCount = 0;

        var blocks = itemList
            .GroupBy(x => string.IsNullOrWhiteSpace(x.Entity.OptionGroupKey)
                ? $"__single_{x.Entity.Id}"
                : x.Entity.OptionGroupKey.Trim().ToLowerInvariant())
            .Select(g =>
            {
                var sortedItems = g
                    .OrderBy(x => x.Dto.AvailabilityStatus == "Available" ? 0 : x.Dto.AvailabilityStatus == "AvailableUncertain" ? 1 : 2)
                    .ThenByDescending(x => x.Dto.Quantity.HasValue && x.Dto.Quantity.Value > 0m
                        ? Math.Min(1m, x.Dto.AvailableQuantity / x.Dto.Quantity.Value)
                        : 0m)
                    .ThenBy(x => x.Dto.SortOrder)
                    .ThenBy(x => x.Dto.ProductName, StringComparer.OrdinalIgnoreCase)
                    .ThenBy(x => x.Dto.ProductId)
                    .ToList();

                var isOrGroup = !string.IsNullOrWhiteSpace(sortedItems[0].Entity.OptionGroupKey);
                var blockIsAvailable = isOrGroup
                    ? sortedItems.Any(x => x.Dto.IsAvailable)
                    : sortedItems[0].Dto.IsAvailable;
                var blockIsOptional = isOrGroup
                    ? sortedItems.All(x => x.Dto.IsOptional)
                    : sortedItems[0].Dto.IsOptional;

                var priorityTier = (!blockIsAvailable, !blockIsOptional) switch
                {
                    (true, true) => 0,   // Required Missing
                    (false, true) => 1,  // Required In-Stock
                    (true, false) => 2,  // Optional Missing
                    (false, false) => 3  // Optional In-Stock
                };

                if (!blockIsAvailable && !blockIsOptional)
                {
                    missingBlockCount++;
                }

                return new
                {
                    BlockKey = g.Key,
                    PriorityTier = priorityTier,
                    MinSortOrder = sortedItems.Min(x => x.Dto.SortOrder),
                    DisplayName = sortedItems[0].Dto.GroupLabel ?? sortedItems[0].Dto.ProductName,
                    Items = sortedItems
                };
            })
            .OrderBy(b => b.PriorityTier)
            .ThenBy(b => b.MinSortOrder)
            .ThenBy(b => b.DisplayName, StringComparer.OrdinalIgnoreCase)
            .ThenBy(b => b.BlockKey, StringComparer.Ordinal)
            .ToList();

        var sortedDtos = blocks.SelectMany(b => b.Items.Select(x => x.Dto)).ToList();
        return (sortedDtos, missingBlockCount);
    }

    private static string? SerializeChosenIngredients(List<ChosenIngredientSelection>? selections) =>
        selections == null ? null : JsonSerializer.Serialize(selections);

    private static List<ChosenIngredientSelection>? DeserializeChosenIngredients(string? json)
    {
        if (string.IsNullOrWhiteSpace(json))
        {
            return null;
        }

        try
        {
            return JsonSerializer.Deserialize<List<ChosenIngredientSelection>>(json);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static bool AreChosenIngredientsEqual(string? existingJson, List<ChosenIngredientSelection>? incoming)
    {
        var existingSig = PreparedDishes.PreparedDishEndpoints.BuildCanonicalIngredientSignature(
            (DeserializeChosenIngredients(existingJson) ?? [])
                .Select(s => (s.ProductId, s.Quantity, s.IsOptional, s.OptionGroupKey)));

        var incomingSig = PreparedDishes.PreparedDishEndpoints.BuildCanonicalIngredientSignature(
            (incoming ?? [])
                .Select(s => (s.ProductId, s.Quantity, s.IsOptional, s.OptionGroupKey)));

        return existingSig == incomingSig;
    }

    internal sealed class InventoryReservationTracker
    {
        private readonly List<(InventoryItem Item, decimal Remaining)> _batches;
        private readonly DateTime _now;

        public InventoryReservationTracker(IEnumerable<InventoryItem> inventoryItems, DateTime? now = null)
        {
            _now = now ?? DateTime.UtcNow;
            _batches = inventoryItems
                .Where(i => i.Quantity > 0m && i.ExpiresAt >= _now)
                .OrderBy(i => i.ExpiresAt)
                .Select(i => (i, i.Quantity))
                .ToList();
        }

        public (decimal AvailableQuantity, bool HasExpiringBatch, bool HasCriticalExpiringBatch, string AvailabilityStatus) CheckAndReserve(
            Guid productId,
            string? productName,
            string? unit,
            decimal? requiredQuantity,
            bool reserve,
            bool isUnmeasured = false)
        {
            var targetUnit = string.IsNullOrWhiteSpace(unit) ? "g" : unit.Trim();
            decimal totalAvailable = 0m;
            decimal exactAvailable = 0m;
            bool hasExpiring = false;
            bool hasCriticalExpiring = false;
            bool hasAnyBatch = false;
            bool hasUnopenedBatch = false;
            decimal reqQty = requiredQuantity ?? 0m;
            decimal remainingToReserve = (!isUnmeasured && reserve) ? Math.Max(0m, reqQty) : 0m;

            for (int idx = 0; idx < _batches.Count; idx++)
            {
                var (item, rem) = _batches[idx];
                if (rem <= 0m)
                    continue;

                var matches = item.ProductId == productId ||
                    (item.Product != null && !string.IsNullOrWhiteSpace(productName) &&
                     string.Equals(item.Product.Name, productName, StringComparison.OrdinalIgnoreCase));

                if (!matches)
                    continue;

                if (isUnmeasured)
                {
                    hasAnyBatch = true;
                    if (item.OpenedAt == null)
                    {
                        hasUnopenedBatch = true;
                    }

                    if (UnitHelper.TryConvertQuantity(rem, item.Unit, targetUnit, out var unmeasuredAvail))
                    {
                        totalAvailable += unmeasuredAvail;
                    }

                    var hours = (item.ExpiresAt - _now).TotalHours;
                    if (hours <= 72)
                    {
                        hasExpiring = true;
                        if (hours <= 24)
                        {
                            hasCriticalExpiring = true;
                        }
                    }
                    continue;
                }

                if (!UnitHelper.TryConvertQuantity(rem, item.Unit, targetUnit, out var availableInTargetUnit))
                    continue;

                totalAvailable += availableInTargetUnit;
                if (!item.IsQuantityApproximate)
                {
                    exactAvailable += availableInTargetUnit;
                }

                var hoursToExpiry = (item.ExpiresAt - _now).TotalHours;
                if (hoursToExpiry <= 72)
                {
                    hasExpiring = true;
                    if (hoursToExpiry <= 24)
                    {
                        hasCriticalExpiring = true;
                    }
                }

                if (reserve && remainingToReserve > 0m)
                {
                    var takeInTargetUnit = Math.Min(availableInTargetUnit, remainingToReserve);
                    if (UnitHelper.TryConvertQuantity(takeInTargetUnit, targetUnit, item.Unit, out var takeInBatchUnit))
                    {
                        var updatedRem = Math.Max(0m, rem - takeInBatchUnit);
                        _batches[idx] = (item, updatedRem);
                        remainingToReserve -= takeInTargetUnit;
                    }
                }
            }

            string availabilityStatus;
            if (isUnmeasured)
            {
                availabilityStatus = !hasAnyBatch
                    ? "Missing"
                    : (hasUnopenedBatch ? "Available" : "AvailableUncertain");
            }
            else
            {
                availabilityStatus = exactAvailable >= reqQty
                    ? "Available"
                    : (totalAvailable >= reqQty ? "AvailableUncertain" : "Missing");
            }

            return (Math.Round(totalAvailable, 2), hasExpiring, hasCriticalExpiring, availabilityStatus);
        }

        public void ReservePlannedRecipes(IEnumerable<PlannedRecipe> plannedRecipes)
        {
            var ordered = plannedRecipes
                .OrderBy(p => p.PlannedDate ?? DateTime.MaxValue)
                .ThenBy(p => p.CreatedAt);

            foreach (var planned in ordered)
            {
                if (planned.Recipe?.Ingredients == null)
                    continue;

                var resolved = ResolvePlannedIngredients(planned, this);
                foreach (var item in resolved)
                {
                    CheckAndReserve(item.ProductId, item.ProductName, item.Unit, item.RequiredQuantity, reserve: true, isUnmeasured: item.IsUnmeasured);
                }
            }
        }
    }
}
