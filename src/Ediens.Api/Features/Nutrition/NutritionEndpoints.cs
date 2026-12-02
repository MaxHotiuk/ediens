using System.Globalization;
using Ediens.Api.Common.Errors;
using Ediens.Api.Data;
using Ediens.Api.Entities;
using Ediens.Api.Features.Common;
using Ediens.Api.Features.Meals;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;

namespace Ediens.Api.Features.Nutrition;

public static class NutritionEndpoints
{
    private const decimal DefaultTargetCalories = 2200m;
    private const decimal DefaultTargetProtein = 160m;
    private const decimal DefaultTargetFat = 65m;
    private const decimal DefaultTargetCarbs = 240m;
    private const decimal MaxAtwaterDeviationRatio = 0.15m;

    public static IEndpointRouteBuilder MapNutritionEndpoints(this IEndpointRouteBuilder endpoints)
    {
        var group = endpoints.MapGroup("/api/v1/nutrition/targets")
            .WithTags("Nutrition");

        // 1. PUT /api/v1/nutrition/targets
        group.MapPut("", async (
            SetNutritionTargetsRequest request,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);

            // Валідація діапазонів КБЖВ та формули Етватера (FR-04)
            var errors = new Dictionary<string, string[]>();
            if (request.TargetCalories < 500 || request.TargetCalories > 10000)
                errors["targetCalories"] = ["TargetCalories must be between 500 and 10000 kcal."];
            if (request.TargetProtein < 20 || request.TargetProtein > 500)
                errors["targetProtein"] = ["TargetProtein must be between 20 and 500 g."];
            if (request.TargetFat < 10 || request.TargetFat > 300)
                errors["targetFat"] = ["TargetFat must be between 10 and 300 g."];
            if (request.TargetCarbs < 20 || request.TargetCarbs > 1000)
                errors["targetCarbs"] = ["TargetCarbs must be between 20 and 1000 g."];

            if (errors.Count == 0)
            {
                var atwaterCalories = (4m * request.TargetProtein) + (9m * request.TargetFat) + (4m * request.TargetCarbs);
                var deviationRatio = Math.Abs(request.TargetCalories - atwaterCalories) / request.TargetCalories;
                if (deviationRatio > MaxAtwaterDeviationRatio)
                {
                    errors["targetCalories"] =
                    [
                        $"TargetCalories ({request.TargetCalories} kcal) deviates by more than 15% from Atwater macro energy ({Math.Round(atwaterCalories, 0)} kcal)."
                    ];
                }
            }

            DateOnly effectiveDate;
            if (!string.IsNullOrWhiteSpace(request.EffectiveFrom))
            {
                if (!DateOnly.TryParse(request.EffectiveFrom, CultureInfo.InvariantCulture, DateTimeStyles.None, out var parsedDate))
                {
                    errors["effectiveFrom"] = [$"Invalid effectiveFrom date '{request.EffectiveFrom}'. Expected format: YYYY-MM-DD."];
                    effectiveDate = DateOnly.FromDateTime(DateTime.UtcNow);
                }
                else
                {
                    effectiveDate = parsedDate;
                }
            }
            else
            {
                effectiveDate = DateOnly.FromDateTime(DateTime.UtcNow);
            }

            if (errors.Count > 0)
            {
                return EdiensResults.ValidationProblem(context.Request.Path, errors: errors);
            }

            var target = await db.NutritionTargets
                .FirstOrDefaultAsync(t => t.UserId == userId && t.EffectiveFrom == effectiveDate, ct);

            if (target != null)
            {
                target.TargetCalories = request.TargetCalories;
                target.TargetProtein = request.TargetProtein;
                target.TargetFat = request.TargetFat;
                target.TargetCarbs = request.TargetCarbs;
            }
            else
            {
                target = new NutritionTarget
                {
                    Id = Guid.NewGuid(),
                    UserId = userId,
                    TargetCalories = request.TargetCalories,
                    TargetProtein = request.TargetProtein,
                    TargetFat = request.TargetFat,
                    TargetCarbs = request.TargetCarbs,
                    EffectiveFrom = effectiveDate,
                    CreatedAt = DateTime.UtcNow
                };
                db.NutritionTargets.Add(target);
            }

            // Синхронізуємо Target* у вже збережених DailyNutritionSummary до наступної дати зміни цілі
            var nextEffectiveFrom = await db.NutritionTargets
                .Where(t => t.UserId == userId && t.EffectiveFrom > effectiveDate)
                .OrderBy(t => t.EffectiveFrom)
                .Select(t => (DateOnly?)t.EffectiveFrom)
                .FirstOrDefaultAsync(ct);

            var summariesQuery = db.DailyNutritionSummaries
                .Where(s => s.UserId == userId && s.Date >= effectiveDate);
            if (nextEffectiveFrom.HasValue)
            {
                summariesQuery = summariesQuery.Where(s => s.Date < nextEffectiveFrom.Value);
            }

            var summariesToSync = await summariesQuery.ToListAsync(ct);
            if (summariesToSync.Count > 0)
            {
                var syncNow = DateTime.UtcNow;
                foreach (var summary in summariesToSync)
                {
                    summary.TargetCalories = target.TargetCalories;
                    summary.TargetProtein = target.TargetProtein;
                    summary.TargetFat = target.TargetFat;
                    summary.TargetCarbs = target.TargetCarbs;
                    summary.UpdatedAt = syncNow;
                }
            }

            await db.SaveChangesAsync(ct);

            var response = new NutritionTargetsResponse(
                Id: target.Id,
                UserId: target.UserId,
                TargetCalories: target.TargetCalories,
                TargetProtein: target.TargetProtein,
                TargetFat: target.TargetFat,
                TargetCarbs: target.TargetCarbs,
                EffectiveFrom: target.EffectiveFrom.ToString("yyyy-MM-dd"),
                UpdatedAt: DateTime.UtcNow
            );

            return Results.Ok(response);
        })
        .WithName("SetNutritionTargets")
        .WithSummary("Встановити або оновити цільовий профіль КБЖВ");

