using System.Globalization;
using Ediens.Api.Common.Domain;
using Ediens.Api.Common.Errors;
using Ediens.Api.Data;
using Ediens.Api.Entities;
using Ediens.Api.Features.Common;
using Ediens.Api.Features.PreparedDishes;
using Ediens.Api.Features.Recipes;
using Ediens.Api.Features.ShoppingList;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;

namespace Ediens.Api.Features.Meals;

public static class MealEndpoints
{
    private static readonly string[] ValidMealTypes = ["Breakfast", "Lunch", "Dinner", "Snack"];

    public static decimal GetPieceWeightRatio(string productName) =>
        UnitHelper.GetPieceWeightRatio(productName);

    public static IEndpointRouteBuilder MapMealEndpoints(this IEndpointRouteBuilder endpoints)
    {
        var group = endpoints.MapGroup("/api/v1/meals")
            .WithTags("Nutrition");

        group.MapPost("/log", async (
            CreateMealLogRequest request,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);

            if (request.Items == null || request.Items.Count == 0)
            {
                return EdiensResults.ValidationProblem(
                    context.Request.Path,
                    errors: new Dictionary<string, string[]>
                    {
                        ["items"] = ["Meal log must include at least one item."]
                    });
            }

            var normalizedMealType = ValidMealTypes.FirstOrDefault(
                t => string.Equals(t, request.MealType?.Trim(), StringComparison.OrdinalIgnoreCase));
            if (normalizedMealType == null)
            {
                return EdiensResults.ValidationProblem(
                    context.Request.Path,
                    errors: new Dictionary<string, string[]>
                    {
                        ["mealType"] = [$"MealType '{request.MealType}' is invalid. Permitted: Breakfast, Lunch, Dinner, Snack."]
                    });
            }

            decimal totalCalories = 0m;
            decimal totalProtein = 0m;
            decimal totalFat = 0m;
            decimal totalCarbs = 0m;

            var mealLogId = Guid.NewGuid();
            var logItems = new List<MealLogItem>();

            var isPhotoAi = string.Equals(request.SourceType?.Trim(), "PhotoAi", StringComparison.OrdinalIgnoreCase);

            foreach (var itemInput in request.Items)
            {
                var itemErrors = ValidateMealItemInput(itemInput, request.Items.Count == 1 ? request : null);
                if (itemErrors.Count > 0)
                {
                    return EdiensResults.ValidationProblem(context.Request.Path, errors: itemErrors);
                }

                if (!UnitHelper.TryNormalizeToBaseUnit(itemInput.Unit, itemInput.Quantity, out var normalizedUnit, out var normalizedQuantity))
                {
                    return EdiensResults.ValidationProblem(
                        context.Request.Path,
                        errors: new Dictionary<string, string[]>
                        {
                            ["unit"] = [$"Unit '{itemInput.Unit}' is invalid. Permitted: g, kg, ml, l, pcs."]
                        });
                }

                Product? product = null;
                if (itemInput.ProductId.HasValue)
                {
                    product = await db.Products.FindAsync(new object[] { itemInput.ProductId.Value }, ct);
                }

                if (product == null)
                {
                    var normalizedName = itemInput.ProductName.Trim().ToLower();
                    product = await db.Products.FirstOrDefaultAsync(
                        p => p.Name.ToLower() == normalizedName, ct);
                }

                decimal itemCal;
                decimal itemProt;
                decimal itemFat;
                decimal itemCarbs;

                // Support custom macros from item-level or top-level single item request
                decimal? customCal = itemInput.Calories ?? (request.Items.Count == 1 ? request.Calories : null);
                decimal? customProt = itemInput.Protein ?? (request.Items.Count == 1 ? request.Protein : null);
                decimal? customFat = itemInput.Fat ?? (request.Items.Count == 1 ? request.Fat : null);
                decimal? customCarbs = itemInput.Carbs ?? (request.Items.Count == 1 ? request.Carbs : null);

                if (customCal.HasValue && customCal.Value >= 0)
                {
                    itemCal = Math.Round(customCal.Value, 1);
                    itemProt = Math.Round(customProt ?? 0m, 1);
                    itemFat = Math.Round(customFat ?? 0m, 1);
                    itemCarbs = Math.Round(customCarbs ?? 0m, 1);

                    if (product == null && !isPhotoAi)
                    {
                        decimal normRatio = normalizedUnit == "pcs"
                            ? normalizedQuantity * UnitHelper.GetPieceWeightRatio(itemInput.ProductName)
                            : normalizedQuantity / 100.0m;

                        product = new Product
                        {
                            Id = Guid.NewGuid(),
                            Name = itemInput.ProductName.Trim(),
                            CaloriesPer100g = normRatio > 0 ? Math.Round(itemCal / normRatio, 1) : itemCal,
                            ProteinPer100g = normRatio > 0 ? Math.Round(itemProt / normRatio, 1) : itemProt,
                            FatPer100g = normRatio > 0 ? Math.Round(itemFat / normRatio, 1) : itemFat,
                            CarbsPer100g = normRatio > 0 ? Math.Round(itemCarbs / normRatio, 1) : itemCarbs,
                            CreatedAt = DateTime.UtcNow,
                            UpdatedAt = DateTime.UtcNow
                        };
                        db.Products.Add(product);
                        await db.SaveChangesAsync(ct);
                    }
                }
                else
                {
                    if (product == null)
                    {
                        product = new Product
                        {
                            Id = Guid.NewGuid(),
                            Name = itemInput.ProductName.Trim(),
                            CaloriesPer100g = 120m,
                            ProteinPer100g = 6m,
                            FatPer100g = 4m,
                            CarbsPer100g = 15m,
                            CreatedAt = DateTime.UtcNow,
                            UpdatedAt = DateTime.UtcNow
                        };
                        db.Products.Add(product);
                        await db.SaveChangesAsync(ct);
                    }

                    decimal ratio = normalizedUnit == "pcs"
                        ? normalizedQuantity * UnitHelper.GetPieceWeightRatio(product.Name)
                        : normalizedQuantity / 100.0m;

                    itemCal = Math.Round(product.CaloriesPer100g * ratio, 1);
                    itemProt = Math.Round(product.ProteinPer100g * ratio, 1);
                    itemFat = Math.Round(product.FatPer100g * ratio, 1);
                    itemCarbs = Math.Round(product.CarbsPer100g * ratio, 1);
                }

                totalCalories += itemCal;
                totalProtein += itemProt;
                totalFat += itemFat;
                totalCarbs += itemCarbs;

                logItems.Add(new MealLogItem
                {
                    Id = Guid.NewGuid(),
                    MealLogId = mealLogId,
                    ProductId = product?.Id,
                    Product = product,
                    CustomProductName = product == null ? itemInput.ProductName.Trim() : null,
                    Quantity = normalizedQuantity,
                    Unit = normalizedUnit,
                    Calories = itemCal,
                    Protein = itemProt,
                    Fat = itemFat,
                    Carbs = itemCarbs
                });
            }

            var effectiveLoggedAt = request.LoggedAt == default
                ? DateTime.UtcNow
                : (request.LoggedAt.Kind == DateTimeKind.Unspecified
                    ? DateTime.SpecifyKind(request.LoggedAt, DateTimeKind.Utc)
                    : request.LoggedAt.ToUniversalTime());

            var logDateOnly = DateOnly.FromDateTime(effectiveLoggedAt);

            // Отримуємо цільовий профіль користувача, чинний на дату прийому їжі
            var target = await db.NutritionTargets
                .Where(t => t.UserId == userId && t.EffectiveFrom <= logDateOnly)
                .OrderByDescending(t => t.EffectiveFrom)
                .ThenByDescending(t => t.CreatedAt)
                .FirstOrDefaultAsync(ct);

            var targetCalories = target?.TargetCalories ?? 2200.0m;
            var targetProtein = target?.TargetProtein ?? 160.0m;
            var targetFat = target?.TargetFat ?? 65.0m;
            var targetCarbs = target?.TargetCarbs ?? 240.0m;

            // Підрахунок споживання за UTC-день
            var logDate = effectiveLoggedAt.Date;
            var nextDate = logDate.AddDays(1);

            var existingMeals = await db.MealLogs
                .Where(m => m.UserId == userId && m.LoggedAt >= logDate && m.LoggedAt < nextDate)
                .ToListAsync(ct);

            decimal loggedCalToday = existingMeals.Sum(m => m.Calories) + totalCalories;
            decimal loggedProtToday = existingMeals.Sum(m => m.Protein) + totalProtein;
            decimal loggedFatToday = existingMeals.Sum(m => m.Fat) + totalFat;
            decimal loggedCarbsToday = existingMeals.Sum(m => m.Carbs) + totalCarbs;

            var remainingBudget = new MacroBudgetValues(
                Calories: Math.Round(targetCalories - loggedCalToday, 1),
                Protein: Math.Round(targetProtein - loggedProtToday, 1),
                Fat: Math.Round(targetFat - loggedFatToday, 1),
                Carbs: Math.Round(targetCarbs - loggedCarbsToday, 1)
            );

            // Перевіряємо Idempotency-Key
            Guid? idempotencyGuid = null;
            if (context.Request.Headers.TryGetValue("Idempotency-Key", out var ikeyHeader) &&
                Guid.TryParse(ikeyHeader.FirstOrDefault(), out var parsedIkey))
            {
                idempotencyGuid = parsedIkey;
            }

            var mealLog = new MealLog
            {
                Id = mealLogId,
                UserId = userId,
                MealType = normalizedMealType,
                LoggedAt = effectiveLoggedAt,
                Calories = totalCalories,
                Protein = totalProtein,
                Fat = totalFat,
                Carbs = totalCarbs,
                SourceType = isPhotoAi ? "PhotoAi" : "Manual",
                IdempotencyKey = idempotencyGuid,
                CreatedAt = DateTime.UtcNow,
                Items = logItems
            };

            db.MealLogs.Add(mealLog);
            await db.SaveChangesAsync(ct);
            await UpsertDailyNutritionSummaryAsync(db, userId, logDateOnly, ct);

            var response = new MealLogResponse(
                Id: mealLog.Id,
                UserId: mealLog.UserId,
                MealType: mealLog.MealType,
                LoggedAt: mealLog.LoggedAt,
                Calories: mealLog.Calories,
                Protein: mealLog.Protein,
                Fat: mealLog.Fat,
                Carbs: mealLog.Carbs,
                ItemsCount: logItems.Count,
                RemainingBudgetToday: remainingBudget
            );

            return Results.Created($"/api/v1/meals/{mealLog.Id}", response);
        })
        .WithName("LogMealIntake")
        .WithSummary("Залогувати прийом їжі у щоденник харчування");

