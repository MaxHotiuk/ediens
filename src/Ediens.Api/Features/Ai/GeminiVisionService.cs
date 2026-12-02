using System.Collections.Concurrent;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using Google.GenAI;
using Google.GenAI.Types;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace Ediens.Api.Features.Ai;

public sealed class GeminiVisionService : IGeminiVisionService, IDisposable
{
    private static readonly TimeSpan ModelCooldownDuration = TimeSpan.FromMinutes(2);

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNameCaseInsensitive = true,
        NumberHandling = JsonNumberHandling.AllowReadingFromString
    };

    private static readonly JsonNode MealPhotoResponseSchema = JsonNode.Parse("""
        {
          "type": "object",
          "properties": {
            "dishName": { "type": "string" },
            "quantity": { "type": "number" },
            "unit": { "type": "string", "enum": ["g", "ml", "pcs"] },
            "calories": { "type": "number" },
            "protein": { "type": "number" },
            "fat": { "type": "number" },
            "carbs": { "type": "number" },
            "confidence": { "type": "string", "enum": ["high", "medium", "low"] },
            "suggestedMealType": { "type": "string", "enum": ["Breakfast", "Lunch", "Dinner", "Snack"] },
            "assumptions": { "type": "string" },
            "components": {
              "type": "array",
              "items": {
                "type": "object",
                "properties": {
                  "name": { "type": "string" },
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
            "storeName": { "type": "string" },
            "items": {
              "type": "array",
              "items": {
                "type": "object",
                "properties": {
                  "rawReceiptText": { "type": "string" },
                  "isFood": { "type": "boolean" },
                  "proposedName": { "type": "string" },
                  "brand": { "type": "string" },
                  "barcode": { "type": "string" },
                  "quantity": { "type": "number" },
                  "unit": { "type": "string", "enum": ["g", "ml", "pcs"] },
                  "matchedCatalogIndex": { "type": "integer" },
                  "matchedShoppingListIndex": { "type": "integer" },
                  "matchConfidence": { "type": "string", "enum": ["high", "medium", "low"] },
                  "suggestedLocation": { "type": "string", "enum": ["Fridge", "Freezer", "Pantry"] },
                  "suggestedShelfLifeDays": { "type": "integer" },
                  "caloriesPer100g": { "type": "number" },
                  "proteinPer100g": { "type": "number" },
                  "fatPer100g": { "type": "number" },
                  "carbsPer100g": { "type": "number" }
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
    private readonly ConcurrentDictionary<string, DateTime> _modelCooldownUntilUtc = new(StringComparer.OrdinalIgnoreCase);
    private readonly object _clientLock = new();
    private Client? _cachedClient;
    private string? _cachedApiKey;

    public GeminiVisionService(
        IOptions<GeminiSettings> settings,
        ILogger<GeminiVisionService> logger)
    {
        _settings = settings.Value;
        _logger = logger;
    }

    public void Dispose()
    {
        lock (_clientLock)
        {
            _cachedClient?.Dispose();
            _cachedClient = null;
            _cachedApiKey = null;
        }
    }

    private Client GetOrCreateClient(string apiKey)
    {
        lock (_clientLock)
        {
            if (_cachedClient != null && string.Equals(_cachedApiKey, apiKey, StringComparison.Ordinal))
            {
                return _cachedClient;
            }

            _cachedClient?.Dispose();
            _cachedClient = new Client(apiKey: apiKey);
            _cachedApiKey = apiKey;
            return _cachedClient;
        }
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

        var prompt = new StringBuilder(220);
        prompt.Append("Estimate macros for the visible meal portion. Ukrainian names/assumptions (<=1 short sentence). Max 5 main components whose macros sum to totals.");
        if (!string.IsNullOrWhiteSpace(hint))
        {
            prompt.Append(" Hint: ").Append(hint.Trim());
        }

        var parts = new List<Part>(2)
        {
            new() { Text = prompt.ToString() },
            Part.FromBytes(image.Bytes, image.MimeType)
        };

        var jsonText = await GenerateStructuredJsonAsync(
            apiKey,
            systemInstruction: "Food nutrition vision analyzer for Ukrainian app ēdiens. Return concise realistic JSON.",
            parts: parts,
            responseJsonSchema: MealPhotoResponseSchema,
            maxOutputTokens: 700,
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

        var prompt = new StringBuilder(512 + catalog.Count * 36 + activeShoppingList.Count * 28);
        prompt.AppendLine("Extract receipt lines to JSON:");
        prompt.AppendLine("- Expand abbreviations to clean Ukrainian proposedName; mark non-food/bags/discounts isFood=false.");
        prompt.AppendLine("- Normalize qty/unit to g, ml, or pcs (0.642kg->642 g; 2x0.5l->1000 ml).");
        prompt.AppendLine("- Prefer existing CATALOG 1-based index (matchedCatalogIndex) when same product; 0 if new.");
        prompt.AppendLine("- Match SHOPPING_LIST 1-based index (matchedShoppingListIndex) if fulfilled; 0 if none.");
        prompt.AppendLine("- Estimate kcal/P/F/C per 100g, location (Fridge/Freezer/Pantry), shelfLifeDays.");

        if (catalog.Count > 0)
        {
            prompt.AppendLine("CATALOG:");
            foreach (var p in catalog)
            {
                prompt.Append(p.Index).Append('|').Append(p.Name);
                if (!string.IsNullOrWhiteSpace(p.Brand))
                {
                    prompt.Append('|').Append(p.Brand);
                }
                if (!string.IsNullOrWhiteSpace(p.Barcode))
                {
                    prompt.Append('|').Append(p.Barcode);
                }
                prompt.Append('\n');
            }
        }

        if (activeShoppingList.Count > 0)
        {
            prompt.AppendLine("SHOPPING_LIST:");
            foreach (var s in activeShoppingList)
            {
                prompt.Append(s.Index)
                    .Append('|')
                    .Append(s.ProductName)
                    .Append('|')
                    .Append(s.Quantity)
                    .Append(s.Unit)
                    .Append('\n');
            }
        }

        var parts = new List<Part>(images.Count + 1) { new() { Text = prompt.ToString() } };
        foreach (var img in images)
        {
            parts.Add(Part.FromBytes(img.Bytes, img.MimeType));
        }

        var jsonText = await GenerateStructuredJsonAsync(
            apiKey,
            systemInstruction: "Fast grocery receipt OCR & catalog matcher for Ukrainian app ēdiens. Avoid duplicate products.",
            parts: parts,
            responseJsonSchema: ReceiptResponseSchema,
            maxOutputTokens: 2500,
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
        int maxOutputTokens,
        CancellationToken ct)
    {
        var timeoutSeconds = Math.Clamp(_settings.TimeoutSeconds, 5, 120);
        using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeoutCts.CancelAfter(TimeSpan.FromSeconds(timeoutSeconds));

        var primaryModel = string.IsNullOrWhiteSpace(_settings.Model) ? "gemini-3.8-flash" : _settings.Model.Trim();
        var allModels = new List<string> { primaryModel };
        if (_settings.FallbackModels != null)
        {
            foreach (var fallback in _settings.FallbackModels)
            {
                if (!string.IsNullOrWhiteSpace(fallback) &&
                    !allModels.Contains(fallback.Trim(), StringComparer.OrdinalIgnoreCase))
                {
                    allModels.Add(fallback.Trim());
                }
            }
        }

        // Prioritize models not currently in transient 503 cooldown
        var nowUtc = DateTime.UtcNow;
        var candidateModels = allModels
            .OrderBy(m => _modelCooldownUntilUtc.TryGetValue(m, out var until) && until > nowUtc ? 1 : 0)
            .ToList();

        try
        {
            var client = GetOrCreateClient(apiKey);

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
                MaxOutputTokens = maxOutputTokens,
                ResponseMimeType = "application/json",
                ResponseJsonSchema = responseJsonSchema,
                ThinkingConfig = new ThinkingConfig
                {
                    ThinkingLevel = ThinkingLevel.Low,
                    IncludeThoughts = false
                }
            };

            Exception? lastTransientError = null;
            for (var i = 0; i < candidateModels.Count; i++)
            {
                var model = candidateModels[i];
                try
                {
                    GenerateContentResponse response;
                    try
                    {
                        response = await client.Models.GenerateContentAsync(
                            model: model,
                            contents: content,
                            config: config,
                            cancellationToken: timeoutCts.Token);
                    }
                    catch (ClientError ex) when (ex.Message.Contains("Thinking", StringComparison.OrdinalIgnoreCase))
                    {
                        _logger.LogWarning(ex, "Model {Model} rejected ThinkingConfig; retrying without ThinkingConfig.", model);
                        config.ThinkingConfig = null;
                        response = await client.Models.GenerateContentAsync(
                            model: model,
                            contents: content,
                            config: config,
                            cancellationToken: timeoutCts.Token);
                    }

                    var text = response?.Candidates?
                        .FirstOrDefault()?.Content?.Parts?
                        .FirstOrDefault(p => !string.IsNullOrWhiteSpace(p.Text))?.Text;

                    if (string.IsNullOrWhiteSpace(text))
                    {
                        throw new GeminiServiceUnavailableException(
                            "Gemini did not return any text content.",
                            "GEMINI_EMPTY_RESPONSE");
                    }

                    _modelCooldownUntilUtc.TryRemove(model, out _);
                    return text;
                }
                catch (ServerError ex) when (i < candidateModels.Count - 1)
                {
                    lastTransientError = ex;
                    _modelCooldownUntilUtc[model] = DateTime.UtcNow.Add(ModelCooldownDuration);
                    _logger.LogWarning(
                        ex,
                        "Gemini model {Model} returned transient server error; cooling down for {Minutes}m and failing over to {NextModel}.",
                        model,
                        ModelCooldownDuration.TotalMinutes,
                        candidateModels[i + 1]);
                }
            }

            throw new GeminiServiceUnavailableException(
                "Gemini AI service is temporarily experiencing high demand. Please try again shortly.",
                "GEMINI_UPSTREAM_ERROR",
                lastTransientError);
        }
        catch (GeminiServiceUnavailableException)
        {
            throw;
        }
        catch (OperationCanceledException ex) when (!ct.IsCancellationRequested)
        {
            _logger.LogWarning(ex, "Gemini request timed out after {TimeoutSeconds}s (model {Model}).", timeoutSeconds, primaryModel);
            throw new GeminiServiceUnavailableException(
                "Gemini AI analysis timed out. Please try again with a clearer photo.",
                "GEMINI_TIMEOUT",
                ex);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Gemini API call failed (model {Model}).", primaryModel);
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
