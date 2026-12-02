using System.Security.Cryptography;
using Ediens.Api.Common.Errors;
using Ediens.Api.Data;
using Ediens.Api.Entities;
using Ediens.Api.Features.Common;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;

namespace Ediens.Api.Features.Households;

public static class HouseholdEndpoints
{
    private const string InviteCodeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    private const int InviteCodeLength = 8;

    private static readonly string[] ValidRoles =
    [
        HouseholdAccessValidator.RoleOwner,
        HouseholdAccessValidator.RoleMember,
        HouseholdAccessValidator.RoleGuest
    ];

    public static IEndpointRouteBuilder MapHouseholdEndpoints(this IEndpointRouteBuilder endpoints)
    {
        var group = endpoints.MapGroup("/api/v1/households")
            .WithTags("Households");

        // 1. GET /api/v1/households — перелік домогосподарств поточного користувача
        group.MapGet("", async (
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);

            var memberships = await db.HouseholdMembers
                .Include(m => m.Household)
                .ThenInclude(h => h.Members)
                .Where(m => m.UserId == userId)
                .ToListAsync(ct);

            var result = memberships
                .Select(m => ToSummaryResponse(m.Household, m.Role, m.Household.Members.Count))
                .ToList();

            return Results.Ok(result);
        })
        .WithName("GetHouseholds")
        .WithSummary("Отримати перелік домогосподарств поточного користувача");

