using System.Globalization;
using Ediens.Api.Common.Domain;
using Ediens.Api.Common.Errors;
using Ediens.Api.Data;
using Ediens.Api.Entities;
using Ediens.Api.Features.Common;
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

                    if (product == null)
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
                    ProductId = product.Id,
                    Product = product,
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
                IdempotencyKey = idempotencyGuid,
                CreatedAt = DateTime.UtcNow,
                Items = logItems
            };

            db.MealLogs.Add(mealLog);
            await db.SaveChangesAsync(ct);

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
                    ProductName: i.Product?.Name ?? "Продукт",
                    Quantity: i.Quantity,
                    Unit: i.Unit,
                    Calories: i.Calories,
                    Protein: i.Protein,
                    Fat: i.Fat,
                    Carbs: i.Carbs
                )).ToList()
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

            db.MealLogs.Remove(mealLog);
            await db.SaveChangesAsync(ct);

            return Results.NoContent();
        })
        .WithName("DeleteMealLog")
        .WithSummary("Видалити запис прийому їжі");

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
}
