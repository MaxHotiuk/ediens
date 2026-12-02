# Refinement Wave 1 — Consumption Split, Direct Product Eating, Macro History & Kitchen Readiness Purge

**Inspector:** 1B — Consumption & History Architect  
**Scope:** Read-only inspection of `src/Ediens.Api/Features/{Meals,Nutrition,Inventory,Products,Households,Auth,Recipes}/**` and `src/Ediens.Api/Entities/**`  
**Date:** 2026-12-02

---

## 1. Current On-Disk State

### 1.1 Meals (`src/Ediens.Api/Features/Meals/`)
- **Route group:** `/api/v1/meals` (tag `Nutrition`, protected by `.RequireAuthorization()` via `EndpointExtensions.MapEdiensEndpoints`).
- **Endpoints (`MealEndpoints.cs`):**
  - `POST /api/v1/meals/log` (`LogMealIntake`): Accepts `CreateMealLogRequest`. Logs a single `MealLog` exclusively for `UserContext.GetCurrentUserId(context)`. Auto-creates missing `Product` rows with fallback macros (`120/6/4/15` per 100g) or back-calculated from custom macros. Does **not** scope to a household, does **not** deduct inventory, and does **not** support splitting across household members. Returns `201 Created` with `MealLogResponse` (includes `RemainingBudgetToday`).
  - `GET /api/v1/meals` (`GetMealLogs`): Query params `Guid? userId, string? date` (`YYYY-MM-DD`, UTC day). Returns `403` if `userId != currentUserId`. Returns `MealLogListResponse(List<MealLogDetailDto>)`.
  - `DELETE /api/v1/meals/{id:guid}` (`DeleteMealLog`): Deletes `MealLog` owned by `currentUserId` (`404` if not found).
- **DTOs (`MealModels.cs`):** `MealLogItemInput`, `CreateMealLogRequest`, `MacroBudgetValues`, `MealLogResponse`, `MealLogItemDto`, `MealLogDetailDto`, `MealLogListResponse`.
- **Entities:**
  - `MealLog` (`Entities/MealLog.cs`, table `meal_logs`): `Id`, `UserId`, `LoggedAt`, `MealType` (`Breakfast|Lunch|Dinner|Snack`), `Calories`, `Protein`, `Fat`, `Carbs`, `IdempotencyKey`, `CreatedAt`, `Items`. Missing `HouseholdId`, `SourceType`, `SourceId`, and `Servings`.
  - `MealLogItem` (`Entities/MealLogItem.cs`, table `meal_log_items`): `Id`, `MealLogId`, `ProductId` (required FK, `DeleteBehavior.Restrict`), `Quantity`, `Unit`, `Calories`, `Protein`, `Fat`, `Carbs`.

### 1.2 Nutrition (`src/Ediens.Api/Features/Nutrition/`)
- **Route group:** `/api/v1/nutrition/targets` + standalone `GET /api/v1/nutrition/progress` (tag `Nutrition`).
- **Endpoints (`NutritionEndpoints.cs`):**
  - `PUT /api/v1/nutrition/targets` (`SetNutritionTargets`): Validates macro bounds (`Calories` 500–10000, `Protein` 20–500, `Fat` 10–300, `Carbs` 20–1000) and Atwater ±15% deviation. Upserts `NutritionTarget` for `(UserId, EffectiveFrom)`.
  - `GET /api/v1/nutrition/targets` (`GetNutritionTargets`): Returns latest `NutritionTarget` with `EffectiveFrom <= today`, or unsaved defaults (`2200 / 160 / 65 / 240`).
  - `GET /api/v1/nutrition/progress` (`GetMacroProgress`): Query params `Guid? userId, string? date` (single UTC day). Sums `MealLogs` for that day against the active `NutritionTarget` for that day.
- **DTOs (`NutritionModels.cs`):** `SetNutritionTargetsRequest`, `NutritionTargetsResponse`, `MacroProgressItem`, `MacroPercentages`, `MacroProgressResponse`.
- **Gap:** No `/api/v1/nutrition/history` endpoint, no date-range query, and no persisted daily summary table (`DailyNutritionSummary`).

### 1.3 Inventory (`src/Ediens.Api/Features/Inventory/`)
- **Route group:** `/api/v1/inventory/items` (tag `Inventory`).
- **Endpoints (`InventoryEndpoints.cs`):**
  - `POST /api/v1/inventory/items` (`AddInventoryItem`): Adds batch, emits `InventoryBatchCreated` outbox event, syncs shopping list.
  - `GET /api/v1/inventory/items?householdId=...&location=...&status=...` (`GetInventoryItems`): FEFO-ordered (`ExpiresAt`, `CreatedAt`).
  - `GET /api/v1/inventory/items/{id:guid}` (`GetInventoryItemById`): Returns batch + `ETag`.
  - `PATCH /api/v1/inventory/items/{id:guid}` (`UpdateInventoryItem`): Enforces `If-Match` ETag (`Version` `xmin`), supports `Quantity` or `QuantityDelta`, deletes batch when `newQuantity == 0`.
  - `DELETE /api/v1/inventory/items/{id:guid}?reason=...` (`DeleteInventoryItem`): Allowed reasons `SPOILED`, `CONSUMED_UNTRACKED`, `ENTERED_IN_ERROR`, `MANUAL`.
