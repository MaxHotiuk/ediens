# Wave 1 Audit Report — Backend & Contract Consistency (`Ediens.Api`, `Ediens.Tests`, `OpenAPI`, `SRS`)

**Auditor:** Inspector 1A — Backend & Contract Consistency Auditor  
**Repository:** `/home/voyager/Documents/Uni/Y5Sem1/ediens/ediens`  
**Audit Date:** 2026-12-01  
**Baseline Test Run:** `dotnet test --no-build src/Ediens.Tests/Ediens.Tests.csproj` → **47/47 passed** (runs exclusively against EF Core `UseInMemoryDatabase` and `AddDistributedMemoryCache`; see `src/Ediens.Tests/EdiensTestApplication.cs:27-39`).

---

## Executive Summary

1. **Test-Masking Infrastructure Gap:** All 47 tests execute against EF Core InMemory (`src/Ediens.Tests/EdiensTestApplication.cs:27-30`), masking critical PostgreSQL (`Npgsql`) behaviors: `xmin` `IsRowVersion()` vs. manual `Version += 1` mutations, missing `CHECK` constraints, `UNIQUE` barcode constraint crashes, case-sensitive `==` queries, and missing EF Core migrations for `PlannedRecipe` and `ShoppingListItem.PlannedQuantity`.
2. **Large OpenAPI & SRS Contract Drift:** `docs/Ediens_OpenAPI.yaml` documents 22 operations, whereas `src/Ediens.Api` maps **39 feature endpoints + 4 system endpoints**. **17 implemented feature endpoints** (including all Recipe CRUD, all 6 PlannedRecipe endpoints, `GET /inventory/items/{id}`, `GET /households/{id}`, `POST /products`, and 3 ShoppingList endpoints) are absent from `docs/Ediens_OpenAPI.yaml`. Conversely, documented/SRS-mandated behaviors (`JWT Auth` / `401`, `HybridCache` + Polly Circuit Breaker for Open Food Facts / `503`, Redis distributed lock `lock:cook:*`, Transactional Outbox worker with `SKIP LOCKED`, `MacroBudgetFit` scoring) are unimplemented or stubbed.
3. **Critical Security & Concurrency Bugs:**
   - **No real authentication:** `UserContext.GetCurrentUserId` (`src/Ediens.Api/Features/Common/UserContext.cs:14-33`) trusts an unverified `X-User-Id` header and defaults to Oleg (`0192e2b0-0000-7000-8000-000000000001`).
   - **Cross-user privacy leak:** `GET /api/v1/meals?userId=...` (`src/Ediens.Api/Features/Meals/MealEndpoints.cs:259-270`) and `GET /api/v1/nutrition/progress?userId=...` (`src/Ediens.Api/Features/Nutrition/NutritionEndpoints.cs:148-154`) let any caller read another user's private nutrition data.
   - **Unprotected global recipe mutation:** `PUT` and `DELETE /api/v1/recipes/{id}` (`src/Ediens.Api/Features/Recipes/RecipeEndpoints.cs:417,483`) allow any user to modify or delete global recipes (`HouseholdId == null`).
   - **Non-atomic `1-Click Cook`:** `TryCookRecipeAsync` (`src/Ediens.Api/Features/Recipes/RecipeEndpoints.cs:877-1007`) has no database transaction, no `FOR UPDATE` / Redis lock, ignores `Unit` conversions, and deducts **expired** batches.
   - **Idempotency key cross-user/cross-route leakage:** `IdempotencyMiddleware` (`src/Ediens.Api/Middleware/IdempotencyMiddleware.cs:72-80,195-201`) keys solely by `IdempotencyKey` without `UserId` or `RequestPath` scoping, ignores `X-User-Id`, and corrupts `204`/`4xx` replay content types.

---

## 1. OpenAPI / SRS vs. Actual Backend Discrepancies

### 1.1 Endpoint Inventory Matrix

