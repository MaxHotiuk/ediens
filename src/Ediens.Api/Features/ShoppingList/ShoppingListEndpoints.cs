using Ediens.Api.Common.Domain;
using Ediens.Api.Common.Errors;
using Ediens.Api.Data;
using Ediens.Api.Entities;
using Ediens.Api.Features.Common;
using Ediens.Api.Features.Recipes;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;

namespace Ediens.Api.Features.ShoppingList;

public static class ShoppingListEndpoints
{
    private const decimal MaxQuantity = 100000m;
    private const int MaxProductNameLength = 255;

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

            if (!await HouseholdAccessValidator.CanMutateAsync(db, id, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user does not have permission to modify shopping list for household '{id}'.",
                    householdId: id,
                    requiredRole: HouseholdAccessValidator.RoleMember);
            }

            if (request.ClientChanges != null && request.ClientChanges.Count > 0)
            {
                var syncErrors = ValidateSyncChanges(request.ClientChanges);
                if (syncErrors.Count > 0)
                {
                    return EdiensResults.ValidationProblem(context.Request.Path, errors: syncErrors);
                }
            }

            var householdItems = await db.ShoppingListItems
                .Include(s => s.AddedByUser)
                .Where(s => s.HouseholdId == id)
                .ToListAsync(ct);

            var hasConsolidated = ConsolidateDuplicateShoppingItems(db, householdItems);

