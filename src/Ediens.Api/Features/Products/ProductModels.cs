using System.Text.Json.Serialization;

namespace Ediens.Api.Features.Products;

public record ProductBarcodeDetailsResponse(
    [property: JsonPropertyName("id")] Guid? Id,
    [property: JsonPropertyName("barcode")] string Barcode,
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("brand")] string? Brand,
    [property: JsonPropertyName("caloriesPer100g")] decimal CaloriesPer100g,
    [property: JsonPropertyName("proteinPer100g")] decimal ProteinPer100g,
    [property: JsonPropertyName("fatPer100g")] decimal FatPer100g,
    [property: JsonPropertyName("carbsPer100g")] decimal CarbsPer100g,
    [property: JsonPropertyName("dataSource")] string DataSource,
    [property: JsonPropertyName("isCached")] bool IsCached
);

public record ProductSearchItemDto(
    [property: JsonPropertyName("id")] Guid Id,
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("barcode")] string? Barcode,
    [property: JsonPropertyName("brand")] string? Brand,
    [property: JsonPropertyName("caloriesPer100g")] decimal CaloriesPer100g,
    [property: JsonPropertyName("proteinPer100g")] decimal ProteinPer100g,
    [property: JsonPropertyName("fatPer100g")] decimal FatPer100g,
    [property: JsonPropertyName("carbsPer100g")] decimal CarbsPer100g
);

public record CreateProductRequest(
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("caloriesPer100g")] decimal CaloriesPer100g,
    [property: JsonPropertyName("proteinPer100g")] decimal ProteinPer100g,
    [property: JsonPropertyName("fatPer100g")] decimal FatPer100g,
    [property: JsonPropertyName("carbsPer100g")] decimal CarbsPer100g,
    [property: JsonPropertyName("barcode")] string? Barcode = null,
    [property: JsonPropertyName("brand")] string? Brand = null
);

public record UpdateProductRequest(
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("caloriesPer100g")] decimal CaloriesPer100g,
    [property: JsonPropertyName("proteinPer100g")] decimal ProteinPer100g,
    [property: JsonPropertyName("fatPer100g")] decimal FatPer100g,
    [property: JsonPropertyName("carbsPer100g")] decimal CarbsPer100g,
    [property: JsonPropertyName("barcode")] string? Barcode = null,
    [property: JsonPropertyName("brand")] string? Brand = null
);

public record ProductDto(
    [property: JsonPropertyName("id")] Guid Id,
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("caloriesPer100g")] decimal CaloriesPer100g,
    [property: JsonPropertyName("proteinPer100g")] decimal ProteinPer100g,
    [property: JsonPropertyName("fatPer100g")] decimal FatPer100g,
    [property: JsonPropertyName("carbsPer100g")] decimal CarbsPer100g,
    [property: JsonPropertyName("barcode")] string? Barcode,
    [property: JsonPropertyName("brand")] string? Brand = null,
    [property: JsonPropertyName("updatedAt")] DateTime? UpdatedAt = null
);

public record ProductListResponse(
    [property: JsonPropertyName("totalCount")] int TotalCount,
    [property: JsonPropertyName("items")] List<ProductDto> Items
);
