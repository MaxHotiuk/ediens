using Ediens.Api.Common.Errors;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Authorization.Policy;
using Microsoft.AspNetCore.Http;

namespace Ediens.Api.Features.Auth;

/// <summary>
/// Повертає RFC 9457 ProblemDetails для 401/403 відповідей ASP.NET Core Authorization Middleware.
/// </summary>
public sealed class EdiensAuthorizationMiddlewareResultHandler : IAuthorizationMiddlewareResultHandler
{
    private readonly AuthorizationMiddlewareResultHandler _defaultHandler = new();

    public async Task HandleAsync(
        RequestDelegate next,
        HttpContext context,
        AuthorizationPolicy policy,
        PolicyAuthorizationResult authorizeResult)
    {
        if (authorizeResult.Forbidden && !context.Response.HasStarted)
        {
            var problem = EdiensResults.Forbidden(
                context.Request.Path,
                "You do not have permission to perform this action.");
            await problem.ExecuteAsync(context);
            return;
        }

        if (authorizeResult.Challenged && !context.Response.HasStarted)
        {
            var problem = EdiensResults.Unauthorized(context.Request.Path);
            await problem.ExecuteAsync(context);
            return;
        }

        await _defaultHandler.HandleAsync(next, context, policy, authorizeResult);
    }
}