            if (request.ClientChanges != null)
            {
                foreach (var change in request.ClientChanges)
                {
                    var trimmedName = change.ProductName.Trim();
                    var normalizedUnit = change.Unit.Trim().ToLowerInvariant();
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
                                if (TryConvertQuantity(existing.PlannedQuantity, existing.Unit, collision.Unit, out var convertedPlannedQty))
                                {
                                    collision.PlannedQuantity += convertedPlannedQty;
                                }
                                collision.ProductId ??= existing.ProductId;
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
                                if (!change.IsPurchased)
                                {
                                    existing.IsImportedToInventory = false;
                                }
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
                .Include(s => s.AddedByUser)
                .Where(s => s.HouseholdId == id)
                .OrderBy(s => s.IsPurchased)
                .ThenBy(s => s.ProductName)
                .ToListAsync(ct);

            var response = new ShoppingListSyncResponse(
                HouseholdId: id,
                ServerTimestamp: DateTime.UtcNow,
                Items: ToResponseItems(allItems)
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
                    householdId: id,
                    requiredRole: HouseholdAccessValidator.RoleMember);
            }

            var allItems = await db.ShoppingListItems
                .Include(s => s.AddedByUser)
                .Where(s => s.HouseholdId == id)
                .OrderBy(s => s.IsPurchased)
                .ThenBy(s => s.ProductName)
                .ToListAsync(ct);

            var response = new ShoppingListSyncResponse(
                HouseholdId: id,
                ServerTimestamp: DateTime.UtcNow,
                Items: ToResponseItems(allItems)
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

            if (!await HouseholdAccessValidator.CanMutateAsync(db, id, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user does not have permission to modify shopping list for household '{id}'.",
                    householdId: id,
                    requiredRole: HouseholdAccessValidator.RoleMember);
            }

            var errors = ValidateAddItemRequest(request, out var trimmedName, out var normalizedUnit);
            if (errors.Count > 0)
            {
                return EdiensResults.ValidationProblem(context.Request.Path, errors: errors);
            }

            var householdItems = await db.ShoppingListItems
                .Include(s => s.AddedByUser)
                .Where(s => s.HouseholdId == id)
                .ToListAsync(ct);

            ConsolidateDuplicateShoppingItems(db, householdItems);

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

            if (resultItem.AddedByUser == null && resultItem.AddedByUserId.HasValue)
            {
                resultItem.AddedByUser = await db.Users
                    .AsNoTracking()
                    .FirstOrDefaultAsync(u => u.Id == resultItem.AddedByUserId.Value, ct);
            }

            return Results.Ok(ToResponseItem(resultItem));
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

            if (!await HouseholdAccessValidator.CanMutateAsync(db, id, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user does not have permission to modify shopping list for household '{id}'.",
                    householdId: id,
                    requiredRole: HouseholdAccessValidator.RoleMember);
            }

            var item = await db.ShoppingListItems
                .FirstOrDefaultAsync(s => s.Id == itemId && s.HouseholdId == id, ct);

            if (item == null)
            {
                return EdiensResults.NotFound(
                    context.Request.Path,
                    $"Shopping list item '{itemId}' could not be found in household '{id}'.",
                    resourceType: "ShoppingListItem",
                    resourceId: itemId.ToString());
            }

            db.ShoppingListItems.Remove(item);
            await db.SaveChangesAsync(ct);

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

            if (!await HouseholdAccessValidator.CanMutateAsync(db, id, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user does not have permission to modify shopping list for household '{id}'.",
                    householdId: id,
                    requiredRole: HouseholdAccessValidator.RoleMember);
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

            if (!await HouseholdAccessValidator.CanMutateAsync(db, id, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user does not have permission to transfer shopping list items for household '{id}'.",
                    householdId: id,
                    requiredRole: HouseholdAccessValidator.RoleMember);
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
                            .Where(s => s.HouseholdId == id && s.IsPurchased && !s.IsImportedToInventory)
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

                    var preparedTransfers = new List<(ShoppingListItem Item, string Location, decimal BaseQuantity, string BaseUnit, DateTime ExpiresAt)>();
                    var validationErrors = new Dictionary<string, string[]>();

                    for (var idx = 0; idx < itemsToTransfer.Count; idx++)
                    {
                        var sItem = itemsToTransfer[idx];
                        overridesMap.TryGetValue(sItem.Id, out var itemOverride);
                        var smart = ProductSmartClassifier.GetDefaults(sItem.ProductName);

                        string resolvedLocation;
                        if (!string.IsNullOrWhiteSpace(itemOverride?.Location))
                        {
                            if (!UnitHelper.TryNormalizeLocation(itemOverride.Location, out resolvedLocation))
                            {
                                validationErrors[$"items[{idx}].location"] = new[]
                                {
                                    $"Location '{itemOverride.Location}' is invalid. Permitted: Fridge, Freezer, Pantry."
                                };
                                continue;
                            }
                        }
                        else
                        {
                            resolvedLocation = smart.Location;
                        }

                        var rawQuantity = itemOverride?.Quantity ?? sItem.Quantity;
                        if (rawQuantity <= 0 || rawQuantity > MaxQuantity)
                        {
                            validationErrors[$"items[{idx}].quantity"] = new[]
                            {
                                $"Quantity must be greater than 0 and at most {MaxQuantity}."
                            };
                            continue;
                        }

                        var rawUnit = !string.IsNullOrWhiteSpace(itemOverride?.Unit)
                            ? itemOverride.Unit.Trim()
                            : sItem.Unit;

                        if (!UnitHelper.TryNormalizeToBaseUnit(rawUnit, rawQuantity, out var baseUnit, out var baseQuantity))
                        {
                            validationErrors[$"items[{idx}].unit"] = new[]
                            {
                                $"Unit '{rawUnit}' is invalid or unsupported for inventory transfer. Supported: g, kg, ml, l, pcs."
                            };
                            continue;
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

                        preparedTransfers.Add((sItem, resolvedLocation, baseQuantity, baseUnit, expiresAt));
                    }

                    if (validationErrors.Count > 0)
                    {
                        return EdiensResults.ValidationProblem(context.Request.Path, errors: validationErrors);
                    }

                    var transferredSummaries = new List<TransferredInventoryItemSummary>();

                    foreach (var transfer in preparedTransfers)
                    {
                        var sItem = transfer.Item;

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

                        var now = DateTime.UtcNow;
                        var inventoryItem = new InventoryItem
                        {
                            Id = Guid.NewGuid(),
                            HouseholdId = id,
                            ProductId = product.Id,
                            Product = product,
                            Location = transfer.Location,
                            Quantity = transfer.BaseQuantity,
                            Unit = transfer.BaseUnit,
                            ExpiresAt = transfer.ExpiresAt,
                            OpenedAt = null,
                            CreatedAt = now,
                            UpdatedAt = now
                        };

                        if (!isRelational)
                        {
                            inventoryItem.Version = 1;
                        }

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
                    await SyncFromPlannedInternalAsync(db, id, userId, ct);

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
                    householdId: id,
                    requiredRole: HouseholdAccessValidator.RoleMember);
            }

            var (plannedRecipesCount, plannedNeeds) = await BuildPlannedNeedsAsync(db, id, ct);

            var manualShoppingItems = await db.ShoppingListItems
                .Include(s => s.AddedByUser)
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
                var rawUnit = string.IsNullOrWhiteSpace(manual.Unit) ? "pcs" : manual.Unit.Trim();
                if (!UnitHelper.TryNormalizeToBaseUnit(rawUnit, manual.Quantity, out var normalizedUnit, out var normalizedQuantity))
                {
                    normalizedUnit = rawUnit.ToLowerInvariant();
                    normalizedQuantity = manual.Quantity;
                }

                var key = (NormalizeKeyPart(manual.ProductName), NormalizeKeyPart(normalizedUnit));
                if (combined.TryGetValue(key, out var existing))
                {
                    existing.ProductId ??= manual.ProductId;
                    existing.ManualQuantity += normalizedQuantity;
                }
                else
                {
                    combined[key] = new SmartItemAccumulator
                    {
                        ProductId = manual.ProductId,
                        ProductName = manual.ProductName.Trim(),
                        Unit = normalizedUnit,
                        PlannedRequiredQuantity = 0m,
                        InStockQuantity = 0m,
                        MissingFromPlannedQuantity = 0m,
                        ManualQuantity = normalizedQuantity,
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

            if (!await HouseholdAccessValidator.CanMutateAsync(db, id, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user does not have permission to sync shopping list for household '{id}'.",
                    householdId: id,
                    requiredRole: HouseholdAccessValidator.RoleMember);
            }

            await SyncFromPlannedInternalAsync(db, id, userId, ct);

            var allItems = await db.ShoppingListItems
                .Include(s => s.AddedByUser)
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

        return endpoints;
    }

    private static Dictionary<string, string[]> ValidateAddItemRequest(
        AddShoppingListItemRequest request,
        out string trimmedName,
        out string normalizedUnit)
    {
        var errors = new Dictionary<string, string[]>();
        trimmedName = (request.ProductName ?? string.Empty).Trim();
        var rawUnit = (request.Unit ?? string.Empty).Trim();

        if (string.IsNullOrWhiteSpace(trimmedName))
        {
            errors["productName"] = new[] { "Product name is required." };
        }
        else if (trimmedName.Length > MaxProductNameLength)
        {
            errors["productName"] = new[] { $"Product name cannot exceed {MaxProductNameLength} characters." };
        }

        if (request.Quantity <= 0 || request.Quantity > MaxQuantity)
        {
            errors["quantity"] = new[] { $"Quantity must be greater than zero and at most {MaxQuantity}." };
        }

        if (!IsSupportedShoppingUnit(rawUnit))
        {
            errors["unit"] = new[] { $"Unit '{request.Unit}' is invalid. Supported: {string.Join(", ", UnitHelper.SupportedShoppingUnits)}." };
            normalizedUnit = string.Empty;
        }
        else
        {
            normalizedUnit = rawUnit.ToLowerInvariant();
        }

        return errors;
    }

    private static Dictionary<string, string[]> ValidateSyncChanges(List<ShoppingListClientChange> changes)
    {
        var errors = new Dictionary<string, string[]>();

        for (var i = 0; i < changes.Count; i++)
        {
            var change = changes[i];
            var trimmedName = (change.ProductName ?? string.Empty).Trim();

            if (string.IsNullOrWhiteSpace(trimmedName))
            {
                errors[$"clientChanges[{i}].productName"] = new[] { "Product name is required." };
            }
            else if (trimmedName.Length > MaxProductNameLength)
            {
                errors[$"clientChanges[{i}].productName"] = new[] { $"Product name cannot exceed {MaxProductNameLength} characters." };
            }

            if (change.Quantity <= 0 || change.Quantity > MaxQuantity)
            {
                errors[$"clientChanges[{i}].quantity"] = new[] { $"Quantity must be greater than zero and at most {MaxQuantity}." };
            }

            var rawUnit = (change.Unit ?? string.Empty).Trim();
            if (!IsSupportedShoppingUnit(rawUnit))
            {
                errors[$"clientChanges[{i}].unit"] = new[] { $"Unit '{change.Unit}' is invalid. Supported: {string.Join(", ", UnitHelper.SupportedShoppingUnits)}." };
            }
        }

        return errors;
    }

    private static bool IsSupportedShoppingUnit(string unit) =>
        UnitHelper.SupportedShoppingUnits.Contains(unit, StringComparer.OrdinalIgnoreCase);

    internal static Task SyncFromPlannedInternalAsync(
        EdiensDbContext db,
        Guid householdId,
        CancellationToken ct) =>
        SyncFromPlannedInternalAsync(db, householdId, userId: null, ct);

    internal static Task SyncFromPlannedInternalAsync(
        EdiensDbContext db,
        Guid householdId,
        Guid userId,
        CancellationToken ct) =>
        SyncFromPlannedInternalAsync(db, householdId, (Guid?)userId, ct);

    private static async Task SyncFromPlannedInternalAsync(
        EdiensDbContext db,
        Guid householdId,
        Guid? userId,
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

    internal static bool TryConvertQuantity(decimal quantity, string? fromUnit, string? toUnit, out decimal converted) =>
        UnitHelper.TryConvertQuantity(quantity, fromUnit, toUnit, out converted);

    private static ShoppingListItemResponse ToResponseItem(ShoppingListItem s) =>
        new(
            Id: s.Id,
            HouseholdId: s.HouseholdId,
            ProductName: s.ProductName,
            Quantity: s.Quantity,
            Unit: s.Unit,
            IsPurchased: s.IsPurchased,
            AddedByUserId: s.AddedByUserId,
            AddedByName: s.AddedByUser?.DisplayName ?? s.AddedByUser?.Email,
            UpdatedAt: s.UpdatedAt,
            IsImportedToInventory: s.IsImportedToInventory
        );

    private static List<ShoppingListItemResponse> ToResponseItems(IEnumerable<ShoppingListItem> items) =>
        items.Select(ToResponseItem).ToList();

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

        var now = DateTime.UtcNow;
        var inventoryItems = await db.InventoryItems
            .Include(i => i.Product)
            .Where(i => i.HouseholdId == householdId && i.Quantity > 0 && i.ExpiresAt >= now)
            .ToListAsync(ct);

        var aggregated = new Dictionary<(string Name, string Unit), PlannedNeedAccumulator>();
        var tracker = new RecipeEndpoints.InventoryReservationTracker(inventoryItems, now);

        var chronologicalPlanned = plannedRecipes
            .OrderBy(p => p.PlannedDate ?? DateTime.MaxValue)
            .ThenBy(p => p.CreatedAt);

        foreach (var planned in chronologicalPlanned)
        {
            if (planned.Recipe?.Ingredients == null)
                continue;

            var recipeTitle = planned.Recipe.Title?.Trim() ?? string.Empty;
            var resolved = RecipeEndpoints.ResolvePlannedIngredients(planned, tracker);

            foreach (var item in resolved)
            {
                var (_, _, _, availabilityStatus) = tracker.CheckAndReserve(
                    item.ProductId,
                    item.ProductName,
                    item.Unit,
                    item.RequiredQuantity,
                    reserve: true,
                    isUnmeasured: item.IsUnmeasured);

                var productName = item.ProductName.Trim();
                if (string.IsNullOrWhiteSpace(productName))
                    continue;

                string unit;
                decimal required;
                if (item.IsUnmeasured)
                {
                    if (availabilityStatus != "Missing")
                        continue;

                    unit = "pcs";
                    required = 1m;
                }
                else
                {
                    if (item.RequiredQuantity <= 0m)
                        continue;

                    var rawUnit = string.IsNullOrWhiteSpace(item.Unit) ? "g" : item.Unit.Trim();
                    var rawRequired = item.RequiredQuantity;
                    if (!UnitHelper.TryNormalizeToBaseUnit(rawUnit, rawRequired, out unit, out required))
                    {
                        unit = rawUnit.ToLowerInvariant();
                        required = rawRequired;
                    }
                }

                var key = (NormalizeKeyPart(productName), NormalizeKeyPart(unit));

                if (!aggregated.TryGetValue(key, out var acc))
                {
                    acc = new PlannedNeedAccumulator
                    {
                        ProductId = item.ProductId,
                        ProductName = productName,
                        Unit = unit,
                        PlannedRequiredQuantity = required
                    };
                    aggregated[key] = acc;
                }
                else
                {
                    acc.ProductId ??= item.ProductId;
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