        // 2. POST /api/v1/households — створення нового домогосподарства (поточний користувач стає Owner)
        group.MapPost("", async (
            CreateHouseholdRequest request,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);

            if (!await db.Users.AnyAsync(u => u.Id == userId, ct))
            {
                return EdiensResults.Unauthorized(
                    context.Request.Path,
                    "Authenticated user account was not found.");
            }

            var validationError = ValidateHouseholdName(request?.Name, context.Request.Path);
            if (validationError != null)
            {
                return validationError;
            }

            var now = DateTime.UtcNow;
            var inviteCode = await GenerateUniqueInviteCodeAsync(db, ct);

            var household = new Household
            {
                Id = Guid.NewGuid(),
                Name = request!.Name.Trim(),
                InviteCode = inviteCode,
                CreatedAt = now,
                UpdatedAt = now
            };

            var membership = new HouseholdMember
            {
                HouseholdId = household.Id,
                UserId = userId,
                Role = HouseholdAccessValidator.RoleOwner,
                JoinedAt = now
            };

            db.Households.Add(household);
            db.HouseholdMembers.Add(membership);
            await db.SaveChangesAsync(ct);

            return Results.Created(
                $"/api/v1/households/{household.Id}",
                ToSummaryResponse(household, membership.Role, 1));
        })
        .WithName("CreateHousehold")
        .WithSummary("Створити нове домогосподарство");

        // 3. GET /api/v1/households/{id} — детальне домогосподарство
        group.MapGet("/{id:guid}", async (
            Guid id,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);

            var membership = await db.HouseholdMembers
                .Include(m => m.Household)
                .ThenInclude(h => h.Members)
                .FirstOrDefaultAsync(m => m.HouseholdId == id && m.UserId == userId, ct);

            if (membership == null)
            {
                var exists = await db.Households.AnyAsync(h => h.Id == id, ct);
                if (!exists)
                {
                    return EdiensResults.NotFound(
                        context.Request.Path,
                        $"Household '{id}' could not be found.",
                        resourceType: "Household",
                        resourceId: id.ToString());
                }

                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user is not a registered member of household '{id}'.",
                    householdId: id,
                    requiredRole: HouseholdAccessValidator.RoleMember);
            }

            return Results.Ok(ToSummaryResponse(membership.Household, membership.Role, membership.Household.Members.Count));
        })
        .WithName("GetHouseholdById")
        .WithSummary("Отримати інформацію про конкретне домогосподарство");

        // 4. PATCH /api/v1/households/{id} — перейменування домогосподарства (лише Owner)
        group.MapPatch("/{id:guid}", async (
            Guid id,
            UpdateHouseholdRequest request,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);

            var validationError = ValidateHouseholdName(request?.Name, context.Request.Path);
            if (validationError != null)
            {
                return validationError;
            }

            var household = await db.Households
                .Include(h => h.Members)
                .FirstOrDefaultAsync(h => h.Id == id, ct);

            if (household == null)
            {
                return EdiensResults.NotFound(
                    context.Request.Path,
                    $"Household '{id}' could not be found.",
                    resourceType: "Household",
                    resourceId: id.ToString());
            }

            if (!await HouseholdAccessValidator.IsOwnerAsync(db, id, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"Only household owners can update household '{id}'.",
                    householdId: id,
                    requiredRole: HouseholdAccessValidator.RoleOwner);
            }

            household.Name = request!.Name.Trim();
            household.UpdatedAt = DateTime.UtcNow;
            await db.SaveChangesAsync(ct);

            return Results.Ok(ToSummaryResponse(household, HouseholdAccessValidator.RoleOwner, household.Members.Count));
        })
        .WithName("UpdateHousehold")
        .WithSummary("Оновити назву домогосподарства");

        // 5. DELETE /api/v1/households/{id} — видалення домогосподарства (лише Owner)
        group.MapDelete("/{id:guid}", async (
            Guid id,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);

            var household = await db.Households.FirstOrDefaultAsync(h => h.Id == id, ct);
            if (household == null)
            {
                return EdiensResults.NotFound(
                    context.Request.Path,
                    $"Household '{id}' could not be found.",
                    resourceType: "Household",
                    resourceId: id.ToString());
            }

            if (!await HouseholdAccessValidator.IsOwnerAsync(db, id, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"Only household owners can delete household '{id}'.",
                    householdId: id,
                    requiredRole: HouseholdAccessValidator.RoleOwner);
            }

            db.Households.Remove(household);
            await db.SaveChangesAsync(ct);

            return Results.NoContent();
        })
        .WithName("DeleteHousehold")
        .WithSummary("Видалити домогосподарство");

        // 6. POST /api/v1/households/{id}/invite-code/regenerate — регенерація коду запрошення (лише Owner)
        group.MapPost("/{id:guid}/invite-code/regenerate", async (
            Guid id,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);

            var household = await db.Households
                .Include(h => h.Members)
                .FirstOrDefaultAsync(h => h.Id == id, ct);

            if (household == null)
            {
                return EdiensResults.NotFound(
                    context.Request.Path,
                    $"Household '{id}' could not be found.",
                    resourceType: "Household",
                    resourceId: id.ToString());
            }

            if (!await HouseholdAccessValidator.IsOwnerAsync(db, id, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"Only household owners can regenerate the invite code for household '{id}'.",
                    householdId: id,
                    requiredRole: HouseholdAccessValidator.RoleOwner);
            }

            household.InviteCode = await GenerateUniqueInviteCodeAsync(db, ct, excludeCode: household.InviteCode);
            household.UpdatedAt = DateTime.UtcNow;
            await db.SaveChangesAsync(ct);

            return Results.Ok(ToSummaryResponse(household, HouseholdAccessValidator.RoleOwner, household.Members.Count));
        })
        .WithName("RegenerateHouseholdInviteCode")
        .WithSummary("Згенерувати новий код запрошення для домогосподарства");

        // 7. POST /api/v1/households/join — приєднання до домогосподарства за кодом запрошення
        group.MapPost("/join", async (
            JoinHouseholdRequest request,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            if (request == null || string.IsNullOrWhiteSpace(request.InviteCode))
            {
                return EdiensResults.ValidationProblem(
                    context.Request.Path,
                    detail: "Код запрошення не може бути порожнім.",
                    errors: new Dictionary<string, string[]>
                    {
                        ["inviteCode"] = ["Invite code is required."]
                    });
            }

            var userId = UserContext.GetCurrentUserId(context);
            if (!await db.Users.AnyAsync(u => u.Id == userId, ct))
            {
                return EdiensResults.Unauthorized(
                    context.Request.Path,
                    "Authenticated user account was not found.");
            }

            var cleanCode = request.InviteCode.Trim();
            var household = await db.Households
                .Include(h => h.Members)
                .FirstOrDefaultAsync(h => h.InviteCode.ToUpper() == cleanCode.ToUpper(), ct);

            if (household == null)
            {
                return EdiensResults.NotFound(
                    context.Request.Path,
                    $"Household with invite code '{cleanCode}' could not be found.",
                    resourceType: "Household",
                    resourceId: cleanCode);
            }

            var membership = await db.HouseholdMembers
                .FirstOrDefaultAsync(m => m.HouseholdId == household.Id && m.UserId == userId, ct);

            if (membership == null)
            {
                membership = new HouseholdMember
                {
                    HouseholdId = household.Id,
                    UserId = userId,
                    Role = HouseholdAccessValidator.RoleMember,
                    JoinedAt = DateTime.UtcNow
                };
                db.HouseholdMembers.Add(membership);
                await db.SaveChangesAsync(ct);
            }

            var membersCount = await db.HouseholdMembers.CountAsync(m => m.HouseholdId == household.Id, ct);

            return Results.Ok(ToSummaryResponse(household, membership.Role, membersCount));
        })
        .WithName("JoinHousehold")
        .WithSummary("Приєднатися до домогосподарства за кодом запрошення");

        // 8. GET /api/v1/households/{id}/members — перелік учасників домогосподарства
        group.MapGet("/{id:guid}/members", async (
            Guid id,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);

            var householdExists = await db.Households.AnyAsync(h => h.Id == id, ct);
            if (!householdExists)
            {
                return EdiensResults.NotFound(
                    context.Request.Path,
                    $"Household '{id}' could not be found.",
                    resourceType: "Household",
                    resourceId: id.ToString());
            }

            if (!await HouseholdAccessValidator.IsMemberAsync(db, id, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"The authenticated user is not a registered member of household '{id}'.",
                    householdId: id,
                    requiredRole: HouseholdAccessValidator.RoleMember);
            }

            var members = await db.HouseholdMembers
                .Include(m => m.User)
                .Where(m => m.HouseholdId == id)
                .OrderBy(m => m.JoinedAt)
                .Select(m => new HouseholdMemberResponse(
                    m.UserId,
                    m.User.DisplayName,
                    m.User.Email,
                    m.Role,
                    m.JoinedAt
                ))
                .ToListAsync(ct);

            return Results.Ok(members);
        })
        .WithName("GetHouseholdMembers")
        .WithSummary("Отримати перелік учасників домогосподарства");

        // 9. PATCH /api/v1/households/{id}/members/{memberUserId} — зміна ролі учасника (лише Owner)
        group.MapPatch("/{id:guid}/members/{memberUserId:guid}", async (
            Guid id,
            Guid memberUserId,
            UpdateHouseholdMemberRoleRequest request,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);

            var normalizedRole = ValidRoles.FirstOrDefault(
                r => string.Equals(r, request?.Role?.Trim(), StringComparison.OrdinalIgnoreCase));
            if (normalizedRole == null)
            {
                return EdiensResults.ValidationProblem(
                    context.Request.Path,
                    errors: new Dictionary<string, string[]>
                    {
                        ["role"] = [$"Role '{request?.Role}' is invalid. Permitted: Owner, Member, Guest."]
                    });
            }

            var householdExists = await db.Households.AnyAsync(h => h.Id == id, ct);
            if (!householdExists)
            {
                return EdiensResults.NotFound(
                    context.Request.Path,
                    $"Household '{id}' could not be found.",
                    resourceType: "Household",
                    resourceId: id.ToString());
            }

            if (!await HouseholdAccessValidator.IsOwnerAsync(db, id, userId, ct))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    $"Only household owners can manage member roles in household '{id}'.",
                    householdId: id,
                    requiredRole: HouseholdAccessValidator.RoleOwner);
            }

            var targetMember = await db.HouseholdMembers
                .Include(m => m.User)
                .FirstOrDefaultAsync(m => m.HouseholdId == id && m.UserId == memberUserId, ct);

            if (targetMember == null)
            {
                return EdiensResults.NotFound(
                    context.Request.Path,
                    $"Member '{memberUserId}' was not found in household '{id}'.",
                    resourceType: "HouseholdMember",
                    resourceId: memberUserId.ToString());
            }

            if (string.Equals(targetMember.Role, HouseholdAccessValidator.RoleOwner, StringComparison.OrdinalIgnoreCase)
                && !string.Equals(normalizedRole, HouseholdAccessValidator.RoleOwner, StringComparison.OrdinalIgnoreCase))
            {
                var ownerCount = await db.HouseholdMembers.CountAsync(
                    m => m.HouseholdId == id && m.Role == HouseholdAccessValidator.RoleOwner, ct);
                if (ownerCount <= 1)
                {
                    return EdiensResults.ValidationProblem(
                        context.Request.Path,
                        errors: new Dictionary<string, string[]>
                        {
                            ["role"] = ["Cannot demote the last Owner of the household."]
                        });
                }
            }

            targetMember.Role = normalizedRole;
            await db.SaveChangesAsync(ct);

            return Results.Ok(new HouseholdMemberResponse(
                targetMember.UserId,
                targetMember.User.DisplayName,
                targetMember.User.Email,
                targetMember.Role,
                targetMember.JoinedAt));
        })
        .WithName("UpdateHouseholdMemberRole")
        .WithSummary("Змінити роль учасника домогосподарства");

        // 10. DELETE /api/v1/households/{id}/members/{memberUserId} — видалення учасника або вихід з домогосподарства
        group.MapDelete("/{id:guid}/members/{memberUserId:guid}", async (
            Guid id,
            Guid memberUserId,
            HttpContext context,
            EdiensDbContext db,
            CancellationToken ct) =>
        {
            var userId = UserContext.GetCurrentUserId(context);

            var householdExists = await db.Households.AnyAsync(h => h.Id == id, ct);
            if (!householdExists)
            {
                return EdiensResults.NotFound(
                    context.Request.Path,
                    $"Household '{id}' could not be found.",
                    resourceType: "Household",
                    resourceId: id.ToString());
            }

            var isSelf = memberUserId == userId;
            var isOwner = await HouseholdAccessValidator.IsOwnerAsync(db, id, userId, ct);
            var isCallerMember = isOwner || await HouseholdAccessValidator.IsMemberAsync(db, id, userId, ct);

            if (!isOwner && !(isSelf && isCallerMember))
            {
                return EdiensResults.Forbidden(
                    context.Request.Path,
                    isSelf
                        ? $"The authenticated user is not a registered member of household '{id}'."
                        : $"Only household owners can remove other members from household '{id}'.",
                    householdId: id,
                    requiredRole: isSelf ? HouseholdAccessValidator.RoleMember : HouseholdAccessValidator.RoleOwner);
            }

            var targetMember = await db.HouseholdMembers
                .FirstOrDefaultAsync(m => m.HouseholdId == id && m.UserId == memberUserId, ct);

            if (targetMember == null)
            {
                return EdiensResults.NotFound(
                    context.Request.Path,
                    $"Member '{memberUserId}' was not found in household '{id}'.",
                    resourceType: "HouseholdMember",
                    resourceId: memberUserId.ToString());
            }

            if (string.Equals(targetMember.Role, HouseholdAccessValidator.RoleOwner, StringComparison.OrdinalIgnoreCase))
            {
                var ownerCount = await db.HouseholdMembers.CountAsync(
                    m => m.HouseholdId == id && m.Role == HouseholdAccessValidator.RoleOwner, ct);
                if (ownerCount <= 1)
                {
                    return EdiensResults.ValidationProblem(
                        context.Request.Path,
                        errors: new Dictionary<string, string[]>
                        {
                            ["memberUserId"] = ["Cannot remove the last Owner from the household."]
                        });
                }
            }

            db.HouseholdMembers.Remove(targetMember);
            await db.SaveChangesAsync(ct);

            return Results.NoContent();
        })
        .WithName("RemoveHouseholdMember")
        .WithSummary("Видалити учасника або вийти з домогосподарства");

        return endpoints;
    }

    private static IResult? ValidateHouseholdName(string? name, PathString requestPath)
    {
        if (string.IsNullOrWhiteSpace(name))
        {
            return EdiensResults.ValidationProblem(
                requestPath,
                errors: new Dictionary<string, string[]>
                {
                    ["name"] = ["Household name is required."]
                });
        }

        if (name.Trim().Length > 150)
        {
            return EdiensResults.ValidationProblem(
                requestPath,
                errors: new Dictionary<string, string[]>
                {
                    ["name"] = ["Household name cannot exceed 150 characters."]
                });
        }

        return null;
    }

    private static HouseholdSummaryResponse ToSummaryResponse(Household household, string role, int membersCount)
    {
        var maskedInviteCode = string.Equals(role, HouseholdAccessValidator.RoleGuest, StringComparison.OrdinalIgnoreCase)
            ? string.Empty
            : household.InviteCode;

        return new HouseholdSummaryResponse(
            Id: household.Id,
            Name: household.Name,
            InviteCode: maskedInviteCode,
            Role: role,
            MembersCount: membersCount,
            CreatedAt: household.CreatedAt,
            UpdatedAt: household.UpdatedAt);
    }

    private static async Task<string> GenerateUniqueInviteCodeAsync(
        EdiensDbContext db,
        CancellationToken ct,
        string? excludeCode = null)
    {
        for (int attempt = 0; attempt < 10; attempt++)
        {
            var code = RandomNumberGenerator.GetString(InviteCodeAlphabet, InviteCodeLength);
            if (!string.IsNullOrEmpty(excludeCode) && string.Equals(code, excludeCode, StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            var exists = await db.Households.AnyAsync(h => h.InviteCode.ToUpper() == code, ct);
            if (!exists)
            {
                return code;
            }
        }

        // Fallback using random hex slice if collisions persist
        return Guid.NewGuid().ToString("N")[..InviteCodeLength].ToUpperInvariant();
    }
}