| Feature | Route & Verb | In OpenAPI (`docs/Ediens_OpenAPI.yaml`) | In Backend (`src/Ediens.Api`) | Key Contract Discrepancies |
| :--- | :--- | :---: | :---: | :--- |
| **Inventory** | `POST /api/v1/inventory/items` | Yes (`L34`) | `InventoryEndpoints.cs:22` | OpenAPI `quantity` max `100000` & `productName` max `255` unvalidated; no `OutboxMessage` (`InventoryBatchCreated`, FR-01). |
| **Inventory** | `GET /api/v1/inventory/items` | Yes (`L106`) | `InventoryEndpoints.cs:136` | Invalid `location`/`status` query params not rejected (`400`); `location` filter case-sensitive in Postgres. |
| **Inventory** | `GET /api/v1/inventory/items/{id}` | **Missing** | `InventoryEndpoints.cs:184` | Implemented with `ETag` header, absent from OpenAPI. |
| **Inventory** | `PATCH /api/v1/inventory/items/{id}` | Yes (`L186`) | `InventoryEndpoints.cs:220` | OpenAPI `UpdateInventoryItemQuantityRequest` (`L1435`) has only `quantityDelta` (required) + `markOpened`; backend `UpdateInventoryItemRequest` (`InventoryModels.cs:16`) adds `quantity`, `location`, `expiresAt` with all optional. `422` extensions (`{currentQuantity, requestedDeduction, unit}`) mismatch OpenAPI `InsufficientInventoryProblemDetails` (`L2503`). |
| **Inventory** | `DELETE /api/v1/inventory/items/{id}` | Yes (`L258`) | `InventoryEndpoints.cs:351` | `reason` query param not validated against `[SPOILED, CONSUMED_UNTRACKED, ENTERED_IN_ERROR]`. |
| **Meals** | `POST /api/v1/meals/log` | Yes (`L290`) | `MealEndpoints.cs:33` | Backend `CreateMealLogRequest` & `MealLogItemInput` (`MealModels.cs:5-24`) accept extra `calories/protein/fat/carbs` fields not in OpenAPI; `Idempotency-Key` not enforced as required (FR-05). |
| **Meals** | `GET /api/v1/meals` | Yes (`L354`) | `MealEndpoints.cs:258` | Exposes `userId` query param to read other users' private logs; invalid `date` silently ignored instead of `400`. |
| **Meals** | `DELETE /api/v1/meals/{id}` | Yes (`L385`) | `MealEndpoints.cs:311` | Matches path/verb/204/404. |
| **Nutrition** | `PUT /api/v1/nutrition/targets` | Yes (`L412`) | `NutritionEndpoints.cs:20` | Invalid `effectiveFrom` silently falls back to today instead of `400`; no Atwater ±15% check (FR-04). |
| **Nutrition** | `GET /api/v1/nutrition/targets` | Yes (`L458`) | `NutritionEndpoints.cs:100` | Side-effect: inserts default row on `GET`; returns `CreatedAt` as `updatedAt`; ignores `effectiveFrom <= today`. |
| **Nutrition** | `GET /api/v1/nutrition/progress` | Yes (`L475`) | `NutritionEndpoints.cs:147` | SRS FR-06 (`03-product-description.md:343`) refers to `/nutrition/budget/today`. Exposes arbitrary `userId` query param; clamps `remaining` to `>= 0` (contradicting FR-06 overage display & `MealEndpoints`). |
| **Products** | `GET /api/v1/products/search` | Yes (`L661`) | `ProductEndpoints.cs:23` | Matches DTO (`ProductSearchItemDto` vs `ProductSearchItem`). |
| **Products** | `GET /api/v1/products/barcode/{code}` | Yes (`L700`) | `ProductEndpoints.cs:61` | OpenAPI documents OpenFoodFacts + HybridCache + Polly + `503`. Backend (`L104-119`) is a hardcoded `482*` mock stub; no `503`, no `HybridCache`. |
| **Products** | `POST /api/v1/products` | **Missing** | `ProductEndpoints.cs:131` | Implemented (returns `ProductDto` without `brand`; duplicate returns `409` with `errorCode: VALIDATION_FAILED`). |
| **Recipes** | `GET /api/v1/recipes/recommendations` | Yes (`L510`) | `RecipeEndpoints.cs:22` | OpenAPI lacks `expiringOnly` param; OpenAPI `RecipeRecommendationItem` (`L1983`) has `description` (dropped from DB!) and omits `instructions`, `ingredients`, and 5 duplicate C# alias props (`id`, `totalCalories`, etc.). Backend lacks `.RequireRateLimiting(...)` (`429` in OpenAPI `L580`). |
| **Recipes** | `POST /api/v1/recipes/{id}/cook` | Yes (`L586`) | `RecipeEndpoints.cs:158` | Backend `CookRecipeResponse` (`RecipeModels.cs:76`) includes `mealType` (not in OpenAPI `L2104`). `MealType` unvalidated. |
| **Recipes** | `GET /api/v1/recipes` | **Missing** | `RecipeEndpoints.cs:281` | Implemented (`List<RecipeSummaryDto>`), absent from OpenAPI. |
| **Recipes** | `GET /api/v1/recipes/{id}` | **Missing** | `RecipeEndpoints.cs:215` | Implemented (`RecipeSummaryDto`), absent from OpenAPI. |
| **Recipes** | `POST /api/v1/recipes` | **Missing** | `RecipeEndpoints.cs:331` | Implemented (`CreateOrUpdateRecipeRequest`), absent from OpenAPI. |
| **Recipes** | `PUT /api/v1/recipes/{id}` | **Missing** | `RecipeEndpoints.cs:388` | Implemented (`CreateOrUpdateRecipeRequest`), absent from OpenAPI. |
| **Recipes** | `DELETE /api/v1/recipes/{id}` | **Missing** | `RecipeEndpoints.cs:464` | Implemented (`204`), absent from OpenAPI. |
| **Planned** | `GET / POST /api/v1/households/{id}/planned-recipes` | **Missing** | `RecipeEndpoints.cs:513,549` | Implemented (`PlannedRecipeDto`), absent from OpenAPI. |
| **Planned** | `PATCH / DELETE /api/v1/households/{id}/planned-recipes/{plannedId}` | **Missing** | `RecipeEndpoints.cs:654,724` | Implemented, absent from OpenAPI. |
| **Planned** | `DELETE /api/v1/households/{id}/planned-recipes` | **Missing** | `RecipeEndpoints.cs:762` | Implemented, absent from OpenAPI. |
| **Planned** | `POST /api/v1/households/{id}/planned-recipes/{plannedId}/consume` | **Missing** | `RecipeEndpoints.cs:794` | Implemented (`ConsumePlannedRecipeResponse`), absent from OpenAPI. |
| **Households** | `GET /api/v1/households` | Yes (`L818`) | `HouseholdEndpoints.cs:20` | Matches contract. |
| **Households** | `GET /api/v1/households/{id}` | **Missing** | `HouseholdEndpoints.cs:49` | Implemented (`HouseholdSummaryResponse`), absent from OpenAPI. |
| **Households** | `POST /api/v1/households/join` | Yes (`L838`) | `HouseholdEndpoints.cs:96` | Auto-creates unknown users in DB (`L130-143`). |
| **Households** | `GET /api/v1/households/{id}/members` | Yes (`L867`) | `HouseholdEndpoints.cs:179` | Matches contract. |
| **Households** | `POST /households`, `POST /invite`, `DELETE /members/{userId}`, `DELETE /households/{id}`, `DELETE /users/me` | **Missing** | **Not Implemented** | Required by SRS FR-09 (`03-product-description.md:279-282`) and GDPR (`07-data-model.md:527`). |
| **ShoppingList** | `POST /api/v1/households/{id}/shopping-list/sync` | Yes (`L755`) | `ShoppingListEndpoints.cs:21` | Invalid items silently skipped instead of `400`. |
| **ShoppingList** | `GET /api/v1/households/{id}/shopping-list` | Yes (`L893`) | `ShoppingListEndpoints.cs:161` | Matches schema. |
| **ShoppingList** | `POST /api/v1/households/{id}/shopping-list/items` | **Missing** | `ShoppingListEndpoints.cs:204` | Implemented; returns `200 OK` instead of `201 Created` on new items. |
| **ShoppingList** | `DELETE /api/v1/households/{id}/shopping-list/items/{itemId}` | Yes (`L915`) | `ShoppingListEndpoints.cs:296` | Silently returns `204` if `itemId` does not exist instead of `404`. |
| **ShoppingList** | `DELETE /api/v1/households/{id}/shopping-list/purchased` | Yes (`L937`) | `ShoppingListEndpoints.cs:328` | Matches contract. |
| **ShoppingList** | `POST /api/v1/households/{id}/shopping-list/transfer-to-inventory` | Yes (`L953`) | `ShoppingListEndpoints.cs:360` | Invalid overrides silently ignored; non-standard units (`kg`/`l`) copied into inventory un-converted. |
| **ShoppingList** | `GET /api/v1/households/{id}/shopping-list/smart` | **Missing** | `ShoppingListEndpoints.cs:528` | Implemented (`SmartShoppingListResponse`), absent from OpenAPI. |
| **ShoppingList** | `POST /api/v1/households/{id}/shopping-list/sync-from-planned` | **Missing** | `ShoppingListEndpoints.cs:634` | Implemented (`ShoppingListSyncResponse`), absent from OpenAPI. |
| **System** | `GET /health`, `GET /api/v1/ping`, `GET /metrics` | **Missing** | `Program.cs:100,137,146` | `/metrics` returns hardcoded static counters (`L161,164`). |

