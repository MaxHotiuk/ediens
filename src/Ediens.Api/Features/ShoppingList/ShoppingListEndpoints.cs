using Ediens.Api.Common.Errors;
using Ediens.Api.Data;
using Ediens.Api.Entities;
using Ediens.Api.Features.Common;
using Ediens.Api.Features.Households;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;

namespace Ediens.Api.Features.ShoppingList;

public static class ShoppingListEndpoints
{
    public static IEndpointRouteBuilder MapShoppingListEndpoints(this IEndpointRouteBuilder endpoints)
    {
        var group = endpoints.MapGroup("/api/v1/households/{id:guid}/shopping-list")
            .WithTags("ShoppingList");

        // 1. POST /api/v1/households/{id}/shopping-list/sync
        group.MapPost("/sync", async (
            Guid id,
            ShoppingListSyncRequest request,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);

            if (!await HouseholdAccessValidator.IsMemberAsync(db, id, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user is not a registered member of household '{id}'.",
                    householdId: id);
            }

            var householdItems = await db.ShoppingListItems
                .Where(s => s.HouseholdId == id)
                .ToListAsync(ct);

            var hasConsolidated = ConsolidateDuplicateShoppingItems(db, householdItems);

            if (request.ClientChanges != null)
            {
                foreach (var change in request.ClientChanges)
                {
                    if (string.IsNullOrWhiteSpace(change.ProductName) || change.Quantity <= 0)
                        continue;

                    var trimmedName = change.ProductName.Trim();
                    var normalizedUnit = string.IsNullOrWhiteSpace(change.Unit) ? "pcs" : change.Unit.Trim();
                    var clientTime = change.ClientUpdatedAt.ToUniversalTime();

                    var existing = householdItems.FirstOrDefault(s => s.Id == change.Id);

                    if (existing != null)
                    {
                        // Last-Write-Wins конфліктне злиття на базі часових міток
                        if (clientTime >= existing.UpdatedAt)
                        {
                            var collision = FindMatchingShoppingItem(
                                householdItems,
                                trimmedName,
                                normalizedUnit,
                                change.IsPurchased,
                                change.Quantity,
                                out var convertedQty,
                                excludeId: existing.Id);

                            if (collision != null)
                            {
                                collision.Quantity += convertedQty;
                                collision.UpdatedAt = clientTime;
                                collision.Version += 1;
                                db.ShoppingListItems.Remove(existing);
                                householdItems.Remove(existing);
                            }
                            else
                            {
                                existing.ProductName = trimmedName;
                                existing.Quantity = change.Quantity;
                                existing.PlannedQuantity = Math.Min(existing.PlannedQuantity, change.Quantity);
                                existing.Unit = normalizedUnit;
                                existing.IsPurchased = change.IsPurchased;
                                existing.UpdatedAt = clientTime;
                                existing.Version += 1;
                            }
                        }
                    }
                    else
                    {
                        var existingMatch = FindMatchingShoppingItem(
                            householdItems,
                            trimmedName,
                            normalizedUnit,
                            change.IsPurchased,
                            change.Quantity,
                            out var convertedQty);

                        if (existingMatch != null)
                        {
                            existingMatch.Quantity += convertedQty;
                            existingMatch.UpdatedAt = clientTime;
                            existingMatch.Version += 1;
                        }
                        else
                        {
                            var newItem = new ShoppingListItem
                            {
                                Id = change.Id == Guid.Empty ? Guid.NewGuid() : change.Id,
                                HouseholdId = id,
                                ProductName = trimmedName,
                                Quantity = change.Quantity,
                                Unit = normalizedUnit,
                                IsPurchased = change.IsPurchased,
                                AddedByUserId = userId,
                                Version = 1,
                                CreatedAt = DateTime.UtcNow,
                                UpdatedAt = clientTime
                            };
                            db.ShoppingListItems.Add(newItem);
                            householdItems.Add(newItem);
                        }
                    }
                }
            }

            if (hasConsolidated || (request.ClientChanges != null && request.ClientChanges.Count > 0))
            {
                await db.SaveChangesAsync(ct);
            }

            var allItems = await db.ShoppingListItems
                .Where(s => s.HouseholdId == id)
                .OrderBy(s => s.IsPurchased)
                .ThenBy(s => s.ProductName)
                .ToListAsync(ct);

            var responseItems = allItems.Select(s => new ShoppingListItemResponse(
                Id: s.Id,
                ProductName: s.ProductName,
                Quantity: s.Quantity,
                Unit: s.Unit,
                IsPurchased: s.IsPurchased,
                UpdatedAt: s.UpdatedAt
            )).ToList();

            var response = new ShoppingListSyncResponse(
                HouseholdId: id,
                ServerTimestamp: DateTime.UtcNow,
                Items: responseItems
            );

            return Results.Ok(response);
        })
        .WithName("SyncShoppingList")
        .WithSummary("Синхронізувати та злити зміни спільного списку покупок");

