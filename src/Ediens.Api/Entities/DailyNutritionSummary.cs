namespace Ediens.Api.Entities;

/// <summary>
/// Щоденне зведення спожитих та цільових макронутрієнтів користувача для швидкої історії.
/// </summary>
public class DailyNutritionSummary
{
    public Guid Id { get; set; } = Guid.NewGuid();

    public Guid UserId { get; set; }
    public User User { get; set; } = null!;

    public DateOnly Date { get; set; }

    public decimal TotalCalories { get; set; }
    public decimal TotalProtein { get; set; }
    public decimal TotalFat { get; set; }
    public decimal TotalCarbs { get; set; }
    public int MealsCount { get; set; }

    public decimal TargetCalories { get; set; }
    public decimal TargetProtein { get; set; }
    public decimal TargetFat { get; set; }
    public decimal TargetCarbs { get; set; }

    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}
