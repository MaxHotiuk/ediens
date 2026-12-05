using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Ediens.Api.Common.Errors;
using Ediens.Api.Features.Common;
using Ediens.Api.Features.Households;
using Ediens.Api.Features.Meals;
using Xunit;

namespace Ediens.Tests;

public class RbacAndIdorSecurityTests : IClassFixture<EdiensTestApplication>
{
    private readonly EdiensTestApplication _app;

    public RbacAndIdorSecurityTests(EdiensTestApplication app)
    {
        _app = app;
    }

    [Fact]
    public async Task GetNutritionProgress_And_GetMeals_CannotReadAnotherUserData()
    {
        var annaClient = _app.CreateUserClient(DatabaseSeeder.AnnaUserId);

        var progressRes = await annaClient.GetAsync(
            $"/api/v1/nutrition/progress?userId={DatabaseSeeder.OlegUserId}");
        Assert.Equal(HttpStatusCode.Forbidden, progressRes.StatusCode);

        var mealsRes = await annaClient.GetAsync(
            $"/api/v1/meals?userId={DatabaseSeeder.OlegUserId}");
        Assert.Equal(HttpStatusCode.Forbidden, mealsRes.StatusCode);

        // Accessing own data without userId override succeeds
        var ownProgressRes = await annaClient.GetAsync("/api/v1/nutrition/progress");
        Assert.Equal(HttpStatusCode.OK, ownProgressRes.StatusCode);
    }

    [Fact]
    public async Task UpdateOrDelete_SeededGlobalRecipe_Returns403Forbidden()
    {
        var client = _app.CreateUserClient(DatabaseSeeder.OlegUserId);

        var updateRes = await client.PutAsJsonAsync(
            $"/api/v1/recipes/{DatabaseSeeder.ChickenDinnerRecipeId}",
            new
            {
                title = "Tampered Global Recipe",
                instructions = "Tampered",
                prepTimeMinutes = 10,
                calories = 100m,
                protein = 10m,
                fat = 5m,
                carbs = 5m,
                ingredients = new[]
                {
                    new
                    {
                        productId = DatabaseSeeder.ChickenProductId,
                        productName = "Куряче філе",
                        quantity = 100m,
                        unit = "g"
                    }
                }
            });
        Assert.Equal(HttpStatusCode.Forbidden, updateRes.StatusCode);

        var outsiderClient = await _app.RegisterAndCreateClientAsync(
            $"outsider-del-{Guid.NewGuid():N}@ediens.app",
            "EdiensOutsider2026!");
        var deleteRes = await outsiderClient.DeleteAsync(
            $"/api/v1/recipes/{DatabaseSeeder.ChickenDinnerRecipeId}?householdId={DatabaseSeeder.MainHouseholdId}");
        Assert.Equal(HttpStatusCode.Forbidden, deleteRes.StatusCode);
    }

    [Fact]
    public async Task MemberUser_CannotDeleteHouseholdOrRemoveMembers_Returns403WithRequiredOwnerRole()
    {
        var ownerClient = await _app.RegisterAndCreateClientAsync(
            $"owner-rbac-{Guid.NewGuid():N}@ediens.app",
            "EdiensOwner2026!");
        var ownerId = EdiensTestApplication.GetUserIdFromClient(ownerClient);

        var createRes = await ownerClient.PostAsJsonAsync("/api/v1/households", new CreateHouseholdRequest("RBAC Test Home"));
        Assert.Equal(HttpStatusCode.Created, createRes.StatusCode);
        var household = await createRes.Content.ReadFromJsonAsync<HouseholdSummaryResponse>();
        Assert.NotNull(household);

        var memberClient = await _app.RegisterAndCreateClientAsync(
            $"member-rbac-{Guid.NewGuid():N}@ediens.app",
            "EdiensMember2026!");
        var joinRes = await memberClient.PostAsJsonAsync("/api/v1/households/join", new JoinHouseholdRequest(household.InviteCode));
        Assert.Equal(HttpStatusCode.OK, joinRes.StatusCode);

        // Member cannot regenerate invite code
        var regenRes = await memberClient.PostAsync($"/api/v1/households/{household.Id}/invite-code/regenerate", null);
        await AssertForbiddenWithOwnerRequiredAsync(regenRes);

        // Member cannot remove Owner
        var removeOwnerRes = await memberClient.DeleteAsync($"/api/v1/households/{household.Id}/members/{ownerId}");
        await AssertForbiddenWithOwnerRequiredAsync(removeOwnerRes);

        // Member cannot delete household
        var deleteRes = await memberClient.DeleteAsync($"/api/v1/households/{household.Id}");
        await AssertForbiddenWithOwnerRequiredAsync(deleteRes);
    }