        group.MapGet("", async (
            Guid? userId,
            string? date,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var currentUserId = UserContext.GetCurrentUserId(context);
            if (userId.HasValue && userId.Value != currentUserId)
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    "Access to another user's meal logs is forbidden.");
            }

            var query = db.MealLogs
                .Include(m => m.Items)
                .ThenInclude(i => i.Product)
                .Where(m => m.UserId == currentUserId);

            if (!string.IsNullOrWhiteSpace(date))
            {
                if (!DateOnly.TryParse(date, CultureInfo.InvariantCulture, DateTimeStyles.None, out var parsedDate))
                {
                    return EdiensResults.ValidationProblem(
                        context.Request.Path,
                        errors: new Dictionary<string, string[]>
                        {
                            ["date"] = [$"Invalid date '{date}'. Expected format: YYYY-MM-DD."]
                        });
                }

                var dayStart = parsedDate.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
                var dayEnd = dayStart.AddDays(1);
                query = query.Where(m => m.LoggedAt >= dayStart && m.LoggedAt < dayEnd);
            }

            var mealLogs = await query
                .OrderByDescending(m => m.LoggedAt)
                .ToListAsync(ct);

            var dtos = mealLogs.Select(m => new MealLogDetailDto(
                Id: m.Id,
                UserId: m.UserId,
                MealType: m.MealType,
                LoggedAt: m.LoggedAt,
                Calories: m.Calories,
                Protein: m.Protein,
                Fat: m.Fat,
                Carbs: m.Carbs,
                IdempotencyKey: m.IdempotencyKey,
                Items: m.Items.Select(i => new MealLogItemDto(
                    Id: i.Id,
                    ProductId: i.ProductId,
                    ProductName: i.Product?.Name ?? i.CustomProductName ?? "Продукт",
                    Quantity: i.Quantity,
                    Unit: i.Unit,
                    Calories: i.Calories,
                    Protein: i.Protein,
                    Fat: i.Fat,
                    Carbs: i.Carbs
                )).ToList(),
                HouseholdId: m.HouseholdId,
                SourceType: m.SourceType,
                SourceId: m.SourceId,
                Servings: m.Servings
            )).ToList();