### 1.2 Headers, Auth, Rate Limiting & RFC 9457 ProblemDetails Discrepancies

- **Authentication (`401 UNAUTHORIZED_ACCESS`):** OpenAPI (`docs/Ediens_OpenAPI.yaml:27-28, 1037-1042`) requires `BearerAuth` globally and declares `401Unauthorized` on every endpoint. `Program.cs` has zero auth middleware; `UserContext.GetCurrentUserId` (`UserContext.cs:14-33`) reads `X-User-Id` without verification and defaults to `OlegUserId`. `EdiensResults.Unauthorized` (`EdiensResults.cs:79-101`) and `UnauthorizedException` (`EdiensExceptions.cs:26-32`) are dead code.
- **Forbidden (`403 HOUSEHOLD_ACCESS_DENIED`):** OpenAPI `HouseholdAccessDeniedProblemDetails` (`L2380-2382`) marks `extensions.householdId` and `extensions.requiredRole` as `required`, and `05-error-handling.md:195-197` includes `currentMembershipStatus: "NOT_A_MEMBER"`. `EdiensResults.Forbidden` (`EdiensResults.cs:103-120`) omits `requiredRole` (unless passed; no endpoint passes it) and omits `currentMembershipStatus`.
- **Validation (`400 VALIDATION_FAILED`):** OpenAPI `ValidationProblemDetails` (`L2332-2333`) requires `extensions.errors`. `EdiensResults.ValidationProblem` (`EdiensResults.cs:60-77`) omits `errors` if null, and `EdiensExceptionHandlerMiddleware` (`L63-77, 102-119, 208-225`) omits `extensions` completely on `400`/`JsonException`/`BadHttpRequestException`/`405`. Also `ShoppingListEndpoints.cs:227-233` populates empty arrays `string[]` for *valid* fields in `errors`.
- **Conflict (`409 CONCURRENT_MODIFICATION`):** `EdiensExceptionHandlerMiddleware.HandleConcurrencyExceptionAsync` (`L152-170`) never sets `ProductName` or `LastModifiedBy`; `InventoryEndpoints.cs:266` hardcodes `lastModifiedBy: "HouseholdMember"`.
- **Rate Limiting (`429 RATE_LIMIT_EXCEEDED`):** `RateLimiterExtensions.cs:26-68` defines `"sliding"` (60/min, unused) and `"barcode"` (30/min, global—not per-user/IP!). `OnRejected` hardcodes `X-RateLimit-Limit: 60`, `extensions.limit: 60`, and `rateLimitScope: "SlidingWindowRateLimiter"` even when `"barcode"` (limit 30) triggers.
- **Idempotency (`Idempotency-Key`):** `IdempotencyMiddleware.cs:24` uses process-local `InFlightRequests` instead of Redis distributed lock (`06-concurrency-patterns.md:150`). Replay (`L76-79`) always sets `ContentType = "application/json; charset=utf-8"` (wrong for `4xx` ProblemDetails and breaks `204 No Content` by writing `"{}"`). `COMPLETED_WITH_DIFFERENT_PAYLOAD` (`OpenAPI L2467`) is unimplemented.
- **Data Model Naming & Schema Drift (`07-data-model.md` vs `Data/`):**
  - `07-data-model.md:283` names the table `inventory_batches`, while `EntityConfigurations.cs:92` maps `inventory_items`.
  - `07-data-model.md:247` checks roles `('Owner', 'Editor', 'Guest')`, while code and FR-09 use `Owner` and `Member`.
  - `PlannedRecipe` (`planned_recipes`) and `ShoppingListItem.PlannedQuantity` are absent from `src/Ediens.Api/Data/Migrations/` and `EdiensDbContextModelSnapshot.cs`, provisioned only via raw SQL in `Program.cs:224-239`.
  - `07-data-model.md` PostgreSQL `CHECK` constraints (`quantity >= 0`, `location`, `unit`) are missing from `EntityConfigurations.cs` and `InitialCreate.cs`.

