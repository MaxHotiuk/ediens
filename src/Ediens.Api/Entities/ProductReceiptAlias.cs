namespace Ediens.Api.Entities;

/// <summary>
/// Кешована відповідність рядка з магазинного чеку конкретному продукту каталогу (self-learning alias).
/// Дозволяє миттєво розпізнавати повторювані позиції без дублювання продуктів.
/// </summary>
public class ProductReceiptAlias
{
    public Guid Id { get; set; } = Guid.NewGuid();

    public Guid HouseholdId { get; set; }
    public Household Household { get; set; } = null!;

    public string NormalizedReceiptText { get; set; } = string.Empty;
    public string RawReceiptText { get; set; } = string.Empty;

    public Guid ProductId { get; set; }
    public Product Product { get; set; } = null!;

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime LastUsedAt { get; set; } = DateTime.UtcNow;
}