- **Gap:** FEFO deduction logic currently lives only inside `RecipeEndpoints.TryCookRecipeAsync` and is not extracted into a shared helper for direct product consumption.

### 1.4 Products (`src/Ediens.Api/Features/Products/`)
- **Route group:** `/api/v1/products` (tag `Products`).
- **Endpoints (`ProductEndpoints.cs`):** `GET /api/v1/products/search`, `GET /api/v1/products/barcode/{code}`, `POST /api/v1/products`.
- **DTOs (`ProductModels.cs`):** `ProductBarcodeDetailsResponse`, `ProductSearchItemDto`, `CreateProductRequest`, `ProductDto`.

### 1.5 Households & Auth (`src/Ediens.Api/Features/Households/`, `src/Ediens.Api/Features/Auth/`)
- **Households (`/api/v1/households`):** Full CRUD, invite code regeneration, `/join`, `/members` (`GET`, `PATCH /{memberUserId}`, `DELETE /{memberUserId}`).
  - **RBAC (`HouseholdAccessValidator.cs`):** Roles are `Owner`, `Member`, `Guest`. Note that `IsMemberAsync` returns `true` for `Guest`, whereas `CanMutateAsync` returns `true` only for `Owner` and `Member`.
- **Auth (`/api/v1/auth`):** `POST /register`, `POST /login`, `POST /refresh`, `POST /logout`, `GET /me`. `AuthUserDto` exposes `Id`, `Email`, `DisplayName`.

---

## 2. Unified Consumption API Contract (`POST /api/v1/households/{id:guid}/meals/eat`)

### 2.1 Route & Conventions
- **Endpoint:** `POST /api/v1/households/{id:guid}/meals/eat` (tag `Meals` / `Nutrition`, `.RequireAuthorization()`).
  - Matches existing household-scoped route prefix (`/api/v1/households/{id:guid}/planned-recipes/{plannedId:guid}/consume` in `RecipeEndpoints.cs`).
  - Supports `Idempotency-Key` header automatically via `IdempotencyMiddleware`.
  - Existing `POST /api/v1/meals/log` can remain temporarily as a legacy/personal quick-log endpoint or be deprecated once frontend migrates.

### 2.2 Request DTO
```csharp
public record EatMealRequest(
    [property: JsonPropertyName("sourceType")] string SourceType, // "PreparedDish" | "Recipe" | "DirectProduct"
    [property: JsonPropertyName("mealType")] string MealType = "Dinner", // "Breakfast" | "Lunch" | "Dinner" | "Snack"
    [property: JsonPropertyName("loggedAt")] DateTime? LoggedAt = null,

    // Source: PreparedDish
    [property: JsonPropertyName("preparedDishId")] Guid? PreparedDishId = null,

    // Source: Recipe
    [property: JsonPropertyName("recipeId")] Guid? RecipeId = null,
    [property: JsonPropertyName("deductInventory")] bool DeductInventory = true,

    // Source: DirectProduct
    [property: JsonPropertyName("inventoryItemId")] Guid? InventoryItemId = null,
    [property: JsonPropertyName("productId")] Guid? ProductId = null,
    [property: JsonPropertyName("unit")] string? Unit = null, // "g" | "kg" | "ml" | "l" | "pcs"
    [property: JsonPropertyName("deductFromStock")] bool DeductFromStock = true,
    // Optional macro overrides for DirectProduct (per total consumed amount if single consumer, or per 100g/pcs)
    [property: JsonPropertyName("calories")] decimal? Calories = null,
    [property: JsonPropertyName("protein")] decimal? Protein = null,
    [property: JsonPropertyName("fat")] decimal? Fat = null,
    [property: JsonPropertyName("carbs")] decimal? Carbs = null,

    // Default quantity/servings when `consumers` is omitted
    [property: JsonPropertyName("quantity")] decimal? Quantity = null,

    // Consumption split across household members
    [property: JsonPropertyName("consumers")] List<MealConsumerInput>? Consumers = null
);

public record MealConsumerInput(
    [property: JsonPropertyName("userId")] Guid UserId,
    [property: JsonPropertyName("amount")] decimal Amount // Servings for PreparedDish/Recipe; quantity in `Unit` for DirectProduct
);
```