---

## 2. Broken Business Logic & Edge Cases

### 2.1 Concurrency, `xmin` / ETag, and Idempotency
1. **Broken `xmin` RowVersion vs. Manual `Version` Mutation (`InventoryEndpoints.cs:118,255,334`, `RecipeEndpoints.cs:944`, `ShoppingListEndpoints.cs:472`, `EntityConfigurations.cs:103`):**
   - `EntityConfigurations.cs:103` maps `InventoryItem.Version` with `.IsRowVersion()` -> Npgsql maps this to PostgreSQL system column `xmin` (`ValueGeneratedOnAddOrUpdate()`, `EdiensDbContextModelSnapshot.cs:167-171`).
   - `InventoryEndpoints.cs:118` manually sets `Version = 1` on `POST`, `InventoryEndpoints.cs:334` and `RecipeEndpoints.cs:944` manually increment `Version += 1`, while `ShoppingListEndpoints.cs:472` (`TransferToInventory`) and `DatabaseSeeder.cs:509-578` leave `Version = 0`.
   - Under real PostgreSQL (`Npgsql`), `xmin` is store-generated on insert/update; manual increments are either overwritten/ignored by Postgres or risk `InvalidOperationException` for mutating a `ValueGeneratedOnAddOrUpdate` property, while `If-Match` parsing in `InventoryEndpoints.cs:255` runs **before** `SaveChangesAsync()` (TOCTOU gap covered only if EF Core throws `DbUpdateConcurrencyException`). Tests only pass because `UseInMemoryDatabase` ignores `IsRowVersion()` and persists manual `Version += 1`.
2. **Idempotency Collision Across Users & Endpoints (`IdempotencyMiddleware.cs:72-80,195-201`):**
   - `FindExistingRecordAsync` looks up `IdempotencyKey` globally (`r.IdempotencyKey == key`), ignoring `UserId`, `RequestPath`, HTTP method, and payload hash.
   - `GetUserIdFromClaims` (`L195-201`) does not check `X-User-Id`, attributing all `X-User-Id` requests to `OlegUserId`.

### 2.2 Inventory & FEFO Logic
3. **Zero-Quantity Batch Lifecycle Mismatch (`InventoryEndpoints.cs:337-340` vs `RecipeEndpoints.cs:942`):**
   - `PATCH /inventory/items/{id}` removes the entity from DB when `newQuantity == 0` (while still returning `200 OK` + an `ETag` header for a deleted row), whereas `CookRecipe` leaves `Quantity == 0` rows in `inventory_items`.
