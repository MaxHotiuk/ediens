using Ediens.Api.Common.Errors;
using Ediens.Api.Data;
using Ediens.Api.Entities;
using Ediens.Api.Features.Common;
using Ediens.Api.Features.Meals;
using Ediens.Api.Features.ShoppingList;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;

namespace Ediens.Api.Features.Recipes;

public static class RecipeEndpoints
{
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
                    householdId: householdId);
            }

            var limitCount = (limit.HasValue && limit.Value > 0) ? Math.Min(limit.Value, 50) : 10;

            // Завантажуємо активні запаси домогосподарства та вже заплановані рецепти (для бронювання)
            var inventoryItems = await db.InventoryItems
                .Include(i => i.Product)
                .Where(i => i.HouseholdId == householdId && i.Quantity > 0)
                .ToListAsync(ct);

            var plannedRecipes = await db.PlannedRecipes
                .Include(p => p.Recipe)
                .ThenInclude(r => r.Ingredients)
                .ThenInclude(i => i.Product)
                .Where(p => p.HouseholdId == householdId)
                .ToListAsync(ct);

            var reservationTracker = new InventoryReservationTracker(inventoryItems);
            reservationTracker.ReservePlannedRecipes(plannedRecipes);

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
                int missingCount = 0;
                var ingredientDtos = new List<RecipeIngredientDto>();

                foreach (var ingredient in recipe.Ingredients)
                {
                    var (availableQty, hasExpiring) = reservationTracker.CheckAndReserve(
                        ingredient.ProductId,
                        ingredient.Product?.Name,
                        ingredient.Unit,
                        ingredient.Quantity,
                        reserve: false);

                    bool isAvailable = availableQty >= ingredient.Quantity;
                    if (!isAvailable)
                    {
                        missingCount++;
                    }

                    ingredientDtos.Add(new RecipeIngredientDto(
                        ProductId: ingredient.ProductId,
                        ProductName: ingredient.Product?.Name ?? "Інгредієнт",
                        Quantity: ingredient.Quantity,
                        Unit: ingredient.Unit,
                        IsAvailable: isAvailable,
                        AvailableQuantity: availableQty
                    ));

                    // Перевіряємо, чи є незаброньовані партії, термін яких збігає < 72 годин
                    if (hasExpiring)
                    {
                        expiringCount++;
                    }
                }

                bool canCookImmediately = (missingCount == 0);

                // Формула скорингу:
                // Score = 55 + (20 * ExpiringStockMatch) - (25 * MissingIngredients)
                decimal rawScore = 55.0m + (expiringCount * 20.0m) - (missingCount * 25.0m);
                decimal matchScore = Math.Clamp(rawScore, 5.0m, 98.5m);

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
                    Ingredients: ingredientDtos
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
                        ["servings"] = new[] { "Servings must be between 1 and 20." }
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

            if (!await HouseholdAccessValidator.IsMemberAsync(db, request.HouseholdId, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user is not a registered member of household '{request.HouseholdId}'.",
                    householdId: request.HouseholdId);
            }

            var (cookError, response) = await TryCookRecipeAsync(
                db, recipe, request.HouseholdId, userId, request.Servings, request.MealType, context.Request.Path, ct);

            if (cookError != null)
            {
                return cookError;
            }

            await db.SaveChangesAsync(ct);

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
                    householdId: recipe.HouseholdId.Value);
            }

            if (householdId.HasValue &&
                !await HouseholdAccessValidator.IsMemberAsync(db, householdId.Value, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user is not a registered member of household '{householdId.Value}'.",
                    householdId: householdId.Value);
            }

            InventoryReservationTracker? reservationTracker = null;
            if (householdId.HasValue)
            {
                var inventoryItems = await db.InventoryItems
                    .Include(i => i.Product)
                    .Where(i => i.HouseholdId == householdId.Value && i.Quantity > 0)
                    .ToListAsync(ct);

                var plannedRecipes = await db.PlannedRecipes
                    .Include(p => p.Recipe)
                    .ThenInclude(r => r.Ingredients)
                    .ThenInclude(i => i.Product)
                    .Where(p => p.HouseholdId == householdId.Value)
                    .ToListAsync(ct);

                reservationTracker = new InventoryReservationTracker(inventoryItems);
                reservationTracker.ReservePlannedRecipes(plannedRecipes);
            }

            return Results.Ok(ToSummaryDto(recipe, reservationTracker));
        })
        .WithName("GetRecipeById")
        .WithSummary("Отримати деталі рецепту за ідентифікатором");

        // 3. GET /api/v1/recipes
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
                    householdId: householdId.Value);
            }

            var recipes = await db.Recipes
                .Include(r => r.Ingredients)
                .ThenInclude(i => i.Product)
                .Where(r => r.HouseholdId == null || (householdId.HasValue && r.HouseholdId == householdId.Value))
                .OrderByDescending(r => r.CreatedAt)
                .ToListAsync(ct);

            InventoryReservationTracker? reservationTracker = null;
            if (householdId.HasValue)
            {
                var inventoryItems = await db.InventoryItems
                    .Include(i => i.Product)
                    .Where(i => i.HouseholdId == householdId.Value && i.Quantity > 0)
                    .ToListAsync(ct);

                var plannedRecipes = await db.PlannedRecipes
                    .Include(p => p.Recipe)
                    .ThenInclude(r => r.Ingredients)
                    .ThenInclude(i => i.Product)
                    .Where(p => p.HouseholdId == householdId.Value)
                    .ToListAsync(ct);

                reservationTracker = new InventoryReservationTracker(inventoryItems);
                reservationTracker.ReservePlannedRecipes(plannedRecipes);
            }

            var result = recipes.Select(r => ToSummaryDto(r, reservationTracker)).ToList();
            return Results.Ok(result);
        })
        .WithName("GetRecipes")
        .WithSummary("Отримати список рецептів");

        // 4. POST /api/v1/recipes
        group.MapPost("", async (
            CreateOrUpdateRecipeRequest request,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);

            var validationErrors = ValidateRecipeRequest(request);
            if (validationErrors.Count > 0)
            {
                return EdiensResults.ValidationProblem(context.Request.Path, errors: validationErrors);
            }

            if (request.HouseholdId.HasValue &&
                !await HouseholdAccessValidator.IsMemberAsync(db, request.HouseholdId.Value, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user is not a registered member of household '{request.HouseholdId.Value}'.",
                    householdId: request.HouseholdId.Value);
            }

            var now = DateTime.UtcNow;
            var recipe = new Recipe
            {
                Id = Guid.NewGuid(),
                HouseholdId = request.HouseholdId,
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

        // 5. PUT /api/v1/recipes/{id}
        group.MapPut("/{id:guid}", async (
            Guid id,
            CreateOrUpdateRecipeRequest request,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);

            var validationErrors = ValidateRecipeRequest(request);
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

            if (recipe.HouseholdId.HasValue &&
                !await HouseholdAccessValidator.IsMemberAsync(db, recipe.HouseholdId.Value, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user is not a registered member of household '{recipe.HouseholdId.Value}'.",
                    householdId: recipe.HouseholdId.Value);
            }

            if (request.HouseholdId.HasValue &&
                !await HouseholdAccessValidator.IsMemberAsync(db, request.HouseholdId.Value, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user is not a registered member of household '{request.HouseholdId.Value}'.",
                    householdId: request.HouseholdId.Value);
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

            return Results.Ok(ToSummaryDto(recipe));
        })
        .WithName("UpdateRecipe")
        .WithSummary("Оновити рецепт");

        // 6. DELETE /api/v1/recipes/{id}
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

            if (recipe.HouseholdId.HasValue &&
                !await HouseholdAccessValidator.IsMemberAsync(db, recipe.HouseholdId.Value, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user is not a registered member of household '{recipe.HouseholdId.Value}'.",
                    householdId: recipe.HouseholdId.Value);
            }

            if (householdId.HasValue &&
                !await HouseholdAccessValidator.IsMemberAsync(db, householdId.Value, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user is not a registered member of household '{householdId.Value}'.",
                    householdId: householdId.Value);
            }

            db.Recipes.Remove(recipe);
            await db.SaveChangesAsync(ct);

            return Results.NoContent();
        })
        .WithName("DeleteRecipe")
        .WithSummary("Видалити рецепт");

        // 7. Planned Recipes group: /api/v1/households/{id}/planned-recipes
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
                    householdId: id);
            }

            var planned = await db.PlannedRecipes
                .Include(p => p.Recipe)
                .ThenInclude(r => r.Ingredients)
                .ThenInclude(i => i.Product)
                .Where(p => p.HouseholdId == id)
                .OrderBy(p => p.PlannedDate ?? DateTime.MaxValue)
                .ThenByDescending(p => p.CreatedAt)
                .ToListAsync(ct);

            var inventoryItems = await db.InventoryItems
                .Include(i => i.Product)
                .Where(i => i.HouseholdId == id && i.Quantity > 0)
                .ToListAsync(ct);

            var result = ToPlannedRecipeDtos(planned, inventoryItems);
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

            if (!await HouseholdAccessValidator.IsMemberAsync(db, id, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user is not a registered member of household '{id}'.",
                    householdId: id);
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

            var inventoryItems = await db.InventoryItems
                .Include(i => i.Product)
                .Where(i => i.HouseholdId == id && i.Quantity > 0)
                .ToListAsync(ct);

            var existing = await db.PlannedRecipes
                .Include(p => p.Recipe)
                .ThenInclude(r => r.Ingredients)
                .ThenInclude(i => i.Product)
                .FirstOrDefaultAsync(p => p.HouseholdId == id && p.RecipeId == request.RecipeId, ct);

            var servingsToAdd = Math.Max(1, request.Servings);
            var now = DateTime.UtcNow;

            if (existing != null)
            {
                existing.Servings += servingsToAdd;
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
                var updatedDto = ToPlannedRecipeDtos(allPlanned, inventoryItems)
                    .First(p => p.Id == existing.Id);
                return Results.Ok(updatedDto);
            }

            var planned = new PlannedRecipe
            {
                Id = Guid.NewGuid(),
                HouseholdId = id,
                RecipeId = request.RecipeId,
                Recipe = recipe,
                Servings = servingsToAdd,
                PlannedDate = request.PlannedDate?.ToUniversalTime(),
                Notes = request.Notes?.Trim(),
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
            var createdDto = ToPlannedRecipeDtos(allPlannedAfterAdd, inventoryItems)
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

            if (!await HouseholdAccessValidator.IsMemberAsync(db, id, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user is not a registered member of household '{id}'.",
                    householdId: id);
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

            if (request.Servings.HasValue && request.Servings.Value > 0)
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
            planned.UpdatedAt = DateTime.UtcNow;

            await db.SaveChangesAsync(ct);
            await ShoppingListEndpoints.SyncFromPlannedInternalAsync(db, id, userId, ct);

            var inventoryItems = await db.InventoryItems
                .Include(i => i.Product)
                .Where(i => i.HouseholdId == id && i.Quantity > 0)
                .ToListAsync(ct);

            var allPlanned = await db.PlannedRecipes
                .Include(p => p.Recipe)
                .ThenInclude(r => r.Ingredients)
                .ThenInclude(i => i.Product)
                .Where(p => p.HouseholdId == id)
                .ToListAsync(ct);

            var updatedDto = ToPlannedRecipeDtos(allPlanned, inventoryItems)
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

            if (!await HouseholdAccessValidator.IsMemberAsync(db, id, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user is not a registered member of household '{id}'.",
                    householdId: id);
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

            if (!await HouseholdAccessValidator.IsMemberAsync(db, id, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user is not a registered member of household '{id}'.",
                    householdId: id);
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

            if (!await HouseholdAccessValidator.IsMemberAsync(db, id, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user is not a registered member of household '{id}'.",
                    householdId: id);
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

            int servingsToConsume = request?.Servings ?? planned.Servings;
            if (servingsToConsume < 1 || servingsToConsume > planned.Servings)
            {
                return EdiensResults.ValidationProblem(
                    context.Request.Path,
                    errors: new Dictionary<string, string[]>
                    {
                        ["servings"] = new[] { $"Servings must be between 1 and {planned.Servings}." }
                    });
            }

            string mealType = string.IsNullOrWhiteSpace(request?.MealType)
                ? "Dinner"
                : request.MealType.Trim();

            var (cookError, cookResponse) = await TryCookRecipeAsync(
                db, planned.Recipe, id, userId, servingsToConsume, mealType, context.Request.Path, ct);

            if (cookError != null)
            {
                return cookError;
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

            return Results.Ok(new ConsumePlannedRecipeResponse(
                RecipeId: planned.RecipeId,
                ServingsConsumed: servingsToConsume,
                RemainingPlannedServings: remainingPlannedServings,
                MealType: mealType,
                LoggedMacros: cookResponse!.LoggedMacros));
        })
        .WithName("ConsumePlannedRecipe")
        .WithSummary("Приготувати та списати порції запланованого рецепту за принципом FEFO");

        return endpoints;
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
        var missingList = new List<MissingIngredientItem>();
        var requiredPerProduct = new Dictionary<Guid, (decimal required, string unit, string name, Product product)>();

        foreach (var ing in recipe.Ingredients)
        {
            decimal totalRequired = ing.Quantity * servings;
            requiredPerProduct[ing.ProductId] = (totalRequired, ing.Unit, ing.Product.Name, ing.Product);

            var availableInInventory = await db.InventoryItems
                .Where(i => i.HouseholdId == householdId && i.ProductId == ing.ProductId && i.Quantity > 0)
                .SumAsync(i => i.Quantity, ct);

            if (availableInInventory < totalRequired)
            {
                missingList.Add(new MissingIngredientItem
                {
                    ProductId = ing.ProductId,
                    ProductName = ing.Product.Name,
                    RequiredQuantity = totalRequired,
                    AvailableQuantity = availableInInventory,
                    Unit = ing.Unit,
                    Shortfall = totalRequired - availableInInventory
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

        foreach (var (productId, (requiredQty, unit, name, _)) in requiredPerProduct)
        {
            decimal remainingToDeduct = requiredQty;

            var batches = await db.InventoryItems
                .Where(i => i.HouseholdId == householdId && i.ProductId == productId && i.Quantity > 0)
                .OrderBy(i => i.ExpiresAt)
                .ThenBy(i => i.CreatedAt)
                .ToListAsync(ct);

            foreach (var batch in batches)
            {
                if (remainingToDeduct <= 0) break;

                decimal deduct = Math.Min(batch.Quantity, remainingToDeduct);
                batch.Quantity -= deduct;
                batch.UpdatedAt = DateTime.UtcNow;
                batch.Version += 1;
                remainingToDeduct -= deduct;

                deductedBatches.Add(new CookedBatchDeduction(
                    BatchId: batch.Id,
                    ProductName: name,
                    DeductedQuantity: deduct,
                    RemainingQuantity: batch.Quantity,
                    Unit: batch.Unit
                ));
            }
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
            LoggedAt = DateTime.UtcNow,
            Calories = mealCalories,
            Protein = mealProtein,
            Fat = mealFat,
            Carbs = mealCarbs,
            CreatedAt = DateTime.UtcNow
        };

        foreach (var (productId, (requiredQty, unit, _, product)) in requiredPerProduct)
        {
            decimal ratio = unit.Equals("pcs", StringComparison.OrdinalIgnoreCase)
                ? requiredQty
                : requiredQty / 100.0m;

            mealLog.Items.Add(new MealLogItem
            {
                Id = Guid.NewGuid(),
                MealLogId = mealLogId,
                ProductId = productId,
                Quantity = requiredQty,
                Unit = unit,
                Calories = Math.Round(product.CaloriesPer100g * ratio, 1),
                Protein = Math.Round(product.ProteinPer100g * ratio, 1),
                Fat = Math.Round(product.FatPer100g * ratio, 1),
                Carbs = Math.Round(product.CarbsPer100g * ratio, 1)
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

    private static Dictionary<string, string[]> ValidateRecipeRequest(CreateOrUpdateRecipeRequest request)
    {
        var errors = new Dictionary<string, string[]>();
        if (string.IsNullOrWhiteSpace(request.Title))
        {
            errors["title"] = new[] { "Title is required and cannot be empty." };
        }
        if (request.PrepTimeMinutes.HasValue && request.PrepTimeMinutes.Value < 0)
        {
            errors["prepTimeMinutes"] = new[] { "PrepTimeMinutes cannot be negative." };
        }
        return errors;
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
            if (ingReq.Quantity <= 0)
            {
                continue;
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

            var unit = string.IsNullOrWhiteSpace(ingReq.Unit) ? "g" : ingReq.Unit.Trim();
            result.Add(new RecipeIngredient
            {
                Id = Guid.NewGuid(),
                RecipeId = recipeId,
                ProductId = product.Id,
                Product = product,
                Quantity = ingReq.Quantity,
                Unit = unit
            });

            decimal ratio = unit.Equals("pcs", StringComparison.OrdinalIgnoreCase)
                ? ingReq.Quantity
                : ingReq.Quantity / 100.0m;

            totalCalories += product.CaloriesPer100g * ratio;
            totalProtein += product.ProteinPer100g * ratio;
            totalFat += product.FatPer100g * ratio;
            totalCarbs += product.CarbsPer100g * ratio;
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

        var ingredients = recipe.Ingredients
            .Select(i =>
            {
                if (reservationTracker == null)
                {
                    return new RecipeIngredientDto(
                        ProductId: i.ProductId,
                        ProductName: i.Product?.Name ?? "Інгредієнт",
                        Quantity: i.Quantity,
                        Unit: i.Unit,
                        IsAvailable: false,
                        AvailableQuantity: 0m);
                }

                var (availableQty, hasExpiring) = reservationTracker.CheckAndReserve(
                    i.ProductId,
                    i.Product?.Name,
                    i.Unit,
                    i.Quantity,
                    reserve: false);

                if (hasExpiring)
                {
                    expiringCount++;
                }

                return new RecipeIngredientDto(
                    ProductId: i.ProductId,
                    ProductName: i.Product?.Name ?? "Інгредієнт",
                    Quantity: i.Quantity,
                    Unit: i.Unit,
                    IsAvailable: availableQty >= i.Quantity,
                    AvailableQuantity: availableQty);
            })
            .ToList();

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
        List<InventoryItem> inventoryItems)
    {
        var tracker = new InventoryReservationTracker(inventoryItems);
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
        var ingredients = planned.Recipe.Ingredients
            .Select(i =>
            {
                var requiredQty = i.Quantity * planned.Servings;
                var (availableQty, _) = tracker.CheckAndReserve(
                    i.ProductId,
                    i.Product?.Name,
                    i.Unit,
                    requiredQty,
                    reserve: true);

                return new RecipeIngredientDto(
                    ProductId: i.ProductId,
                    ProductName: i.Product?.Name ?? "Інгредієнт",
                    Quantity: requiredQty,
                    Unit: i.Unit,
                    IsAvailable: availableQty >= requiredQty,
                    AvailableQuantity: availableQty);
            })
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
            UpdatedAt: planned.UpdatedAt);
    }

    private sealed class InventoryReservationTracker
    {
        private readonly List<(InventoryItem Item, decimal Remaining)> _batches;
        private readonly DateTime _now = DateTime.UtcNow;

        public InventoryReservationTracker(IEnumerable<InventoryItem> inventoryItems)
        {
            _batches = inventoryItems
                .Where(i => i.Quantity > 0m)
                .OrderBy(i => i.ExpiresAt)
                .Select(i => (i, i.Quantity))
                .ToList();
        }

        public (decimal AvailableQuantity, bool HasExpiringBatch) CheckAndReserve(
            Guid productId,
            string? productName,
            string? unit,
            decimal requiredQuantity,
            bool reserve)
        {
            var targetUnit = string.IsNullOrWhiteSpace(unit) ? "g" : unit.Trim();
            decimal totalAvailable = 0m;
            bool hasExpiring = false;
            decimal remainingToReserve = reserve ? Math.Max(0m, requiredQuantity) : 0m;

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

                if (!ShoppingListEndpoints.TryConvertQuantity(rem, item.Unit, targetUnit, out var availableInTargetUnit))
                    continue;

                totalAvailable += availableInTargetUnit;
                if ((item.ExpiresAt - _now).TotalHours <= 72)
                {
                    hasExpiring = true;
                }

                if (reserve && remainingToReserve > 0m)
                {
                    var takeInTargetUnit = Math.Min(availableInTargetUnit, remainingToReserve);
                    if (ShoppingListEndpoints.TryConvertQuantity(takeInTargetUnit, targetUnit, item.Unit, out var takeInBatchUnit))
                    {
                        var updatedRem = Math.Max(0m, rem - takeInBatchUnit);
                        _batches[idx] = (item, updatedRem);
                        remainingToReserve -= takeInTargetUnit;
                    }
                }
            }

            return (Math.Round(totalAvailable, 2), hasExpiring);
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

                var servings = planned.Servings > 0 ? planned.Servings : 1;
                foreach (var ing in planned.Recipe.Ingredients)
                {
                    var requiredQty = ing.Quantity * servings;
                    CheckAndReserve(ing.ProductId, ing.Product?.Name, ing.Unit, requiredQty, reserve: true);
                }
            }
        }
    }
}
