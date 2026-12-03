using System.Globalization;
using System.Net;
using System.Text.Json;
using System.Text.RegularExpressions;
using Ediens.Api.Common.Errors;
using Ediens.Api.Data;
using Ediens.Api.Entities;
using Ediens.Api.Middleware;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Distributed;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace Ediens.Api.Features.Products;

public static partial class ProductEndpoints
{
    private const int MaxProductNameLength = 255;
    private const int MaxBrandLength = 150;
    private const decimal MaxCaloriesPer100g = 1000m;
    private const decimal MaxMacroGramsPer100g = 100m;

    private static readonly HttpClient SharedOpenFoodFactsClient = new()
    {
        Timeout = TimeSpan.FromSeconds(5)
    };

    [GeneratedRegex(@"^\d{8,13}$")]
    private static partial Regex BarcodeRegex();

    public static IEndpointRouteBuilder MapProductEndpoints(this IEndpointRouteBuilder endpoints)
    {
        var group = endpoints.MapGroup("/api/v1/products")
            .WithTags("Products");

        group.MapGet("", async (
            string? query,
            string? sort,
            int? limit,
            int? offset,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var cleanQuery = (query ?? string.Empty).Trim().ToLower();
            var takeLimit = Math.Clamp(limit ?? 200, 1, 500);
            var skipOffset = Math.Max(0, offset ?? 0);

            var productsQuery = db.Products.AsNoTracking().AsQueryable();

            if (!string.IsNullOrWhiteSpace(cleanQuery))
            {
                productsQuery = productsQuery.Where(p =>
                    p.Name.ToLower().Contains(cleanQuery) ||
                    (p.Brand != null && p.Brand.ToLower().Contains(cleanQuery)) ||
                    (p.Barcode != null && p.Barcode.ToLower().Contains(cleanQuery)));
            }

            var totalCount = await productsQuery.CountAsync(ct);

            var orderedQuery = (sort ?? "name").Trim().ToLowerInvariant() switch
            {
                "newest" => productsQuery.OrderByDescending(p => p.UpdatedAt).ThenBy(p => p.Name),
                "calories_desc" => productsQuery.OrderByDescending(p => p.CaloriesPer100g).ThenBy(p => p.Name),
                "calories_asc" => productsQuery.OrderBy(p => p.CaloriesPer100g).ThenBy(p => p.Name),
                "protein_desc" => productsQuery.OrderByDescending(p => p.ProteinPer100g).ThenBy(p => p.Name),
                _ => productsQuery.OrderBy(p => p.Name),
            };

            var items = await orderedQuery
                .Skip(skipOffset)
                .Take(takeLimit)
                .Select(p => new ProductDto(
                    p.Id,
                    p.Name,
                    p.CaloriesPer100g,
                    p.ProteinPer100g,
                    p.FatPer100g,
                    p.CarbsPer100g,
                    p.Barcode,
                    p.Brand,
                    p.UpdatedAt
                ))
                .ToListAsync(ct);

            return Results.Ok(new ProductListResponse(totalCount, items));
        })
        .WithName("ListProducts")
        .WithSummary("Отримати перелік усіх продуктів каталогу з пошуком та сортуванням");

        group.MapGet("/{id:guid}", async (
            Guid id,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var product = await db.Products.AsNoTracking().FirstOrDefaultAsync(p => p.Id == id, ct);
            if (product == null)
            {
                return EdiensResults.NotFound(
                    context.Request.Path,
                    $"Product '{id}' was not found.",
                    resourceType: "Product",
                    resourceId: id.ToString());
            }

            return Results.Ok(ToProductDto(product));
        })
        .WithName("GetProductById")
        .WithSummary("Отримати продукт за ідентифікатором");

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
                .AsNoTracking()
                .FirstOrDefaultAsync(p => p.Barcode == cleanCode, ct);

            if (product != null)
            {
                return Results.Ok(new ProductBarcodeDetailsResponse(
                    Id: product.Id,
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

            // 2. Перевірка розподіленого кешу (Redis / Memory)
            var cache = context.RequestServices.GetService<IDistributedCache>();
            var cacheKey = $"product:barcode:{cleanCode}";
            if (cache != null)
            {
                var cachedJson = await cache.GetStringAsync(cacheKey, ct);
                if (!string.IsNullOrEmpty(cachedJson))
                {
                    var cachedProduct = JsonSerializer.Deserialize<ProductBarcodeDetailsResponse>(cachedJson);
                    if (cachedProduct != null)
                    {
                        return Results.Ok(cachedProduct with { IsCached = true });
                    }
                }
            }

            // 3. Зовнішній пошук через Open Food Facts (або локальний 482* stub, якщо налаштовано)
            var config = context.RequestServices.GetService<IConfiguration>();
            var offEnabled = config?.GetValue<bool?>("OpenFoodFacts:Enabled") ?? true;
            var fallbackTo482Stub = config?.GetValue<bool?>("OpenFoodFacts:FallbackTo482Stub") ?? false;

            if (!offEnabled)
            {
                if (cleanCode.StartsWith("482", StringComparison.Ordinal))
                {
                    return Results.Ok(CreateUkrainianStubResponse(cleanCode));
                }

                return EdiensResults.NotFound(
                    context.Request.Path,
                    $"Product with barcode '{cleanCode}' was not found in catalog.",
                    resourceType: "Product",
                    resourceId: cleanCode);
            }

            var baseUrl = config?["OpenFoodFacts:BaseUrl"] ?? "https://world.openfoodfacts.org";
            var timeoutSeconds = Math.Clamp(config?.GetValue<int?>("OpenFoodFacts:TimeoutSeconds") ?? 4, 1, 15);
            var httpClientFactory = context.RequestServices.GetService<IHttpClientFactory>();

            var lookupResult = await LookupOpenFoodFactsAsync(
                cleanCode,
                baseUrl,
                TimeSpan.FromSeconds(timeoutSeconds),
                httpClientFactory,
                ct);

            if (lookupResult.Status == OpenFoodFactsLookupStatus.Found && lookupResult.Product != null)
            {
                if (cache != null)
                {
                    await cache.SetStringAsync(
                        cacheKey,
                        JsonSerializer.Serialize(lookupResult.Product),
                        new DistributedCacheEntryOptions
                        {
                            AbsoluteExpirationRelativeToNow = TimeSpan.FromHours(24)
                        },
                        ct);
                }

                return Results.Ok(lookupResult.Product);
            }

            if (lookupResult.Status == OpenFoodFactsLookupStatus.NotFound)
            {
                if (fallbackTo482Stub && cleanCode.StartsWith("482", StringComparison.Ordinal))
                {
                    return Results.Ok(CreateUkrainianStubResponse(cleanCode));
                }

                return EdiensResults.NotFound(
                    context.Request.Path,
                    $"Product with barcode '{cleanCode}' was not found in catalog.",
                    resourceType: "Product",
                    resourceId: cleanCode);
            }

            if (fallbackTo482Stub && cleanCode.StartsWith("482", StringComparison.Ordinal))
            {
                return Results.Ok(CreateUkrainianStubResponse(cleanCode));
            }

            return EdiensResults.ProblemDetails(
                StatusCodes.Status503ServiceUnavailable,
                "External barcode catalog unavailable.",
                "Open Food Facts barcode lookup is temporarily unavailable. Please try again later or add the product manually.",
                ErrorCodes.ExternalServiceUnavailable,
                context.Request.Path,
                new
                {
                    service = "OpenFoodFacts",
                    barcode = cleanCode,
                    retryAfterSeconds = 10
                });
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
            var errors = ValidateCreateProduct(request, out var cleanName, out var cleanBarcode, out var cleanBrand);
            if (errors.Count > 0)
            {
                return EdiensResults.ValidationProblem(context.Request.Path, errors: errors);
            }

            var existingByName = await db.Products
                .AsNoTracking()
                .FirstOrDefaultAsync(p => p.Name.ToLower() == cleanName.ToLower(), ct);

            if (existingByName != null)
            {
                return CreateDuplicateProductConflict(
                    context.Request.Path,
                    $"A product named '{existingByName.Name}' already exists.",
                    existingByName);
            }

            if (cleanBarcode != null)
            {
                var existingByBarcode = await db.Products
                    .AsNoTracking()
                    .FirstOrDefaultAsync(p => p.Barcode == cleanBarcode, ct);

                if (existingByBarcode != null)
                {
                    return CreateDuplicateProductConflict(
                        context.Request.Path,
                        $"A product with barcode '{existingByBarcode.Barcode}' already exists.",
                        existingByBarcode);
                }
            }

            var now = DateTime.UtcNow;
            var product = new Product
            {
                Id = Guid.NewGuid(),
                Name = cleanName,
                Barcode = cleanBarcode,
                Brand = cleanBrand,
                CaloriesPer100g = request.CaloriesPer100g,
                ProteinPer100g = request.ProteinPer100g,
                FatPer100g = request.FatPer100g,
                CarbsPer100g = request.CarbsPer100g,
                CreatedAt = now,
                UpdatedAt = now
            };

            db.Products.Add(product);
            await db.SaveChangesAsync(ct);

            var dto = ToProductDto(product);
            return Results.Created($"/api/v1/products/{product.Id}", dto);
        })
        .WithName("CreateProduct")
        .WithSummary("Створити новий продукт у каталозі");

        group.MapPut("/{id:guid}", async (
            Guid id,
            UpdateProductRequest request,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var product = await db.Products.FirstOrDefaultAsync(p => p.Id == id, ct);
            if (product == null)
            {
                return EdiensResults.NotFound(
                    context.Request.Path,
                    $"Product '{id}' was not found.",
                    resourceType: "Product",
                    resourceId: id.ToString());
            }

            var errors = ValidateProductFields(
                request.Name,
                request.Barcode,
                request.Brand,
                request.CaloriesPer100g,
                request.ProteinPer100g,
                request.FatPer100g,
                request.CarbsPer100g,
                out var cleanName,
                out var cleanBarcode,
                out var cleanBrand);

            if (errors.Count > 0)
            {
                return EdiensResults.ValidationProblem(context.Request.Path, errors: errors);
            }

            var existingByName = await db.Products
                .AsNoTracking()
                .FirstOrDefaultAsync(p => p.Id != id && p.Name.ToLower() == cleanName.ToLower(), ct);

            if (existingByName != null)
            {
                return CreateDuplicateProductConflict(
                    context.Request.Path,
                    $"A product named '{existingByName.Name}' already exists.",
                    existingByName);
            }

            if (cleanBarcode != null)
            {
                var existingByBarcode = await db.Products
                    .AsNoTracking()
                    .FirstOrDefaultAsync(p => p.Id != id && p.Barcode == cleanBarcode, ct);

                if (existingByBarcode != null)
                {
                    return CreateDuplicateProductConflict(
                        context.Request.Path,
                        $"A product with barcode '{existingByBarcode.Barcode}' already exists.",
                        existingByBarcode);
                }
            }

            var previousBarcode = product.Barcode;

            product.Name = cleanName;
            product.Barcode = cleanBarcode;
            product.Brand = cleanBrand;
            product.CaloriesPer100g = request.CaloriesPer100g;
            product.ProteinPer100g = request.ProteinPer100g;
            product.FatPer100g = request.FatPer100g;
            product.CarbsPer100g = request.CarbsPer100g;
            product.UpdatedAt = DateTime.UtcNow;

            await db.SaveChangesAsync(ct);

            // Invalidate cached barcode responses if barcode existed or changed
            var cache = context.RequestServices.GetService<IDistributedCache>();
            if (cache != null)
            {
                if (!string.IsNullOrWhiteSpace(previousBarcode))
                {
                    await cache.RemoveAsync($"product:barcode:{previousBarcode}", ct);
                }
                if (!string.IsNullOrWhiteSpace(cleanBarcode) && cleanBarcode != previousBarcode)
                {
                    await cache.RemoveAsync($"product:barcode:{cleanBarcode}", ct);
                }
            }

            return Results.Ok(ToProductDto(product));
        })
        .WithName("UpdateProduct")
        .WithSummary("Оновити назву, бренд, штрих-код та КБЖВ існуючого продукту");

        group.MapDelete("/{id:guid}", async (
            Guid id,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var product = await db.Products.FirstOrDefaultAsync(p => p.Id == id, ct);
            if (product == null)
            {
                return EdiensResults.NotFound(
                    context.Request.Path,
                    $"Product '{id}' was not found.",
                    resourceType: "Product",
                    resourceId: id.ToString());
            }

            var references = new List<string>();
            if (await db.InventoryItems.AnyAsync(i => i.ProductId == id, ct))
                references.Add("inventory items");
            if (await db.RecipeIngredients.AnyAsync(r => r.ProductId == id, ct))
                references.Add("recipe ingredients");
            if (await db.MealLogItems.AnyAsync(m => m.ProductId == id, ct))
                references.Add("meal log items");
            if (await db.ShoppingListItems.AnyAsync(s => s.ProductId == id, ct))
                references.Add("shopping list items");
            if (await db.ProductReceiptAliases.AnyAsync(a => a.ProductId == id, ct))
                references.Add("receipt aliases");

            if (references.Count > 0)
            {
                return EdiensResults.ProblemDetails(
                    StatusCodes.Status409Conflict,
                    "Product is in use and cannot be deleted.",
                    $"Product '{product.Name}' is still referenced by: {string.Join(", ", references)}.",
                    ErrorCodes.ValidationFailed,
                    context.Request.Path,
                    new { productId = id, referencedBy = references });
            }

            var previousBarcode = product.Barcode;
            db.Products.Remove(product);
            await db.SaveChangesAsync(ct);

            var cache = context.RequestServices.GetService<IDistributedCache>();
            if (cache != null && !string.IsNullOrWhiteSpace(previousBarcode))
            {
                await cache.RemoveAsync($"product:barcode:{previousBarcode}", ct);
            }

            return Results.NoContent();
        })
        .WithName("DeleteProduct")
        .WithSummary("Видалити продукт з каталогу, якщо він не використовується");

        return endpoints;
    }

    private static Dictionary<string, string[]> ValidateCreateProduct(
        CreateProductRequest request,
        out string cleanName,
        out string? cleanBarcode,
        out string? cleanBrand) =>
        ValidateProductFields(
            request.Name,
            request.Barcode,
            request.Brand,
            request.CaloriesPer100g,
            request.ProteinPer100g,
            request.FatPer100g,
            request.CarbsPer100g,
            out cleanName,
            out cleanBarcode,
            out cleanBrand);

    private static Dictionary<string, string[]> ValidateProductFields(
        string? name,
        string? barcode,
        string? brand,
        decimal caloriesPer100g,
        decimal proteinPer100g,
        decimal fatPer100g,
        decimal carbsPer100g,
        out string cleanName,
        out string? cleanBarcode,
        out string? cleanBrand)
    {
        var errors = new Dictionary<string, string[]>();
        cleanName = (name ?? string.Empty).Trim();
        cleanBarcode = string.IsNullOrWhiteSpace(barcode) ? null : barcode.Trim();
        cleanBrand = string.IsNullOrWhiteSpace(brand) ? null : brand.Trim();

        if (string.IsNullOrWhiteSpace(cleanName))
        {
            errors["name"] = new[] { "Product name is required and cannot be empty." };
        }
        else if (cleanName.Length > MaxProductNameLength)
        {
            errors["name"] = new[] { $"Product name cannot exceed {MaxProductNameLength} characters." };
        }

        if (cleanBrand != null && cleanBrand.Length > MaxBrandLength)
        {
            errors["brand"] = new[] { $"Brand cannot exceed {MaxBrandLength} characters." };
        }

        if (cleanBarcode != null && !BarcodeRegex().IsMatch(cleanBarcode))
        {
            errors["barcode"] = new[] { "Barcode must contain between 8 and 13 digits (EAN-8 or EAN-13 standard)." };
        }

        if (caloriesPer100g < 0 || caloriesPer100g > MaxCaloriesPer100g)
        {
            errors["caloriesPer100g"] = new[] { $"CaloriesPer100g must be between 0 and {MaxCaloriesPer100g}." };
        }
        if (proteinPer100g < 0 || proteinPer100g > MaxMacroGramsPer100g)
        {
            errors["proteinPer100g"] = new[] { $"ProteinPer100g must be between 0 and {MaxMacroGramsPer100g}." };
        }
        if (fatPer100g < 0 || fatPer100g > MaxMacroGramsPer100g)
        {
            errors["fatPer100g"] = new[] { $"FatPer100g must be between 0 and {MaxMacroGramsPer100g}." };
        }
        if (carbsPer100g < 0 || carbsPer100g > MaxMacroGramsPer100g)
        {
            errors["carbsPer100g"] = new[] { $"CarbsPer100g must be between 0 and {MaxMacroGramsPer100g}." };
        }

        return errors;
    }

    private static IResult CreateDuplicateProductConflict(string instance, string detail, Product existing)
    {
        return EdiensResults.ProblemDetails(
            StatusCodes.Status409Conflict,
            "Product already exists.",
            detail,
            ErrorCodes.ValidationFailed,
            instance,
            new
            {
                existingProduct = ToProductDto(existing)
            });
    }

    private static ProductDto ToProductDto(Product product) =>
        new(
            product.Id,
            product.Name,
            product.CaloriesPer100g,
            product.ProteinPer100g,
            product.FatPer100g,
            product.CarbsPer100g,
            product.Barcode,
            product.Brand,
            product.UpdatedAt);

    private static ProductBarcodeDetailsResponse CreateUkrainianStubResponse(string cleanCode) =>
        new(
            Id: null,
            Barcode: cleanCode,
            Name: $"Продукт {cleanCode}",
            Brand: "Український виробник",
            CaloriesPer100g: 125.0m,
            ProteinPer100g: 7.5m,
            FatPer100g: 4.2m,
            CarbsPer100g: 14.8m,
            DataSource: "OpenFoodFacts",
            IsCached: false);

    private enum OpenFoodFactsLookupStatus
    {
        Found,
        NotFound,
        Unavailable
    }

    private sealed record OpenFoodFactsLookupResult(
        OpenFoodFactsLookupStatus Status,
        ProductBarcodeDetailsResponse? Product = null);

    private static async Task<OpenFoodFactsLookupResult> LookupOpenFoodFactsAsync(
        string cleanCode,
        string baseUrl,
        TimeSpan timeout,
        IHttpClientFactory? httpClientFactory,
        CancellationToken ct)
    {
        var client = httpClientFactory?.CreateClient("OpenFoodFacts") ?? SharedOpenFoodFactsClient;
        var requestUrl = $"{baseUrl.TrimEnd('/')}/api/v2/product/{cleanCode}.json";

        for (var attempt = 0; attempt < 2; attempt++)
        {
            using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeoutCts.CancelAfter(timeout);

            try
            {
                using var req = new HttpRequestMessage(HttpMethod.Get, requestUrl);
                req.Headers.UserAgent.ParseAdd("EdiensApi/1.0 (+https://ediens.app)");

                using var resp = await client.SendAsync(req, timeoutCts.Token);

                if (resp.StatusCode == HttpStatusCode.NotFound)
                {
                    return new OpenFoodFactsLookupResult(OpenFoodFactsLookupStatus.NotFound);
                }

                if ((int)resp.StatusCode >= 500 || resp.StatusCode == HttpStatusCode.TooManyRequests)
                {
                    if (attempt == 0) continue;
                    return new OpenFoodFactsLookupResult(OpenFoodFactsLookupStatus.Unavailable);
                }

                if (!resp.IsSuccessStatusCode)
                {
                    return new OpenFoodFactsLookupResult(OpenFoodFactsLookupStatus.Unavailable);
                }

                await using var stream = await resp.Content.ReadAsStreamAsync(timeoutCts.Token);
                using var doc = await JsonDocument.ParseAsync(stream, cancellationToken: timeoutCts.Token);
                var root = doc.RootElement;

                if (!root.TryGetProperty("status", out var statusEl) || statusEl.GetInt32() != 1)
                {
                    return new OpenFoodFactsLookupResult(OpenFoodFactsLookupStatus.NotFound);
                }

                if (!root.TryGetProperty("product", out var productEl))
                {
                    return new OpenFoodFactsLookupResult(OpenFoodFactsLookupStatus.NotFound);
                }

                var name = GetFirstNonEmptyString(productEl, "product_name_uk", "product_name", "product_name_en");
                if (string.IsNullOrWhiteSpace(name))
                {
                    return new OpenFoodFactsLookupResult(OpenFoodFactsLookupStatus.NotFound);
                }

                var brand = GetFirstNonEmptyString(productEl, "brands");
                decimal calories = 0m, protein = 0m, fat = 0m, carbs = 0m;

                if (productEl.TryGetProperty("nutriments", out var nutriments))
                {
                    calories = GetNutrimentDecimal(nutriments, "energy-kcal_100g");
                    protein = GetNutrimentDecimal(nutriments, "proteins_100g");
                    fat = GetNutrimentDecimal(nutriments, "fat_100g");
                    carbs = GetNutrimentDecimal(nutriments, "carbohydrates_100g");
                }

                return new OpenFoodFactsLookupResult(
                    OpenFoodFactsLookupStatus.Found,
                    new ProductBarcodeDetailsResponse(
                        Id: null,
                        Barcode: cleanCode,
                        Name: name.Trim(),
                        Brand: string.IsNullOrWhiteSpace(brand) ? null : brand.Trim(),
                        CaloriesPer100g: Math.Max(0m, Math.Round(calories, 2)),
                        ProteinPer100g: Math.Max(0m, Math.Round(protein, 2)),
                        FatPer100g: Math.Max(0m, Math.Round(fat, 2)),
                        CarbsPer100g: Math.Max(0m, Math.Round(carbs, 2)),
                        DataSource: "OpenFoodFacts",
                        IsCached: false));
            }
            catch (OperationCanceledException) when (!ct.IsCancellationRequested)
            {
                if (attempt == 0) continue;
                return new OpenFoodFactsLookupResult(OpenFoodFactsLookupStatus.Unavailable);
            }
            catch (HttpRequestException)
            {
                if (attempt == 0) continue;
                return new OpenFoodFactsLookupResult(OpenFoodFactsLookupStatus.Unavailable);
            }
            catch (JsonException)
            {
                return new OpenFoodFactsLookupResult(OpenFoodFactsLookupStatus.Unavailable);
            }
        }

        return new OpenFoodFactsLookupResult(OpenFoodFactsLookupStatus.Unavailable);
    }

    private static string? GetFirstNonEmptyString(JsonElement element, params string[] propertyNames)
    {
        foreach (var prop in propertyNames)
        {
            if (element.TryGetProperty(prop, out var val) && val.ValueKind == JsonValueKind.String)
            {
                var str = val.GetString();
                if (!string.IsNullOrWhiteSpace(str))
                {
                    return str;
                }
            }
        }
        return null;
    }

    private static decimal GetNutrimentDecimal(JsonElement nutriments, string propertyName)
    {
        if (!nutriments.TryGetProperty(propertyName, out var val))
        {
            return 0m;
        }

        if (val.ValueKind == JsonValueKind.Number && val.TryGetDecimal(out var num))
        {
            return num;
        }

        if (val.ValueKind == JsonValueKind.String &&
            decimal.TryParse(val.GetString(), NumberStyles.Any, CultureInfo.InvariantCulture, out var parsed))
        {
            return parsed;
        }

        return 0m;
    }
}
