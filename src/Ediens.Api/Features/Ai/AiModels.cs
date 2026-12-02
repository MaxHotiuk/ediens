using System.Text.Json.Serialization;

namespace Ediens.Api.Features.Ai;

// ============================================================================
// Shared Image Input
// ============================================================================
public sealed record UploadedImageData(byte[] Bytes, string MimeType, string FileName);

// ============================================================================
// Meal Photo Analysis DTOs
// ============================================================================
public sealed record MealPhotoComponentDto(
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("quantity")] decimal Quantity,
    [property: JsonPropertyName("unit")] string Unit,
    [property: JsonPropertyName("calories")] decimal Calories,
    [property: JsonPropertyName("protein")] decimal Protein,
    [property: JsonPropertyName("fat")] decimal Fat,
    [property: JsonPropertyName("carbs")] decimal Carbs
);

public sealed record MealPhotoAnalysisResponse(
    [property: JsonPropertyName("dishName")] string DishName,
    [property: JsonPropertyName("quantity")] decimal Quantity,
    [property: JsonPropertyName("unit")] string Unit,
    [property: JsonPropertyName("calories")] decimal Calories,
    [property: JsonPropertyName("protein")] decimal Protein,
    [property: JsonPropertyName("fat")] decimal Fat,
    [property: JsonPropertyName("carbs")] decimal Carbs,
    [property: JsonPropertyName("confidence")] string Confidence,
    [property: JsonPropertyName("suggestedMealType")] string? SuggestedMealType,
    [property: JsonPropertyName("assumptions")] string? Assumptions,
    [property: JsonPropertyName("components")] List<MealPhotoComponentDto> Components,
    [property: JsonPropertyName("isCached")] bool IsCached = false
);

// ============================================================================
// Receipt Analysis & Commit DTOs
// ============================================================================
public sealed record ReceiptCatalogPromptItem(
    int Index,
    Guid Id,
    string Name,
    string? Brand,
    string? Barcode,
    decimal CaloriesPer100g,
    decimal ProteinPer100g,
    decimal FatPer100g,
    decimal CarbsPer100g
);

public sealed record ReceiptShoppingPromptItem(
    int Index,
    Guid Id,
    string ProductName,
    decimal Quantity,
    string Unit,
    Guid? ProductId
);

public sealed record ReceiptExtractedRawItem(
    string RawReceiptText,
    bool IsFood,
    string ProposedName,
    string? Brand,
    string? Barcode,
    decimal Quantity,
    string Unit,
    int? MatchedCatalogIndex,
    int? MatchedShoppingListIndex,
    string? MatchConfidence,
    string? SuggestedLocation,
    int? SuggestedShelfLifeDays,
    decimal? CaloriesPer100g,
    decimal? ProteinPer100g,
    decimal? FatPer100g,
    decimal? CarbsPer100g
);

public sealed record ReceiptRawExtractionResult(
    string? StoreName,
    List<ReceiptExtractedRawItem> Items
);

public sealed record ReceiptProposedProductDto(
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("brand")] string? Brand,
    [property: JsonPropertyName("barcode")] string? Barcode,
    [property: JsonPropertyName("caloriesPer100g")] decimal CaloriesPer100g,
    [property: JsonPropertyName("proteinPer100g")] decimal ProteinPer100g,
    [property: JsonPropertyName("fatPer100g")] decimal FatPer100g,
    [property: JsonPropertyName("carbsPer100g")] decimal CarbsPer100g
);