        // 2. GET /api/v1/households/{id}/shopping-list
        group.MapGet("", async (
            Guid id,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);

            if (!await HouseholdAccessValidator.IsMemberAsync(db, id, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user is not a registered member of household '{id}'.",
                    householdId: id);
            }

            var allItems = await db.ShoppingListItems
                .Where(s => s.HouseholdId == id)
                .OrderBy(s => s.IsPurchased)
                .ThenBy(s => s.ProductName)
                .ToListAsync(ct);

            var responseItems = allItems.Select(s => new ShoppingListItemResponse(
                Id: s.Id,
                ProductName: s.ProductName,
                Quantity: s.Quantity,
                Unit: s.Unit,
                IsPurchased: s.IsPurchased,
                UpdatedAt: s.UpdatedAt
            )).ToList();

            var response = new ShoppingListSyncResponse(
                HouseholdId: id,
                ServerTimestamp: DateTime.UtcNow,
                Items: responseItems
            );

            return Results.Ok(response);
        })
        .WithName("GetShoppingList")
        .WithSummary("Отримати поточний список покупок домогосподарства");

        // 2b. POST /api/v1/households/{id}/shopping-list/items
        group.MapPost("/items", async (
            Guid id,
            AddShoppingListItemRequest request,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);

            if (!await HouseholdAccessValidator.IsMemberAsync(db, id, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user is not a registered member of household '{id}'.",
                    householdId: id);
            }

            if (string.IsNullOrWhiteSpace(request.ProductName) || request.Quantity <= 0)
            {
                return EdiensResults.ValidationProblem(
                    context.Request.Path,
                    errors: new Dictionary<string, string[]>
                    {
                        ["productName"] = string.IsNullOrWhiteSpace(request.ProductName)
                            ? new[] { "Product name is required." }
                            : Array.Empty<string>(),
                        ["quantity"] = request.Quantity <= 0
                            ? new[] { "Quantity must be greater than zero." }
                            : Array.Empty<string>()
                    });
            }

            var householdItems = await db.ShoppingListItems
                .Where(s => s.HouseholdId == id)
                .ToListAsync(ct);

            ConsolidateDuplicateShoppingItems(db, householdItems);

            var trimmedName = request.ProductName.Trim();
            var normalizedUnit = string.IsNullOrWhiteSpace(request.Unit) ? "pcs" : request.Unit.Trim();
            var now = DateTime.UtcNow;

            var existingMatch = FindMatchingShoppingItem(
                householdItems,
                trimmedName,
                normalizedUnit,
                isPurchased: false,
                request.Quantity,
                out var convertedQty);

            ShoppingListItem resultItem;
            if (existingMatch != null)
            {
                existingMatch.Quantity += convertedQty;
                existingMatch.ProductId ??= request.ProductId;
                existingMatch.UpdatedAt = now;
                existingMatch.Version += 1;
                resultItem = existingMatch;
            }
            else
            {
                resultItem = new ShoppingListItem
                {
                    Id = Guid.NewGuid(),
                    HouseholdId = id,
                    ProductId = request.ProductId,
                    ProductName = trimmedName,
                    Quantity = request.Quantity,
                    Unit = normalizedUnit,
                    IsPurchased = false,
                    AddedByUserId = userId,
                    Version = 1,
                    CreatedAt = now,
                    UpdatedAt = now
                };
                db.ShoppingListItems.Add(resultItem);
            }

            await db.SaveChangesAsync(ct);

            return Results.Ok(new ShoppingListItemResponse(
                Id: resultItem.Id,
                ProductName: resultItem.ProductName,
                Quantity: resultItem.Quantity,
                Unit: resultItem.Unit,
                IsPurchased: resultItem.IsPurchased,
                UpdatedAt: resultItem.UpdatedAt));
        })
        .WithName("AddShoppingListItem")
        .WithSummary("Додати товар до списку покупок із перевіркою дублікатів та сумуванням кількості");

        // 3. DELETE /api/v1/households/{id}/shopping-list/items/{itemId}
        group.MapDelete("/items/{itemId:guid}", async (
            Guid id,
            Guid itemId,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);

            if (!await HouseholdAccessValidator.IsMemberAsync(db, id, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user is not a registered member of household '{id}'.",
                    householdId: id);
            }

            var item = await db.ShoppingListItems
                .FirstOrDefaultAsync(s => s.Id == itemId && s.HouseholdId == id, ct);

            if (item != null)
            {
                db.ShoppingListItems.Remove(item);
                await db.SaveChangesAsync(ct);
            }

            return Results.NoContent();
        })
        .WithName("DeleteShoppingListItem")
        .WithSummary("Видалити товар зі списку покупок");

        // 4. DELETE /api/v1/households/{id}/shopping-list/purchased
        group.MapDelete("/purchased", async (
            Guid id,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);

            if (!await HouseholdAccessValidator.IsMemberAsync(db, id, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user is not a registered member of household '{id}'.",
                    householdId: id);
            }

            var purchasedItems = await db.ShoppingListItems
                .Where(s => s.HouseholdId == id && s.IsPurchased)
                .ToListAsync(ct);

            if (purchasedItems.Count > 0)
            {
                db.ShoppingListItems.RemoveRange(purchasedItems);
                await db.SaveChangesAsync(ct);
            }

            return Results.NoContent();
        })
        .WithName("ClearPurchasedShoppingListItems")
        .WithSummary("Очистити всі придбані товари зі списку покупок");

        // 5. POST /api/v1/households/{id}/shopping-list/transfer-to-inventory
        group.MapPost("/transfer-to-inventory", async (
            Guid id,
            TransferShoppingListToInventoryRequest? request,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);

            if (!await HouseholdAccessValidator.IsMemberAsync(db, id, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user is not a registered member of household '{id}'.",
                    householdId: id);
            }

            var strategy = db.Database.CreateExecutionStrategy();
            return await strategy.ExecuteAsync(async () =>
            {
                var isRelational = db.Database.IsRelational();
                await using var tx = isRelational ? await db.Database.BeginTransactionAsync(ct) : null;

                try
                {
                    List<ShoppingListItem> itemsToTransfer;
                    if (request?.Items != null && request.Items.Count > 0)
                    {
                        var requestedIds = request.Items.Select(i => i.ItemId).ToList();
                        itemsToTransfer = await db.ShoppingListItems
                            .Include(s => s.Product)
                            .Where(s => s.HouseholdId == id && requestedIds.Contains(s.Id))
                            .ToListAsync(ct);
                    }
                    else
                    {
                        itemsToTransfer = await db.ShoppingListItems
                            .Include(s => s.Product)
                            .Where(s => s.HouseholdId == id && s.IsPurchased)
                            .ToListAsync(ct);
                    }

                    if (itemsToTransfer.Count == 0)
                    {
                        return Results.Ok(new TransferShoppingListResponse(
                            0,
                            new List<TransferredInventoryItemSummary>(),
                            "No items found for inventory transfer."
                        ));
                    }

                    var overridesMap = request?.Items?.ToDictionary(i => i.ItemId) 
                        ?? new Dictionary<Guid, TransferShoppingListItemRequest>();
                    var validLocations = new[] { "Fridge", "Freezer", "Pantry" };
                    var transferredSummaries = new List<TransferredInventoryItemSummary>();

                    foreach (var sItem in itemsToTransfer)
                    {
                        overridesMap.TryGetValue(sItem.Id, out var itemOverride);

                        var smart = ProductSmartClassifier.GetDefaults(sItem.ProductName);

                        var location = itemOverride?.Location;
                        if (string.IsNullOrWhiteSpace(location) || !validLocations.Contains(location, StringComparer.OrdinalIgnoreCase))
                        {
                            location = smart.Location;
                        }

                        DateTime expiresAt;
                        if (itemOverride?.ExpiresAt.HasValue == true && itemOverride.ExpiresAt.Value > DateTime.MinValue)
                        {
                            expiresAt = itemOverride.ExpiresAt.Value.ToUniversalTime();
                        }
                        else
                        {
                            expiresAt = DateTime.SpecifyKind(DateTime.UtcNow.Date.AddDays(smart.ShelfLifeDays), DateTimeKind.Utc);
                        }

                        var quantity = itemOverride?.Quantity ?? sItem.Quantity;
                        if (quantity <= 0) quantity = sItem.Quantity > 0 ? sItem.Quantity : 1;

                        var unit = !string.IsNullOrWhiteSpace(itemOverride?.Unit) ? itemOverride.Unit : sItem.Unit;
                        if (string.IsNullOrWhiteSpace(unit)) unit = "pcs";

                        // Ensure product exists
                        Product? product = sItem.Product;
                        if (product == null && sItem.ProductId.HasValue)
                        {
                            product = await db.Products.FindAsync(new object[] { sItem.ProductId.Value }, ct);
                        }
                        if (product == null)
                        {
                            product = await db.Products.FirstOrDefaultAsync(
                                p => p.Name.ToLower() == sItem.ProductName.ToLower(), ct);
                        }
                        if (product == null)
                        {
                            product = new Product
                            {
                                Id = Guid.NewGuid(),
                                Name = sItem.ProductName.Trim(),
                                CaloriesPer100g = 100m,
                                ProteinPer100g = 5m,
                                FatPer100g = 3m,
                                CarbsPer100g = 15m,
                                CreatedAt = DateTime.UtcNow,
                                UpdatedAt = DateTime.UtcNow
                            };
                            db.Products.Add(product);
                            await db.SaveChangesAsync(ct);
                        }

                        var inventoryItem = new InventoryItem
                        {
                            Id = Guid.NewGuid(),
                            HouseholdId = id,
                            ProductId = product.Id,
                            Product = product,
                            Location = location,
                            Quantity = quantity,
                            Unit = unit,
                            ExpiresAt = expiresAt,
                            OpenedAt = null,
                            CreatedAt = DateTime.UtcNow,
                            UpdatedAt = DateTime.UtcNow
                        };

                        db.InventoryItems.Add(inventoryItem);
                        db.ShoppingListItems.Remove(sItem);

                        transferredSummaries.Add(new TransferredInventoryItemSummary(
                            inventoryItem.Id,
                            product.Id,
                            product.Name,
                            inventoryItem.Location,
                            inventoryItem.Quantity,
                            inventoryItem.Unit,
                            inventoryItem.ExpiresAt
                        ));
                    }

                    await db.SaveChangesAsync(ct);

                    if (tx != null)
                    {
                        await tx.CommitAsync(ct);
                    }

                    return Results.Ok(new TransferShoppingListResponse(
                        transferredSummaries.Count,
                        transferredSummaries,
                        $"Successfully transferred {transferredSummaries.Count} item(s) to inventory."
                    ));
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
        .WithName("TransferShoppingListToInventory")
        .WithSummary("Атомарно перенести куплені товари зі списку покупок в інвентар домогосподарства");

        // 6. GET /api/v1/households/{id}/shopping-list/smart
        group.MapGet("/smart", async (
            Guid id,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);

            if (!await HouseholdAccessValidator.IsMemberAsync(db, id, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user is not a registered member of household '{id}'.",
                    householdId: id);
            }

            var (plannedRecipesCount, plannedNeeds) = await BuildPlannedNeedsAsync(db, id, ct);

            var manualShoppingItems = await db.ShoppingListItems
                .Where(s => s.HouseholdId == id && !s.IsPurchased)
                .OrderBy(s => s.ProductName)
                .ToListAsync(ct);

            var combined = new Dictionary<(string Name, string Unit), SmartItemAccumulator>();

            foreach (var need in plannedNeeds)
            {
                var key = (NormalizeKeyPart(need.ProductName), NormalizeKeyPart(need.Unit));
                combined[key] = new SmartItemAccumulator
                {
                    ProductId = need.ProductId,
                    ProductName = need.ProductName,
                    Unit = need.Unit,
                    PlannedRequiredQuantity = need.PlannedRequiredQuantity,
                    InStockQuantity = need.InStockQuantity,
                    MissingFromPlannedQuantity = need.MissingFromPlannedQuantity,
                    ManualQuantity = 0m,
                    RecipeTitles = need.RecipeTitles
                };
            }

            foreach (var manual in manualShoppingItems)
            {
                var key = (NormalizeKeyPart(manual.ProductName), NormalizeKeyPart(manual.Unit));
                if (combined.TryGetValue(key, out var existing))
                {
                    existing.ProductId ??= manual.ProductId;
                    existing.ManualQuantity += manual.Quantity;
                }
                else
                {
                    combined[key] = new SmartItemAccumulator
                    {
                        ProductId = manual.ProductId,
                        ProductName = manual.ProductName.Trim(),
                        Unit = string.IsNullOrWhiteSpace(manual.Unit) ? "g" : manual.Unit.Trim(),
                        PlannedRequiredQuantity = 0m,
                        InStockQuantity = 0m,
                        MissingFromPlannedQuantity = 0m,
                        ManualQuantity = manual.Quantity,
                        RecipeTitles = new List<string>()
                    };
                }
            }

            var smartItems = combined.Values
                .Select(acc =>
                {
                    var totalToBuy = acc.MissingFromPlannedQuantity + acc.ManualQuantity;
                    var source = (acc.MissingFromPlannedQuantity > 0m, acc.ManualQuantity > 0m) switch
                    {
                        (true, true) => "Combined",
                        (true, false) => "Planned",
                        _ => "Manual"
                    };

                    return new SmartShoppingItemDto(
                        ProductId: acc.ProductId,
                        ProductName: acc.ProductName,
                        Unit: acc.Unit,
                        PlannedRequiredQuantity: acc.PlannedRequiredQuantity,
                        InStockQuantity: acc.InStockQuantity,
                        MissingFromPlannedQuantity: acc.MissingFromPlannedQuantity,
                        ManualQuantity: acc.ManualQuantity,
                        TotalToBuyQuantity: totalToBuy,
                        Source: source,
                        RecipeTitles: acc.RecipeTitles
                    );
                })
                .Where(i => i.TotalToBuyQuantity > 0m)
                .OrderBy(i => i.ProductName, StringComparer.OrdinalIgnoreCase)
                .ToList();

            var manualResponses = ToResponseItems(manualShoppingItems);

            return Results.Ok(new SmartShoppingListResponse(
                HouseholdId: id,
                PlannedRecipesCount: plannedRecipesCount,
                Items: smartItems,
                ManualItems: manualResponses
            ));
        })
        .WithName("GetSmartShoppingList")
        .WithSummary("Отримати розумний агрегований список покупок із урахуванням запланованих рецептів та інвентарю");

        // 7. POST /api/v1/households/{id}/shopping-list/sync-from-planned
        group.MapPost("/sync-from-planned", async (
            Guid id,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);

            if (!await HouseholdAccessValidator.IsMemberAsync(db, id, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user is not a registered member of household '{id}'.",
                    householdId: id);
            }

            await SyncFromPlannedInternalAsync(db, id, userId, ct);

            var allItems = await db.ShoppingListItems
                .Where(s => s.HouseholdId == id)
                .OrderBy(s => s.IsPurchased)
                .ThenBy(s => s.ProductName)
                .ToListAsync(ct);

            return Results.Ok(new ShoppingListSyncResponse(
                HouseholdId: id,
                ServerTimestamp: DateTime.UtcNow,
                Items: ToResponseItems(allItems)
            ));
        })
        .WithName("SyncShoppingListFromPlannedRecipes")
        .WithSummary("Синхронізувати нестачу інгредієнтів із запланованих рецептів у список покупок");

        // Map Households endpoint
        endpoints.MapHouseholdEndpoints();

        return endpoints;
    }

    internal static async Task SyncFromPlannedInternalAsync(
        EdiensDbContext db,
        Guid householdId,
        Guid userId,
        CancellationToken ct)
    {
        var (_, plannedNeeds) = await BuildPlannedNeedsAsync(db, householdId, ct);

        var householdItems = await db.ShoppingListItems
            .Where(s => s.HouseholdId == householdId)
            .ToListAsync(ct);

        ConsolidateDuplicateShoppingItems(db, householdItems);

        var now = DateTime.UtcNow;
        var matchedItemIds = new HashSet<Guid>();

        foreach (var need in plannedNeeds.Where(n => n.MissingFromPlannedQuantity > 0m))
        {
            var existingMatch = FindMatchingShoppingItem(
                householdItems,
                need.ProductName,
                need.Unit,
                isPurchased: false,
                need.MissingFromPlannedQuantity,
                out var convertedMissingQty);

            if (existingMatch != null)
            {
                if (existingMatch.PlannedQuantity <= 0m)
                {
                    existingMatch.Quantity = Math.Max(existingMatch.Quantity, convertedMissingQty);
                }
                else
                {
                    var manualQty = Math.Max(0m, existingMatch.Quantity - existingMatch.PlannedQuantity);
                    existingMatch.Quantity = manualQty + convertedMissingQty;
                }
                existingMatch.PlannedQuantity = convertedMissingQty;
                existingMatch.ProductId ??= need.ProductId;
                existingMatch.UpdatedAt = now;
                existingMatch.Version += 1;
                matchedItemIds.Add(existingMatch.Id);
            }
            else
            {
                var newItem = new ShoppingListItem
                {
                    Id = Guid.NewGuid(),
                    HouseholdId = householdId,
                    ProductId = need.ProductId,
                    ProductName = need.ProductName.Trim(),
                    Quantity = need.MissingFromPlannedQuantity,
                    PlannedQuantity = need.MissingFromPlannedQuantity,
                    Unit = need.Unit,
                    IsPurchased = false,
                    AddedByUserId = userId,
                    Version = 1,
                    CreatedAt = now,
                    UpdatedAt = now
                };
                db.ShoppingListItems.Add(newItem);
                householdItems.Add(newItem);
                matchedItemIds.Add(newItem.Id);
            }
        }

        // Зменшуємо або видаляємо позиції, які були додані/збільшені через заплановані рецепти,
        // але більше не потрібні (після видалення рецепта, зменшення порцій або поповнення запасів).
        foreach (var item in householdItems
            .Where(i => !i.IsPurchased && i.PlannedQuantity > 0m && !matchedItemIds.Contains(i.Id))
            .ToList())
        {
            var manualQty = Math.Max(0m, item.Quantity - item.PlannedQuantity);
            if (manualQty <= 0m)
            {
                db.ShoppingListItems.Remove(item);
                householdItems.Remove(item);
            }
            else
            {
                item.Quantity = manualQty;
                item.PlannedQuantity = 0m;
                item.UpdatedAt = now;
                item.Version += 1;
            }
        }

        await db.SaveChangesAsync(ct);
    }

    private static ShoppingListItem? FindMatchingShoppingItem(
        IEnumerable<ShoppingListItem> items,
        string productName,
        string unit,
        bool isPurchased,
        decimal incomingQuantity,
        out decimal convertedQuantity,
        Guid? excludeId = null)
    {
        var normalizedName = NormalizeKeyPart(productName);

        foreach (var item in items)
        {
            if (excludeId.HasValue && item.Id == excludeId.Value)
                continue;
            if (item.IsPurchased != isPurchased)
                continue;
            if (NormalizeKeyPart(item.ProductName) != normalizedName)
                continue;
            if (TryConvertQuantity(incomingQuantity, unit, item.Unit, out convertedQuantity))
                return item;
        }

        convertedQuantity = incomingQuantity;
        return null;
    }

    private static bool ConsolidateDuplicateShoppingItems(
        EdiensDbContext db,
        List<ShoppingListItem> items)
    {
        var changed = false;
        var canonicalItems = new List<ShoppingListItem>();

        foreach (var item in items.OrderByDescending(i => i.UpdatedAt).ToList())
        {
            var match = FindMatchingShoppingItem(
                canonicalItems,
                item.ProductName,
                item.Unit,
                item.IsPurchased,
                item.Quantity,
                out var convertedQty);

            if (match != null)
            {
                match.Quantity += convertedQty;
                if (TryConvertQuantity(item.PlannedQuantity, item.Unit, match.Unit, out var convertedPlannedQty))
                {
                    match.PlannedQuantity += convertedPlannedQty;
                }
                match.ProductId ??= item.ProductId;
                match.Version += 1;
                db.ShoppingListItems.Remove(item);
                items.Remove(item);
                changed = true;
            }
            else
            {
                canonicalItems.Add(item);
            }
        }

        return changed;
    }

    private static string NormalizeKeyPart(string? value) =>
        (value ?? string.Empty).Trim().ToLowerInvariant();

    private static (string Unit, decimal Quantity) NormalizeToBaseUnit(string unit, decimal quantity)
    {
        var normalized = NormalizeKeyPart(unit);
        return normalized switch
        {
            "kg" => ("g", quantity * 1000m),
            "l" => ("ml", quantity * 1000m),
            _ => (unit, quantity)
        };
    }

    internal static bool TryConvertQuantity(decimal quantity, string? fromUnit, string? toUnit, out decimal converted)
    {
        var from = NormalizeKeyPart(fromUnit);
        var to = NormalizeKeyPart(toUnit);

        if (from == to)
        {
            converted = quantity;
            return true;
        }

        if (from == "kg" && to == "g")
        {
            converted = quantity * 1000m;
            return true;
        }
        if (from == "g" && to == "kg")
        {
            converted = quantity / 1000m;
            return true;
        }
        if (from == "l" && to == "ml")
        {
            converted = quantity * 1000m;
            return true;
        }
        if (from == "ml" && to == "l")
        {
            converted = quantity / 1000m;
            return true;
        }

        converted = 0m;
        return false;
    }

    private static List<ShoppingListItemResponse> ToResponseItems(IEnumerable<ShoppingListItem> items) =>
        items.Select(s => new ShoppingListItemResponse(
            Id: s.Id,
            ProductName: s.ProductName,
            Quantity: s.Quantity,
            Unit: s.Unit,
            IsPurchased: s.IsPurchased,
            UpdatedAt: s.UpdatedAt
        )).ToList();

    private static async Task<(int PlannedRecipesCount, List<PlannedNeedResult> Needs)> BuildPlannedNeedsAsync(
        EdiensDbContext db,
        Guid householdId,
        CancellationToken ct)
    {
        var plannedRecipes = await db.PlannedRecipes
            .Include(p => p.Recipe)
                .ThenInclude(r => r.Ingredients)
                    .ThenInclude(i => i.Product)
            .Where(p => p.HouseholdId == householdId)
            .ToListAsync(ct);

        var inventoryItems = await db.InventoryItems
            .Include(i => i.Product)
            .Where(i => i.HouseholdId == householdId && i.Quantity > 0)
            .ToListAsync(ct);

        var aggregated = new Dictionary<(string Name, string Unit), PlannedNeedAccumulator>();

        foreach (var planned in plannedRecipes)
        {
            if (planned.Recipe?.Ingredients == null)
                continue;

            var servings = planned.Servings > 0 ? planned.Servings : 1;
            var recipeTitle = planned.Recipe.Title?.Trim() ?? string.Empty;

            foreach (var ing in planned.Recipe.Ingredients)
            {
                var productName = ing.Product?.Name?.Trim() ?? string.Empty;
                if (string.IsNullOrWhiteSpace(productName) || ing.Quantity <= 0m)
                    continue;

                var rawUnit = string.IsNullOrWhiteSpace(ing.Unit) ? "g" : ing.Unit.Trim();
                var rawRequired = ing.Quantity * servings;
                var (unit, required) = NormalizeToBaseUnit(rawUnit, rawRequired);
                var key = (NormalizeKeyPart(productName), NormalizeKeyPart(unit));

                if (!aggregated.TryGetValue(key, out var acc))
                {
                    acc = new PlannedNeedAccumulator
                    {
                        ProductId = ing.ProductId,
                        ProductName = productName,
                        Unit = unit,
                        PlannedRequiredQuantity = required
                    };
                    aggregated[key] = acc;
                }
                else
                {
                    acc.ProductId ??= ing.ProductId;
                    acc.PlannedRequiredQuantity += required;
                }

                if (!string.IsNullOrWhiteSpace(recipeTitle) &&
                    !acc.RecipeTitles.Contains(recipeTitle, StringComparer.OrdinalIgnoreCase))
                {
                    acc.RecipeTitles.Add(recipeTitle);
                }
            }
        }

        var results = new List<PlannedNeedResult>(aggregated.Count);
        foreach (var (key, acc) in aggregated)
        {
            var inStock = 0m;
            foreach (var inv in inventoryItems)
            {
                var matchesProduct =
                    (acc.ProductId.HasValue && inv.ProductId == acc.ProductId.Value) ||
                    NormalizeKeyPart(inv.Product?.Name) == key.Name;

                if (!matchesProduct)
                    continue;

                if (TryConvertQuantity(inv.Quantity, inv.Unit, acc.Unit, out var convertedQty))
                {
                    inStock += convertedQty;
                }
            }

            var missing = Math.Max(0m, acc.PlannedRequiredQuantity - inStock);

            results.Add(new PlannedNeedResult(
                ProductId: acc.ProductId,
                ProductName: acc.ProductName,
                Unit: acc.Unit,
                PlannedRequiredQuantity: acc.PlannedRequiredQuantity,
                InStockQuantity: inStock,
                MissingFromPlannedQuantity: missing,
                RecipeTitles: acc.RecipeTitles
            ));
        }

        return (plannedRecipes.Count, results);
    }

    private sealed class PlannedNeedAccumulator
    {
        public Guid? ProductId { get; set; }
        public string ProductName { get; set; } = string.Empty;
        public string Unit { get; set; } = "g";
        public decimal PlannedRequiredQuantity { get; set; }
        public List<string> RecipeTitles { get; } = new();
    }

    private sealed record PlannedNeedResult(
        Guid? ProductId,
        string ProductName,
        string Unit,
        decimal PlannedRequiredQuantity,
        decimal InStockQuantity,
        decimal MissingFromPlannedQuantity,
        List<string> RecipeTitles
    );

    private sealed class SmartItemAccumulator
    {
        public Guid? ProductId { get; set; }
        public string ProductName { get; set; } = string.Empty;
        public string Unit { get; set; } = "g";
        public decimal PlannedRequiredQuantity { get; set; }
        public decimal InStockQuantity { get; set; }
        public decimal MissingFromPlannedQuantity { get; set; }
        public decimal ManualQuantity { get; set; }
        public List<string> RecipeTitles { get; set; } = new();
    }
}
