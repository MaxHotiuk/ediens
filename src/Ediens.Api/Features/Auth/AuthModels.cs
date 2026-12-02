using System.Text.Json.Serialization;
using Ediens.Api.Features.Households;

namespace Ediens.Api.Features.Auth;

public record RegisterRequest(
    [property: JsonPropertyName("email")] string Email,
    [property: JsonPropertyName("password")] string Password,
    [property: JsonPropertyName("displayName")] string? DisplayName = null,
    [property: JsonPropertyName("inviteCode")] string? InviteCode = null
);

public record LoginRequest(
    [property: JsonPropertyName("email")] string Email,
    [property: JsonPropertyName("password")] string Password
);

public record AuthUserDto(
    [property: JsonPropertyName("id")] Guid Id,
    [property: JsonPropertyName("email")] string Email,
    [property: JsonPropertyName("displayName")] string? DisplayName
);

public record AuthResponse(
    [property: JsonPropertyName("accessToken")] string AccessToken,
    [property: JsonPropertyName("expiresAt")] DateTime ExpiresAt,
    [property: JsonPropertyName("user")] AuthUserDto User,
    [property: JsonPropertyName("households")] List<HouseholdSummaryResponse> Households
);

public record AuthMeResponse(
    [property: JsonPropertyName("user")] AuthUserDto User,
    [property: JsonPropertyName("households")] List<HouseholdSummaryResponse> Households
);

public record UpdateProfileRequest(
    [property: JsonPropertyName("email")] string? Email = null,
    [property: JsonPropertyName("displayName")] string? DisplayName = null
);
