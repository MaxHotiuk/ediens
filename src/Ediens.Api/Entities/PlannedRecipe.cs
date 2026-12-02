namespace Ediens.Api.Entities;

/// <summary>
/// Запланований рецепт у меню домогосподарства, на основі якого формується потреба у продуктах.
/// </summary>
public class PlannedRecipe
{
    public Guid Id { get; set; } = Guid.NewGuid();

    public Guid HouseholdId { get; set; }
    public Household Household { get; set; } = null!;

    public Guid RecipeId { get; set; }
    public Recipe Recipe { get; set; } = null!;

    public int Servings { get; set; } = 1;
    public DateTime? PlannedDate { get; set; }
    public string? Notes { get; set; }
    public string? ChosenIngredientsJson { get; set; }

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}