    [Fact]
    public async Task OwnerUser_CanRegenerateInviteCode_And_RemoveMember()
    {
        var ownerClient = await _app.RegisterAndCreateClientAsync(
            $"owner-manage-{Guid.NewGuid():N}@ediens.app",
            "EdiensOwner2026!");

        var createRes = await ownerClient.PostAsJsonAsync("/api/v1/households", new CreateHouseholdRequest("Managed Home"));
        Assert.Equal(HttpStatusCode.Created, createRes.StatusCode);
        var household = await createRes.Content.ReadFromJsonAsync<HouseholdSummaryResponse>();
        Assert.NotNull(household);

        var memberClient = await _app.RegisterAndCreateClientAsync(
            $"member-manage-{Guid.NewGuid():N}@ediens.app",
            "EdiensMember2026!");
        var memberId = EdiensTestApplication.GetUserIdFromClient(memberClient);
        var joinRes = await memberClient.PostAsJsonAsync("/api/v1/households/join", new JoinHouseholdRequest(household.InviteCode));
        Assert.Equal(HttpStatusCode.OK, joinRes.StatusCode);

        // Owner regenerates invite code
        var regenRes = await ownerClient.PostAsync($"/api/v1/households/{household.Id}/invite-code/regenerate", null);
        Assert.Equal(HttpStatusCode.OK, regenRes.StatusCode);
        var updatedHousehold = await regenRes.Content.ReadFromJsonAsync<HouseholdSummaryResponse>();
        Assert.NotNull(updatedHousehold);
        Assert.NotEqual(household.InviteCode, updatedHousehold.InviteCode);

        // Owner removes member
        var removeRes = await ownerClient.DeleteAsync($"/api/v1/households/{household.Id}/members/{memberId}");
        Assert.Equal(HttpStatusCode.NoContent, removeRes.StatusCode);

        // Removed member no longer has access
        var getRes = await memberClient.GetAsync($"/api/v1/households/{household.Id}");
        Assert.Equal(HttpStatusCode.Forbidden, getRes.StatusCode);
    }

    [Fact]
    public async Task IdempotencyKey_ScopedPerUser_AndDifferentPayloadReturns422()
    {
        var olegClient = _app.CreateUserClient(DatabaseSeeder.OlegUserId);
        var annaClient = _app.CreateUserClient(DatabaseSeeder.AnnaUserId);
        var sharedKey = Guid.NewGuid().ToString();

        var payload1 = new CreateMealLogRequest(
            MealType: "Breakfast",
            LoggedAt: DateTime.UtcNow,
            Items: new List<MealLogItemInput>
            {
                new(
                    ProductId: DatabaseSeeder.OatmealProductId,
                    ProductName: "Вівсяні пластівці 'Ніжні'",
                    Quantity: 80m,
                    Unit: "g")
            });

        // 1. Oleg executes request with sharedKey
        var reqOleg = new HttpRequestMessage(HttpMethod.Post, "/api/v1/meals/log")
        {
            Content = JsonContent.Create(payload1)
        };
        reqOleg.Headers.Add("Idempotency-Key", sharedKey);
        var resOleg = await olegClient.SendAsync(reqOleg);
        Assert.Equal(HttpStatusCode.Created, resOleg.StatusCode);
        var mealOleg = await resOleg.Content.ReadFromJsonAsync<MealLogResponse>();
        Assert.NotNull(mealOleg);

        // 2. Anna uses the exact same Idempotency-Key — must NOT replay Oleg's response
        var reqAnna = new HttpRequestMessage(HttpMethod.Post, "/api/v1/meals/log")
        {
            Content = JsonContent.Create(payload1)
        };
        reqAnna.Headers.Add("Idempotency-Key", sharedKey);
        var resAnna = await annaClient.SendAsync(reqAnna);
        Assert.Equal(HttpStatusCode.Created, resAnna.StatusCode);
        Assert.False(resAnna.Headers.Contains("X-Idempotency-Replayed"));
        var mealAnna = await resAnna.Content.ReadFromJsonAsync<MealLogResponse>();
        Assert.NotNull(mealAnna);
        Assert.NotEqual(mealOleg.Id, mealAnna.Id);

        // 3. Oleg reuses sharedKey with a DIFFERENT payload -> 422 COMPLETED_WITH_DIFFERENT_PAYLOAD
        var payload2 = new CreateMealLogRequest(
            MealType: "Lunch",
            LoggedAt: DateTime.UtcNow,
            Items: new List<MealLogItemInput>
            {
                new(
                    ProductId: DatabaseSeeder.OatmealProductId,
                    ProductName: "Вівсяні пластівці 'Ніжні'",
                    Quantity: 150m,
                    Unit: "g")
            });
        var reqOlegMismatch = new HttpRequestMessage(HttpMethod.Post, "/api/v1/meals/log")
        {
            Content = JsonContent.Create(payload2)
        };
        reqOlegMismatch.Headers.Add("Idempotency-Key", sharedKey);
        var resOlegMismatch = await olegClient.SendAsync(reqOlegMismatch);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, resOlegMismatch.StatusCode);

        var mismatchJson = await resOlegMismatch.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(mismatchJson);
        Assert.Equal(ErrorCodes.CompletedWithDifferentPayload, doc.RootElement.GetProperty("errorCode").GetString());
    }

    private static async Task AssertForbiddenWithOwnerRequiredAsync(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        Assert.Equal(403, doc.RootElement.GetProperty("status").GetInt32());
        Assert.Equal("Owner", doc.RootElement.GetProperty("extensions").GetProperty("requiredRole").GetString());
    }
}
