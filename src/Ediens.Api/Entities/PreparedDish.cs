namespace Ediens.Api.Entities;

/// <summary>
/// Приготована страва (заготовка) у холодильнику домогосподарства, яку можна споживати порціями.
/// </summary>
public class PreparedDish
{
    public Guid Id { get; set; } = Guid.NewGuid();

    public Guid HouseholdId { get; set; }
    public Household Household { get; set; } = null!;

    public Guid? RecipeId { get; set; }
    public Recipe? Recipe { get; set; }

    public string Name { get; set; } = string.Empty;
    public int TotalServings { get; set; }
    public int RemainingServings { get; set; }

    public decimal CaloriesPerServing { get; set; }
    public decimal ProteinPerServing { get; set; }
    public decimal FatPerServing { get; set; }
    public decimal CarbsPerServing { get; set; }

    public string ChosenIngredientsJson { get; set; } = "[]";
    public DateTime PreparedAt { get; set; } = DateTime.UtcNow;
    public DateTime ExpiresAt { get; set; }

    public Guid? PreparedByUserId { get; set; }
    public User? PreparedByUser { get; set; }

    public uint Version { get; set; } // PostgreSQL xmin RowVersion
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}