            return Results.Ok(new MealLogListResponse(dtos));
        })
        .WithName("GetMealLogs")
        .WithSummary("Отримати історію прийомів їжі користувача");

        group.MapDelete("/{id:guid}", async (
            Guid id,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var effectiveUserId = UserContext.GetCurrentUserId(context);

            var mealLog = await db.MealLogs
                .Include(m => m.Items)
                .FirstOrDefaultAsync(m => m.Id == id && m.UserId == effectiveUserId, ct);

            if (mealLog == null)
            {
                return EdiensResults.NotFound(
                    context.Request.Path,
                    $"Meal log with ID '{id}' was not found.",
                    resourceType: "MealLog",
                    resourceId: id.ToString());
            }

            var logDate = DateOnly.FromDateTime(mealLog.LoggedAt);
            db.MealLogs.Remove(mealLog);
            await db.SaveChangesAsync(ct);
            await UpsertDailyNutritionSummaryAsync(db, effectiveUserId, logDate, ct);

            return Results.NoContent();
        })
        .WithName("DeleteMealLog")
        .WithSummary("Видалити запис прийому їжі");

        // 4. POST /api/v1/households/{id}/meals/eat
        endpoints.MapPost("/api/v1/households/{id:guid}/meals/eat", async (
            Guid id,
            EatMealRequest request,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var currentUserId = UserContext.GetCurrentUserId(context);
            if (!await HouseholdAccessValidator.CanMutateAsync(db, id, currentUserId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    "Only Owner or Member can log meal consumption in this household.");
            }

            var normalizedSourceType = NormalizeSourceType(request.SourceType);
            if (normalizedSourceType == null)
            {
                return EdiensResults.ValidationProblem(
                    context.Request.Path,
                    errors: new Dictionary<string, string[]>
                    {
                        ["sourceType"] = [$"SourceType '{request.SourceType}' is invalid. Permitted: PreparedDish, Recipe, DirectProduct."]
                    });
            }

            var normalizedMealType = ValidMealTypes.FirstOrDefault(
                t => string.Equals(t, request.MealType?.Trim(), StringComparison.OrdinalIgnoreCase));
            if (normalizedMealType == null)
            {
                return EdiensResults.ValidationProblem(
                    context.Request.Path,
                    errors: new Dictionary<string, string[]>
                    {
                        ["mealType"] = [$"MealType '{request.MealType}' is invalid. Permitted: Breakfast, Lunch, Dinner, Snack."]
                    });
            }

            // Strict Household Member Split Validation
            var consumers = (request.Consumers == null || request.Consumers.Count == 0)
                ? new List<MealConsumerInput> { new(currentUserId, request.Quantity ?? 1m) }
                : request.Consumers;

            if (consumers.Any(c => c.Amount <= 0m))
            {
                return EdiensResults.ValidationProblem(
                    context.Request.Path,
                    errors: new Dictionary<string, string[]>
                    {
                        ["consumers"] = ["Each consumer amount must be greater than 0."]
                    });
            }

            if (consumers.Select(c => c.UserId).Distinct().Count() != consumers.Count)
            {
                return EdiensResults.ValidationProblem(
                    context.Request.Path,
                    errors: new Dictionary<string, string[]>
                    {
                        ["consumers"] = ["Duplicate userId in consumers is not allowed."]
                    });
            }

            var consumerIds = consumers.Select(c => c.UserId).ToList();
            var memberRoles = await db.HouseholdMembers
                .AsNoTracking()
                .Where(m => m.HouseholdId == id && consumerIds.Contains(m.UserId))
                .ToDictionaryAsync(m => m.UserId, m => m.Role, ct);

            foreach (var c in consumers)
            {
                if (!memberRoles.TryGetValue(c.UserId, out var role) ||
                    (!string.Equals(role, HouseholdAccessValidator.RoleOwner, StringComparison.OrdinalIgnoreCase) &&
                     !string.Equals(role, HouseholdAccessValidator.RoleMember, StringComparison.OrdinalIgnoreCase)))
                {
                    return EdiensResults.Forbidden(
                        context.Request.Path,
                        $"User '{c.UserId}' is not an Owner or Member of household '{id}'.");
                }
            }

            var now = DateTime.UtcNow;
            var effectiveLoggedAt = !request.LoggedAt.HasValue || request.LoggedAt.Value == default
                ? now
                : (request.LoggedAt.Value.Kind == DateTimeKind.Unspecified
                    ? DateTime.SpecifyKind(request.LoggedAt.Value, DateTimeKind.Utc)
                    : request.LoggedAt.Value.ToUniversalTime());

            Guid? idempotencyGuid = null;
            if (context.Request.Headers.TryGetValue("Idempotency-Key", out var ikeyHeader) &&
                Guid.TryParse(ikeyHeader.FirstOrDefault(), out var parsedIkey))
            {
                idempotencyGuid = parsedIkey;
            }

            var (txError, response) = await ExecuteInTransactionAsync(db, ct, async () =>
            {
                return normalizedSourceType switch
                {
                    "PreparedDish" => await EatFromPreparedDishAsync(
                        db, id, request, normalizedMealType, effectiveLoggedAt, idempotencyGuid, consumers, context.Request.Path, now, ct),
                    "Recipe" => await EatFromRecipeAsync(
                        db, id, currentUserId, request, normalizedMealType, effectiveLoggedAt, idempotencyGuid, consumers, context.Request.Path, now, ct),
                    "DirectProduct" => await EatFromDirectProductAsync(
                        db, id, request, normalizedMealType, effectiveLoggedAt, idempotencyGuid, consumers, context.Request.Path, now, ct),
                    _ => (EdiensResults.ValidationProblem(context.Request.Path, errors: new Dictionary<string, string[]> { ["sourceType"] = ["Invalid sourceType."] }), null)
                };
            });

            if (txError != null)
            {
                return txError;
            }

            return Results.Ok(response);
        })
        .WithTags("Nutrition")
        .WithName("EatMeal")
        .WithSummary("Спожити готову страву, рецепт або продукт із розподілом між учасниками домогосподарства");

        return endpoints;
    }

    private static Dictionary<string, string[]> ValidateMealItemInput(MealLogItemInput itemInput, CreateMealLogRequest? topLevelRequest)
    {
        var errors = new Dictionary<string, string[]>();

        if (itemInput.Quantity <= 0)
        {
            errors["quantity"] = ["Quantity must be greater than 0."];
        }

        if (string.IsNullOrWhiteSpace(itemInput.ProductName))
        {
            errors["productName"] = ["ProductName is required."];
        }
        else if (itemInput.ProductName.Trim().Length > 255)
        {
            errors["productName"] = ["ProductName cannot exceed 255 characters."];
        }

        var cal = itemInput.Calories ?? topLevelRequest?.Calories;
        var prot = itemInput.Protein ?? topLevelRequest?.Protein;
        var fat = itemInput.Fat ?? topLevelRequest?.Fat;
        var carbs = itemInput.Carbs ?? topLevelRequest?.Carbs;

        if (cal.HasValue && cal.Value < 0) errors["calories"] = ["Calories cannot be negative."];
        if (prot.HasValue && prot.Value < 0) errors["protein"] = ["Protein cannot be negative."];
        if (fat.HasValue && fat.Value < 0) errors["fat"] = ["Fat cannot be negative."];
        if (carbs.HasValue && carbs.Value < 0) errors["carbs"] = ["Carbs cannot be negative."];

        return errors;
    }

    private static string? NormalizeSourceType(string? sourceType) =>
        (sourceType ?? string.Empty).Trim().ToLowerInvariant() switch
        {
            "prepareddish" => "PreparedDish",
            "recipe" => "Recipe",
            "directproduct" => "DirectProduct",
            _ => null
        };

    private static async Task<(IResult? ErrorResult, EatMealResponse? Response)> EatFromPreparedDishAsync(
        EdiensDbContext db,
        Guid householdId,
        EatMealRequest request,
        string mealType,
        DateTime loggedAt,
        Guid? idempotencyKey,
        List<MealConsumerInput> consumers,
        PathString requestPath,
        DateTime now,
        CancellationToken ct)
    {
        if (!request.PreparedDishId.HasValue)
        {
            return (
                EdiensResults.ValidationProblem(
                    requestPath,
                    errors: new Dictionary<string, string[]>
                    {
                        ["preparedDishId"] = ["PreparedDishId is required when sourceType is PreparedDish."]
                    }),
                null);
        }

        var dish = await db.PreparedDishes
            .FirstOrDefaultAsync(d => d.Id == request.PreparedDishId.Value && d.HouseholdId == householdId, ct);

        if (dish == null)
        {
            return (
                EdiensResults.NotFound(
                    requestPath,
                    $"Prepared dish with ID '{request.PreparedDishId.Value}' was not found.",
                    resourceType: "PreparedDish",
                    resourceId: request.PreparedDishId.Value.ToString()),
                null);
        }

        var totalServings = consumers.Sum(c => c.Amount);
        if (totalServings > dish.RemainingServings)
        {
            return (
                EdiensResults.InsufficientInventory(
                    requestPath,
                    $"Requested {totalServings} servings of '{dish.Name}', but only {dish.RemainingServings} remaining.",
                    dish.RecipeId ?? dish.Id,
                    (int)Math.Ceiling(totalServings),
                    []),
                null);
        }

        var consumedServingsInt = (int)Math.Ceiling(totalServings);
        dish.RemainingServings -= consumedServingsInt;
        dish.UpdatedAt = now;

        if (dish.RemainingServings <= 0)
        {
            dish.RemainingServings = 0;
            db.PreparedDishes.Remove(dish);
        }
        else if (!db.Database.IsRelational())
        {
            dish.Version += 1;
        }

        var logs = consumers.Select(c => new MealLog
        {
            Id = Guid.NewGuid(),
            UserId = c.UserId,
            HouseholdId = householdId,
            MealType = mealType,
            LoggedAt = loggedAt,
            Calories = Math.Round(dish.CaloriesPerServing * c.Amount, 1),
            Protein = Math.Round(dish.ProteinPerServing * c.Amount, 1),
            Fat = Math.Round(dish.FatPerServing * c.Amount, 1),
            Carbs = Math.Round(dish.CarbsPerServing * c.Amount, 1),
            SourceType = "PreparedDish",
            SourceId = dish.Id,
            Servings = c.Amount,
            IdempotencyKey = idempotencyKey,
            CreatedAt = now
        }).ToList();

        var createdResponses = await FinalizeLogsAndSummariesAsync(db, logs, loggedAt, ct);

        return (
            null,
            new EatMealResponse(
                SourceType: "PreparedDish",
                SourceId: dish.Id,
                HouseholdId: householdId,
                MealType: mealType,
                LoggedAt: loggedAt,
                RemainingServings: dish.RemainingServings,
                DeductedBatches: [],
                CreatedLogs: createdResponses
            ));
    }

    private static async Task<(IResult? ErrorResult, EatMealResponse? Response)> EatFromRecipeAsync(
        EdiensDbContext db,
        Guid householdId,
        Guid currentUserId,
        EatMealRequest request,
        string mealType,
        DateTime loggedAt,
        Guid? idempotencyKey,
        List<MealConsumerInput> consumers,
        PathString requestPath,
        DateTime now,
        CancellationToken ct)
    {
        if (!request.RecipeId.HasValue)
        {
            return (
                EdiensResults.ValidationProblem(
                    requestPath,
                    errors: new Dictionary<string, string[]>
                    {
                        ["recipeId"] = ["RecipeId is required when sourceType is Recipe."]
                    }),
                null);
        }

        var recipe = await db.Recipes
            .Include(r => r.Ingredients)
            .ThenInclude(i => i.Product)
            .FirstOrDefaultAsync(r => r.Id == request.RecipeId.Value, ct);

        if (recipe == null)
        {
            return (
                EdiensResults.NotFound(
                    requestPath,
                    $"Recipe with ID '{request.RecipeId.Value}' was not found.",
                    resourceType: "Recipe",
                    resourceId: request.RecipeId.Value.ToString()),
                null);
        }

        if (recipe.HouseholdId.HasValue && recipe.HouseholdId.Value != householdId)
        {
            return (
                EdiensResults.Forbidden(
                    requestPath,
                    "You do not have access to this household recipe."),
                null);
        }

        var totalServings = consumers.Sum(c => c.Amount);
        var resolvedIngredients = await PreparedDishEndpoints.ResolveRecipeIngredientsAsync(
            db, householdId, recipe, totalServings, request.ChosenIngredients, now, ct);

        var deductedBatches = new List<CookedBatchDeduction>();
        if (request.DeductInventory)
        {
            var (deductError, batches) = await PreparedDishEndpoints.DeductIngredientsFefoAsync(
                db, householdId, resolvedIngredients, totalServings, recipe.Id, recipe.Title, requestPath, now, ct);

            if (deductError != null)
            {
                return (deductError, null);
            }

            deductedBatches = batches;
        }

        var (calPerServing, protPerServing, fatPerServing, carbsPerServing) =
            PreparedDishEndpoints.ComputePerServingMacros(resolvedIngredients, recipe);

        var logs = consumers.Select(c => new MealLog
        {
            Id = Guid.NewGuid(),
            UserId = c.UserId,
            HouseholdId = householdId,
            MealType = mealType,
            LoggedAt = loggedAt,
            Calories = Math.Round(calPerServing * c.Amount, 1),
            Protein = Math.Round(protPerServing * c.Amount, 1),
            Fat = Math.Round(fatPerServing * c.Amount, 1),
            Carbs = Math.Round(carbsPerServing * c.Amount, 1),
            SourceType = "Recipe",
            SourceId = recipe.Id,
            Servings = c.Amount,
            IdempotencyKey = idempotencyKey,
            CreatedAt = now
        }).ToList();

        var createdResponses = await FinalizeLogsAndSummariesAsync(db, logs, loggedAt, ct);

        if (request.DeductInventory)
        {
            await ShoppingListEndpoints.SyncFromPlannedInternalAsync(db, householdId, currentUserId, ct);
        }

        return (
            null,
            new EatMealResponse(
                SourceType: "Recipe",
                SourceId: recipe.Id,
                HouseholdId: householdId,
                MealType: mealType,
                LoggedAt: loggedAt,
                RemainingServings: null,
                DeductedBatches: deductedBatches,
                CreatedLogs: createdResponses
            ));
    }

    private static async Task<(IResult? ErrorResult, EatMealResponse? Response)> EatFromDirectProductAsync(
        EdiensDbContext db,
        Guid householdId,
        EatMealRequest request,
        string mealType,
        DateTime loggedAt,
        Guid? idempotencyKey,
        List<MealConsumerInput> consumers,
        PathString requestPath,
        DateTime now,
        CancellationToken ct)
    {
        if (!request.InventoryItemId.HasValue && !request.ProductId.HasValue)
        {
            return (
                EdiensResults.ValidationProblem(
                    requestPath,
                    errors: new Dictionary<string, string[]>
                    {
                        ["productId"] = ["Either inventoryItemId or productId is required when sourceType is DirectProduct."]
                    }),
                null);
        }

        Product? product;
        InventoryItem? specificBatch = null;
        string effectiveUnit;

        if (request.InventoryItemId.HasValue)
        {
            specificBatch = await db.InventoryItems
                .Include(i => i.Product)
                .FirstOrDefaultAsync(i => i.Id == request.InventoryItemId.Value && i.HouseholdId == householdId, ct);

            if (specificBatch == null)
            {
                return (
                    EdiensResults.NotFound(
                        requestPath,
                        $"Inventory item with ID '{request.InventoryItemId.Value}' was not found.",
                        resourceType: "InventoryItem",
                        resourceId: request.InventoryItemId.Value.ToString()),
                    null);
            }

            product = specificBatch.Product;
            effectiveUnit = string.IsNullOrWhiteSpace(request.Unit) ? specificBatch.Unit : request.Unit;
        }
        else
        {
            product = await db.Products.FindAsync([request.ProductId!.Value], ct);
            if (product == null)
            {
                return (
                    EdiensResults.NotFound(
                        requestPath,
                        $"Product with ID '{request.ProductId.Value}' was not found.",
                        resourceType: "Product",
                        resourceId: request.ProductId.Value.ToString()),
                    null);
            }

            effectiveUnit = string.IsNullOrWhiteSpace(request.Unit) ? "g" : request.Unit;
        }

        var totalAmount = consumers.Sum(c => c.Amount);
        if (!UnitHelper.TryNormalizeToBaseUnit(effectiveUnit, totalAmount, out var baseUnit, out var totalBaseQty))
        {
            return (
                EdiensResults.ValidationProblem(
                    requestPath,
                    errors: new Dictionary<string, string[]>
                    {
                        ["unit"] = [$"Unit '{effectiveUnit}' is invalid. Permitted: g, kg, ml, l, pcs."]
                    }),
                null);
        }

        var deductedBatches = new List<CookedBatchDeduction>();

        if (specificBatch != null && request.DeductFromStock)
        {
            if (!UnitHelper.TryConvertQuantity(totalBaseQty, baseUnit, specificBatch.Unit, out var deductInBatchUnit))
            {
                return (
                    EdiensResults.ValidationProblem(
                        requestPath,
                        errors: new Dictionary<string, string[]>
                        {
                            ["unit"] = [$"Cannot convert '{effectiveUnit}' to batch unit '{specificBatch.Unit}'."]
                        }),
                    null);
            }

            if (specificBatch.Quantity < deductInBatchUnit)
            {
                var missing = new MissingIngredientItem
                {
                    ProductId = product.Id,
                    ProductName = product.Name,
                    RequiredQuantity = Math.Round(deductInBatchUnit, 2),
                    AvailableQuantity = Math.Round(specificBatch.Quantity, 2),
                    Unit = specificBatch.Unit,
                    Shortfall = Math.Round(deductInBatchUnit - specificBatch.Quantity, 2)
                };

                return (
                    EdiensResults.InsufficientInventory(
                        requestPath,
                        $"Insufficient stock in batch '{specificBatch.Id}' for '{product.Name}'.",
                        product.Id,
                        1,
                        [missing]),
                    null);
            }

            deductInBatchUnit = Math.Min(specificBatch.Quantity, Math.Round(deductInBatchUnit, 4));
            specificBatch.Quantity -= deductInBatchUnit;
            specificBatch.UpdatedAt = now;

            if (specificBatch.Quantity <= 0m)
            {
                specificBatch.Quantity = 0m;
                db.InventoryItems.Remove(specificBatch);
            }
            else if (!db.Database.IsRelational())
            {
                specificBatch.Version += 1;
            }

            deductedBatches.Add(new CookedBatchDeduction(
                BatchId: specificBatch.Id,
                ProductName: product.Name,
                DeductedQuantity: Math.Round(deductInBatchUnit, 2),
                RemainingQuantity: Math.Round(specificBatch.Quantity, 2),
                Unit: specificBatch.Unit
            ));
        }
        else if (request.DeductFromStock)
        {
            var candidateBatches = await db.InventoryItems
                .Where(i => i.HouseholdId == householdId && i.ProductId == product.Id && i.Quantity > 0 && i.ExpiresAt >= now)
                .OrderBy(i => i.ExpiresAt)
                .ThenBy(i => i.CreatedAt)
                .ToListAsync(ct);

            decimal availableInBaseUnit = 0m;
            foreach (var batch in candidateBatches)
            {
                if (UnitHelper.TryConvertQuantity(batch.Quantity, batch.Unit, baseUnit, out var batchAvail))
                {
                    availableInBaseUnit += batchAvail;
                }
            }

            if (availableInBaseUnit < totalBaseQty)
            {
                var missing = new MissingIngredientItem
                {
                    ProductId = product.Id,
                    ProductName = product.Name,
                    RequiredQuantity = Math.Round(totalBaseQty, 2),
                    AvailableQuantity = Math.Round(availableInBaseUnit, 2),
                    Unit = baseUnit,
                    Shortfall = Math.Round(totalBaseQty - availableInBaseUnit, 2)
                };

                return (
                    EdiensResults.InsufficientInventory(
                        requestPath,
                        $"Insufficient inventory for '{product.Name}': missing {missing.Shortfall}{missing.Unit}.",
                        product.Id,
                        1,
                        [missing]),
                    null);
            }

            decimal remainingToDeduct = totalBaseQty;
            foreach (var batch in candidateBatches)
            {
                if (remainingToDeduct <= 0m) break;
                if (batch.Quantity <= 0m) continue;

                if (!UnitHelper.TryConvertQuantity(batch.Quantity, batch.Unit, baseUnit, out var batchAvailInBase) || batchAvailInBase <= 0m)
                {
                    continue;
                }

                decimal takeInBase = Math.Min(batchAvailInBase, remainingToDeduct);
                if (!UnitHelper.TryConvertQuantity(takeInBase, baseUnit, batch.Unit, out var deductInBatchUnit))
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
                    ProductName: product.Name,
                    DeductedQuantity: Math.Round(deductInBatchUnit, 2),
                    RemainingQuantity: Math.Round(batch.Quantity, 2),
                    Unit: batch.Unit
                ));
            }
        }

        var logs = new List<MealLog>();
        foreach (var c in consumers)
        {
            UnitHelper.TryNormalizeToBaseUnit(effectiveUnit, c.Amount, out var cBaseUnit, out var cBaseQty);

            decimal cCal, cProt, cFat, cCarbs;
            if (request.Calories.HasValue && request.Calories.Value >= 0m)
            {
                var share = totalAmount > 0m ? c.Amount / totalAmount : 0m;
                cCal = Math.Round(request.Calories.Value * share, 1);
                cProt = Math.Round((request.Protein ?? 0m) * share, 1);
                cFat = Math.Round((request.Fat ?? 0m) * share, 1);
                cCarbs = Math.Round((request.Carbs ?? 0m) * share, 1);
            }
            else
            {
                decimal ratio = cBaseUnit == "pcs"
                    ? cBaseQty * UnitHelper.GetPieceWeightRatio(product.Name)
                    : cBaseQty / 100.0m;

                cCal = Math.Round(product.CaloriesPer100g * ratio, 1);
                cProt = Math.Round(product.ProteinPer100g * ratio, 1);
                cFat = Math.Round(product.FatPer100g * ratio, 1);
                cCarbs = Math.Round(product.CarbsPer100g * ratio, 1);
            }

            var logId = Guid.NewGuid();
            logs.Add(new MealLog
            {
                Id = logId,
                UserId = c.UserId,
                HouseholdId = householdId,
                MealType = mealType,
                LoggedAt = loggedAt,
                Calories = cCal,
                Protein = cProt,
                Fat = cFat,
                Carbs = cCarbs,
                SourceType = "DirectProduct",
                SourceId = product.Id,
                Servings = c.Amount,
                IdempotencyKey = idempotencyKey,
                CreatedAt = now,
                Items = new List<MealLogItem>
                {
                    new()
                    {
                        Id = Guid.NewGuid(),
                        MealLogId = logId,
                        ProductId = product.Id,
                        Quantity = cBaseQty,
                        Unit = cBaseUnit,
                        Calories = cCal,
                        Protein = cProt,
                        Fat = cFat,
                        Carbs = cCarbs
                    }
                }
            });
        }

        var createdResponses = await FinalizeLogsAndSummariesAsync(db, logs, loggedAt, ct);

        return (
            null,
            new EatMealResponse(
                SourceType: "DirectProduct",
                SourceId: product.Id,
                HouseholdId: householdId,
                MealType: mealType,
                LoggedAt: loggedAt,
                RemainingServings: null,
                DeductedBatches: deductedBatches,
                CreatedLogs: createdResponses
            ));
    }

    private static async Task<List<MealLogResponse>> FinalizeLogsAndSummariesAsync(
        EdiensDbContext db,
        List<MealLog> logs,
        DateTime loggedAt,
        CancellationToken ct)
    {
        db.MealLogs.AddRange(logs);
        await db.SaveChangesAsync(ct);

        var logDate = DateOnly.FromDateTime(loggedAt);
        var summariesByUser = new Dictionary<Guid, DailyNutritionSummary>();

        foreach (var uid in logs.Select(l => l.UserId).Distinct())
        {
            summariesByUser[uid] = await UpsertDailyNutritionSummaryAsync(db, uid, logDate, ct);
        }

        return logs.Select(l =>
        {
            var s = summariesByUser[l.UserId];
            var remaining = new MacroBudgetValues(
                Calories: Math.Round(s.TargetCalories - s.TotalCalories, 1),
                Protein: Math.Round(s.TargetProtein - s.TotalProtein, 1),
                Fat: Math.Round(s.TargetFat - s.TotalFat, 1),
                Carbs: Math.Round(s.TargetCarbs - s.TotalCarbs, 1)
            );

            return new MealLogResponse(
                Id: l.Id,
                UserId: l.UserId,
                MealType: l.MealType,
                LoggedAt: l.LoggedAt,
                Calories: l.Calories,
                Protein: l.Protein,
                Fat: l.Fat,
                Carbs: l.Carbs,
                ItemsCount: l.Items.Count,
                RemainingBudgetToday: remaining
            );
        }).ToList();
    }

    internal static async Task<DailyNutritionSummary> UpsertDailyNutritionSummaryAsync(
        EdiensDbContext db,
        Guid userId,
        DateOnly date,
        CancellationToken ct)
    {
        var dayStart = date.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
        var dayEnd = dayStart.AddDays(1);

        var mealsForDay = await db.MealLogs
            .AsNoTracking()
            .Where(m => m.UserId == userId && m.LoggedAt >= dayStart && m.LoggedAt < dayEnd)
            .ToListAsync(ct);

        var target = await db.NutritionTargets
            .AsNoTracking()
            .Where(t => t.UserId == userId && t.EffectiveFrom <= date)
            .OrderByDescending(t => t.EffectiveFrom)
            .ThenByDescending(t => t.CreatedAt)
            .FirstOrDefaultAsync(ct);

        var targetCalories = target?.TargetCalories ?? 2200m;
        var targetProtein = target?.TargetProtein ?? 160m;
        var targetFat = target?.TargetFat ?? 65m;
        var targetCarbs = target?.TargetCarbs ?? 240m;

        var summary = await db.DailyNutritionSummaries
            .FirstOrDefaultAsync(s => s.UserId == userId && s.Date == date, ct);

        if (summary == null)
        {
            summary = new DailyNutritionSummary
            {
                Id = Guid.NewGuid(),
                UserId = userId,
                Date = date
            };
            db.DailyNutritionSummaries.Add(summary);
        }

        summary.TotalCalories = Math.Round(mealsForDay.Sum(m => m.Calories), 2);
        summary.TotalProtein = Math.Round(mealsForDay.Sum(m => m.Protein), 2);
        summary.TotalFat = Math.Round(mealsForDay.Sum(m => m.Fat), 2);
        summary.TotalCarbs = Math.Round(mealsForDay.Sum(m => m.Carbs), 2);
        summary.MealsCount = mealsForDay.Count;
        summary.TargetCalories = targetCalories;
        summary.TargetProtein = targetProtein;
        summary.TargetFat = targetFat;
        summary.TargetCarbs = targetCarbs;
        summary.UpdatedAt = DateTime.UtcNow;

        await db.SaveChangesAsync(ct);
        return summary;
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
}
