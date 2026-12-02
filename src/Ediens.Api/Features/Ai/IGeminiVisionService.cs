namespace Ediens.Api.Features.Ai;

public interface IGeminiVisionService
{
    Task<MealPhotoAnalysisResponse> AnalyzeMealPhotoAsync(
        UploadedImageData image,
        string? hint,
        CancellationToken ct);

    Task<ReceiptRawExtractionResult> AnalyzeReceiptPhotosAsync(
        IReadOnlyList<UploadedImageData> images,
        IReadOnlyList<ReceiptCatalogPromptItem> catalog,
        IReadOnlyList<ReceiptShoppingPromptItem> activeShoppingList,
        CancellationToken ct);
}

public sealed class GeminiServiceUnavailableException : Exception
{
    public string ReasonCode { get; }

    public GeminiServiceUnavailableException(string message, string reasonCode = "GEMINI_UNAVAILABLE", Exception? innerException = null)
        : base(message, innerException)
    {
        ReasonCode = reasonCode;
    }
}
