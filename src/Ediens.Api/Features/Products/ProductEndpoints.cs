using System.Text.RegularExpressions;
using Ediens.Api.Common.Errors;
using Ediens.Api.Data;
using Ediens.Api.Entities;
using Ediens.Api.Middleware;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;

namespace Ediens.Api.Features.Products;

public static partial class ProductEndpoints
{
    [GeneratedRegex(@"^\d{8,13}$")]
    private static partial Regex BarcodeRegex();

    public static IEndpointRouteBuilder MapProductEndpoints(this IEndpointRouteBuilder endpoints)
    {
        var group = endpoints.MapGroup("/api/v1/products")
            .WithTags("Products");

        group.MapGet("/search", async (
            string? query,
            int? limit,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var cleanQuery = (query ?? string.Empty).Trim().ToLower();
            if (string.IsNullOrWhiteSpace(cleanQuery))
            {
                return Results.Ok(new List<ProductSearchItemDto>());
            }

            var takeLimit = Math.Clamp(limit ?? 10, 1, 50);

            var products = await db.Products
                .AsNoTracking()
                .Where(p => p.Name.ToLower().Contains(cleanQuery) ||
                            (p.Brand != null && p.Brand.ToLower().Contains(cleanQuery)))
                .OrderBy(p => p.Name)
                .Take(takeLimit)
                .Select(p => new ProductSearchItemDto(
                    p.Id,
                    p.Name,
                    p.Barcode,
                    p.Brand,
                    p.CaloriesPer100g,
                    p.ProteinPer100g,
                    p.FatPer100g,
                    p.CarbsPer100g
                ))
                .ToListAsync(ct);

            return Results.Ok(products);
        })
        .WithName("SearchProducts")
        .WithSummary("Повнотекстовий або підрядковий пошук продуктів за назвою та брендом");

        group.MapGet("/barcode/{code}", async (
            string code,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            // Валідація формату EAN-8 / EAN-13 (лише цифри, довжина 8–13)
            if (string.IsNullOrWhiteSpace(code) || !BarcodeRegex().IsMatch(code.Trim()))
            {
                return EdiensResults.ValidationProblem(
                    context.Request.Path,
                    errors: new Dictionary<string, string[]>
                    {
                        ["code"] = new[] { "Barcode must contain between 8 and 13 digits (EAN-8 or EAN-13 standard)." }
                    },
                    invalidParams: new List<InvalidParamItem>
                    {
                        new() { Name = "code", Reason = "Must match pattern ^\\d{8,13}$", Value = code }
                    });
            }

            var cleanCode = code.Trim();

            // 1. Пошук у локальній базі даних
            var product = await db.Products
                .FirstOrDefaultAsync(p => p.Barcode == cleanCode, ct);

            if (product != null)
            {
                return Results.Ok(new ProductBarcodeDetailsResponse(
                    Barcode: product.Barcode ?? cleanCode,
                    Name: product.Name,
                    Brand: product.Brand,
                    CaloriesPer100g: product.CaloriesPer100g,
                    ProteinPer100g: product.ProteinPer100g,
                    FatPer100g: product.FatPer100g,
                    CarbsPer100g: product.CarbsPer100g,
                    DataSource: "LocalDatabase",
                    IsCached: true
                ));
            }

            // 2. Імітація інтеграції з каталогом Open Food Facts для невідомих зовнішніх штрих-кодів
            if (cleanCode.StartsWith("482")) // Префікс України
            {
                var externalResponse = new ProductBarcodeDetailsResponse(
                    Barcode: cleanCode,
                    Name: $"Продукт {cleanCode}",
                    Brand: "Український виробник",
                    CaloriesPer100g: 125.0m,
                    ProteinPer100g: 7.5m,
                    FatPer100g: 4.2m,
                    CarbsPer100g: 14.8m,
                    DataSource: "OpenFoodFacts",
                    IsCached: false
                );

                return Results.Ok(externalResponse);
            }

            return EdiensResults.NotFound(
                context.Request.Path,
                $"Product with barcode '{cleanCode}' was not found in catalog.",
                resourceType: "Product",
                resourceId: cleanCode);
        })
        .RequireRateLimiting(RateLimiterExtensions.BarcodePolicyName)
        .WithName("GetProductByBarcode")
        .WithSummary("Пошук назви та КБЖВ продукту за штрих-кодом EAN-13");

        group.MapPost("", async (
            CreateProductRequest request,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var errors = new Dictionary<string, string[]>();
            if (string.IsNullOrWhiteSpace(request.Name))
            {
                errors["name"] = new[] { "Product name is required and cannot be empty." };
            }
            if (request.CaloriesPer100g < 0)
            {
                errors["caloriesPer100g"] = new[] { "CaloriesPer100g cannot be negative." };
            }
            if (request.ProteinPer100g < 0)
            {
                errors["proteinPer100g"] = new[] { "ProteinPer100g cannot be negative." };
            }
            if (request.FatPer100g < 0)
            {
                errors["fatPer100g"] = new[] { "FatPer100g cannot be negative." };
            }
            if (request.CarbsPer100g < 0)
            {
                errors["carbsPer100g"] = new[] { "CarbsPer100g cannot be negative." };
            }

            if (errors.Count > 0)
            {
                return EdiensResults.ValidationProblem(context.Request.Path, errors: errors);
            }

            var cleanName = request.Name.Trim();
            var existing = await db.Products
                .AsNoTracking()
                .FirstOrDefaultAsync(p => p.Name.ToLower() == cleanName.ToLower(), ct);

            if (existing != null)
            {
                return EdiensResults.ProblemDetails(
                    StatusCodes.Status409Conflict,
                    "Product already exists.",
                    $"A product named '{existing.Name}' already exists.",
                    ErrorCodes.ValidationFailed,
                    context.Request.Path,
                    new
                    {
                        existingProduct = new ProductDto(
                            existing.Id,
                            existing.Name,
                            existing.CaloriesPer100g,
                            existing.ProteinPer100g,
                            existing.FatPer100g,
                            existing.CarbsPer100g,
                            existing.Barcode)
                    });
            }

            var now = DateTime.UtcNow;
            var cleanBarcode = string.IsNullOrWhiteSpace(request.Barcode) ? null : request.Barcode.Trim();
            var product = new Product
            {
                Id = Guid.NewGuid(),
                Name = cleanName,
                Barcode = cleanBarcode,
                CaloriesPer100g = request.CaloriesPer100g,
                ProteinPer100g = request.ProteinPer100g,
                FatPer100g = request.FatPer100g,
                CarbsPer100g = request.CarbsPer100g,
                CreatedAt = now,
                UpdatedAt = now
            };

            db.Products.Add(product);
            await db.SaveChangesAsync(ct);

            var dto = new ProductDto(
                product.Id,
                product.Name,
                product.CaloriesPer100g,
                product.ProteinPer100g,
                product.FatPer100g,
                product.CarbsPer100g,
                product.Barcode);

            return Results.Created($"/api/v1/products/{product.Id}", dto);
        })
        .WithName("CreateProduct")
        .WithSummary("Створити новий продукт у каталозі");

        return endpoints;
    }
}
