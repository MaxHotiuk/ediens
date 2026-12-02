using System.Text.Json.Serialization;
using Ediens.Api.Features.Recipes;

namespace Ediens.Api.Features.PreparedDishes;

public record PreparedDishDto(
    [property: JsonPropertyName("id")] Guid Id,
    [property: JsonPropertyName("householdId")] Guid HouseholdId,
    [property: JsonPropertyName("recipeId")] Guid? RecipeId,
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("totalServings")] int TotalServings,
    [property: JsonPropertyName("remainingServings")] int RemainingServings,
    [property: JsonPropertyName("caloriesPerServing")] decimal CaloriesPerServing,
    [property: JsonPropertyName("proteinPerServing")] decimal ProteinPerServing,
    [property: JsonPropertyName("fatPerServing")] decimal FatPerServing,
    [property: JsonPropertyName("carbsPerServing")] decimal CarbsPerServing,
    [property: JsonPropertyName("chosenIngredients")] List<ChosenIngredientSelection> ChosenIngredients,
    [property: JsonPropertyName("preparedAt")] DateTime PreparedAt,
    [property: JsonPropertyName("expiresAt")] DateTime ExpiresAt,
    [property: JsonPropertyName("preparedByUserId")] Guid? PreparedByUserId
);

public record PreparedDishListResponse(
    [property: JsonPropertyName("householdId")] Guid HouseholdId,
    [property: JsonPropertyName("items")] List<PreparedDishDto> Items
);

public record PrepareRecipeRequest(
    [property: JsonPropertyName("recipeId")] Guid RecipeId,
    [property: JsonPropertyName("servings")] int Servings = 1,
    [property: JsonPropertyName("plannedRecipeId")] Guid? PlannedRecipeId = null,
    [property: JsonPropertyName("chosenIngredients")] List<ChosenIngredientSelection>? ChosenIngredients = null,
    [property: JsonPropertyName("expiresAt")] DateTime? ExpiresAt = null
);

public record UpdatePreparedDishRequest(
    [property: JsonPropertyName("remainingServings")] int RemainingServings
);
