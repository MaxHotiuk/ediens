using Ediens.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace Ediens.Api.Features.Common;

/// <summary>
/// Валідатор прав доступу до домогосподарства для ізоляції орендарів (Multi-Tenant Scoping &amp; RBAC).
/// </summary>
public static class HouseholdAccessValidator
{
    public const string RoleOwner = "Owner";
    public const string RoleMember = "Member";
    public const string RoleGuest = "Guest";

    public static async Task<string?> GetRoleAsync(
        EdiensDbContext dbContext,
        Guid householdId,
        Guid userId,
        CancellationToken cancellationToken = default)
    {
        return await dbContext.HouseholdMembers
            .Where(m => m.HouseholdId == householdId && m.UserId == userId)
            .Select(m => m.Role)
            .FirstOrDefaultAsync(cancellationToken);
    }

    public static async Task<bool> IsMemberAsync(
        EdiensDbContext dbContext,
        Guid householdId,
        Guid userId,
        CancellationToken cancellationToken = default)
    {
        return await dbContext.HouseholdMembers
            .AnyAsync(m => m.HouseholdId == householdId && m.UserId == userId, cancellationToken);
    }

    public static async Task<bool> CanMutateAsync(
        EdiensDbContext dbContext,
        Guid householdId,
        Guid userId,
        CancellationToken cancellationToken = default)
    {
        var role = await GetRoleAsync(dbContext, householdId, userId, cancellationToken);
        return string.Equals(role, RoleOwner, StringComparison.OrdinalIgnoreCase)
            || string.Equals(role, RoleMember, StringComparison.OrdinalIgnoreCase);
    }

    public static async Task<bool> IsOwnerAsync(
        EdiensDbContext dbContext,
        Guid householdId,
        Guid userId,
        CancellationToken cancellationToken = default)
    {
        var role = await GetRoleAsync(dbContext, householdId, userId, cancellationToken);
        return string.Equals(role, RoleOwner, StringComparison.OrdinalIgnoreCase);
    }
}