4. **Case-Sensitivity & Unnormalized `Unit`/`Location` (`InventoryEndpoints.cs:113-115,160`):**
   - `POST` validates `Location` and `Unit` case-insensitively (`L44,55`) but stores raw casing (e.g. `"fridge"`, `"ML"`). `GET ?location=Fridge` uses `i.Location == location` (`L160`), which fails on PostgreSQL if casing differs.
5. **Silent Product Creation & Bad `productId` Swallowing (`InventoryEndpoints.cs:77-103`):**
   - Passing a nonexistent `productId` does not return `404`; it silently falls back to name lookup or creates a dummy `Product` with hardcoded `100 kcal, 5g P, 3g F, 15g C`.
6. **Stale Shopping List Sync After Inventory Changes (`InventoryEndpoints.cs`, `ShoppingListEndpoints.cs:673`):**
   - Adding/updating/deleting inventory does not re-run `SyncFromPlannedInternalAsync`, leaving persisted `shopping_list_items` (with `PlannedQuantity > 0`) out of sync until a planned-recipe mutation or manual `sync-from-planned`.

### 2.3 Products & Barcode Lookup
7. **Unvalidated Duplicate Barcode Crash (`ProductEndpoints.cs:165-206`):**
   - `POST /api/v1/products` checks duplicate `Name` only, never validates `Barcode` format (`^\d{8,13}$`) or uniqueness. In PostgreSQL, `idx_products_barcode` (`EntityConfigurations.cs:72-75`) is `UNIQUE`, causing a `500 Internal Server Error` (`DbUpdateException`) on duplicate barcodes or >13 chars.
8. **Hardcoded Barcode Stub (`ProductEndpoints.cs:104-119`):**
   - No Open Food Facts HTTP client, no Polly resilience pipeline, no `HybridCache` singleflight; any `482*` barcode returns fabricated `"Продукт {cleanCode}"`.