### 2.3 Validation, Authorization & Consumer Split Rules
1. **Caller Authorization:** Caller must satisfy `HouseholdAccessValidator.CanMutateAsync(db, id, currentUserId, ct)` (`Owner` or `Member`). Otherwise return `403 Forbidden` (`ErrorCodes.HouseholdAccessDenied`).
2. **Consumers Normalization & Strict Membership Check:**
   - If `Consumers` is `null` or empty: default to `[new MealConsumerInput(currentUserId, request.Quantity ?? 1m)]`.
   - Reject duplicate `UserId` entries (`400 ValidationProblem`, `VALIDATION_FAILED`) and any `Amount <= 0` (`400 ValidationProblem`).
   - Query `db.HouseholdMembers` for `HouseholdId == id` and `UserId` in `consumers.Select(c => c.UserId)`.
   - Every consumer `UserId` **must** be a verified `HouseholdMember` of household `id` with `Role` in `("Owner", "Member")` — **no `Guest` role and no non-members**.
     - Non-member or `Guest` in `consumers` -> `403 Forbidden` (`ErrorCodes.HouseholdAccessDenied`) with detail naming the offending `userId`.
3. **Source-Specific Behavior (all inside a single DB transaction via `db.Database.CreateExecutionStrategy()`):**
   - **`PreparedDish`:**
     - Requires `PreparedDishId`. Verify `PreparedDish` belongs to `HouseholdId == id` (`404` if not found).
     - `totalServings = consumers.Sum(c => c.Amount)`. If `totalServings > dish.RemainingServings`, return `422 Unprocessable Entity` (`ErrorCodes.InsufficientInventory` or `VALIDATION_FAILED`).
     - Decrement `dish.RemainingServings -= totalServings`. When `dish.RemainingServings <= 0`, remove `dish` (or set `Status = "Consumed"` / `ArchivedAt = now` per Inspector 1A's entity contract).
     - For each consumer, compute macros = `(dish.CaloriesPerServing * consumer.Amount)` (rounded to 1 decimal) and create a `MealLog` (`SourceType = "PreparedDish"`, `SourceId = dish.Id`, `HouseholdId = id`, `Servings = consumer.Amount`).
   - **`Recipe`:**
     - Requires `RecipeId`. Verify `Recipe` exists and `recipe.HouseholdId == null || recipe.HouseholdId == id` (`404` / `403`).
     - `totalServings = consumers.Sum(c => c.Amount)`.
     - If `DeductInventory == true`, execute FEFO deduction for `totalServings` across `db.InventoryItems` in household `id` (reusing extracted FEFO deduction helper from `RecipeEndpoints.TryCookRecipeAsync`, returning `422 INSUFFICIENT_INVENTORY` on shortfall) and sync shopping list.
     - For each consumer, create a `MealLog` (`SourceType = "Recipe"`, `SourceId = recipe.Id`, `HouseholdId = id`, `Servings = consumer.Amount`) with `recipe.TotalCalories * consumer.Amount` (and P/F/C).
   - **`DirectProduct`:**
     - Requires `InventoryItemId` or `ProductId`, plus `Unit` (if `InventoryItemId` is used, `Unit` defaults to batch unit if omitted, or converts via `UnitHelper.TryConvertQuantity`).
     - Normalize `totalAmount = consumers.Sum(c => c.Amount)` to base unit (`g`, `ml`, `pcs`) via `UnitHelper.TryNormalizeToBaseUnit`.
     - If `InventoryItemId.HasValue`: lock/fetch that specific batch (`HouseholdId == id`), deduct `totalAmount` (delete batch if `Quantity == 0`, return `422 INSUFFICIENT_INVENTORY` if insufficient).
     - Else if `ProductId.HasValue && DeductFromStock`: FEFO-deduct `totalAmount` across all non-expired (`ExpiresAt >= now`) batches of `ProductId` in household `id` (`OrderBy(ExpiresAt).ThenBy(CreatedAt)`).
     - Else (`DeductFromStock == false`): catalog-only eat without inventory mutation.
     - Compute macros per consumer using `Product.*Per100g` and `UnitHelper.GetPieceWeightRatio(product.Name)` (or proportional custom overrides if provided). Create `MealLog` + `MealLogItem` for each consumer (`SourceType = "DirectProduct"`, `SourceId = product.Id`, `HouseholdId = id`).

### 2.4 Response DTO
```csharp
public record EatMealResponse(
    [property: JsonPropertyName("sourceType")] string SourceType,
    [property: JsonPropertyName("sourceId")] Guid SourceId,
    [property: JsonPropertyName("householdId")] Guid HouseholdId,
    [property: JsonPropertyName("mealType")] string MealType,
    [property: JsonPropertyName("loggedAt")] DateTime LoggedAt,
    [property: JsonPropertyName("remainingServings")] decimal? RemainingServings,
    [property: JsonPropertyName("deductedBatches")] List<CookedBatchDeduction> DeductedBatches,
    [property: JsonPropertyName("createdLogs")] List<MealLogResponse> CreatedLogs
);
```

---

## 3. Macro History Persistence & Query Design

### 3.1 Route
- `GET /api/v1/nutrition/history?from=YYYY-MM-DD&to=YYYY-MM-DD&householdId={optionalGuid}` (tag `Nutrition`, `.RequireAuthorization()`).
  - Matches existing user-scoped `/api/v1/nutrition/targets` and `/api/v1/nutrition/progress` routes in `NutritionEndpoints.cs` (since `NutritionTarget` and `MealLog` are per-`UserId`). Optional `householdId` filters `MealLogs` to a specific household while still returning the user's targets.

### 3.2 Persistence Design (`DailyNutritionSummary`)
- Add entity `DailyNutritionSummary` (`daily_nutrition_summaries`):
  - `Id` (`Guid`), `UserId` (`Guid`, FK -> `Users`), `Date` (`DateOnly`, UTC date), `TotalCalories`, `TotalProtein`, `TotalFat`, `TotalCarbs`, `MealsCount` (`int`), `TargetCalories`, `TargetProtein`, `TargetFat`, `TargetCarbs`, `UpdatedAt` (`DateTime`).
  - Unique index on `(UserId, Date)` (`uq_daily_nutrition_summaries_user_date`).
- **Write-through maintenance:** Whenever a `MealLog` is created (`eat`, `log`, `cook`, `consume`) or deleted (`DELETE /api/v1/meals/{id}`), upsert/recalculate `DailyNutritionSummary` for `(log.UserId, DateOnly.FromDateTime(log.LoggedAt))` within the same transaction, snapshotting the active `NutritionTarget` for that date.
- **Target update sync:** When `PUT /api/v1/nutrition/targets` updates a target for `EffectiveFrom`, update `Target*` on existing `DailyNutritionSummary` rows for `UserId` with `Date >= EffectiveFrom` (up to the next `EffectiveFrom`).

### 3.3 Query Semantics & DTOs
- **Query validation:**
  - `to` defaults to `DateOnly.FromDateTime(DateTime.UtcNow)`.
  - `from` defaults to `to.AddDays(-6)` (7-day window).
  - Return `400 ValidationProblem` if `from` or `to` is invalid `YYYY-MM-DD`, `from > to`, or `(to.DayNumber - from.DayNumber) > 90`.
- **Query execution:**
  - Fetch `DailyNutritionSummary` rows for `currentUserId` where `Date >= from && Date <= to`.
  - Fetch `MealLogs` (including `Items` -> `Product`) for `currentUserId` in `[from 00:00Z, to+1 00:00Z)` (optionally filtered by `householdId`), grouped by `DateOnly.FromDateTime(m.LoggedAt)`.
  - Fetch `NutritionTargets` for `currentUserId` with `EffectiveFrom <= to` ordered by `EffectiveFrom DESC, CreatedAt DESC` to resolve targets for days with no `DailyNutritionSummary` row yet (or fallback to `2200/160/65/240`).
  - Fill every date in `[from..to]` (zeroes if no meals logged that day).
- **Response DTOs:**
```csharp
public record DailyNutritionHistoryDto(
    [property: JsonPropertyName("date")] string Date,
    [property: JsonPropertyName("totals")] MacroBudgetValues Totals,
    [property: JsonPropertyName("targets")] MacroBudgetValues Targets,
    [property: JsonPropertyName("percentages")] MacroPercentages Percentages,
    [property: JsonPropertyName("mealsCount")] int MealsCount,
    [property: JsonPropertyName("meals")] List<MealLogDetailDto> Meals
);

public record NutritionHistoryResponse(
    [property: JsonPropertyName("from")] string From,
    [property: JsonPropertyName("to")] string To,
    [property: JsonPropertyName("days")] List<DailyNutritionHistoryDto> Days
);
```

---

## 4. Kitchen Readiness Backend Purge Inventory

- **Result of codebase-wide search (`src/Ediens.Api/**`):**
  - `grep -rn -iE "KitchenReadiness|Readiness|Готовність" src/Ediens.Api/` returned **0 matches**.
  - Broader search (`readiness|ready|gotov|готов`) in `src/Ediens.Api/` found only unrelated strings: `Program.cs:393` (`"Очікування готовності PostgreSQL..."`) and `DatabaseSeeder.cs:336,475` (`"Відварити ... до готовності"`).
  - **Conclusion:** There are **0 backend files and 0 backend symbols** belonging to Kitchen Readiness to delete. Kitchen Readiness (`readinessScore` / `ГОТОВНІСТЬ КУХНІ`) exists exclusively in the frontend (`src/ediens-web/src/pages/HomePage.tsx` and `src/ediens-web/src/features/home/useHomeDashboard.ts`).
