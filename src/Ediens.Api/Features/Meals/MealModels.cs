using System.Text.Json.Serialization;
using Ediens.Api.Features.Recipes;

namespace Ediens.Api.Features.Meals;

public record MealLogItemInput(
    [property: JsonPropertyName("productId")] Guid? ProductId,
    [property: JsonPropertyName("productName")] string ProductName,
    [property: JsonPropertyName("quantity")] decimal Quantity,
    [property: JsonPropertyName("unit")] string Unit,
    [property: JsonPropertyName("calories")] decimal? Calories = null,
    [property: JsonPropertyName("protein")] decimal? Protein = null,
    [property: JsonPropertyName("fat")] decimal? Fat = null,
    [property: JsonPropertyName("carbs")] decimal? Carbs = null
);

public record CreateMealLogRequest(
    [property: JsonPropertyName("mealType")] string MealType,
    [property: JsonPropertyName("loggedAt")] DateTime LoggedAt,
    [property: JsonPropertyName("items")] List<MealLogItemInput> Items,
    [property: JsonPropertyName("calories")] decimal? Calories = null,
    [property: JsonPropertyName("protein")] decimal? Protein = null,
    [property: JsonPropertyName("fat")] decimal? Fat = null,
    [property: JsonPropertyName("carbs")] decimal? Carbs = null,
    [property: JsonPropertyName("sourceType")] string? SourceType = null
);

public record MacroBudgetValues(
    [property: JsonPropertyName("calories")] decimal Calories,
    [property: JsonPropertyName("protein")] decimal Protein,
    [property: JsonPropertyName("fat")] decimal Fat,
    [property: JsonPropertyName("carbs")] decimal Carbs
);

public record MealLogResponse(
    [property: JsonPropertyName("id")] Guid Id,
    [property: JsonPropertyName("userId")] Guid UserId,
    [property: JsonPropertyName("mealType")] string MealType,
    [property: JsonPropertyName("loggedAt")] DateTime LoggedAt,
    [property: JsonPropertyName("calories")] decimal Calories,
    [property: JsonPropertyName("protein")] decimal Protein,
    [property: JsonPropertyName("fat")] decimal Fat,
    [property: JsonPropertyName("carbs")] decimal Carbs,
    [property: JsonPropertyName("itemsCount")] int ItemsCount,
    [property: JsonPropertyName("remainingBudgetToday")] MacroBudgetValues RemainingBudgetToday
);

public record MealLogItemDto(
    [property: JsonPropertyName("id")] Guid Id,
    [property: JsonPropertyName("productId")] Guid? ProductId,
    [property: JsonPropertyName("productName")] string ProductName,
    [property: JsonPropertyName("quantity")] decimal Quantity,
    [property: JsonPropertyName("unit")] string Unit,
    [property: JsonPropertyName("calories")] decimal Calories,
    [property: JsonPropertyName("protein")] decimal Protein,
    [property: JsonPropertyName("fat")] decimal Fat,
    [property: JsonPropertyName("carbs")] decimal Carbs
);

public record MealLogDetailDto(
    [property: JsonPropertyName("id")] Guid Id,
    [property: JsonPropertyName("userId")] Guid UserId,
    [property: JsonPropertyName("mealType")] string MealType,
    [property: JsonPropertyName("loggedAt")] DateTime LoggedAt,
    [property: JsonPropertyName("calories")] decimal Calories,
    [property: JsonPropertyName("protein")] decimal Protein,
    [property: JsonPropertyName("fat")] decimal Fat,
    [property: JsonPropertyName("carbs")] decimal Carbs,
    [property: JsonPropertyName("idempotencyKey")] Guid? IdempotencyKey,
    [property: JsonPropertyName("items")] List<MealLogItemDto> Items,
    [property: JsonPropertyName("householdId")] Guid? HouseholdId = null,
    [property: JsonPropertyName("sourceType")] string? SourceType = null,
    [property: JsonPropertyName("sourceId")] Guid? SourceId = null,
    [property: JsonPropertyName("servings")] decimal? Servings = null
);

public record MealLogListResponse(
    [property: JsonPropertyName("meals")] List<MealLogDetailDto> Meals
);

public record MealConsumerInput(
    [property: JsonPropertyName("userId")] Guid UserId,
    [property: JsonPropertyName("amount")] decimal Amount
);

public record EatMealRequest(
    [property: JsonPropertyName("sourceType")] string SourceType,
    [property: JsonPropertyName("mealType")] string MealType = "Dinner",
    [property: JsonPropertyName("loggedAt")] DateTime? LoggedAt = null,
    [property: JsonPropertyName("preparedDishId")] Guid? PreparedDishId = null,
    [property: JsonPropertyName("recipeId")] Guid? RecipeId = null,
    [property: JsonPropertyName("deductInventory")] bool DeductInventory = true,
    [property: JsonPropertyName("chosenIngredients")] List<ChosenIngredientSelection>? ChosenIngredients = null,
    [property: JsonPropertyName("inventoryItemId")] Guid? InventoryItemId = null,
    [property: JsonPropertyName("productId")] Guid? ProductId = null,
    [property: JsonPropertyName("unit")] string? Unit = null,
    [property: JsonPropertyName("deductFromStock")] bool DeductFromStock = true,
    [property: JsonPropertyName("calories")] decimal? Calories = null,
    [property: JsonPropertyName("protein")] decimal? Protein = null,
    [property: JsonPropertyName("fat")] decimal? Fat = null,
    [property: JsonPropertyName("carbs")] decimal? Carbs = null,
    [property: JsonPropertyName("quantity")] decimal? Quantity = null,
    [property: JsonPropertyName("consumers")] List<MealConsumerInput>? Consumers = null
);

public record EatMealResponse(
    [property: JsonPropertyName("sourceType")] string SourceType,
    [property: JsonPropertyName("sourceId")] Guid SourceId,
    [property: JsonPropertyName("householdId")] Guid HouseholdId,
    [property: JsonPropertyName("mealType")] string MealType,
    [property: JsonPropertyName("loggedAt")] DateTime LoggedAt,
    [property: JsonPropertyName("remainingServings")] int? RemainingServings,
    [property: JsonPropertyName("deductedBatches")] List<CookedBatchDeduction> DeductedBatches,
    [property: JsonPropertyName("createdLogs")] List<MealLogResponse> CreatedLogs
);
