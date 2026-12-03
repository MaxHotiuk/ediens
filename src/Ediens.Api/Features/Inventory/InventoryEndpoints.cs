using System.Text.Json;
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

namespace Ediens.Api.Features.Inventory;

public static class InventoryEndpoints
{
    private const decimal MaxQuantity = 100000m;
    private const int MaxProductNameLength = 255;

    private static readonly HashSet<string> AllowedDeleteReasons = new(StringComparer.OrdinalIgnoreCase)
    {
        "SPOILED",
        "CONSUMED_UNTRACKED",
        "ENTERED_IN_ERROR",
        "MANUAL"
    };

    public static IEndpointRouteBuilder MapInventoryEndpoints(this IEndpointRouteBuilder endpoints)
    {
        var group = endpoints.MapGroup("/api/v1/inventory/items")
            .WithTags("Inventory");

        // 1. POST /api/v1/inventory/items
        group.MapPost("", async (
            CreateInventoryItemRequest request,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);

            var errors = ValidateCreateRequest(request, out var normalizedLocation, out var normalizedUnit);
            if (errors.Count > 0)
            {
                return EdiensResults.ValidationProblem(context.Request.Path, errors: errors);
            }

            if (!await HouseholdAccessValidator.CanMutateAsync(db, request.HouseholdId, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user does not have permission to modify inventory for household '{request.HouseholdId}'.",
                    householdId: request.HouseholdId,
                    requiredRole: HouseholdAccessValidator.RoleMember);
            }

            var cleanName = request.ProductName.Trim();
            var cleanBarcode = string.IsNullOrWhiteSpace(request.Barcode) ? null : request.Barcode.Trim();
            var cleanBrand = string.IsNullOrWhiteSpace(request.Brand) ? null : request.Brand.Trim();
            var hasCustomMacros =
                request.CaloriesPer100g.HasValue ||
                request.ProteinPer100g.HasValue ||
                request.FatPer100g.HasValue ||
                request.CarbsPer100g.HasValue;

            Product? product;
            if (request.ProductId.HasValue)
            {
                product = await db.Products.FindAsync(new object[] { request.ProductId.Value }, ct);
                if (product == null)
                {
                    return EdiensResults.NotFound(
                        context.Request.Path,
                        $"Product '{request.ProductId.Value}' could not be found.",
                        resourceType: "Product",
                        resourceId: request.ProductId.Value.ToString());
                }

                if (hasCustomMacros)
                {
                    if (request.CaloriesPer100g.HasValue) product.CaloriesPer100g = request.CaloriesPer100g.Value;
                    if (request.ProteinPer100g.HasValue) product.ProteinPer100g = request.ProteinPer100g.Value;
                    if (request.FatPer100g.HasValue) product.FatPer100g = request.FatPer100g.Value;
                    if (request.CarbsPer100g.HasValue) product.CarbsPer100g = request.CarbsPer100g.Value;
                    if (cleanBrand != null) product.Brand = cleanBrand;
                    product.UpdatedAt = DateTime.UtcNow;
                }
            }
            else
            {
                product = await db.Products.FirstOrDefaultAsync(
                    p => p.Name.ToLower() == cleanName.ToLower(), ct);

                if (product == null)
                {
                    if (cleanBarcode != null)
                    {
                        var existingBarcode = await db.Products
                            .AsNoTracking()
                            .AnyAsync(p => p.Barcode == cleanBarcode, ct);
                        if (existingBarcode)
                        {
                            cleanBarcode = null;
                        }
                    }

                    product = new Product
                    {
                        Id = Guid.NewGuid(),
                        Name = cleanName,
                        Barcode = cleanBarcode,
                        Brand = cleanBrand,
                        CaloriesPer100g = hasCustomMacros ? (request.CaloriesPer100g ?? 0m) : 100m,
                        ProteinPer100g = hasCustomMacros ? (request.ProteinPer100g ?? 0m) : 5m,
                        FatPer100g = hasCustomMacros ? (request.FatPer100g ?? 0m) : 3m,
                        CarbsPer100g = hasCustomMacros ? (request.CarbsPer100g ?? 0m) : 15m,
                        CreatedAt = DateTime.UtcNow,
                        UpdatedAt = DateTime.UtcNow
                    };
                    db.Products.Add(product);
                }
                else if (hasCustomMacros)
                {
                    if (request.CaloriesPer100g.HasValue) product.CaloriesPer100g = request.CaloriesPer100g.Value;
                    if (request.ProteinPer100g.HasValue) product.ProteinPer100g = request.ProteinPer100g.Value;
                    if (request.FatPer100g.HasValue) product.FatPer100g = request.FatPer100g.Value;
                    if (request.CarbsPer100g.HasValue) product.CarbsPer100g = request.CarbsPer100g.Value;
                    if (cleanBrand != null) product.Brand = cleanBrand;
                    product.UpdatedAt = DateTime.UtcNow;
                }
            }

            var isRelational = db.Database.IsRelational();
            var now = DateTime.UtcNow;

            var item = new InventoryItem
            {
                Id = Guid.NewGuid(),
                HouseholdId = request.HouseholdId,
                ProductId = product.Id,
                Product = product,
                Location = normalizedLocation,
                Quantity = request.Quantity,
                Unit = normalizedUnit,
                ExpiresAt = request.ExpiresAt.ToUniversalTime(),
                OpenedAt = request.OpenedAt?.ToUniversalTime(),
                CreatedAt = now,
                UpdatedAt = now
            };

            if (!isRelational)
            {
                item.Version = 1;
            }

            var strategy = db.Database.CreateExecutionStrategy();
            await strategy.ExecuteAsync(async () =>
            {
                await using var tx = isRelational ? await db.Database.BeginTransactionAsync(ct) : null;
                try
                {
                    db.InventoryItems.Add(item);
                    db.OutboxMessages.Add(new OutboxMessage
                    {
                        Id = Guid.NewGuid(),
                        EventType = "InventoryBatchCreated",
                        Payload = JsonSerializer.Serialize(new
                        {
                            itemId = item.Id,
                            householdId = item.HouseholdId,
                            productId = item.ProductId,
                            productName = product.Name,
                            location = item.Location,
                            quantity = item.Quantity,
                            unit = item.Unit,
                            expiresAt = item.ExpiresAt,
                            createdByUserId = userId,
                            createdAt = now
                        }),
                        Status = "PENDING",
                        CreatedAt = now
                    });

                    await db.SaveChangesAsync(ct);
                    await ShoppingListEndpoints.SyncFromPlannedInternalAsync(db, item.HouseholdId, userId, ct);

                    if (tx != null)
                    {
                        await tx.CommitAsync(ct);
                    }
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

            var response = ToResponse(item);
            context.Response.Headers.ETag = ETagHelper.Format(item.Version);
            context.Response.Headers.Location = $"/api/v1/inventory/items/{item.Id}";

            return Results.Created($"/api/v1/inventory/items/{item.Id}", response);
        })
        .WithName("AddInventoryItem")
        .WithSummary("Додати партію продукту в інвентар домогосподарства");

        // 2. GET /api/v1/inventory/items
        group.MapGet("", async (
            Guid householdId,
            string? location,
            string? status,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);

            if (!await HouseholdAccessValidator.IsMemberAsync(db, householdId, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user is not a registered member of household '{householdId}'.",
                    householdId: householdId,
                    requiredRole: HouseholdAccessValidator.RoleMember);
            }

            var filterErrors = ValidateListFilters(location, status, out var normalizedLocation, out var normalizedStatus);
            if (filterErrors.Count > 0)
            {
                return EdiensResults.ValidationProblem(context.Request.Path, errors: filterErrors);
            }

            var query = db.InventoryItems
                .Include(i => i.Product)
                .Where(i => i.HouseholdId == householdId && i.Quantity > 0);

            if (normalizedLocation != null)
            {
                query = query.Where(i => i.Location == normalizedLocation);
            }

            // Сортування FEFO: найперші за терміном придатності
            var items = await query
                .OrderBy(i => i.ExpiresAt)
                .ThenBy(i => i.CreatedAt)
                .ToListAsync(ct);

            var responses = items.Select(ToResponse).ToList();

            if (normalizedStatus != null)
            {
                responses = responses
                    .Where(r => string.Equals(r.FreshnessStatus, normalizedStatus, StringComparison.OrdinalIgnoreCase))
                    .ToList();
            }

            return Results.Ok(new InventoryItemListResponse(householdId, responses.Count, responses));
        })
        .WithName("GetInventoryItems")
        .WithSummary("Отримати перелік запасів за FEFO");

        // 3. GET /api/v1/inventory/items/{id}
        group.MapGet("/{id:guid}", async (
            Guid id,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);

            var item = await db.InventoryItems
                .Include(i => i.Product)
                .FirstOrDefaultAsync(i => i.Id == id, ct);

            if (item == null)
            {
                return EdiensResults.NotFound(
                    context.Request.Path,
                    $"Inventory batch '{id}' could not be found in active household inventory.",
                    resourceType: "InventoryBatch",
                    resourceId: id.ToString());
            }

            if (!await HouseholdAccessValidator.IsMemberAsync(db, item.HouseholdId, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user is not a registered member of household '{item.HouseholdId}'.",
                    householdId: item.HouseholdId,
                    requiredRole: HouseholdAccessValidator.RoleMember);
            }

            context.Response.Headers.ETag = ETagHelper.Format(item.Version);
            return Results.Ok(ToResponse(item));
        })
        .WithName("GetInventoryItemById")
        .WithSummary("Отримати детальну інформацію про конкретну партію");

        // 4. PATCH /api/v1/inventory/items/{id}
        group.MapPatch("/{id:guid}", async (
            Guid id,
            UpdateInventoryItemRequest request,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);

            var item = await db.InventoryItems
                .Include(i => i.Product)
                .FirstOrDefaultAsync(i => i.Id == id, ct);

            if (item == null)
            {
                return EdiensResults.NotFound(
                    context.Request.Path,
                    $"Inventory batch '{id}' could not be found in active household inventory.",
                    resourceType: "InventoryBatch",
                    resourceId: id.ToString());
            }

            if (!await HouseholdAccessValidator.CanMutateAsync(db, item.HouseholdId, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user does not have permission to modify inventory for household '{item.HouseholdId}'.",
                    householdId: item.HouseholdId,
                    requiredRole: HouseholdAccessValidator.RoleMember);
            }

            // Валідація явних полів перед перевіркою If-Match
            var patchErrors = new Dictionary<string, string[]>();
            if (request.Quantity.HasValue && (request.Quantity.Value < 0 || request.Quantity.Value > MaxQuantity))
            {
                patchErrors["quantity"] = new[] { $"Quantity must be between 0 and {MaxQuantity}." };
            }

            string? normalizedLocation = null;
            if (!string.IsNullOrWhiteSpace(request.Location) &&
                !UnitHelper.TryNormalizeLocation(request.Location, out normalizedLocation))
            {
                patchErrors["location"] = new[] { $"Location '{request.Location}' is invalid. Permitted: Fridge, Freezer, Pantry." };
            }

            if (patchErrors.Count > 0)
            {
                return EdiensResults.ValidationProblem(context.Request.Path, errors: patchErrors);
            }

            // Перевірка If-Match для оптимістичного блокування
            context.Request.Headers.TryGetValue("If-Match", out var ifMatchHeaders);
            var ifMatch = ifMatchHeaders.FirstOrDefault();
            var clientVersion = ETagHelper.Parse(ifMatch);

            if (!clientVersion.HasValue || clientVersion.Value != item.Version)
            {
                context.Response.Headers.ETag = ETagHelper.Format(item.Version);
                return EdiensResults.ConcurrentModification(
                    context.Request.Path,
                    "The inventory item has been modified by another household member since you loaded it.",
                    ETagHelper.Format(item.Version),
                    item.Quantity,
                    item.Unit,
                    clientExpectedETag: ifMatch,
                    productName: item.Product?.Name ?? "Item",
                    lastModifiedBy: "HouseholdMember",
                    lastModifiedAt: item.UpdatedAt);
            }

            // Розрахунок нової кількості (підтримка як quantity, так і quantityDelta)
            decimal newQuantity;
            if (request.Quantity.HasValue)
            {
                newQuantity = request.Quantity.Value;
            }
            else if (request.QuantityDelta.HasValue)
            {
                newQuantity = item.Quantity + request.QuantityDelta.Value;
            }
            else
            {
                newQuantity = item.Quantity;
            }

            // Перевірка інваріанту: невід'ємний залишок при списанні
            if (newQuantity < 0)
            {
                var requestedDeduction = request.QuantityDelta.HasValue
                    ? Math.Abs(request.QuantityDelta.Value)
                    : Math.Abs(newQuantity - item.Quantity);

                return EdiensResults.ProblemDetails(
                    StatusCodes.Status422UnprocessableEntity,
                    "Inventory stock insufficient to complete requested action.",
                    $"Cannot deduct {requestedDeduction} {item.Unit}: available quantity is only {item.Quantity} {item.Unit}.",
                    ErrorCodes.InsufficientInventory,
                    context.Request.Path,
                    new
                    {
                        currentQuantity = item.Quantity,
                        requestedDeduction = requestedDeduction,
                        unit = item.Unit
                    });
            }

            if (normalizedLocation != null)
            {
                item.Location = normalizedLocation;
            }

            if (request.ExpiresAt.HasValue)
            {
                item.ExpiresAt = request.ExpiresAt.Value.ToUniversalTime();
            }

            item.Quantity = newQuantity;
            bool hasQuantityChange = request.Quantity.HasValue || request.QuantityDelta.HasValue;
            if (request.MarkOpened == true)
            {
                item.OpenedAt = DateTime.UtcNow;
                item.IsQuantityApproximate = !hasQuantityChange;
            }
            else if (request.MarkOpened == false)
            {
                item.OpenedAt = null;
                item.IsQuantityApproximate = false;
            }
            else if (hasQuantityChange)
            {
                item.IsQuantityApproximate = false;
            }
            item.UpdatedAt = DateTime.UtcNow;

            var isRelational = db.Database.IsRelational();
            if (isRelational)
            {
                db.Entry(item).Property(x => x.Version).OriginalValue = clientVersion.Value;
            }
            else
            {
                item.Version += 1;
            }

            var strategy = db.Database.CreateExecutionStrategy();
            await strategy.ExecuteAsync(async () =>
            {
                await using var tx = isRelational ? await db.Database.BeginTransactionAsync(ct) : null;
                try
                {
                    if (newQuantity == 0)
                    {
                        db.InventoryItems.Remove(item);
                    }

                    await db.SaveChangesAsync(ct);
                    await ShoppingListEndpoints.SyncFromPlannedInternalAsync(db, item.HouseholdId, userId, ct);

                    if (tx != null)
                    {
                        await tx.CommitAsync(ct);
                    }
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

            context.Response.Headers.ETag = ETagHelper.Format(item.Version);
            return Results.Ok(ToResponse(item));
        })
        .WithName("UpdateInventoryItem")
        .WithSummary("Змінити партію (локація, термін придатності, кількість) або списати частину партії (If-Match ETag)");

        // 5. DELETE /api/v1/inventory/items/{id}
        group.MapDelete("/{id:guid}", async (
            Guid id,
            string? reason,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);

            var deleteReason = string.IsNullOrWhiteSpace(reason) ? "MANUAL" : reason.Trim().ToUpperInvariant();
            if (!AllowedDeleteReasons.Contains(deleteReason))
            {
                return EdiensResults.ValidationProblem(
                    context.Request.Path,
                    errors: new Dictionary<string, string[]>
                    {
                        ["reason"] = new[] { $"Invalid deletion reason '{reason}'. Permitted: SPOILED, CONSUMED_UNTRACKED, ENTERED_IN_ERROR, MANUAL." }
                    });
            }

            var item = await db.InventoryItems
                .Include(i => i.Product)
                .FirstOrDefaultAsync(i => i.Id == id, ct);

            if (item == null)
            {
                return EdiensResults.NotFound(
                    context.Request.Path,
                    $"Inventory batch '{id}' could not be found in active household inventory.",
                    resourceType: "InventoryBatch",
                    resourceId: id.ToString());
            }

            if (!await HouseholdAccessValidator.CanMutateAsync(db, item.HouseholdId, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user does not have permission to delete inventory for household '{item.HouseholdId}'.",
                    householdId: item.HouseholdId,
                    requiredRole: HouseholdAccessValidator.RoleMember);
            }

            var isRelational = db.Database.IsRelational();
            var strategy = db.Database.CreateExecutionStrategy();
            await strategy.ExecuteAsync(async () =>
            {
                await using var tx = isRelational ? await db.Database.BeginTransactionAsync(ct) : null;
                try
                {
                    if (deleteReason == "SPOILED")
                    {
                        db.OutboxMessages.Add(new OutboxMessage
                        {
                            Id = Guid.NewGuid(),
                            EventType = "InventoryItemSpoiled",
                            Payload = JsonSerializer.Serialize(new
                            {
                                itemId = item.Id,
                                householdId = item.HouseholdId,
                                productName = item.Product?.Name,
                                quantity = item.Quantity,
                                unit = item.Unit,
                                spoiledAt = DateTime.UtcNow
                            }),
                            Status = "PENDING",
                            CreatedAt = DateTime.UtcNow
                        });
                    }

                    db.InventoryItems.Remove(item);
                    await db.SaveChangesAsync(ct);
                    await ShoppingListEndpoints.SyncFromPlannedInternalAsync(db, item.HouseholdId, userId, ct);

                    if (tx != null)
                    {
                        await tx.CommitAsync(ct);
                    }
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

            return Results.NoContent();
        })
        .WithName("DeleteInventoryItem")
        .WithSummary("Видалити партію продукту");

        return endpoints;
    }

    private static Dictionary<string, string[]> ValidateCreateRequest(
        CreateInventoryItemRequest request,
        out string normalizedLocation,
        out string normalizedUnit)
    {
        var errors = new Dictionary<string, string[]>();

        if (request.Quantity <= 0 || request.Quantity > MaxQuantity)
        {
            errors["quantity"] = new[] { $"Quantity must be greater than 0 and at most {MaxQuantity}." };
        }

        var trimmedName = (request.ProductName ?? string.Empty).Trim();
        if (trimmedName.Length < 2 || trimmedName.Length > MaxProductNameLength)
        {
            errors["productName"] = new[] { $"ProductName must be between 2 and {MaxProductNameLength} characters." };
        }

        if (!UnitHelper.TryNormalizeLocation(request.Location, out normalizedLocation))
        {
            errors["location"] = new[] { $"Location '{request.Location}' is invalid. Permitted: Fridge, Freezer, Pantry." };
        }

        if (!UnitHelper.TryNormalizeInventoryUnit(request.Unit, out normalizedUnit))
        {
            errors["unit"] = new[] { $"Unit '{request.Unit}' is invalid. Permitted: 'g', 'ml', 'pcs'." };
        }

        if (request.CaloriesPer100g.HasValue && (request.CaloriesPer100g.Value < 0 || request.CaloriesPer100g.Value > 1000m))
        {
            errors["caloriesPer100g"] = new[] { "CaloriesPer100g must be between 0 and 1000." };
        }
        if (request.ProteinPer100g.HasValue && (request.ProteinPer100g.Value < 0 || request.ProteinPer100g.Value > 100m))
        {
            errors["proteinPer100g"] = new[] { "ProteinPer100g must be between 0 and 100." };
        }
        if (request.FatPer100g.HasValue && (request.FatPer100g.Value < 0 || request.FatPer100g.Value > 100m))
        {
            errors["fatPer100g"] = new[] { "FatPer100g must be between 0 and 100." };
        }
        if (request.CarbsPer100g.HasValue && (request.CarbsPer100g.Value < 0 || request.CarbsPer100g.Value > 100m))
        {
            errors["carbsPer100g"] = new[] { "CarbsPer100g must be between 0 and 100." };
        }

        return errors;
    }

    private static Dictionary<string, string[]> ValidateListFilters(
        string? location,
        string? status,
        out string? normalizedLocation,
        out string? normalizedStatus)
    {
        var errors = new Dictionary<string, string[]>();
        normalizedLocation = null;
        normalizedStatus = null;

        if (!string.IsNullOrWhiteSpace(location))
        {
            if (!UnitHelper.TryNormalizeLocation(location, out var loc))
            {
                errors["location"] = new[] { $"Location '{location}' is invalid. Permitted: Fridge, Freezer, Pantry." };
            }
            else
            {
                normalizedLocation = loc;
            }
        }

        if (!string.IsNullOrWhiteSpace(status))
        {
            switch (status.Trim().ToLowerInvariant())
            {
                case "all":
                    normalizedStatus = null;
                    break;
                case "fresh":
                    normalizedStatus = "FRESH";
                    break;
                case "expiring":
                case "expiring_soon":
                    normalizedStatus = "EXPIRING_SOON";
                    break;
                case "critical":
                    normalizedStatus = "CRITICAL";
                    break;
                case "expired":
                    normalizedStatus = "EXPIRED";
                    break;
                default:
                    errors["status"] = new[] { $"Status '{status}' is invalid. Permitted: all, fresh, expiring, critical, expired." };
                    break;
            }
        }

        return errors;
    }

    private static (string status, int days) CalculateFreshness(DateTime expiresAt)
    {
        var now = DateTime.UtcNow;
        var days = (int)Math.Ceiling((expiresAt - now).TotalDays);

        if (expiresAt < now) return ("EXPIRED", days);
        if ((expiresAt - now).TotalHours <= 24) return ("CRITICAL", days);
        if (days <= 3) return ("EXPIRING_SOON", days);
        return ("FRESH", days);
    }

    private static InventoryItemResponse ToResponse(InventoryItem item)
    {
        var (status, days) = CalculateFreshness(item.ExpiresAt);
        return new InventoryItemResponse(
            item.Id,
            item.HouseholdId,
            item.ProductId,
            item.Product?.Name ?? "Item",
            item.Location,
            item.Quantity,
            item.Unit,
            item.ExpiresAt,
            item.OpenedAt,
            ETagHelper.Format(item.Version),
            status,
            days,
            item.CreatedAt,
            item.Product?.CaloriesPer100g ?? 0m,
            item.Product?.ProteinPer100g ?? 0m,
            item.Product?.FatPer100g ?? 0m,
            item.Product?.CarbsPer100g ?? 0m,
            item.IsQuantityApproximate
        );
    }
}
