namespace Ediens.Api.Features.Ai;

public sealed class GeminiSettings
{
    public const string SectionName = "Gemini";

    public string ApiKey { get; set; } = string.Empty;
    public string Model { get; set; } = "gemini-3.8-flash";
    public List<string> FallbackModels { get; set; } = ["gemini-3.6-flash", "gemini-3.5-flash-lite"];
    public int TimeoutSeconds { get; set; } = 45;
    public long MaxImageBytes { get; set; } = 8 * 1024 * 1024; // 8 MB per image
    public int MaxReceiptImages { get; set; } = 4;

    public string ResolveApiKey()
    {
        if (!string.IsNullOrWhiteSpace(ApiKey))
        {
            return ApiKey.Trim();
        }

        return (Environment.GetEnvironmentVariable("GEMINI_API_KEY") ?? string.Empty).Trim();
    }
}
