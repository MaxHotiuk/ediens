using Ediens.Api.Features.Ai;
using Ediens.Api.Features.Auth;
using Ediens.Api.Features.Households;
using Ediens.Api.Features.Inventory;
using Ediens.Api.Features.Meals;
using Ediens.Api.Features.Nutrition;
using Ediens.Api.Features.PreparedDishes;
using Ediens.Api.Features.Products;
using Ediens.Api.Features.Recipes;
using Ediens.Api.Features.ShoppingList;
using Microsoft.AspNetCore.Builder;

namespace Ediens.Api.Features;

/// <summary>
/// Реєстрація всіх вертикальних слайсів та REST-ендпоінтів платформи ēdiens.
/// </summary>
public static class EndpointExtensions
{
    public static WebApplication MapEdiensEndpoints(this WebApplication app)
    {
        app.MapAuthEndpoints();

        var protectedApi = app.MapGroup("")
            .RequireAuthorization();

        protectedApi.MapInventoryEndpoints();
        protectedApi.MapMealEndpoints();
        protectedApi.MapNutritionEndpoints();
        protectedApi.MapRecipeEndpoints();
        protectedApi.MapPreparedDishEndpoints();
        protectedApi.MapProductEndpoints();
        protectedApi.MapShoppingListEndpoints();
        protectedApi.MapHouseholdEndpoints();
        protectedApi.MapAiEndpoints();

        return app;
    }
}
