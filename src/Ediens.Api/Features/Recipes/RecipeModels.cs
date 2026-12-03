using System.Text.Json.Serialization;
using Ediens.Api.Features.Meals;

namespace Ediens.Api.Features.Recipes;

public record RecipeIngredientDto(
    [property: JsonPropertyName("productId")] Guid ProductId,
    [property: JsonPropertyName("productName")] string ProductName,
    [property: JsonPropertyName("quantity")] decimal? Quantity,
    [property: JsonPropertyName("unit")] string Unit,
    [property: JsonPropertyName("isAvailable")] bool IsAvailable,
    [property: JsonPropertyName("availableQuantity")] decimal AvailableQuantity = 0,
    [property: JsonPropertyName("isOptional")] bool IsOptional = false,
    [property: JsonPropertyName("optionGroupKey")] string? OptionGroupKey = null,
    [property: JsonPropertyName("groupLabel")] string? GroupLabel = null,
    [property: JsonPropertyName("sortOrder")] int SortOrder = 0,
    [property: JsonPropertyName("isUnmeasured")] bool IsUnmeasured = false,
    [property: JsonPropertyName("availabilityStatus")] string AvailabilityStatus = "Missing"
);

public record RecipeRecommendationItem(
    [property: JsonPropertyName("recipeId")] Guid RecipeId,
    [property: JsonPropertyName("title")] string Title,
    [property: JsonPropertyName("instructions")] string Instructions,
    [property: JsonPropertyName("prepTimeMinutes")] int PrepTimeMinutes,
    [property: JsonPropertyName("calories")] decimal Calories,
    [property: JsonPropertyName("protein")] decimal Protein,
    [property: JsonPropertyName("fat")] decimal Fat,
    [property: JsonPropertyName("carbs")] decimal Carbs,
    [property: JsonPropertyName("matchScore")] decimal MatchScore,
    [property: JsonPropertyName("expiringIngredientsCount")] int ExpiringIngredientsCount,
    [property: JsonPropertyName("missingIngredientsCount")] int MissingIngredientsCount,
    [property: JsonPropertyName("canCookImmediately")] bool CanCookImmediately,
    [property: JsonPropertyName("ingredients")] List<RecipeIngredientDto> Ingredients,
    [property: JsonPropertyName("macroBudgetFitScore")] decimal MacroBudgetFitScore = 0m
)
{
    [JsonPropertyName("id")]
    public Guid Id => RecipeId;

    [JsonPropertyName("totalCalories")]
    public decimal TotalCalories => Calories;

    [JsonPropertyName("totalProtein")]
    public decimal TotalProtein => Protein;

    [JsonPropertyName("totalFat")]
    public decimal TotalFat => Fat;

    [JsonPropertyName("totalCarbs")]
    public decimal TotalCarbs => Carbs;

    [JsonPropertyName("expiringStockMatchScore")]
    public decimal ExpiringStockMatchScore => MatchScore;
}

public record RecipeRecommendationListResponse(
    [property: JsonPropertyName("householdId")] Guid HouseholdId,
    [property: JsonPropertyName("generatedAt")] DateTime GeneratedAt,
    [property: JsonPropertyName("recommendations")] List<RecipeRecommendationItem> Recommendations
);

public record CookRecipeRequest(
    [property: JsonPropertyName("householdId")] Guid HouseholdId,
    [property: JsonPropertyName("servings")] int Servings = 1,
    [property: JsonPropertyName("mealType")] string MealType = "Dinner"
);

public record CookedBatchDeduction(
    [property: JsonPropertyName("batchId")] Guid BatchId,
    [property: JsonPropertyName("productName")] string ProductName,
    [property: JsonPropertyName("deductedQuantity")] decimal DeductedQuantity,
    [property: JsonPropertyName("remainingQuantity")] decimal RemainingQuantity,
    [property: JsonPropertyName("unit")] string Unit
);

public record CookRecipeResponse(
    [property: JsonPropertyName("recipeId")] Guid RecipeId,
    [property: JsonPropertyName("mealLogId")] Guid MealLogId,
    [property: JsonPropertyName("servingsCooked")] int ServingsCooked,
    [property: JsonPropertyName("deductedBatches")] List<CookedBatchDeduction> DeductedBatches,
    [property: JsonPropertyName("loggedMacros")] MacroBudgetValues LoggedMacros,
    [property: JsonPropertyName("mealType")] string MealType = "Dinner"
);

public record RecipeIngredientRequest(
    [property: JsonPropertyName("productId")] Guid? ProductId,
    [property: JsonPropertyName("productName")] string ProductName,
    [property: JsonPropertyName("quantity")] decimal? Quantity,
    [property: JsonPropertyName("unit")] string Unit,
    [property: JsonPropertyName("isOptional")] bool IsOptional = false,
    [property: JsonPropertyName("optionGroupKey")] string? OptionGroupKey = null,
    [property: JsonPropertyName("groupLabel")] string? GroupLabel = null,
    [property: JsonPropertyName("sortOrder")] int SortOrder = 0,
    [property: JsonPropertyName("isUnmeasured")] bool IsUnmeasured = false
);