        // 2. GET /api/v1/nutrition/targets
        group.MapGet("", async (
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);
            var today = DateOnly.FromDateTime(DateTime.UtcNow);

            var target = await db.NutritionTargets
                .Where(t => t.UserId == userId && t.EffectiveFrom <= today)
                .OrderByDescending(t => t.EffectiveFrom)
                .ThenByDescending(t => t.CreatedAt)
                .FirstOrDefaultAsync(ct);

            if (target == null)
            {
                // Повертаємо незбережений профіль за замовчуванням без побічного запису в БД
                return Results.Ok(new NutritionTargetsResponse(
                    Id: Guid.Empty,
                    UserId: userId,
                    TargetCalories: DefaultTargetCalories,
                    TargetProtein: DefaultTargetProtein,
                    TargetFat: DefaultTargetFat,
                    TargetCarbs: DefaultTargetCarbs,
                    EffectiveFrom: today.ToString("yyyy-MM-dd"),
                    UpdatedAt: DateTime.UtcNow
                ));
            }

            return Results.Ok(new NutritionTargetsResponse(
                Id: target.Id,
                UserId: target.UserId,
                TargetCalories: target.TargetCalories,
                TargetProtein: target.TargetProtein,
                TargetFat: target.TargetFat,
                TargetCarbs: target.TargetCarbs,
                EffectiveFrom: target.EffectiveFrom.ToString("yyyy-MM-dd"),
                UpdatedAt: target.CreatedAt
            ));
        })
        .WithName("GetNutritionTargets")
        .WithSummary("Отримати поточний цільовий профіль КБЖВ користувача");

        // 3. GET /api/v1/nutrition/progress
        endpoints.MapGet("/api/v1/nutrition/progress", async (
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
                    "Access to another user's nutrition progress is forbidden.");
            }

            DateOnly targetDate;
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
                targetDate = parsedDate;
            }
            else
            {
                targetDate = DateOnly.FromDateTime(DateTime.UtcNow);
            }

            var target = await db.NutritionTargets
                .Where(t => t.UserId == currentUserId && t.EffectiveFrom <= targetDate)
                .OrderByDescending(t => t.EffectiveFrom)
                .ThenByDescending(t => t.CreatedAt)
                .FirstOrDefaultAsync(ct);

            var targetCalories = target?.TargetCalories ?? DefaultTargetCalories;
            var targetProtein = target?.TargetProtein ?? DefaultTargetProtein;
            var targetFat = target?.TargetFat ?? DefaultTargetFat;
            var targetCarbs = target?.TargetCarbs ?? DefaultTargetCarbs;

            var dayStart = targetDate.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
            var dayEnd = dayStart.AddDays(1);

            var meals = await db.MealLogs
                .Where(m => m.UserId == currentUserId && m.LoggedAt >= dayStart && m.LoggedAt < dayEnd)
                .ToListAsync(ct);

            decimal currentCalories = meals.Sum(m => m.Calories);
            decimal currentProtein = meals.Sum(m => m.Protein);
            decimal currentFat = meals.Sum(m => m.Fat);
            decimal currentCarbs = meals.Sum(m => m.Carbs);

            // Дозволяємо від'ємний залишок для відображення перевищення ліміту (FR-06)
            decimal remainingCalories = Math.Round(targetCalories - currentCalories, 1);
            decimal remainingProtein = Math.Round(targetProtein - currentProtein, 1);
            decimal remainingFat = Math.Round(targetFat - currentFat, 1);
            decimal remainingCarbs = Math.Round(targetCarbs - currentCarbs, 1);

            decimal calPct = targetCalories > 0 ? Math.Round((currentCalories / targetCalories) * 100m, 1) : 0m;
            decimal protPct = targetProtein > 0 ? Math.Round((currentProtein / targetProtein) * 100m, 1) : 0m;
            decimal fatPct = targetFat > 0 ? Math.Round((currentFat / targetFat) * 100m, 1) : 0m;
            decimal carbsPct = targetCarbs > 0 ? Math.Round((currentCarbs / targetCarbs) * 100m, 1) : 0m;

            var response = new MacroProgressResponse(
                Calories: new MacroProgressItem(currentCalories, targetCalories, remainingCalories),
                Protein: new MacroProgressItem(currentProtein, targetProtein, remainingProtein),
                Fat: new MacroProgressItem(currentFat, targetFat, remainingFat),
                Carbs: new MacroProgressItem(currentCarbs, targetCarbs, remainingCarbs),
                RemainingCalories: remainingCalories,
                RemainingProtein: remainingProtein,
                Percentages: new MacroPercentages(calPct, protPct, fatPct, carbsPct)
            );

            return Results.Ok(response);
        })
        .WithName("GetMacroProgress")
        .WithSummary("Отримати щоденний прогрес споживання макронутрієнтів та залишок бюджету");

        // 4. GET /api/v1/nutrition/history
        endpoints.MapGet("/api/v1/nutrition/history", async (
            string? from,
            string? to,
            Guid? householdId,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var currentUserId = UserContext.GetCurrentUserId(context);
            var today = DateOnly.FromDateTime(DateTime.UtcNow);
            var errors = new Dictionary<string, string[]>();

            DateOnly toDate = today;
            if (!string.IsNullOrWhiteSpace(to))
            {
                if (!DateOnly.TryParseExact(to, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var parsedTo))
                {
                    errors["to"] = [$"Invalid 'to' date '{to}'. Expected format: YYYY-MM-DD."];
                }
                else
                {
                    toDate = parsedTo;
                }
            }

            DateOnly fromDate = toDate.AddDays(-6);
            if (!string.IsNullOrWhiteSpace(from))
            {
                if (!DateOnly.TryParseExact(from, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var parsedFrom))
                {
                    errors["from"] = [$"Invalid 'from' date '{from}'. Expected format: YYYY-MM-DD."];
                }
                else
                {
                    fromDate = parsedFrom;
                }
            }

            if (errors.Count == 0)
            {
                if (fromDate > toDate)
                {
                    errors["from"] = ["'from' date must be on or before 'to' date."];
                }
                else if (toDate.DayNumber - fromDate.DayNumber > 90)
                {
                    errors["from"] = ["Date range must not exceed 90 days."];
                }
            }

            if (errors.Count > 0)
            {
                return EdiensResults.ValidationProblem(context.Request.Path, errors: errors);
            }

            var summariesByDate = await db.DailyNutritionSummaries
                .AsNoTracking()
                .Where(s => s.UserId == currentUserId && s.Date >= fromDate && s.Date <= toDate)
                .ToDictionaryAsync(s => s.Date, ct);

            var rangeStart = fromDate.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
            var rangeEnd = toDate.AddDays(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);

            var mealsQuery = db.MealLogs
                .AsNoTracking()
                .Include(m => m.Items)
                .ThenInclude(i => i.Product)
                .Where(m => m.UserId == currentUserId && m.LoggedAt >= rangeStart && m.LoggedAt < rangeEnd);

            if (householdId.HasValue)
            {
                mealsQuery = mealsQuery.Where(m => m.HouseholdId == householdId.Value);
            }

            var mealLogs = await mealsQuery
                .OrderByDescending(m => m.LoggedAt)
                .ToListAsync(ct);

            var mealsByDate = mealLogs
                .GroupBy(m => DateOnly.FromDateTime(m.LoggedAt))
                .ToDictionary(g => g.Key, g => g.ToList());

            var targets = await db.NutritionTargets
                .AsNoTracking()
                .Where(t => t.UserId == currentUserId && t.EffectiveFrom <= toDate)
                .OrderByDescending(t => t.EffectiveFrom)
                .ThenByDescending(t => t.CreatedAt)
                .ToListAsync(ct);

            var days = new List<DailyNutritionHistoryDto>();
            for (var date = fromDate; date <= toDate; date = date.AddDays(1))
            {
                var dayMeals = mealsByDate.GetValueOrDefault(date) ?? [];
                var summary = summariesByDate.GetValueOrDefault(date);

                // Якщо задано фільтр householdId або DailyNutritionSummary ще не існує — агрегуємо з MealLogs
                decimal totalCalories;
                decimal totalProtein;
                decimal totalFat;
                decimal totalCarbs;
                int mealsCount;

                if (!householdId.HasValue && summary != null)
                {
                    totalCalories = summary.TotalCalories;
                    totalProtein = summary.TotalProtein;
                    totalFat = summary.TotalFat;
                    totalCarbs = summary.TotalCarbs;
                    mealsCount = summary.MealsCount;
                }
                else
                {
                    totalCalories = Math.Round(dayMeals.Sum(m => m.Calories), 1);
                    totalProtein = Math.Round(dayMeals.Sum(m => m.Protein), 1);
                    totalFat = Math.Round(dayMeals.Sum(m => m.Fat), 1);
                    totalCarbs = Math.Round(dayMeals.Sum(m => m.Carbs), 1);
                    mealsCount = dayMeals.Count;
                }

                decimal targetCalories;
                decimal targetProtein;
                decimal targetFat;
                decimal targetCarbs;

                if (summary != null)
                {
                    targetCalories = summary.TargetCalories;
                    targetProtein = summary.TargetProtein;
                    targetFat = summary.TargetFat;
                    targetCarbs = summary.TargetCarbs;
                }
                else
                {
                    var activeTarget = targets.FirstOrDefault(t => t.EffectiveFrom <= date);
                    targetCalories = activeTarget?.TargetCalories ?? DefaultTargetCalories;
                    targetProtein = activeTarget?.TargetProtein ?? DefaultTargetProtein;
                    targetFat = activeTarget?.TargetFat ?? DefaultTargetFat;
                    targetCarbs = activeTarget?.TargetCarbs ?? DefaultTargetCarbs;
                }

                var percentages = new MacroPercentages(
                    Calories: targetCalories > 0 ? Math.Round((totalCalories / targetCalories) * 100m, 1) : 0m,
                    Protein: targetProtein > 0 ? Math.Round((totalProtein / targetProtein) * 100m, 1) : 0m,
                    Fat: targetFat > 0 ? Math.Round((totalFat / targetFat) * 100m, 1) : 0m,
                    Carbs: targetCarbs > 0 ? Math.Round((totalCarbs / targetCarbs) * 100m, 1) : 0m
                );

                var mealDtos = dayMeals.Select(m => new MealLogDetailDto(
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
                    )).ToList()
                )).ToList();

                days.Add(new DailyNutritionHistoryDto(
                    Date: date.ToString("yyyy-MM-dd"),
                    Totals: new MacroBudgetValues(totalCalories, totalProtein, totalFat, totalCarbs),
                    Targets: new MacroBudgetValues(targetCalories, targetProtein, targetFat, targetCarbs),
                    Percentages: percentages,
                    MealsCount: mealsCount,
                    Meals: mealDtos
                ));
            }

            return Results.Ok(new NutritionHistoryResponse(
                From: fromDate.ToString("yyyy-MM-dd"),
                To: toDate.ToString("yyyy-MM-dd"),
                Days: days
            ));
        })
        .WithTags("Nutrition")
        .WithName("GetNutritionHistory")
        .WithSummary("Отримати історію споживання макронутрієнтів за період");

        return endpoints;
    }
}
