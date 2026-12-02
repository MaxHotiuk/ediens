using System.Security.Claims;
using Ediens.Api.Common.Errors;
using Microsoft.AspNetCore.Http;

namespace Ediens.Api.Features.Common;

/// <summary>
/// Допоміжний клас для отримання ідентифікатора автентифікованого користувача виключно з перевірених JWT claims.
/// </summary>
public static class UserContext
{
    public static Guid GetCurrentUserId(HttpContext context)
    {
        if (context.User.Identity?.IsAuthenticated != true)
        {
            throw new UnauthorizedException();
        }

        var subClaim = context.User.FindFirst(ClaimTypes.NameIdentifier)?.Value
                    ?? context.User.FindFirst("sub")?.Value;

        if (Guid.TryParse(subClaim, out var claimGuid))
        {
            return claimGuid;
        }

        throw new UnauthorizedException("Authenticated user token is missing a valid subject claim.");
    }
}