public sealed record ReceiptAnalyzedItemDto(
    [property: JsonPropertyName("clientKey")] string ClientKey,
    [property: JsonPropertyName("rawReceiptText")] string RawReceiptText,
    [property: JsonPropertyName("matchStatus")] string MatchStatus, // "MatchedExisting" | "NewProduct"
    [property: JsonPropertyName("matchSource")] string MatchSource, // "Alias" | "Barcode" | "ExactName" | "AiCatalog" | "New"
    [property: JsonPropertyName("matchConfidence")] string MatchConfidence, // "high" | "medium" | "low"
    [property: JsonPropertyName("matchedProductId")] Guid? MatchedProductId,
    [property: JsonPropertyName("matchedProductName")] string? MatchedProductName,
    [property: JsonPropertyName("proposedProduct")] ReceiptProposedProductDto ProposedProduct,
    [property: JsonPropertyName("quantity")] decimal Quantity,
    [property: JsonPropertyName("unit")] string Unit,
    [property: JsonPropertyName("location")] string Location,
    [property: JsonPropertyName("expiresAt")] string ExpiresAt,
    [property: JsonPropertyName("shelfLifeDays")] int ShelfLifeDays,
    [property: JsonPropertyName("matchedShoppingListItemId")] Guid? MatchedShoppingListItemId,
    [property: JsonPropertyName("matchedShoppingListItemName")] string? MatchedShoppingListItemName,
    [property: JsonPropertyName("matchedShoppingListQuantity")] decimal? MatchedShoppingListQuantity,
    [property: JsonPropertyName("matchedShoppingListUnit")] string? MatchedShoppingListUnit
);

public sealed record ReceiptSkippedItemDto(
    [property: JsonPropertyName("rawReceiptText")] string RawReceiptText,
    [property: JsonPropertyName("reason")] string Reason
);

public sealed record ReceiptAnalyzeResponse(
    [property: JsonPropertyName("householdId")] Guid HouseholdId,
    [property: JsonPropertyName("storeName")] string? StoreName,
    [property: JsonPropertyName("items")] List<ReceiptAnalyzedItemDto> Items,
    [property: JsonPropertyName("skippedNonFoodItems")] List<ReceiptSkippedItemDto> SkippedNonFoodItems,
    [property: JsonPropertyName("isCached")] bool IsCached = false
);

public sealed record ReceiptCommitItemRequest(
    [property: JsonPropertyName("rawReceiptText")] string? RawReceiptText,
    [property: JsonPropertyName("matchedProductId")] Guid? MatchedProductId,
    [property: JsonPropertyName("productName")] string ProductName,
    [property: JsonPropertyName("brand")] string? Brand,
    [property: JsonPropertyName("barcode")] string? Barcode,
    [property: JsonPropertyName("caloriesPer100g")] decimal? CaloriesPer100g,
    [property: JsonPropertyName("proteinPer100g")] decimal? ProteinPer100g,
    [property: JsonPropertyName("fatPer100g")] decimal? FatPer100g,
    [property: JsonPropertyName("carbsPer100g")] decimal? CarbsPer100g,
    [property: JsonPropertyName("quantity")] decimal Quantity,
    [property: JsonPropertyName("unit")] string Unit,
    [property: JsonPropertyName("location")] string Location,
    [property: JsonPropertyName("expiresAt")] DateTime? ExpiresAt,
    [property: JsonPropertyName("matchedShoppingListItemId")] Guid? MatchedShoppingListItemId
);

public sealed record ReceiptCommitRequest(
    [property: JsonPropertyName("items")] List<ReceiptCommitItemRequest> Items
);

public sealed record ReceiptCommittedInventoryItemSummary(
    [property: JsonPropertyName("inventoryItemId")] Guid InventoryItemId,
    [property: JsonPropertyName("productId")] Guid ProductId,
    [property: JsonPropertyName("productName")] string ProductName,
    [property: JsonPropertyName("wasCreatedNewProduct")] bool WasCreatedNewProduct,
    [property: JsonPropertyName("location")] string Location,
    [property: JsonPropertyName("quantity")] decimal Quantity,
    [property: JsonPropertyName("unit")] string Unit,
    [property: JsonPropertyName("expiresAt")] DateTime ExpiresAt
);

public sealed record ReceiptCommitResponse(
    [property: JsonPropertyName("importedCount")] int ImportedCount,
    [property: JsonPropertyName("reusedProductsCount")] int ReusedProductsCount,
    [property: JsonPropertyName("createdProductsCount")] int CreatedProductsCount,
    [property: JsonPropertyName("crossedOutShoppingItemsCount")] int CrossedOutShoppingItemsCount,
    [property: JsonPropertyName("partiallyReducedShoppingItemsCount")] int PartiallyReducedShoppingItemsCount,
    [property: JsonPropertyName("importedItems")] List<ReceiptCommittedInventoryItemSummary> ImportedItems,
    [property: JsonPropertyName("message")] string Message
);