### 2.4 Shopping List & Unit Conversion
9. **Invalid Inventory Units via Transfer (`ShoppingListEndpoints.cs:441,479-480`):**
   - `POST /shopping-list/items` and `POST /shopping-list/sync` accept arbitrary `unit` strings (`kg`, `l`, etc., including seeded `"Банани свіжі", 1.5 kg` in `DatabaseSeeder.cs:631`). `TransferShoppingListToInventory` copies `sItem.Unit` directly into `InventoryItem.Unit` without converting `kg -> g` or `l -> ml` (`TryConvertQuantity` exists at `L844` but isn't called during transfer!).
10. **Duplicate Addition on Offline Sync Retry (`ShoppingListEndpoints.cs:93-106`):**
    - When a new client item (`change.Id`) stacks onto an existing server item (`existingMatch`), `change.Id` is not persisted. If the client retries the exact same sync payload (without `Idempotency-Key`), `existing` is still `null`, so `existingMatch.Quantity += convertedQty` runs a **second time**.
11. **`PlannedQuantity` Lost on LWW Collision Merge (`ShoppingListEndpoints.cs:71-78`):**
    - When `existing` merges into `collision` during `POST /sync`, `existing.PlannedQuantity` is discarded instead of transferred to `collision.PlannedQuantity`.
12. **Silent Suppression of Invalid Inputs (`ShoppingListEndpoints.cs:48,316,423,439`):**
    - `POST /sync` skips `Quantity <= 0` / blank names; `POST /transfer-to-inventory` silently falls back on invalid `Location` or `Quantity <= 0`; `DELETE /items/{itemId}` returns `204` for nonexistent IDs.
13. **`GET /shopping-list/smart` Unit Split (`ShoppingListEndpoints.cs:551,571`):**
    - Keys by `(Name, Unit)` without normalizing manual items (`kg -> g`, `l -> ml`), splitting `"1 kg"` manual and `"500 g"` planned into two separate rows.

### 2.5 Recipes, `1-Click Cook`, and Planned Recipes
14. **Expired Inventory Consumed & Recommended (`RecipeEndpoints.cs:895-897,931-935,1244-1283`):**
    - Neither `InventoryReservationTracker` nor `TryCookRecipeAsync` filters `ExpiresAt >= DateTime.UtcNow`. Expired items (e.g. seeded spinach expired 2 days ago in `DatabaseSeeder.cs:509-521`) are counted as available/expiring and deducted first during `1-Click Cook`.
15. **Missing Transaction, Lock, & Unit Check in `1-Click Cook` (`RecipeEndpoints.cs:877-1007`):**
    - `TryCookRecipeAsync` executes without a transaction (`BeginTransactionAsync` / `CreateExecutionStrategy`), without `FOR UPDATE` or Redis `lock:cook:*`, and **without checking or converting `InventoryItem.Unit`** (`L895-955` sums `Quantity` across batches even if units differ!).
    - `requiredPerProduct[ing.ProductId] = ...` (`L893`) overwrites duplicate ingredients in the same recipe.
    - `RecipeIngredient.IsOptional` (`Entities/RecipeIngredient.cs:18`) is completely ignored.
    - `MealLogItem` macro calculation for `pcs` (`L978-980`) uses `requiredQty` (100g/pc) instead of `MealEndpoints.GetPieceWeightRatio`.
    - `MealType` is unvalidated in both `CookRecipe` (`L200`) and `ConsumePlannedRecipe` (`L838`).
16. **SRS FR-07 Scoring Algorithm Not Implemented (`RecipeEndpoints.cs:112-116`):**
    - Uses `55 + 20*expiring - 25*missing` (clamped `5..98.5`), completely ignoring `MacroBudgetFit` and user's remaining daily macro budget (`03-product-description.md:235-241`).
17. **Global Recipe Tampering & Cross-Tenant Planning (`RecipeEndpoints.cs:417,483,566`):**
    - `PUT` and `DELETE /api/v1/recipes/{id}` skip access checks when `recipe.HouseholdId == null`, allowing any user to edit/delete global recipes.
    - `POST /planned-recipes` does not verify `recipe.HouseholdId == null || recipe.HouseholdId == id`, allowing a household to plan another household's private recipe.
18. **Non-Atomic Planned Consume & Coerced Servings (`RecipeEndpoints.cs:591,687,861-862`):**
    - `POST /planned-recipes` coerces `Servings <= 0` to `1` (`Math.Max(1, ...)`), `PATCH` silently ignores `Servings <= 0`, and `POST /consume` commits inventory/meal changes before calling `SyncFromPlannedInternalAsync` outside a transaction.
    - `POST / PUT /recipes` ignores `Calories/Protein/Fat/Carbs` on `CreateOrUpdateRecipeRequest` (`RecipeModels.cs:91-94`), skips invalid ingredients (`Quantity <= 0`) silently (`L1045`), and doesn't validate `Unit` (`L1089`).

### 2.6 Meals, Nutrition & Households
19. **Cross-User Data Exposure (`MealEndpoints.cs:259`, `NutritionEndpoints.cs:148`):**
    - `GET /api/v1/meals?userId=...` and `GET /api/v1/nutrition/progress?userId=...` accept arbitrary `userId` without checking it matches the authenticated user.
20. **UTC Date Shift Bug (`MealEndpoints.cs:195`):**
    - `request.LoggedAt.Date.ToUniversalTime()` extracts `.Date` in local/input kind *before* converting to UTC, shifting the date window for non-UTC offsets. Should be `request.LoggedAt.ToUniversalTime().Date`.
21. **Unvalidated Meal Inputs & Negative Custom Macros (`MealEndpoints.cs:72,106-112`):**
    - `itemInput.Unit` is never validated against `["g", "ml", "pcs"]`; negative `Protein`/`Fat`/`Carbs` are accepted when `customCal >= 0`; `MealType` casing is not normalized on storage.
22. **Macro Overage & Target GET Side-Effect (`NutritionEndpoints.cs:112-128,167,188-191`):**
    - `NutritionEndpoints.GetMacroProgress` clamps `remaining*` to `>= 0`, contradicting `MealEndpoints.cs:207-212` (allows negative remaining) and FR-06 (`+12 g` overage).
    - `GET /api/v1/nutrition/targets` inserts a default `NutritionTarget` row into DB on read and does not filter `EffectiveFrom <= today` (unlike `GetMacroProgress`).
23. **Household Lifecycle Gaps (`HouseholdEndpoints.cs:130-143`, `ShoppingListEndpoints.cs:668`):**
    - `POST /households/join` auto-creates users in `users` table while other features do not (causing Postgres FK failures for unknown test/header users). `MapHouseholdEndpoints()` is registered inside `ShoppingListEndpoints.cs:668` instead of `EndpointExtensions.cs`.

---

## 3. Prioritized Fix List Grouped by Wave 2 Developer Slices

### Slice 2B: `Inventory`, `Products`, `ShoppingList`

| Priority | Target File(s) & Symbol(s) | Issue & Concrete Fix |
| :---: | :--- | :--- |
| **P0** | `InventoryEndpoints.cs:118,255,334`<br>`ShoppingListEndpoints.cs:472`<br>`EntityConfigurations.cs:103` | **Fix `xmin` / ETag Concurrency:** Stop manually assigning `Version = 1` / `Version += 1` if targeting PostgreSQL `xmin` (or use an explicit non-store-generated `long` concurrency token if InMemory compatibility is required; document and test against real Postgres). Ensure `PATCH` concurrency check relies on atomic `SaveChangesAsync()` + `DbUpdateConcurrencyException`. |
| **P0** | `ShoppingListEndpoints.cs:441,479-480` | **Normalize Units on Transfer to Inventory:** Convert `kg -> g` (`*1000`) and `l -> ml` (`*1000`) via `NormalizeToBaseUnit` before creating `InventoryItem`; reject unsupported units with `400 VALIDATION_FAILED`. |
| **P0** | `ProductEndpoints.cs:131-218` | **Validate Barcode & Uniqueness:** Validate `Barcode` against `^\d{8,13}$`, check duplicate `Barcode` before insert (returning `409 Conflict` with proper error code, not `500` `DbUpdateException`), validate `Name.Length <= 255` and realistic macro bounds, and add optional `Brand` to `CreateProductRequest` / `ProductDto`. |
| **P1** | `InventoryEndpoints.cs:113-115,160` | **Normalize Location & Unit + Validate Query Params:** Normalize `Location` (`Fridge`/`Freezer`/`Pantry`) and `Unit` (`g`/`ml`/`pcs`) on `POST`; validate `location` and `status` query params on `GET` (`400` on invalid). |
| **P1** | `InventoryEndpoints.cs:77-103,123` | **Reject Unknown `productId` & Emit Outbox:** Return `404` when an explicit `productId` does not exist instead of silently creating a dummy product; emit `InventoryBatchCreated` `OutboxMessage` on `POST` (FR-01). |
| **P1** | `InventoryEndpoints.cs:308-340` | **Fix `PATCH` Zero-Qty & Negative Input Handling:** Return `400 VALIDATION_FAILED` when explicit `request.Quantity < 0`; clarify `quantity = 0` retention vs. deletion consistency with `CookRecipe`; align `422` ProblemDetails extensions with OpenAPI or document batch-level extension schema. |
| **P1** | `ShoppingListEndpoints.cs:48-126,221-291,316,423,439` | **Strict Validation, 201/404 Statuses & Merge Fixes:** Validate `unit` on `POST /items` and `POST /sync`; fix empty-array bug in `ValidationProblem` (`L227-233`); return `201 Created` for new items on `POST /items` and `404` on `DELETE /items/{itemId}` when missing; preserve `PlannedQuantity` during LWW collision merges (`L71-78`); normalize manual units in `GET /smart` (`L551`). |
| **P2** | `ProductEndpoints.cs:103-119`<br>`RateLimiterExtensions.cs:36` | **Barcode Integration & Per-User Rate Limit:** Replace `482*` hardcoded stub with configurable OpenFoodFacts `HttpClient` + Polly Circuit Breaker + `HybridCache` (or document stub mode explicitly); partition barcode rate limiter per user/IP and fix `X-RateLimit-Limit: 30` metadata. |
| **P2** | `ShoppingListEndpoints.cs:673`<br>`InventoryEndpoints.cs` | **Inventory-Triggered Shopping Sync:** Re-evaluate `SyncFromPlannedInternalAsync` (or mark smart-sync dirty) when inventory changes, and wrap `SyncFromPlannedInternalAsync` with caller mutations in a single transaction. |

---

### Slice 2C: `Recipes`, `Meals`, `Nutrition`, `Households`

| Priority | Target File(s) & Symbol(s) | Issue & Concrete Fix |
| :---: | :--- | :--- |
| **P0** | `RecipeEndpoints.cs:417,483,566` | **Fix Authorization Leaks:** Block `PUT` and `DELETE /api/v1/recipes/{id}` when `recipe.HouseholdId == null` (global recipes are read-only or admin-only); on `POST /planned-recipes`, reject `403`/`404` if `recipe.HouseholdId.HasValue && recipe.HouseholdId != id`. |
| **P0** | `RecipeEndpoints.cs:877-1007` | **Make `1-Click Cook` Atomic & Safe:** Wrap `TryCookRecipeAsync` (and `ConsumePlannedRecipe`) in `db.Database.CreateExecutionStrategy()` + `BeginTransactionAsync()` (plus Redis lock / `FOR UPDATE` on relational DB); filter **out** expired batches (`ExpiresAt >= DateTime.UtcNow`); convert/validate ingredient `Unit`s; sum duplicate `ProductId` ingredients (`L893`); respect `IsOptional`; align `pcs` macro ratio with `MealEndpoints.GetPieceWeightRatio`; validate `MealType`. |
| **P0** | `MealEndpoints.cs:259-270`<br>`NutritionEndpoints.cs:148-154` | **Close Cross-User Privacy Leak:** Remove or forbid arbitrary `?userId=` query access when `userId != UserContext.GetCurrentUserId(context)` (return `403` on mismatch). |
| **P1** | `MealEndpoints.cs:72,106-112,195,272` | **Fix Meal Date & Validation Bugs:** Fix UTC date calculation (`request.LoggedAt.ToUniversalTime().Date`, `L195`); validate `itemInput.Unit` in `[g, ml, pcs]`; reject negative `Protein`/`Fat`/`Carbs`; normalize `MealType` casing; return `400` on invalid `date` query param. |
| **P1** | `NutritionEndpoints.cs:45-53,107-139,157,188-191` | **Fix Targets Side-Effects & Overage Math:** Remove DB `INSERT` side-effect from `GET /nutrition/targets`; filter `EffectiveFrom <= today`; return `400` on malformed `effectiveFrom`/`date`; stop clamping `remaining*` to `>= 0` (or align `MealEndpoints` and `NutritionEndpoints` with FR-06 overage spec); add Atwater ±15% check/warning (FR-04). |
| **P1** | `RecipeEndpoints.cs:591,687,1009-1098` | **Fix Planned/Recipe Validation:** Reject `Servings <= 0` with `400` in `POST`/`PATCH /planned-recipes`; validate `Unit`, `Title.Length <= 255`, and ingredient `Quantity > 0` in `POST`/`PUT /recipes`; remove dead macro override fields from `CreateOrUpdateRecipeRequest` (or honor them intentionally). |
| **P1** | `RecipeEndpoints.cs:112-116,1244-1283` | **Fix Recommendations Scoring & Expiry Filtering:** Exclude expired batches (`ExpiresAt < now`) in `InventoryReservationTracker`; implement `MacroBudgetFit` against the user's remaining daily macro budget per SRS FR-07; attach sliding rate limiter (`429`) per OpenAPI. |
| **P2** | `HouseholdEndpoints.cs:130-143`<br>`HouseholdModels.cs` | **Complete Household Lifecycle & User Provisioning:** Implement `POST /households`, invite regeneration, member removal/leave, and `DELETE /users/me` (FR-09 / GDPR); remove ad-hoc user auto-creation in `POST /join` once real auth is wired; unify role names (`Owner`, `Member`) across `07-data-model.md` and code. |

---

### Slice 2D: `Common`, `Middleware`, `Ediens.Tests`, `docs/Ediens_OpenAPI.yaml`

| Priority | Target File(s) & Symbol(s) | Issue & Concrete Fix |
| :---: | :--- | :--- |
| **P0** | `UserContext.cs:14-33`<br>`Program.cs` | **Implement Real JWT Authentication (or Explicit Dev-Only Header Mode):** Wire ASP.NET Core JWT Bearer authentication (`401 Unauthorized` via `EdiensResults.Unauthorized`) and restrict `X-User-Id` fallback strictly to `Testing`/`Development` environments. |
| **P0** | `IdempotencyMiddleware.cs:24,72-128,195-201` | **Fix Idempotency Scoping & Replay Fidelity:** Scope lookup by `(IdempotencyKey, UserId, RequestPath, Method)` + payload hash (`COMPLETED_WITH_DIFFERENT_PAYLOAD`); use `UserContext.GetCurrentUserId` (or real `ClaimsPrincipal`); preserve `Content-Type`, `ETag`, `Location`, and empty `204` body on replay; back in-flight lock with `IDistributedCache`/Redis. |
| **P0** | `Data/Migrations/`<br>`Program.cs:224-239`<br>`EntityConfigurations.cs` | **Eliminate Schema / Migration Drift:** Generate a proper EF Core migration for `PlannedRecipe` and `ShoppingListItem.PlannedQuantity` (syncing `EdiensDbContextModelSnapshot.cs`), remove raw SQL DDL from `Program.cs`, and add PostgreSQL `CHECK` constraints (`quantity >= 0`, `location`, `unit`, `role`). |
| **P1** | `EndpointExtensions.cs:16-26`<br>`ShoppingListEndpoints.cs:668` | **Clean Endpoint Registration:** Move `endpoints.MapHouseholdEndpoints()` from `ShoppingListEndpoints.cs:668` into `EndpointExtensions.MapEdiensEndpoints()`. |
| **P1** | `EdiensResults.cs:22,60-120`<br>`EdiensExceptionHandlerMiddleware.cs` | **Enforce Strict RFC 9457 Schema Compliance:** Ensure `EdiensResults.Forbidden` always includes `requiredRole` and `currentMembershipStatus`; ensure `ValidationProblem` always includes `extensions.errors`; unify W3C `traceId` fallback; add `extensions` to `400`/`405`/`JsonException` middleware responses. |
| **P1** | `docs/Ediens_OpenAPI.yaml` | **Synchronize OpenAPI 3.1 Contract:** Add all 17 missing implemented endpoints (Recipe CRUD, PlannedRecipes, `GET /inventory/items/{id}`, `GET /households/{id}`, `POST /products`, ShoppingList `/items`, `/smart`, `/sync-from-planned`), remove `description` from `RecipeRecommendationItem` (add `instructions`, `ingredients`), and align `UpdateInventoryItemRequest` / `CookRecipeResponse` / `422` extensions. |
| **P1** | `src/Ediens.Tests/**` | **Add PostgreSQL Integration & Security Tests:** Keep fast InMemory suite AND add a Testcontainers/PostgreSQL profile verifying `xmin` concurrency, `CHECK`/`UNIQUE` constraints, migrations, and unit/timezone/cross-user edge cases currently masked by InMemory. |
| **P2** | `RateLimiterExtensions.cs:26-68`<br>`Program.cs:146-169` | **Fix Rate Limiter Partitioning & Metrics/Worker:** Partition rate limiters per user/IP (`AddPolicy`), fix `X-RateLimit-Limit` / `limit` mismatch on `barcode` (`30` vs `60`), replace hardcoded `/metrics` counters with real instrumentation, and implement the `OutboxMessage` `BackgroundService` (`FOR UPDATE SKIP LOCKED`) + `48h/24h` expiration scanner (FR-11). |
