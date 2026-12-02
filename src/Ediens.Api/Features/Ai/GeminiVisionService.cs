using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using Google.GenAI;
using Google.GenAI.Types;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace Ediens.Api.Features.Ai;

public sealed class GeminiVisionService : IGeminiVisionService
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNameCaseInsensitive = true,
        NumberHandling = JsonNumberHandling.AllowReadingFromString
    };

    private static readonly JsonNode MealPhotoResponseSchema = JsonNode.Parse("""
        {
          "type": "object",
          "properties": {
            "dishName": {
              "type": "string",
              "description": "Concise Ukrainian name of the meal or dish visible in the photo."
            },
            "quantity": {
              "type": "number",
              "description": "Estimated total edible portion quantity."
            },
            "unit": {
              "type": "string",
              "enum": ["g", "ml", "pcs"],
              "description": "Measurement unit: g for solid food, ml for drinks/soups, pcs only for countable whole items."
            },
            "calories": {
              "type": "number",
              "description": "Estimated total calories (kcal) for the entire visible portion."
            },
            "protein": {
              "type": "number",
              "description": "Estimated total protein in grams."
            },
            "fat": {
              "type": "number",
              "description": "Estimated total fat in grams."
            },
            "carbs": {
              "type": "number",
              "description": "Estimated total carbohydrates in grams."
            },
            "confidence": {
              "type": "string",
              "enum": ["high", "medium", "low"],
              "description": "Confidence in portion and macro estimation."
            },
            "suggestedMealType": {
              "type": "string",
              "enum": ["Breakfast", "Lunch", "Dinner", "Snack"],
              "description": "Most likely meal category for this dish."
            },
            "assumptions": {
              "type": "string",
              "description": "Short Ukrainian note describing key assumptions (e.g. cooking oil, dressing, portion reference)."
            },
            "components": {
              "type": "array",
              "description": "Individual visible ingredients/items that make up the meal.",
              "items": {
                "type": "object",
                "properties": {
                  "name": { "type": "string", "description": "Ukrainian name of the component." },
                  "quantity": { "type": "number" },
                  "unit": { "type": "string", "enum": ["g", "ml", "pcs"] },
                  "calories": { "type": "number" },
                  "protein": { "type": "number" },
                  "fat": { "type": "number" },
                  "carbs": { "type": "number" }
                },
                "required": ["name", "quantity", "unit", "calories", "protein", "fat", "carbs"]
              }
            }
          },
          "required": ["dishName", "quantity", "unit", "calories", "protein", "fat", "carbs", "confidence", "components"]
        }
        """)!;

    private static readonly JsonNode ReceiptResponseSchema = JsonNode.Parse("""
        {
          "type": "object",
          "properties": {
            "storeName": {
              "type": "string",
              "description": "Supermarket or store name printed on the receipt, if visible."
            },
            "items": {
              "type": "array",
              "description": "All line items extracted from the receipt.",
              "items": {
                "type": "object",
                "properties": {
                  "rawReceiptText": {
                    "type": "string",
                    "description": "Exact item text as printed on the receipt."
                  },
                  "isFood": {
                    "type": "boolean",
                    "description": "True if this is an edible food/drink/grocery ingredient; false for bags, napkins, household chemicals, discounts, totals, or non-food items."
                  },
                  "proposedName": {
                    "type": "string",
                    "description": "Clean, readable Ukrainian product name (expanded from receipt abbreviations)."
                  },
                  "brand": {
                    "type": "string",
                    "description": "Brand name if recognizable, otherwise empty string."
                  },
                  "barcode": {
                    "type": "string",
                    "description": "8-13 digit EAN barcode if printed on receipt, otherwise empty string."
                  },
                  "quantity": {
                    "type": "number",
                    "description": "Total purchased quantity normalized to the unit below (e.g. 0.642 kg -> 642 g; 2 x 0.5 l -> 1000 ml; 10 pcs -> 10 pcs)."
                  },
                  "unit": {
                    "type": "string",
                    "enum": ["g", "ml", "pcs"],
                    "description": "Normalized base unit: g, ml, or pcs."
                  },
                  "matchedCatalogIndex": {
                    "type": "integer",
                    "description": "1-based index from CATALOG if this receipt line corresponds to an existing catalog product (even with abbreviations or minor brand/fat differences); 0 if no existing catalog product matches."
                  },
                  "matchedShoppingListIndex": {
                    "type": "integer",
                    "description": "1-based index from SHOPPING_LIST if this item fulfills an item on the active shopping list; 0 if none matches."
                  },
                  "matchConfidence": {
                    "type": "string",
                    "enum": ["high", "medium", "low"],
                    "description": "Confidence of catalog/extraction accuracy."
                  },
                  "suggestedLocation": {
                    "type": "string",
                    "enum": ["Fridge", "Freezer", "Pantry"],
                    "description": "Best storage location for this grocery item."
                  },
                  "suggestedShelfLifeDays": {
                    "type": "integer",
                    "description": "Typical shelf life in days from purchase date."
                  },
                  "caloriesPer100g": {
                    "type": "number",
                    "description": "Estimated kcal per 100g/100ml (important when matchedCatalogIndex is 0)."
                  },
                  "proteinPer100g": {
                    "type": "number",
                    "description": "Estimated protein grams per 100g/100ml."
                  },
                  "fatPer100g": {
                    "type": "number",
                    "description": "Estimated fat grams per 100g/100ml."
                  },
                  "carbsPer100g": {
                    "type": "number",
                    "description": "Estimated carbs grams per 100g/100ml."
                  }
                },
                "required": [
                  "rawReceiptText",
                  "isFood",
                  "proposedName",
                  "quantity",
                  "unit",
                  "matchedCatalogIndex",
                  "matchedShoppingListIndex",
                  "matchConfidence",
                  "suggestedLocation",
                  "suggestedShelfLifeDays",
                  "caloriesPer100g",
                  "proteinPer100g",
                  "fatPer100g",
                  "carbsPer100g"
                ]
              }
            }
          },
          "required": ["items"]
        }
        """)!;

    private readonly GeminiSettings _settings;
    private readonly ILogger<GeminiVisionService> _logger;

    public GeminiVisionService(
        IOptions<GeminiSettings> settings,
        ILogger<GeminiVisionService> logger)
    {
        _settings = settings.Value;
        _logger = logger;
    }

    public async Task<MealPhotoAnalysisResponse> AnalyzeMealPhotoAsync(
        UploadedImageData image,
        string? hint,
        CancellationToken ct)
    {
        var apiKey = _settings.ResolveApiKey();
        if (string.IsNullOrWhiteSpace(apiKey))
        {
            throw new GeminiServiceUnavailableException(
                "Gemini API key is not configured on the server. Set Gemini__ApiKey or GEMINI_API_KEY.",
                "GEMINI_NOT_CONFIGURED");
        }

        var prompt = new StringBuilder();
        prompt.AppendLine("Analyze this meal photo and estimate its nutritional values (calories, protein, fat, carbs) for the visible portion.");
        prompt.AppendLine("Respond in Ukrainian for dishName, component names, and assumptions.");
        prompt.AppendLine("Use realistic portion weight estimates based on visual cues (plate size, utensils, density).");
        prompt.AppendLine("Ensure total calories, protein, fat, and carbs align with the sum of components.");
        if (!string.IsNullOrWhiteSpace(hint))
        {
            prompt.AppendLine($"User hint: {hint.Trim()}");
        }

        var parts = new List<Part>
        {
            new() { Text = prompt.ToString() },
            Part.FromBytes(image.Bytes, image.MimeType)
        };

        var jsonText = await GenerateStructuredJsonAsync(
            apiKey,
            systemInstruction: "You are an expert clinical nutritionist and food vision analyst for the Ukrainian nutrition app ēdiens. Return accurate, conservative, realistic macronutrient estimates.",
            parts: parts,
            responseJsonSchema: MealPhotoResponseSchema,
            ct: ct);

        try
        {
            var raw = JsonSerializer.Deserialize<MealPhotoGeminiDto>(jsonText, JsonOptions);
            if (raw == null || string.IsNullOrWhiteSpace(raw.DishName))
            {
                throw new GeminiServiceUnavailableException(
                    "Gemini returned an empty or unreadable meal analysis response.",
                    "GEMINI_INVALID_RESPONSE");
            }

            var unit = NormalizeBaseUnit(raw.Unit);
            var quantity = raw.Quantity > 0 ? Math.Round(raw.Quantity, 1) : 100m;
            var components = (raw.Components ?? [])
                .Where(c => !string.IsNullOrWhiteSpace(c.Name))
                .Select(c => new MealPhotoComponentDto(
                    Name: c.Name!.Trim(),
                    Quantity: c.Quantity > 0 ? Math.Round(c.Quantity, 1) : 50m,
                    Unit: NormalizeBaseUnit(c.Unit),
                    Calories: Math.Max(0m, Math.Round(c.Calories, 1)),
                    Protein: Math.Max(0m, Math.Round(c.Protein, 1)),
                    Fat: Math.Max(0m, Math.Round(c.Fat, 1)),
                    Carbs: Math.Max(0m, Math.Round(c.Carbs, 1))))
                .ToList();

            return new MealPhotoAnalysisResponse(
                DishName: raw.DishName.Trim(),
                Quantity: quantity,
                Unit: unit,
                Calories: Math.Max(0m, Math.Round(raw.Calories, 1)),
                Protein: Math.Max(0m, Math.Round(raw.Protein, 1)),
                Fat: Math.Max(0m, Math.Round(raw.Fat, 1)),
                Carbs: Math.Max(0m, Math.Round(raw.Carbs, 1)),
                Confidence: NormalizeConfidence(raw.Confidence),
                SuggestedMealType: NormalizeMealType(raw.SuggestedMealType),
                Assumptions: string.IsNullOrWhiteSpace(raw.Assumptions) ? null : raw.Assumptions.Trim(),
                Components: components,
                IsCached: false);
        }
        catch (GeminiServiceUnavailableException)
        {
            throw;
        }
        catch (JsonException ex)
        {
            _logger.LogWarning(ex, "Failed to parse Gemini meal photo JSON response.");
            throw new GeminiServiceUnavailableException(
                "Gemini returned malformed JSON for meal photo analysis.",
                "GEMINI_INVALID_RESPONSE",
                ex);
        }
    }

    public async Task<ReceiptRawExtractionResult> AnalyzeReceiptPhotosAsync(
        IReadOnlyList<UploadedImageData> images,
        IReadOnlyList<ReceiptCatalogPromptItem> catalog,
        IReadOnlyList<ReceiptShoppingPromptItem> activeShoppingList,
        CancellationToken ct)
    {
        var apiKey = _settings.ResolveApiKey();
        if (string.IsNullOrWhiteSpace(apiKey))
        {
            throw new GeminiServiceUnavailableException(
                "Gemini API key is not configured on the server. Set Gemini__ApiKey or GEMINI_API_KEY.",
                "GEMINI_NOT_CONFIGURED");
        }

        var prompt = new StringBuilder();
        prompt.AppendLine("Extract all line items from the provided grocery receipt image(s).");
        prompt.AppendLine("Rules:");
        prompt.AppendLine("1. Expand Ukrainian/Russian/English supermarket abbreviations into clean Ukrainian product names (e.g. 'МОЛ СЕЛЯНСЬКЕ 2,5% 900Г' -> 'Молоко Селянське 2.5%').");
        prompt.AppendLine("2. Mark non-food lines (plastic bags/пакет, napkins, soap, discounts/знижка, totals, payment lines) with isFood=false.");
        prompt.AppendLine("3. Normalize quantity and unit strictly to g, ml, or pcs (e.g. 0.642 kg -> 642 g; 0.9 l -> 900 ml; 2 x 500 g -> 1000 g; 10 шт -> 10 pcs). If package weight is in the product name (e.g. 900Г, 0.5Л), multiply by count.");
        prompt.AppendLine("4. STRONGLY prefer matching an existing product from CATALOG (return its 1-based matchedCatalogIndex) whenever it is the same grocery item (even if abbreviated or slightly different phrasing). Only set matchedCatalogIndex=0 when no catalog item matches.");
        prompt.AppendLine("5. Match each food item to an item in SHOPPING_LIST (return its 1-based matchedShoppingListIndex) if the receipt item fulfills that shopping list entry; otherwise 0.");
        prompt.AppendLine("6. Provide realistic nutritional values per 100g/100ml, storage location (Fridge/Freezer/Pantry), and shelfLifeDays.");
        prompt.AppendLine();

        prompt.AppendLine("CATALOG (1-based index | Name | Brand | Barcode):");
        if (catalog.Count == 0)
        {
            prompt.AppendLine("(empty)");
        }
        else
        {
            foreach (var p in catalog)
            {
                prompt.Append(p.Index).Append(" | ").Append(p.Name);
                if (!string.IsNullOrWhiteSpace(p.Brand))
                {
                    prompt.Append(" | ").Append(p.Brand);
                }
                if (!string.IsNullOrWhiteSpace(p.Barcode))
                {
                    prompt.Append(" | ").Append(p.Barcode);
                }
                prompt.AppendLine();
            }
        }

        prompt.AppendLine();
        prompt.AppendLine("SHOPPING_LIST (1-based index | ProductName | Quantity Unit):");
        if (activeShoppingList.Count == 0)
        {
            prompt.AppendLine("(empty)");
        }
        else
        {
            foreach (var s in activeShoppingList)
            {
                prompt.Append(s.Index)
                    .Append(" | ")
                    .Append(s.ProductName)
                    .Append(" | ")
                    .Append(s.Quantity)
                    .Append(' ')
                    .AppendLine(s.Unit);
            }
        }

        var parts = new List<Part> { new() { Text = prompt.ToString() } };
        foreach (var img in images)
        {
            parts.Add(Part.FromBytes(img.Bytes, img.MimeType));
        }

        var jsonText = await GenerateStructuredJsonAsync(
            apiKey,
            systemInstruction: "You are a precise grocery receipt OCR and entity-resolution assistant for the Ukrainian kitchen app ēdiens. Avoid duplicate products by matching existing catalog entries accurately.",
            parts: parts,
            responseJsonSchema: ReceiptResponseSchema,
            ct: ct);

        try
        {
            var raw = JsonSerializer.Deserialize<ReceiptGeminiDto>(jsonText, JsonOptions);
            if (raw == null)
            {
                throw new GeminiServiceUnavailableException(
                    "Gemini returned an empty receipt analysis response.",
                    "GEMINI_INVALID_RESPONSE");
            }

            var items = (raw.Items ?? [])
                .Where(i => !string.IsNullOrWhiteSpace(i.RawReceiptText) || !string.IsNullOrWhiteSpace(i.ProposedName))
                .Select(i => new ReceiptExtractedRawItem(
                    RawReceiptText: string.IsNullOrWhiteSpace(i.RawReceiptText) ? (i.ProposedName ?? string.Empty).Trim() : i.RawReceiptText.Trim(),
                    IsFood: i.IsFood,
                    ProposedName: string.IsNullOrWhiteSpace(i.ProposedName) ? (i.RawReceiptText ?? string.Empty).Trim() : i.ProposedName.Trim(),
                    Brand: string.IsNullOrWhiteSpace(i.Brand) ? null : i.Brand.Trim(),
                    Barcode: string.IsNullOrWhiteSpace(i.Barcode) ? null : i.Barcode.Trim(),
                    Quantity: i.Quantity > 0 ? Math.Round(i.Quantity, 2) : 1m,
                    Unit: NormalizeBaseUnit(i.Unit),
                    MatchedCatalogIndex: i.MatchedCatalogIndex > 0 ? i.MatchedCatalogIndex : null,
                    MatchedShoppingListIndex: i.MatchedShoppingListIndex > 0 ? i.MatchedShoppingListIndex : null,
                    MatchConfidence: NormalizeConfidence(i.MatchConfidence),
                    SuggestedLocation: i.SuggestedLocation,
                    SuggestedShelfLifeDays: i.SuggestedShelfLifeDays > 0 ? i.SuggestedShelfLifeDays : null,
                    CaloriesPer100g: i.CaloriesPer100g.HasValue ? Math.Clamp(Math.Round(i.CaloriesPer100g.Value, 1), 0m, 1000m) : null,
                    ProteinPer100g: i.ProteinPer100g.HasValue ? Math.Clamp(Math.Round(i.ProteinPer100g.Value, 1), 0m, 100m) : null,
                    FatPer100g: i.FatPer100g.HasValue ? Math.Clamp(Math.Round(i.FatPer100g.Value, 1), 0m, 100m) : null,
                    CarbsPer100g: i.CarbsPer100g.HasValue ? Math.Clamp(Math.Round(i.CarbsPer100g.Value, 1), 0m, 100m) : null))
                .ToList();

            return new ReceiptRawExtractionResult(
                StoreName: string.IsNullOrWhiteSpace(raw.StoreName) ? null : raw.StoreName.Trim(),
                Items: items);
        }
        catch (GeminiServiceUnavailableException)
        {
            throw;
        }
        catch (JsonException ex)
        {
            _logger.LogWarning(ex, "Failed to parse Gemini receipt JSON response.");
            throw new GeminiServiceUnavailableException(
                "Gemini returned malformed JSON for receipt analysis.",
                "GEMINI_INVALID_RESPONSE",
                ex);
        }
    }

    private async Task<string> GenerateStructuredJsonAsync(
        string apiKey,
        string systemInstruction,
        List<Part> parts,
        JsonNode responseJsonSchema,
        CancellationToken ct)
    {
        var timeoutSeconds = Math.Clamp(_settings.TimeoutSeconds, 5, 120);
        using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeoutCts.CancelAfter(TimeSpan.FromSeconds(timeoutSeconds));

        var model = string.IsNullOrWhiteSpace(_settings.Model) ? "gemini-3.8-flash" : _settings.Model.Trim();

        try
        {
            await using var client = new Client(apiKey: apiKey);

            var content = new Content
            {
                Role = "user",
                Parts = parts
            };

            var config = new GenerateContentConfig
            {
                SystemInstruction = new Content
                {
                    Parts = [new Part { Text = systemInstruction }]
                },
                Temperature = 0.1f,
                ResponseMimeType = "application/json",
                ResponseJsonSchema = responseJsonSchema
            };

            var response = await client.Models.GenerateContentAsync(
                model: model,
                contents: content,
                config: config,
                cancellationToken: timeoutCts.Token);

            var text = response?.Candidates?
                .FirstOrDefault()?.Content?.Parts?
                .FirstOrDefault(p => !string.IsNullOrWhiteSpace(p.Text))?.Text;

            if (string.IsNullOrWhiteSpace(text))
            {
                throw new GeminiServiceUnavailableException(
                    "Gemini did not return any text content.",
                    "GEMINI_EMPTY_RESPONSE");
            }

            return text;
        }
        catch (GeminiServiceUnavailableException)
        {
            throw;
        }
        catch (OperationCanceledException ex) when (!ct.IsCancellationRequested)
        {
            _logger.LogWarning(ex, "Gemini request timed out after {TimeoutSeconds}s (model {Model}).", timeoutSeconds, model);
            throw new GeminiServiceUnavailableException(
                "Gemini AI analysis timed out. Please try again with a clearer photo.",
                "GEMINI_TIMEOUT",
                ex);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Gemini API call failed (model {Model}).", model);
            throw new GeminiServiceUnavailableException(
                "Gemini AI service is temporarily unavailable. Please try again later.",
                "GEMINI_UPSTREAM_ERROR",
                ex);
        }
    }

    private static string NormalizeBaseUnit(string? unit) =>
        (unit ?? string.Empty).Trim().ToLowerInvariant() switch
        {
            "ml" or "мл" => "ml",
            "pcs" or "шт" => "pcs",
            _ => "g"
        };

    private static string NormalizeConfidence(string? confidence) =>
        (confidence ?? string.Empty).Trim().ToLowerInvariant() switch
        {
            "high" => "high",
            "low" => "low",
            _ => "medium"
        };

    private static string? NormalizeMealType(string? mealType) =>
        (mealType ?? string.Empty).Trim().ToLowerInvariant() switch
        {
            "breakfast" => "Breakfast",
            "lunch" => "Lunch",
            "dinner" => "Dinner",
            "snack" => "Snack",
            _ => null
        };

    private sealed class MealPhotoGeminiDto
    {
        public string? DishName { get; set; }
        public decimal Quantity { get; set; }
        public string? Unit { get; set; }
        public decimal Calories { get; set; }
        public decimal Protein { get; set; }
        public decimal Fat { get; set; }
        public decimal Carbs { get; set; }
        public string? Confidence { get; set; }
        public string? SuggestedMealType { get; set; }
        public string? Assumptions { get; set; }
        public List<MealPhotoComponentGeminiDto>? Components { get; set; }
    }

    private sealed class MealPhotoComponentGeminiDto
    {
        public string? Name { get; set; }
        public decimal Quantity { get; set; }
        public string? Unit { get; set; }
        public decimal Calories { get; set; }
        public decimal Protein { get; set; }
        public decimal Fat { get; set; }
        public decimal Carbs { get; set; }
    }

    private sealed class ReceiptGeminiDto
    {
        public string? StoreName { get; set; }
        public List<ReceiptItemGeminiDto>? Items { get; set; }
    }

    private sealed class ReceiptItemGeminiDto
    {
        public string? RawReceiptText { get; set; }
        public bool IsFood { get; set; }
        public string? ProposedName { get; set; }
        public string? Brand { get; set; }
        public string? Barcode { get; set; }
        public decimal Quantity { get; set; }
        public string? Unit { get; set; }
        public int MatchedCatalogIndex { get; set; }
        public int MatchedShoppingListIndex { get; set; }
        public string? MatchConfidence { get; set; }
        public string? SuggestedLocation { get; set; }
        public int SuggestedShelfLifeDays { get; set; }
        public decimal? CaloriesPer100g { get; set; }
        public decimal? ProteinPer100g { get; set; }
        public decimal? FatPer100g { get; set; }
        public decimal? CarbsPer100g { get; set; }
    }
}