public record ChosenIngredientSelection(
    [property: JsonPropertyName("recipeIngredientId")] Guid RecipeIngredientId,
    [property: JsonPropertyName("productId")] Guid ProductId,
    [property: JsonPropertyName("productName")] string ProductName,
    [property: JsonPropertyName("quantity")] decimal? Quantity,
    [property: JsonPropertyName("unit")] string Unit,
    [property: JsonPropertyName("optionGroupKey")] string? OptionGroupKey,
    [property: JsonPropertyName("isOptional")] bool IsOptional,
    [property: JsonPropertyName("isUnmeasured")] bool IsUnmeasured = false
);

public record CreateOrUpdateRecipeRequest(
    [property: JsonPropertyName("householdId")] Guid? HouseholdId,
    [property: JsonPropertyName("title")] string Title,
    [property: JsonPropertyName("instructions")] string? Instructions = null,
    [property: JsonPropertyName("prepTimeMinutes")] int? PrepTimeMinutes = null,
    [property: JsonPropertyName("calories")] decimal? Calories = null,
    [property: JsonPropertyName("protein")] decimal? Protein = null,
    [property: JsonPropertyName("fat")] decimal? Fat = null,
    [property: JsonPropertyName("carbs")] decimal? Carbs = null,
    [property: JsonPropertyName("ingredients")] List<RecipeIngredientRequest>? Ingredients = null
);

public record RecipeSummaryDto(
    [property: JsonPropertyName("id")] Guid Id,
    [property: JsonPropertyName("householdId")] Guid? HouseholdId,
    [property: JsonPropertyName("title")] string Title,
    [property: JsonPropertyName("instructions")] string Instructions,
    [property: JsonPropertyName("prepTimeMinutes")] int PrepTimeMinutes,
    [property: JsonPropertyName("calories")] decimal Calories,
    [property: JsonPropertyName("protein")] decimal Protein,
    [property: JsonPropertyName("fat")] decimal Fat,
    [property: JsonPropertyName("carbs")] decimal Carbs,
    [property: JsonPropertyName("ingredients")] List<RecipeIngredientDto> Ingredients,
    [property: JsonPropertyName("createdAt")] DateTime CreatedAt,
    [property: JsonPropertyName("updatedAt")] DateTime UpdatedAt,
    [property: JsonPropertyName("expiringIngredientsCount")] int ExpiringIngredientsCount = 0
)
{
    [JsonPropertyName("totalCalories")]
    public decimal TotalCalories => Calories;

    [JsonPropertyName("totalProtein")]
    public decimal TotalProtein => Protein;

    [JsonPropertyName("totalFat")]
    public decimal TotalFat => Fat;

    [JsonPropertyName("totalCarbs")]
    public decimal TotalCarbs => Carbs;
}

public record CreatePlannedRecipeRequest(
    [property: JsonPropertyName("recipeId")] Guid RecipeId,
    [property: JsonPropertyName("servings")] int Servings = 1,
    [property: JsonPropertyName("plannedDate")] DateTime? PlannedDate = null,
    [property: JsonPropertyName("notes")] string? Notes = null,
    [property: JsonPropertyName("chosenIngredients")] List<ChosenIngredientSelection>? ChosenIngredients = null
);

public record UpdatePlannedRecipeRequest(
    [property: JsonPropertyName("servings")] int? Servings = null,
    [property: JsonPropertyName("plannedDate")] DateTime? PlannedDate = null,
    [property: JsonPropertyName("notes")] string? Notes = null,
    [property: JsonPropertyName("chosenIngredients")] List<ChosenIngredientSelection>? ChosenIngredients = null
);

public record PlannedRecipeDto(
    [property: JsonPropertyName("id")] Guid Id,
    [property: JsonPropertyName("householdId")] Guid HouseholdId,
    [property: JsonPropertyName("recipeId")] Guid RecipeId,
    [property: JsonPropertyName("recipeTitle")] string RecipeTitle,
    [property: JsonPropertyName("prepTimeMinutes")] int PrepTimeMinutes,
    [property: JsonPropertyName("calories")] decimal Calories,
    [property: JsonPropertyName("protein")] decimal Protein,
    [property: JsonPropertyName("fat")] decimal Fat,
    [property: JsonPropertyName("carbs")] decimal Carbs,
    [property: JsonPropertyName("servings")] int Servings,
    [property: JsonPropertyName("plannedDate")] DateTime? PlannedDate,
    [property: JsonPropertyName("notes")] string? Notes,
    [property: JsonPropertyName("ingredients")] List<RecipeIngredientDto> Ingredients,
    [property: JsonPropertyName("createdAt")] DateTime CreatedAt,
    [property: JsonPropertyName("updatedAt")] DateTime UpdatedAt,
    [property: JsonPropertyName("chosenIngredients")] List<ChosenIngredientSelection>? ChosenIngredients = null,
    [property: JsonPropertyName("optionalOrChosenIngredients")] List<string>? OptionalOrChosenIngredients = null
);

public record ConsumePlannedRecipeRequest(
    [property: JsonPropertyName("servings")] int? Servings = null,
    [property: JsonPropertyName("mealType")] string? MealType = null
);

public record ConsumePlannedRecipeResponse(
    [property: JsonPropertyName("recipeId")] Guid RecipeId,
    [property: JsonPropertyName("servingsConsumed")] int ServingsConsumed,
    [property: JsonPropertyName("remainingPlannedServings")] int RemainingPlannedServings,
    [property: JsonPropertyName("mealType")] string MealType,
    [property: JsonPropertyName("loggedMacros")] MacroBudgetValues LoggedMacros
);
