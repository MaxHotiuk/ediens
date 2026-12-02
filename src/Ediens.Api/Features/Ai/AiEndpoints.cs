using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Ediens.Api.Common.Domain;
using Ediens.Api.Common.Errors;
using Ediens.Api.Data;
using Ediens.Api.Entities;
using Ediens.Api.Features.Common;
using Ediens.Api.Features.ShoppingList;
using Ediens.Api.Middleware;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Distributed;
using Microsoft.Extensions.Options;

namespace Ediens.Api.Features.Ai;

public static partial class AiEndpoints
{
    private const int MaxCatalogItemsInPrompt = 400;
    private const decimal MaxQuantity = 100000m;
    private const int MaxProductNameLength = 255;

    private static readonly HashSet<string> AllowedImageMimeTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        "image/jpeg",
        "image/jpg",
        "image/png",
        "image/webp",
        "image/heic",
        "image/heif"
    };

    [GeneratedRegex(@"^\d{8,13}$")]
    private static partial Regex BarcodeRegex();

    [GeneratedRegex(@"\s+")]
    private static partial Regex WhitespaceRegex();

    public static IEndpointRouteBuilder MapAiEndpoints(this IEndpointRouteBuilder endpoints)
    {
        // ====================================================================
        // 1. POST /api/v1/ai/meals/analyze-photo
        // ====================================================================
        endpoints.MapPost("/api/v1/ai/meals/analyze-photo", async (
            HttpContext context,
            IGeminiVisionService geminiService,
            IOptions<GeminiSettings> geminiOptions,
            IDistributedCache? cache,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);
            var settings = geminiOptions.Value;

            if (!context.Request.HasFormContentType)
            {
                return EdiensResults.ValidationProblem(
                    context.Request.Path,
                    errors: new Dictionary<string, string[]>
                    {
                        ["image"] = ["Request must be multipart/form-data containing an image file."]
                    });
            }

            var form = await context.Request.ReadFormAsync(ct);
            var file = form.Files.GetFile("image") ?? form.Files.FirstOrDefault();
            var hint = form["hint"].FirstOrDefault()?.Trim();

            var (validationError, uploadedImage) = await ReadAndValidateImageAsync(file, settings.MaxImageBytes, "image", context.Request.Path, ct);
            if (validationError != null)
            {
                return validationError;
            }

            var hashInput = string.IsNullOrWhiteSpace(hint)
                ? uploadedImage!.Bytes
                : CombineBytes(uploadedImage!.Bytes, Encoding.UTF8.GetBytes(hint));
            var cacheKey = $"ai:meal-photo:{userId:D}:{ComputeSha256Hex(hashInput)}";

            if (cache != null)
            {
                try
                {
                    var cachedJson = await cache.GetStringAsync(cacheKey, ct);
                    if (!string.IsNullOrEmpty(cachedJson))
                    {
                        var cached = JsonSerializer.Deserialize<MealPhotoAnalysisResponse>(cachedJson);
                        if (cached != null)
                        {
                            return Results.Ok(cached with { IsCached = true });
                        }
                    }
                }
                catch
                {
                    // Cache failures should never block analysis
                }
            }

            try
            {
                var result = await geminiService.AnalyzeMealPhotoAsync(uploadedImage!, hint, ct);

                if (cache != null)
                {
                    try
                    {
                        await cache.SetStringAsync(
                            cacheKey,
                            JsonSerializer.Serialize(result),
                            new DistributedCacheEntryOptions
                            {
                                AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(10)
                            },
                            ct);
                    }
                    catch
                    {
                        // Ignore cache write errors
                    }
                }

                return Results.Ok(result);
            }
            catch (GeminiServiceUnavailableException ex)
            {
                return CreateGeminiUnavailableResult(context.Request.Path, ex);
            }
        })
        .DisableAntiforgery()
        .RequireRateLimiting(RateLimiterExtensions.AiVisionPolicyName)
        .WithTags("AI")
        .WithName("AnalyzeMealPhoto")
        .WithSummary("Розпізнати страву та орієнтовні КБЖВ з фото за допомогою Gemini Vision");

        // ====================================================================
        // 2. POST /api/v1/households/{id}/shopping-list/receipt/analyze
        // ====================================================================
        endpoints.MapPost("/api/v1/households/{id:guid}/shopping-list/receipt/analyze", async (
            Guid id,
            HttpContext context,
            EdiensDbContext db,
            IGeminiVisionService geminiService,
            IOptions<GeminiSettings> geminiOptions,
            IDistributedCache? cache,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);
            if (!await HouseholdAccessValidator.CanMutateAsync(db, id, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user does not have permission to analyze receipts for household '{id}'.",
                    householdId: id,
                    requiredRole: HouseholdAccessValidator.RoleMember);
            }

            var settings = geminiOptions.Value;
            if (!context.Request.HasFormContentType)
            {
                return EdiensResults.ValidationProblem(
                    context.Request.Path,
                    errors: new Dictionary<string, string[]>
                    {
                        ["images"] = ["Request must be multipart/form-data containing at least one receipt image."]
                    });
            }

            var form = await context.Request.ReadFormAsync(ct);
            var files = form.Files.Where(f => f.Length > 0).ToList();
            if (files.Count == 0)
            {
                return EdiensResults.ValidationProblem(
                    context.Request.Path,
                    errors: new Dictionary<string, string[]>
                    {
                        ["images"] = ["Please upload at least one receipt photo."]
                    });
            }

            var maxFiles = Math.Clamp(settings.MaxReceiptImages, 1, 8);
            if (files.Count > maxFiles)
            {
                return EdiensResults.ValidationProblem(
                    context.Request.Path,
                    errors: new Dictionary<string, string[]>
                    {
                        ["images"] = [$"Maximum {maxFiles} receipt images can be analyzed at once."]
                    });
            }

            var uploadedImages = new List<UploadedImageData>(files.Count);
            for (var i = 0; i < files.Count; i++)
            {
                var (err, img) = await ReadAndValidateImageAsync(files[i], settings.MaxImageBytes, $"images[{i}]", context.Request.Path, ct);
                if (err != null)
                {
                    return err;
                }
                uploadedImages.Add(img!);
            }

            // Load catalog, active shopping list items, and learned household aliases
            var catalogProducts = await db.Products
                .AsNoTracking()
                .OrderBy(p => p.Name)
                .Take(MaxCatalogItemsInPrompt)
                .ToListAsync(ct);

            var activeShoppingItems = await db.ShoppingListItems
                .AsNoTracking()
                .Where(s => s.HouseholdId == id && !s.IsPurchased)
                .OrderBy(s => s.ProductName)
                .ToListAsync(ct);

            var aliases = await db.ProductReceiptAliases
                .AsNoTracking()
                .Include(a => a.Product)
                .Where(a => a.HouseholdId == id)
                .ToListAsync(ct);

            var cacheHashBuilder = new MemoryStream();
            foreach (var img in uploadedImages)
            {
                cacheHashBuilder.Write(img.Bytes);
            }
            var stateFingerprint = Encoding.UTF8.GetBytes($"|{catalogProducts.Count}|{activeShoppingItems.Count}|{aliases.Count}");
            cacheHashBuilder.Write(stateFingerprint);
            var cacheKey = $"ai:receipt:{id:D}:{ComputeSha256Hex(cacheHashBuilder.ToArray())}";

            if (cache != null)
            {
                try
                {
                    var cachedJson = await cache.GetStringAsync(cacheKey, ct);
                    if (!string.IsNullOrEmpty(cachedJson))
                    {
                        var cached = JsonSerializer.Deserialize<ReceiptAnalyzeResponse>(cachedJson);
                        if (cached != null)
                        {
                            return Results.Ok(cached with { IsCached = true });
                        }
                    }
                }
                catch
                {
                    // Ignore cache read failures
                }
            }

            var catalogPrompt = catalogProducts
                .Select((p, idx) => new ReceiptCatalogPromptItem(
                    Index: idx + 1,
                    Id: p.Id,
                    Name: p.Name,
                    Brand: p.Brand,
                    Barcode: p.Barcode,
                    CaloriesPer100g: p.CaloriesPer100g,
                    ProteinPer100g: p.ProteinPer100g,
                    FatPer100g: p.FatPer100g,
                    CarbsPer100g: p.CarbsPer100g))
                .ToList();

            var shoppingPrompt = activeShoppingItems
                .Select((s, idx) => new ReceiptShoppingPromptItem(
                    Index: idx + 1,
                    Id: s.Id,
                    ProductName: s.ProductName,
                    Quantity: s.Quantity,
                    Unit: s.Unit,
                    ProductId: s.ProductId))
                .ToList();

            ReceiptRawExtractionResult extraction;
            try
            {
                extraction = await geminiService.AnalyzeReceiptPhotosAsync(
                    uploadedImages,
                    catalogPrompt,
                    shoppingPrompt,
                    ct);
            }
            catch (GeminiServiceUnavailableException ex)
            {
                return CreateGeminiUnavailableResult(context.Request.Path, ex);
            }

            // Build deterministic lookup indices for multi-tier deduplication
            var aliasMap = aliases
                .Where(a => a.Product != null)
                .GroupBy(a => a.NormalizedReceiptText, StringComparer.OrdinalIgnoreCase)
                .ToDictionary(g => g.Key, g => g.First().Product, StringComparer.OrdinalIgnoreCase);

            var catalogByIndex = catalogPrompt.ToDictionary(c => c.Index);
            var catalogByBarcode = catalogProducts
                .Where(p => !string.IsNullOrWhiteSpace(p.Barcode))
                .GroupBy(p => p.Barcode!.Trim(), StringComparer.Ordinal)
                .ToDictionary(g => g.Key, g => g.First(), StringComparer.Ordinal);
            var catalogByNormalizedName = catalogProducts
                .GroupBy(p => NormalizeProductKey(p.Name), StringComparer.OrdinalIgnoreCase)
                .ToDictionary(g => g.Key, g => g.First(), StringComparer.OrdinalIgnoreCase);

            var shoppingByIndex = shoppingPrompt.ToDictionary(s => s.Index);

            var analyzedItems = new List<ReceiptAnalyzedItemDto>();
            var skippedItems = new List<ReceiptSkippedItemDto>();
            var todayUtc = DateTime.UtcNow.Date;

            for (var idx = 0; idx < extraction.Items.Count; idx++)
            {
                var raw = extraction.Items[idx];
                if (!raw.IsFood)
                {
                    skippedItems.Add(new ReceiptSkippedItemDto(
                        RawReceiptText: raw.RawReceiptText,
                        Reason: "Нехарчова позиція або службовий рядок чеку"));
                    continue;
                }

                // Multi-tier product resolution: Alias -> Barcode -> ExactName -> AiCatalog -> New
                Product? matchedProduct = null;
                string matchSource = "New";
                string matchConfidence = raw.MatchConfidence ?? "medium";

                var normalizedRawText = NormalizeReceiptText(raw.RawReceiptText);
                if (!string.IsNullOrWhiteSpace(normalizedRawText) && aliasMap.TryGetValue(normalizedRawText, out var aliasProduct))
                {
                    matchedProduct = aliasProduct;
                    matchSource = "Alias";
                    matchConfidence = "high";
                }

                if (matchedProduct == null && !string.IsNullOrWhiteSpace(raw.Barcode) && BarcodeRegex().IsMatch(raw.Barcode.Trim()))
                {
                    var cleanBarcode = raw.Barcode.Trim();
                    if (catalogByBarcode.TryGetValue(cleanBarcode, out var barcodeProduct))
                    {
                        matchedProduct = barcodeProduct;
                        matchSource = "Barcode";
                        matchConfidence = "high";
                    }
                    else
                    {
                        // Check DB beyond the 400-item prompt cap by barcode
                        var dbBarcodeProduct = await db.Products
                            .AsNoTracking()
                            .FirstOrDefaultAsync(p => p.Barcode == cleanBarcode, ct);
                        if (dbBarcodeProduct != null)
                        {
                            matchedProduct = dbBarcodeProduct;
                            matchSource = "Barcode";
                            matchConfidence = "high";
                        }
                    }
                }

                if (matchedProduct == null && !string.IsNullOrWhiteSpace(raw.ProposedName))
                {
                    var normalizedProposed = NormalizeProductKey(raw.ProposedName);
                    if (catalogByNormalizedName.TryGetValue(normalizedProposed, out var exactNameProduct))
                    {
                        matchedProduct = exactNameProduct;
                        matchSource = "ExactName";
                        matchConfidence = "high";
                    }
                }

                if (matchedProduct == null &&
                    raw.MatchedCatalogIndex.HasValue &&
                    catalogByIndex.TryGetValue(raw.MatchedCatalogIndex.Value, out var aiCatalogItem))
                {
                    matchedProduct = catalogProducts.FirstOrDefault(p => p.Id == aiCatalogItem.Id);
                    if (matchedProduct != null)
                    {
                        matchSource = "AiCatalog";
                    }
                }

                // Resolve shopping list match
                ReceiptShoppingPromptItem? matchedShopping = null;
                if (raw.MatchedShoppingListIndex.HasValue &&
                    shoppingByIndex.TryGetValue(raw.MatchedShoppingListIndex.Value, out var aiShopping))
                {
                    matchedShopping = aiShopping;
                }
                else if (matchedProduct != null)
                {
                    matchedShopping = shoppingPrompt.FirstOrDefault(s =>
                        (s.ProductId.HasValue && s.ProductId.Value == matchedProduct.Id) ||
                        string.Equals(NormalizeProductKey(s.ProductName), NormalizeProductKey(matchedProduct.Name), StringComparison.OrdinalIgnoreCase));
                }

                // Resolve quantity/unit, storage location & expiry
                if (!UnitHelper.TryNormalizeToBaseUnit(raw.Unit, raw.Quantity > 0 ? raw.Quantity : 1m, out var baseUnit, out var baseQuantity))
                {
                    baseUnit = "pcs";
                    baseQuantity = raw.Quantity > 0 ? raw.Quantity : 1m;
                }

                var displayName = matchedProduct?.Name ?? raw.ProposedName;
                var smartDefaults = ProductSmartClassifier.GetDefaults(displayName);
                var location = !string.IsNullOrWhiteSpace(raw.SuggestedLocation) &&
                               UnitHelper.TryNormalizeLocation(raw.SuggestedLocation, out var parsedLoc)
                    ? parsedLoc
                    : smartDefaults.Location;
                var shelfLifeDays = raw.SuggestedShelfLifeDays.HasValue && raw.SuggestedShelfLifeDays.Value is >= 1 and <= 730
                    ? raw.SuggestedShelfLifeDays.Value
                    : smartDefaults.ShelfLifeDays;
                var expiresDateStr = todayUtc.AddDays(shelfLifeDays).ToString("yyyy-MM-dd");

                var cleanBarcodeOut = !string.IsNullOrWhiteSpace(raw.Barcode) && BarcodeRegex().IsMatch(raw.Barcode.Trim())
                    ? raw.Barcode.Trim()
                    : matchedProduct?.Barcode;

                var proposed = new ReceiptProposedProductDto(
                    Name: matchedProduct?.Name ?? raw.ProposedName,
                    Brand: matchedProduct?.Brand ?? raw.Brand,
                    Barcode: cleanBarcodeOut,
                    CaloriesPer100g: matchedProduct?.CaloriesPer100g ?? (raw.CaloriesPer100g ?? 100m),
                    ProteinPer100g: matchedProduct?.ProteinPer100g ?? (raw.ProteinPer100g ?? 5m),
                    FatPer100g: matchedProduct?.FatPer100g ?? (raw.FatPer100g ?? 3m),
                    CarbsPer100g: matchedProduct?.CarbsPer100g ?? (raw.CarbsPer100g ?? 15m));

                analyzedItems.Add(new ReceiptAnalyzedItemDto(
                    ClientKey: $"receipt-item-{idx + 1}",
                    RawReceiptText: raw.RawReceiptText,
                    MatchStatus: matchedProduct != null ? "MatchedExisting" : "NewProduct",
                    MatchSource: matchSource,
                    MatchConfidence: matchConfidence,
                    MatchedProductId: matchedProduct?.Id,
                    MatchedProductName: matchedProduct?.Name,
                    ProposedProduct: proposed,
                    Quantity: Math.Round(baseQuantity, 2),
                    Unit: baseUnit,
                    Location: location,
                    ExpiresAt: expiresDateStr,
                    ShelfLifeDays: shelfLifeDays,
                    MatchedShoppingListItemId: matchedShopping?.Id,
                    MatchedShoppingListItemName: matchedShopping?.ProductName,
                    MatchedShoppingListQuantity: matchedShopping?.Quantity,
                    MatchedShoppingListUnit: matchedShopping?.Unit));
            }

            var response = new ReceiptAnalyzeResponse(
                HouseholdId: id,
                StoreName: extraction.StoreName,
                Items: analyzedItems,
                SkippedNonFoodItems: skippedItems,
                IsCached: false);

            if (cache != null)
            {
                try
                {
                    await cache.SetStringAsync(
                        cacheKey,
                        JsonSerializer.Serialize(response),
                        new DistributedCacheEntryOptions
                        {
                            AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(10)
                        },
                        ct);
                }
                catch
                {
                    // Ignore cache write errors
                }
            }

            return Results.Ok(response);
        })
        .DisableAntiforgery()
        .RequireRateLimiting(RateLimiterExtensions.AiVisionPolicyName)
        .WithTags("ShoppingList", "AI")
        .WithName("AnalyzeReceiptPhoto")
        .WithSummary("Проаналізувати фото чеку через Gemini Vision із зіставленням каталогу та списку покупок");

        // ====================================================================
        // 3. POST /api/v1/households/{id}/shopping-list/receipt/commit
        // ====================================================================
        endpoints.MapPost("/api/v1/households/{id:guid}/shopping-list/receipt/commit", async (
            Guid id,
            ReceiptCommitRequest request,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);
            if (!await HouseholdAccessValidator.CanMutateAsync(db, id, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user does not have permission to import receipt items for household '{id}'.",
                    householdId: id,
                    requiredRole: HouseholdAccessValidator.RoleMember);
            }

            if (request?.Items == null || request.Items.Count == 0)
            {
                return EdiensResults.ValidationProblem(
                    context.Request.Path,
                    errors: new Dictionary<string, string[]>
                    {
                        ["items"] = ["Receipt commit must contain at least one item."]
                    });
            }

            var validationErrors = new Dictionary<string, string[]>();
            var normalizedInputs = new List<(ReceiptCommitItemRequest Input, string Location, decimal BaseQuantity, string BaseUnit, DateTime ExpiresAt, string CleanName, string? CleanBarcode)>();

            for (var idx = 0; idx < request.Items.Count; idx++)
            {
                var item = request.Items[idx];
                var cleanName = (item.ProductName ?? string.Empty).Trim();
                if (cleanName.Length < 2 || cleanName.Length > MaxProductNameLength)
                {
                    validationErrors[$"items[{idx}].productName"] = [$"ProductName must be between 2 and {MaxProductNameLength} characters."];
                    continue;
                }

                if (item.Quantity <= 0 || item.Quantity > MaxQuantity)
                {
                    validationErrors[$"items[{idx}].quantity"] = [$"Quantity must be greater than 0 and at most {MaxQuantity}."];
                    continue;
                }

                if (!UnitHelper.TryNormalizeToBaseUnit(item.Unit, item.Quantity, out var baseUnit, out var baseQty))
                {
                    validationErrors[$"items[{idx}].unit"] = [$"Unit '{item.Unit}' is invalid. Supported: g, kg, ml, l, pcs."];
                    continue;
                }

                var smart = ProductSmartClassifier.GetDefaults(cleanName);
                string resolvedLocation;
                if (!string.IsNullOrWhiteSpace(item.Location))
                {
                    if (!UnitHelper.TryNormalizeLocation(item.Location, out resolvedLocation))
                    {
                        validationErrors[$"items[{idx}].location"] = [$"Location '{item.Location}' is invalid. Permitted: Fridge, Freezer, Pantry."];
                        continue;
                    }
                }
                else
                {
                    resolvedLocation = smart.Location;
                }

                var expiresAt = item.ExpiresAt.HasValue && item.ExpiresAt.Value > DateTime.MinValue
                    ? (item.ExpiresAt.Value.Kind == DateTimeKind.Unspecified
                        ? DateTime.SpecifyKind(item.ExpiresAt.Value, DateTimeKind.Utc)
                        : item.ExpiresAt.Value.ToUniversalTime())
                    : DateTime.SpecifyKind(DateTime.UtcNow.Date.AddDays(smart.ShelfLifeDays), DateTimeKind.Utc);

                string? cleanBarcode = null;
                if (!string.IsNullOrWhiteSpace(item.Barcode) && BarcodeRegex().IsMatch(item.Barcode.Trim()))
                {
                    cleanBarcode = item.Barcode.Trim();
                }

                normalizedInputs.Add((item, resolvedLocation, baseQty, baseUnit, expiresAt, cleanName, cleanBarcode));
            }

            if (validationErrors.Count > 0)
            {
                return EdiensResults.ValidationProblem(context.Request.Path, errors: validationErrors);
            }

            var strategy = db.Database.CreateExecutionStrategy();
            return await strategy.ExecuteAsync(async () =>
            {
                var isRelational = db.Database.IsRelational();
                await using var tx = isRelational ? await db.Database.BeginTransactionAsync(ct) : null;

                try
                {
                    var now = DateTime.UtcNow;
                    var importedSummaries = new List<ReceiptCommittedInventoryItemSummary>();
                    var reusedProductsCount = 0;
                    var createdProductsCount = 0;
                    var crossedOutCount = 0;
                    var partiallyReducedCount = 0;

                    var batchProductsByName = new Dictionary<string, Product>(StringComparer.OrdinalIgnoreCase);
                    var batchProductsByBarcode = new Dictionary<string, Product>(StringComparer.Ordinal);
                    var batchAliasesByText = new Dictionary<string, ProductReceiptAlias>(StringComparer.OrdinalIgnoreCase);

                    // Preload existing household aliases to avoid unique constraint collisions
                    var existingAliases = await db.ProductReceiptAliases
                        .Where(a => a.HouseholdId == id)
                        .ToListAsync(ct);
                    foreach (var existingAlias in existingAliases)
                    {
                        batchAliasesByText[existingAlias.NormalizedReceiptText] = existingAlias;
                    }

                    // Preload matched shopping list items
                    var shoppingIds = normalizedInputs
                        .Where(x => x.Input.MatchedShoppingListItemId.HasValue)
                        .Select(x => x.Input.MatchedShoppingListItemId!.Value)
                        .Distinct()
                        .ToList();

                    var shoppingItemsMap = shoppingIds.Count > 0
                        ? await db.ShoppingListItems
                            .Where(s => s.HouseholdId == id && shoppingIds.Contains(s.Id))
                            .ToDictionaryAsync(s => s.Id, ct)
                        : new Dictionary<Guid, ShoppingListItem>();

                    foreach (var entry in normalizedInputs)
                    {
                        var input = entry.Input;
                        Product? product = null;
                        var wasCreatedNew = false;

                        // 1. Resolve existing product (by ID -> barcode -> exact normalized name -> in-batch cache)
                        if (input.MatchedProductId.HasValue)
                        {
                            product = await db.Products.FindAsync([input.MatchedProductId.Value], ct);
                        }

                        if (product == null && entry.CleanBarcode != null)
                        {
                            if (!batchProductsByBarcode.TryGetValue(entry.CleanBarcode, out product))
                            {
                                product = await db.Products.FirstOrDefaultAsync(p => p.Barcode == entry.CleanBarcode, ct);
                            }
                        }

                        var nameKey = NormalizeProductKey(entry.CleanName);
                        if (product == null)
                        {
                            if (!batchProductsByName.TryGetValue(nameKey, out product))
                            {
                                var lowerName = entry.CleanName.ToLower();
                                product = await db.Products.FirstOrDefaultAsync(p => p.Name.ToLower() == lowerName, ct);
                            }
                        }

                        if (product == null)
                        {
                            var safeBarcode = entry.CleanBarcode;
                            if (safeBarcode != null)
                            {
                                var barcodeTaken = batchProductsByBarcode.ContainsKey(safeBarcode) ||
                                    await db.Products.AsNoTracking().AnyAsync(p => p.Barcode == safeBarcode, ct);
                                if (barcodeTaken)
                                {
                                    safeBarcode = null;
                                }
                            }

                            product = new Product
                            {
                                Id = Guid.NewGuid(),
                                Name = entry.CleanName,
                                Brand = string.IsNullOrWhiteSpace(input.Brand) ? null : input.Brand.Trim(),
                                Barcode = safeBarcode,
                                CaloriesPer100g = Math.Clamp(input.CaloriesPer100g ?? 100m, 0m, 1000m),
                                ProteinPer100g = Math.Clamp(input.ProteinPer100g ?? 5m, 0m, 100m),
                                FatPer100g = Math.Clamp(input.FatPer100g ?? 3m, 0m, 100m),
                                CarbsPer100g = Math.Clamp(input.CarbsPer100g ?? 15m, 0m, 100m),
                                CreatedAt = now,
                                UpdatedAt = now
                            };
                            db.Products.Add(product);
                            batchProductsByName[nameKey] = product;
                            if (safeBarcode != null)
                            {
                                batchProductsByBarcode[safeBarcode] = product;
                            }

                            wasCreatedNew = true;
                            createdProductsCount++;
                        }
                        else
                        {
                            reusedProductsCount++;
                        }

                        // 2. Upsert self-learning receipt alias
                        var normalizedRaw = NormalizeReceiptText(input.RawReceiptText);
                        if (!string.IsNullOrWhiteSpace(normalizedRaw))
                        {
                            if (batchAliasesByText.TryGetValue(normalizedRaw, out var existingAlias))
                            {
                                existingAlias.ProductId = product.Id;
                                existingAlias.RawReceiptText = Truncate(input.RawReceiptText!.Trim(), 255);
                                existingAlias.LastUsedAt = now;
                            }
                            else
                            {
                                var newAlias = new ProductReceiptAlias
                                {
                                    Id = Guid.NewGuid(),
                                    HouseholdId = id,
                                    NormalizedReceiptText = normalizedRaw,
                                    RawReceiptText = Truncate(input.RawReceiptText!.Trim(), 255),
                                    ProductId = product.Id,
                                    CreatedAt = now,
                                    LastUsedAt = now
                                };
                                db.ProductReceiptAliases.Add(newAlias);
                                batchAliasesByText[normalizedRaw] = newAlias;
                            }
                        }

                        // 3. Create InventoryItem + OutboxMessage
                        var invItem = new InventoryItem
                        {
                            Id = Guid.NewGuid(),
                            HouseholdId = id,
                            ProductId = product.Id,
                            Product = product,
                            Location = entry.Location,
                            Quantity = entry.BaseQuantity,
                            Unit = entry.BaseUnit,
                            ExpiresAt = entry.ExpiresAt,
                            OpenedAt = null,
                            CreatedAt = now,
                            UpdatedAt = now
                        };

                        if (!isRelational)
                        {
                            invItem.Version = 1;
                        }

                        db.InventoryItems.Add(invItem);
                        db.OutboxMessages.Add(new OutboxMessage
                        {
                            Id = Guid.NewGuid(),
                            EventType = "InventoryBatchCreated",
                            Payload = JsonSerializer.Serialize(new
                            {
                                itemId = invItem.Id,
                                householdId = invItem.HouseholdId,
                                productId = invItem.ProductId,
                                productName = product.Name,
                                location = invItem.Location,
                                quantity = invItem.Quantity,
                                unit = invItem.Unit,
                                expiresAt = invItem.ExpiresAt,
                                source = "ReceiptImport",
                                createdByUserId = userId,
                                createdAt = now
                            }),
                            Status = "PENDING",
                            CreatedAt = now
                        });

                        // 4. Cross out or decrement matched shopping list item (Option 2: visual strikethrough + IsImportedToInventory = true)
                        if (input.MatchedShoppingListItemId.HasValue &&
                            shoppingItemsMap.TryGetValue(input.MatchedShoppingListItemId.Value, out var shoppingItem) &&
                            !shoppingItem.IsPurchased)
                        {
                            shoppingItem.ProductId ??= product.Id;

                            if (UnitHelper.TryConvertQuantity(entry.BaseQuantity, entry.BaseUnit, shoppingItem.Unit, out var purchasedInShoppingUnit) &&
                                purchasedInShoppingUnit < shoppingItem.Quantity)
                            {
                                shoppingItem.Quantity = Math.Round(shoppingItem.Quantity - purchasedInShoppingUnit, 2);
                                shoppingItem.PlannedQuantity = Math.Min(shoppingItem.PlannedQuantity, shoppingItem.Quantity);
                                shoppingItem.UpdatedAt = now;
                                shoppingItem.Version += 1;
                                partiallyReducedCount++;
                            }
                            else
                            {
                                shoppingItem.IsPurchased = true;
                                shoppingItem.IsImportedToInventory = true;
                                shoppingItem.PlannedQuantity = 0m;
                                shoppingItem.UpdatedAt = now;
                                shoppingItem.Version += 1;
                                crossedOutCount++;
                            }
                        }

                        importedSummaries.Add(new ReceiptCommittedInventoryItemSummary(
                            InventoryItemId: invItem.Id,
                            ProductId: product.Id,
                            ProductName: product.Name,
                            WasCreatedNewProduct: wasCreatedNew,
                            Location: invItem.Location,
                            Quantity: invItem.Quantity,
                            Unit: invItem.Unit,
                            ExpiresAt: invItem.ExpiresAt));
                    }

                    await db.SaveChangesAsync(ct);
                    await ShoppingListEndpoints.SyncFromPlannedInternalAsync(db, id, userId, ct);

                    if (tx != null)
                    {
                        await tx.CommitAsync(ct);
                    }

                    return Results.Ok(new ReceiptCommitResponse(
                        ImportedCount: importedSummaries.Count,
                        ReusedProductsCount: reusedProductsCount,
                        CreatedProductsCount: createdProductsCount,
                        CrossedOutShoppingItemsCount: crossedOutCount,
                        PartiallyReducedShoppingItemsCount: partiallyReducedCount,
                        ImportedItems: importedSummaries,
                        Message: $"Імпортовано {importedSummaries.Count} позицій у запаси (повторно використано {reusedProductsCount}, створено {createdProductsCount} нових продуктів, викреслено {crossedOutCount} зі списку покупок)."));
                }
                catch
                {
                    if (tx != null)
                    {
                        await tx.RollbackAsync(ct);
                    }
                    throw;
                }
            });
        })
        .WithTags("ShoppingList", "AI")
        .WithName("CommitReceiptImport")
        .WithSummary("Атомарно імпортувати підтверджені товари з чеку в запаси та викреслити їх зі списку покупок");

        return endpoints;
    }

    private static async Task<(IResult? Error, UploadedImageData? Image)> ReadAndValidateImageAsync(
        IFormFile? file,
        long maxBytes,
        string fieldName,
        PathString requestPath,
        CancellationToken ct)
    {
        if (file == null || file.Length == 0)
        {
            return (EdiensResults.ValidationProblem(
                requestPath,
                errors: new Dictionary<string, string[]>
                {
                    [fieldName] = ["Image file is required and cannot be empty."]
                }), null);
        }

        if (file.Length > maxBytes)
        {
            var maxMb = Math.Round(maxBytes / (1024d * 1024d), 1);
            return (EdiensResults.ValidationProblem(
                requestPath,
                errors: new Dictionary<string, string[]>
                {
                    [fieldName] = [$"Image file size exceeds the maximum allowed limit of {maxMb} MB."]
                }), null);
        }

        var mimeType = (file.ContentType ?? string.Empty).Trim().ToLowerInvariant();
        if (mimeType == "image/jpg")
        {
            mimeType = "image/jpeg";
        }

        if (!AllowedImageMimeTypes.Contains(mimeType))
        {
            return (EdiensResults.ValidationProblem(
                requestPath,
                errors: new Dictionary<string, string[]>
                {
                    [fieldName] = [$"Unsupported image format '{file.ContentType}'. Permitted: JPEG, PNG, WebP, HEIC."]
                }), null);
        }

        await using var ms = new MemoryStream((int)Math.Min(file.Length, maxBytes));
        await file.CopyToAsync(ms, ct);
        return (null, new UploadedImageData(ms.ToArray(), mimeType, file.FileName ?? "upload.jpg"));
    }

    private static IResult CreateGeminiUnavailableResult(PathString path, GeminiServiceUnavailableException ex) =>
        EdiensResults.ProblemDetails(
            StatusCodes.Status503ServiceUnavailable,
            "Gemini AI service unavailable.",
            ex.Message,
            ErrorCodes.ExternalServiceUnavailable,
            path,
            new
            {
                service = "Gemini",
                reasonCode = ex.ReasonCode,
                retryAfterSeconds = 10
            });

    internal static string NormalizeReceiptText(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return string.Empty;
        }

        var normalized = WhitespaceRegex().Replace(raw.Trim().ToLowerInvariant(), " ");
        return Truncate(normalized, 255);
    }

    private static string NormalizeProductKey(string? name)
    {
        if (string.IsNullOrWhiteSpace(name))
        {
            return string.Empty;
        }

        var cleaned = name.Trim().ToLowerInvariant()
            .Replace('\'', ' ')
            .Replace('"', ' ')
            .Replace('«', ' ')
            .Replace('»', ' ');
        return WhitespaceRegex().Replace(cleaned, " ").Trim();
    }

    private static string Truncate(string value, int maxLen) =>
        value.Length <= maxLen ? value : value[..maxLen];

    private static byte[] CombineBytes(byte[] first, byte[] second)
    {
        var combined = new byte[first.Length + second.Length];
        Buffer.BlockCopy(first, 0, combined, 0, first.Length);
        Buffer.BlockCopy(second, 0, combined, first.Length, second.Length);
        return combined;
    }

    private static string ComputeSha256Hex(byte[] bytes)
    {
        var hash = SHA256.HashData(bytes);
        return Convert.ToHexString(hash).ToLowerInvariant();
    }
}
