# Wave 6 QA Report — Frontend ↔ Backend Live Integration & Consistency Verification (`QA 6B`)

**Date:** 2026-12-02  
**Scope:** End-to-end static/live-flow verification across `src/ediens-web/src/**` and `src/Ediens.Api/**`  
**Mode:** Strictly Read-Only Inspection  
**Typecheck Verification:** `cd src/ediens-web && npx tsc --noEmit` — **PASSED** (exit code `0`)

---

## Executive Summary

Across all 7 end-to-end user flows, the TypeScript DTO contracts, API routes, HTTP headers (`Authorization`, `If-Match`, `Idempotency-Key`, `traceparent`, `ediens_refresh_token` cookie), and core domain math (`UnitHelper.GetPieceWeightRatio` ↔ `storageHeuristics.ts:getPieceWeightRatio`, `kg→g` / `l→ml` conversions, FEFO ordering, UTC day boundaries) are largely aligned.

However, tracing live component execution revealed **1 P1 functional integration bug** and **16 P2 consistency/UX/resilience bugs**:

- **P1:** Opening an already-planned recipe in `RecipeDetailPage` can falsely mark ingredients as missing and replace **"Приготувати страву"** with **"Додати бракуюче в список"**, because `GET /api/v1/recipes/{id}?householdId=...` subtracts the household's planned-recipe reservations (including the recipe's own planned entry) before returning `availableQuantity`.
- **P2 Highlights:** Unhandled `Guest` role restrictions in UI (notably `ShoppingListView` auto-calling `POST /sync-from-planned` on mount/focus and triggering 403 error toasts), a 5× `loadDashboard()` event storm (~30 HTTP calls per cook action), duplicate error toasts between `App.tsx` `errorBus` listeners and local `catch` blocks, `errorHandler.ts` treating all `422` errors as `insufficient-inventory`, `RateLimitBanner` calling parent `setState` inside a `setTimeLeft` updater, `ConflictResolutionModal` dropping `location`/`expiresAt` edits from `EditInventoryModal`, `AddInventoryModal` discarding OpenFoodFacts macros on new barcode products, and `PUT /recipes/{id}` returning un-evaluated stock flags (`availableQuantity: 0`).

---

## Flow-by-Flow Verification Matrix

### Flow 1: Auth Lifecycle (`Register → Login → Silent Refresh → /auth/me → Logout`)

| Step / Mechanism | Frontend | Backend | Status |
|---|---|---|---|
| Register (`POST /api/v1/auth/register`) | `AuthPage.tsx` → `AuthContext.register` → `ediensApi.auth.register` | `AuthEndpoints.cs:30-158` | **PASS** (minor P2 validation mismatch) |
| Login (`POST /api/v1/auth/login`) | `AuthPage.tsx` → `AuthContext.login` → `ediensApi.auth.login` | `AuthEndpoints.cs:161-239` | **PASS** |
| HttpOnly Refresh Cookie (`ediens_refresh_token`) | `axiosInstance` (`withCredentials: true`, `baseURL: '/api/v1'`, Vite proxy `/api` → `:5158`/`:8080`) | `SetRefreshCookie`: `HttpOnly=true`, `SameSite=Strict`, `Path="/api/v1/auth"`, `Secure=IsHttps` | **PASS** |
| Single-Flight 401 Queue (`performRefresh`) | `client.ts:108-121, 171-190` (`refreshInFlight`, `_retry`, `!isAuthEndpointUrl`) | `POST /api/v1/auth/refresh` (`.AllowAnonymous()`, token rotation + reuse detection) | **PASS** |
| Profile / Session Fetch (`GET /api/v1/auth/me`) | `client.ts:350-353`; fallback in `HouseholdModal.tsx:135` only | `AuthEndpoints.cs:339-365` | **PASS (Unused in main flow)** |
| Logout (`POST /api/v1/auth/logout`) & State Clear | `App.tsx:133-139` → `AuthContext.logout` → `clearAuthState` | `AuthEndpoints.cs:297-314` (revokes refresh token & deletes cookie) | **PASS** (minor P2 state reset gap) |

**Verified Details:**
- `IdempotencyMiddleware` (`Program.cs:261`, `IdempotencyMiddleware.cs:46`) runs after `UseAuthentication()`/`UseAuthorization()` and explicitly bypasses `/api/v1/auth/*`, so 401 retries on mutating requests reuse their original `Idempotency-Key` cleanly without triggering `IDEMPOTENCY_CONFLICT` or `COMPLETED_WITH_DIFFERENT_PAYLOAD`.
- `AuthPage.tsx:386-399` DEV quick-fill credentials (`oleg@ediens.app` / `EdiensOleg2026!`, `anna@ediens.app` / `EdiensAnna2026!`) match `DatabaseSeeder.cs:51-52`.

**Findings:**
1. **[P2] `GET /api/v1/auth/me` is unused in main auth hydration:** `AuthContext.tsx` hydrates exclusively via `POST /auth/refresh` (which returns `user` and `households`). `ediensApi.auth.me()` is only invoked as a fallback in `HouseholdModal.tsx:135-142` if `currentUserId` is omitted (though `App.tsx:374` always passes `user?.id`).
2. **[P2] Password rule mismatch on registration:** `AuthPage.tsx:105` checks `password.length < 8`, while `AuthEndpoints.cs:456-459` requires `8–128` chars, at least one letter, and at least one digit. Backend returns `400` with `errors["password"]`, which `AuthPage` maps via `extractFieldErrors` (English message).
3. **[P2] Incomplete workspace reset on `session-expired` / `logout`:** `App.tsx` keeps `AuthenticatedWorkspace` mounted across logout/re-login. `handleLogout` clears `selectedRecipe`, `isHouseholdModalOpen`, `rateLimitSeconds`, and `toasts`, but does not reset `activeTab` or `window.location.hash` (`#recipe/...`); furthermore, `session-expired` (`AuthContext.tsx:88-90`) only calls `clearAuthState()`, leaving `selectedRecipe`, `toasts`, `rateLimitSeconds`, and `isHouseholdModalOpen` intact if a different user logs in in the same session.

---

### Flow 2: Households & Members (`Owner` vs `Member` vs `Guest`, `HouseholdModal`, `HouseholdSelector`)

| Step / Mechanism | Frontend | Backend | Status |
|---|---|---|---|
| List / Get Households | `AuthContext.refreshHouseholds`, `HouseholdSelector.tsx:45` | `GET /api/v1/households`, `GET /api/v1/households/{id}` | **PASS** |
| Create / Rename / Delete Household | `HouseholdModal.tsx:212-239, 286-307, 332-365` | `POST /households`, `PATCH /households/{id}` (Owner), `DELETE /households/{id}` (Owner) | **PASS** |
| Join & Regenerate Invite Code | `HouseholdModal.tsx:192-210, 367-399` | `POST /households/join`, `POST /households/{id}/invite-code/regenerate` (Owner) | **PASS** |
| Member List / Role Change / Remove / Leave | `HouseholdModal.tsx:149-164, 241-284, 309-330` | `GET /members`, `PATCH /members/{uid}` (Owner), `DELETE /members/{uid}` (Owner or self) | **PARTIAL (P2)** |
| `Guest` Role Restrictions | `HouseholdModal.tsx:415-416, 534-541` (hides invite code) | `HouseholdAccessValidator.CanMutateAsync` blocks `Guest` on all mutations; `inviteCode` masked to `""` | **PARTIAL (P2)** |

**Findings:**
1. **[P2] `HouseholdModal.handleMemberRoleChange` skips `onHouseholdUpdated` / `refreshHouseholds()`:** At `HouseholdModal.tsx:241-268`, changing a member's role dispatches `ediens:households-updated` (refreshing `HouseholdSelector`'s local list) but does **not** call `onHouseholdUpdated?.(...)`, unlike `handleRegenerateInviteCode` and `handleRenameSubmit`. If an Owner demotes themselves when a co-Owner exists, `AuthContext.activeHousehold.role` remains `'Owner'` in memory.
2. **[P2] Last-Owner demotion/removal displays generic validation detail:** `HouseholdEndpoints.cs:437-442, 511-516` places the specific message (`"Cannot demote the last Owner..."` / `"Cannot remove the last Owner..."`) inside `extensions.errors`, whereas `HouseholdModal.tsx:54-56` only reads `err.problem?.detail` (`"The request payload failed input validation rules..."`).
3. **[P2] Missing `Guest` UI guards across Inventory, Recipes, Planned Meals, and Shopping List:** `InventoryDashboard`, `HomePage`, `RecipeDetailPage`, and `ShoppingListView` never check `activeHousehold?.role === 'Guest'`. Mutation buttons remain interactive and fail with `403`. Critically, `ShoppingListView.tsx:135, 172, 195` automatically calls `POST /sync-from-planned` on mount and window `focus`, producing a `403` error toast every time a `Guest` opens or refocuses the Shopping List tab.

---

### Flow 3: Inventory (`Search + Barcode + Custom Date`, `If-Match` ETag + `409`, `Delete`, `422`)

| Step / Mechanism | Frontend | Backend | Status |
|---|---|---|---|
| List (FEFO) | `InventoryDashboard.tsx:66-82` → `GET /inventory/items` | `InventoryEndpoints.cs:173-225` (`OrderBy(ExpiresAt).ThenBy(CreatedAt)`) | **PASS** |
| Add (Catalog Search, Barcode, Custom Date) | `AddInventoryModal.tsx` → `POST /inventory/items` (`toEndOfDayUtcIso`) | `InventoryEndpoints.cs:35-170`, `ProductEndpoints.cs:39-218` | **PARTIAL (P2)** |
| Update / Consume (`If-Match` ETag + `409`) | `InventoryDashboard.handleConsume`, `EditInventoryModal.tsx`, `ConflictResolutionModal.tsx` | `InventoryEndpoints.cs:265-431` (`ETagHelper.Parse`, `W/"{version}"`, `409 CONCURRENT_MODIFICATION`) | **PARTIAL (P2)** |
| Delete (`MANUAL` vs `SPOILED`) | `InventoryDashboard.handleDelete`, `handleSpoil` → `DELETE /inventory/items/{id}?reason=...` | `InventoryEndpoints.cs:434-525` (`OutboxMessage` on `SPOILED`) | **PASS** |
| `422 INSUFFICIENT_INVENTORY` | `InventoryDashboard.handleInsufficientStockError` | `InventoryEndpoints.cs:351-369` (`currentQuantity`, `requestedDeduction`, `unit`) | **PASS** (duplicate toast in `App.tsx`) |

**Findings:**
1. **[P2] OpenFoodFacts barcode macros discarded when `product.id` is `null`:** In `AddInventoryModal.tsx:147-153, 225-233`, an external OpenFoodFacts/stub barcode hit returns `id: null` with full `caloriesPer100g/proteinPer100g/fatPer100g/carbsPer100g`. `AddInventoryModal` displays those macros in the UI banner, then submits `productId: null` to `POST /inventory/items`. `InventoryEndpoints.cs:77-91` creates a new `Product` using fallback placeholder macros (`100 / 5 / 3 / 15`) instead of the scanned macros.
2. **[P2] `ConflictResolutionModal` loses `location`/`expiresAt` changes from `EditInventoryModal` & clamps `max`:** `InventoryDashboard.tsx:571-578` resolves 409 conflicts by calling `updateQuantity(id, { quantityDelta: adjustedQty - serverQty }, newETag)`, discarding any `location` or `expiresAt` edits submitted from `EditInventoryModal`. Additionally, `ConflictResolutionModal.tsx:137` sets `max={currentServerQuantity}` on the numeric input.
3. **[P2] `ConflictResolutionModal.onAcceptServer` only updates `quantity` & `etag`:** `InventoryDashboard.tsx:551-562` does not refetch items on `onAcceptServer` (and `notifyInventoryUpdated()` ignores `source === 'inventory-dashboard'`), leaving concurrent edits to `location`, `expiresAt`, or `freshnessStatus` stale.
4. **[P2] Product name min-length mismatch:** `AddInventoryModal.tsx:196` allows 1-char names; `InventoryEndpoints.cs:543` requires `2–255` chars (surfaced via backend `fieldErrors.productName`).

---

### Flow 4: Recipes & Planned Recipes (`CRUD`, `Plan`, `Cook`, `Add Missing`)

| Step / Mechanism | Frontend | Backend | Status |
|---|---|---|---|
| List / Get / Recommendations | `useHomeDashboard.ts`, `RecipeDetailPage.tsx` | `GET /recipes`, `GET /recipes/{id}`, `GET /recipes/recommendations` | **FAIL (P1)** |
| Create / Edit / Delete (`householdId` & global read-only guard) | `RecipeFormModal.tsx`, `RecipeHero.tsx` (`canModifyRecipe = Boolean(recipe.householdId)`) | `POST /recipes`, `PUT /recipes/{id}`, `DELETE /recipes/{id}` (`403 FORBIDDEN_ACTION` if `HouseholdId == null`) | **PARTIAL (P2)** |
| Plan Recipe (`Add`, `Update servings`, `Remove`, `Clear`) | `HomePage.tsx`, `PlannedMealsStrip.tsx`, `RecipeDetailPage.tsx` | `/api/v1/households/{id}/planned-recipes/*` | **PARTIAL (P2)** |
| Cook (`cookRecipe` vs `consumePlannedRecipe`) | `CookPlannedModal` → `consumePlannedRecipe`; `RecipeDetailPage` → `consumePlannedRecipe` or `cookRecipe` | `POST /recipes/{id}/cook`, `POST /planned-recipes/{plannedId}/consume` | **PASS** (blocked on `RecipeDetailPage` by P1 below) |
| `422` Missing Ingredients → Add `shortfall` to Shopping List | `MissingIngredientsModal.tsx`, `useHomeDashboard.handleAddMissingToShopping`, `RecipeDetailPage.handleAddMissingToShoppingList` | `EdiensResults.InsufficientInventory` (`shortfall` per ingredient) | **PASS** |

**Findings:**
1. **[P1] `RecipeDetailPage` falsely marks a planned recipe as missing ingredients and blocks cooking:**
   - **Root Cause:** `RecipeEndpoints.cs:305-324` (`GET /api/v1/recipes/{id}?householdId=...`) runs `reservationTracker.ReservePlannedRecipes(plannedRecipes)` **before** evaluating `ToSummaryDto(recipe, reservationTracker)`. Thus, the recipe's own planned reservation subtracts from `availableQuantity`!
   - **Impact:** Suppose stock has `500g` chicken and a planned recipe requires `300g` (or `500g`) for `1` serving. `GET /recipes/{id}` returns `availableQuantity: 200` (or `0`) and `isAvailable: false`. In `RecipeDetailPage.tsx:399-407, 582-598`, `isAllAvailable` is computed directly from `recipe.ingredients`, so opening that planned recipe turns the primary sticky CTA from **"Приготувати страву"** into **"Додати бракуюче в список"** — blocking the user from cooking their planned recipe from `RecipeDetailPage` (even though `POST /planned-recipes/{plannedId}/consume` via `CookPlannedModal` checks actual `db.InventoryItems` and succeeds).
   - **Same reservation subtraction occurs in `GET /recipes` (`RecipeEndpoints.cs:372-373`) and `GET /recipes/recommendations` (`RecipeEndpoints.cs:62-63`)**, causing `RecipeCard` badges on `HomePage` to show `"Бракує"` on already-planned recipes that actually have full stock.
2. **[P2] `PUT /api/v1/recipes/{id}` returns `isAvailable: false, availableQuantity: 0` for all ingredients:** `RecipeEndpoints.cs:522` calls `ToSummaryDto(recipe)` with `reservationTracker = null`. `RecipeDetailPage.tsx:628-633` sets `setRecipe(savedRecipe)` without re-calling `loadRecipe()`, so all ingredients render as missing immediately after editing a recipe.
3. **[P2] `RecipeCard` vs `RecipeHero` planned button inconsistency & servings max mismatch (`10` vs `20`):**
   - On `RecipeCard.tsx:108-111` (`RecipeCatalogSection.tsx:134`), clicking the calendar button when `isPlanned === true` still calls `addPlannedRecipe(recipeId, 1)` (which increments `servings += 1` on backend), whereas `RecipeHero` toggles/removes from plan.
   - `RecipeDetailPage.tsx:135, 538` clamps servings to `1..10`, while `PlannedMealsStrip.tsx:132` and backend `CookRecipe` allow `1..20`. If a recipe is planned with `15` servings and opened in `RecipeDetailPage`, clicking `-` drops `15` directly to `10`.

---

### Flow 5: Meals & Nutrition (`Log Meal`, `Targets`, `Progress`, `History`)

| Step / Mechanism | Frontend | Backend | Status |
|---|---|---|---|
| Log Meal (`loggedAt`, `per100g` recalc, `Idempotency-Key`, custom macros) | `MealLogForm.tsx` + `MacroTrackerView.handleLogMeal` → `ediensApi.meals.logMeal` | `POST /api/v1/meals/log` (`MealEndpoints.cs:26-265`) | **PASS** (minor P2 retry edge case) |
| Piece Weight Ratio Parity | `storageHeuristics.ts:195-208` | `UnitHelper.cs:123-135` | **PASS (1:1 match)** |
| Update Nutrition Targets (`Atwater`, bounds) | `EditTargetsModal.tsx` → `PUT /api/v1/nutrition/targets` | `NutritionEndpoints.cs:27-124` | **PARTIAL (P2)** |
| Macro Progress (`remaining` overage) | `MacroSummaryHero.tsx` (`formatRemainingText`) + `DailyNutritionCard.tsx` | `GET /api/v1/nutrition/progress?date=...` | **PASS** |
| Meal History (`date` filter, delete) | `MacroTrackerView.tsx` (`getTodayUtcDate()`) + `MealHistoryList.tsx` | `GET /api/v1/meals?date=...`, `DELETE /api/v1/meals/{id}` | **PASS** |

**Findings:**
1. **[P2] Atwater 15% validation message hidden in `EditTargetsModal`:** `EditTargetsModal.tsx:16-21` validates numeric bounds (`500–10000`, `20–500`, `10–300`, `20–1000`) matching `NutritionEndpoints.cs:37-44`, but does not check the 15% Atwater tolerance (`NutritionEndpoints.cs:48-56`). When backend rejects with `400` (`errors["targetCalories"]`), `EditTargetsModal.tsx:72-73` and `MacroTrackerView.tsx:159` display `err.problem?.detail` (generic `"The request payload failed input validation rules..."`) instead of `errors.targetCalories[0]`.
2. **[P2] `MealLogForm` does not rotate `idempotencyKey` after a `4xx` response:** `IdempotencyMiddleware.cs:141` records all responses with `StatusCode < 500`. If `POST /meals/log` fails with `400` and the user edits the form and resubmits without unmounting, `MealLogForm.tsx` reuses the same `idempotencyKey` with a different body, triggering `422 COMPLETED_WITH_DIFFERENT_PAYLOAD`.

---

### Flow 6: Shopping List (`Quick Add`, `Sync`, `Sync-from-Planned`, `Smart`, `Transfer to Inventory`)

| Step / Mechanism | Frontend | Backend | Status |
|---|---|---|---|
| Quick Add (`g/kg/ml/l/pcs`, catalog search) | `ShoppingListView.tsx:206-311` | `POST /households/{id}/shopping-list/sync` (`ValidateSyncChanges`, `FindMatchingShoppingItem`) | **PASS** |
| Sync (`serverTimestamp`, toggle `isPurchased`) | `ShoppingListView.tsx:97-113, 313-355` (`syncWithMeta`) | `ShoppingListEndpoints.cs:24-166` (LWW `clientTime >= existing.UpdatedAt`) | **PASS** (P2 clock-skew note) |
| Sync-from-Planned | `ShoppingListView.tsx:132-169` (`syncFromPlanned`) | `POST /households/{id}/shopping-list/sync-from-planned` | **PARTIAL (P2 `Guest` bug)** |
| Smart Shopping List | `recipesAndPlanning.ts:274-293` (`getSmartShoppingList`) | `GET /households/{id}/shopping-list/smart` | **DEAD / UNUSED IN UI (P2)** |
| Transfer to Inventory (`kg→g`, `l→ml`, `toEndOfDayUtcIso`) | `TransferReviewModal.tsx` (`toEndOfDayUtcIso`) & quick transfer banner | `POST /households/{id}/shopping-list/transfer-to-inventory` (`UnitHelper.TryNormalizeToBaseUnit`) | **PASS** |

**Findings:**
1. **[P2] `GET /api/v1/households/{id}/shopping-list/smart` (`getSmartShoppingList`) is unreferenced in UI:** Both backend (`ShoppingListEndpoints.cs:580-692`) and client helper (`recipesAndPlanning.ts:274-293`) implement the smart stacked endpoint, but `ShoppingListView.tsx` never calls it.
2. **[P2] `ShoppingListView` auto-sync on mount/focus triggers 403 error toast for `Guest`s:** Covered in Flow 2 (#3).
3. **[P2] LWW clock-skew sensitivity:** `ShoppingListEndpoints.cs:71` compares client-supplied `clientUpdatedAt` (`new Date().toISOString()`) against server `UpdatedAt`. Clients whose system clock lags behind server UTC will have toggles/edits silently ignored on `/sync`.

---

### Flow 7: Cross-Component Events & `errorBus` Reactions

| Event / Error | Emitters | Listeners | Status |
|---|---|---|---|
| `ediens:quick-action` | `App.tsx:171` (60ms timeout after `switchTab`) | `HomePage` (`create-recipe`), `InventoryDashboard` (`add-inventory`), `MacroTrackerView` (`log-meal`), `ShoppingListView` (`add-shopping`) | **PASS** (minor 60ms assumption) |
| `ediens:inventory-updated` | `InventoryDashboard`, `useHomeDashboard`, `RecipeDetailPage`, `ShoppingListView` | `InventoryDashboard`, `useHomeDashboard`, `ShoppingListView` | **PARTIAL (P2 storm)** |
| `ediens:macros-updated` | `MacroTrackerView`, `useHomeDashboard`, `RecipeDetailPage` | `MacroTrackerView`, `useHomeDashboard` | **PASS** |
| `ediens:planned-updated` | `useHomeDashboard`, `RecipeDetailPage` | `useHomeDashboard`, `ShoppingListView` | **PASS** |
| `ediens:refresh-data` | `App.tsx` (`onRecipeChanged`), `HomePage`, `useHomeDashboard`, `RecipeDetailPage`, `ShoppingListView` | `useHomeDashboard`, `InventoryDashboard`, `MacroTrackerView`, `ShoppingListView` | **PARTIAL (P2 storm)** |
| `ediens:households-updated` | `HouseholdModal.tsx:173` | `HouseholdSelector.tsx:73` | **PASS** |
| `errorBus` (`401`/`403`/`404`/`409`/`422`/`429`/`503`) | `errorHandler.ts:232-313`, `client.ts:185` (`session-expired`) | `AuthContext` (`session-expired`), `App.tsx:205-274` | **PARTIAL (P2)** |

**Findings:**
1. **[P2] Event storm on `HomePage` (`useHomeDashboard`) — 5× `loadDashboard()` (30 HTTP requests) per cook action:**
   `useHomeDashboard.ts:147-150` subscribes to `ediens:refresh-data`, `ediens:inventory-updated`, `ediens:planned-updated`, and `ediens:macros-updated`. `executeConsumePlanned` (`useHomeDashboard.ts:234-238`) dispatches all 4 events **and** calls `await loadDashboard()`, firing `loadDashboard()` 5 times concurrently (`5 × 6 = 30` HTTP requests, risking `429` rate limiting under `SlidingPolicyName` = 120 req/60s). Same pattern in `RecipeDetailPage.tsx:246-250` and `HomePage.tsx:225-226`.
2. **[P2] Duplicate toast notifications across `App.tsx` global `ErrorListeners` and local `catch` blocks:**
   `App.tsx:205-274` shows global toasts for `403`, `404`, `409 CONCURRENT_MODIFICATION`, `422`, `429`, `500`, `503`. Local handlers in `InventoryDashboard`, `EditInventoryModal`, `RecipeDetailPage`, `useHomeDashboard`, `AddInventoryModal`, and `ShoppingListView` also show toasts or modals for the same errors (e.g., `422` on cook opens `MissingIngredientsModal` **and** fires `"Недостатньо запасів"` toast; `404` on barcode lookup shows inline alert **and** fires `"Запис не знайдено"` toast; `409` on consume opens `ConflictResolutionModal` **and** fires 2 warning toasts).
3. **[P2] `errorHandler.ts:279-285` classifies all `422` errors as `insufficient-inventory`:** Does not check `problem.errorCode === 'INSUFFICIENT_INVENTORY'`, so `422 COMPLETED_WITH_DIFFERENT_PAYLOAD` or `DOMAIN_INVARIANT_VIOLATION` erroneously triggers `App.tsx`'s `"Недостатньо запасів"` toast.
4. **[P2] `RateLimitBanner.tsx:38-44` invokes parent `onTimerExpired` inside `setTimeLeft` state updater:** Calling `handleRateLimitExpired` (`setRateLimitSeconds(0)` + `addToast`) inside a `setState` updater function violates React purity and causes duplicate `"Обмеження знято"` toasts in StrictMode.
5. **[P2] Unwired `errorBus` reactions:** `idempotency-conflict` (`409 IDEMPOTENCY_CONFLICT`) has no listener anywhere in the app, and `item-not-found` (`404`) displays a toast in `App.tsx` without dispatching cache invalidation (`ediens:refresh-data`) as documented in `errorHandler.ts:257`.

---

## Consolidated Severity Summary

| ID | Severity | Area | Summary |
|---|---|---|---|
| **INT-01** | **P1** | Recipes / Planning | `GET /recipes/{id}` (and `/recipes`, `/recommendations`) subtracts planned reservations before returning ingredient availability, causing `RecipeDetailPage` to block cooking already-planned recipes that have full stock. |
| **INT-02** | **P2** | Recipes | `PUT /recipes/{id}` returns `ToSummaryDto(recipe)` without `reservationTracker` (`availableQuantity: 0`), and `RecipeDetailPage` does not reload after edit. |
| **INT-03** | **P2** | Recipes | `RecipeCard` `isPlanned` button increments servings (`+1`) instead of toggling; `RecipeDetailPage` caps servings at `10` vs backend/`PlannedMealsStrip` `20`. |
| **INT-04** | **P2** | Households / RBAC | `Guest` role lacks UI guards across Inventory, Recipes, and Shopping List; `ShoppingListView` auto-calls `POST /sync-from-planned` on mount/focus, causing recurring `403` toasts for `Guest`s. |
| **INT-05** | **P2** | Households | `HouseholdModal.handleMemberRoleChange` does not call `onHouseholdUpdated`, leaving `AuthContext.activeHousehold.role` stale on self-demotion; last-Owner validation errors show generic `detail`. |
| **INT-06** | **P2** | Inventory / Barcode | `AddInventoryModal` discards OpenFoodFacts macros when `product.id === null`, causing backend `POST /inventory/items` to seed placeholder `100/5/3/15` macros; 1-char name allowed on client vs `>= 2` on backend. |
| **INT-07** | **P2** | Inventory / OCC | `ConflictResolutionModal` flow drops `location`/`expiresAt` edits from `EditInventoryModal`, clamps input `max` to `currentServerQuantity`, and `onAcceptServer` does not refresh `location`/`expiresAt`. |
| **INT-08** | **P2** | Nutrition / Meals | `EditTargetsModal` lacks client-side 15% Atwater check and displays generic `detail` instead of `errors.targetCalories[0]`; `MealLogForm` does not rotate `idempotencyKey` after a `4xx` response. |
| **INT-09** | **P2** | Shopping List | `GET /households/{id}/shopping-list/smart` (`getSmartShoppingList`) is dead/unused in UI; LWW `clientUpdatedAt >= UpdatedAt` is sensitive to client clock lag. |
| **INT-10** | **P2** | Events / `errorBus` | 5× `loadDashboard()` event storm (~30 requests) on `executeConsumePlanned`; duplicate global+local toasts; all `422`s mapped to `insufficient-inventory`; `RateLimitBanner` calls `onTimerExpired` inside `setState` updater; `idempotency-conflict` unhandled; `item-not-found` lacks cache invalidation. |
| **INT-11** | **P2** | Auth | `GET /auth/me` unused in main hydration; register password complexity check (`length < 8`) weaker than backend (letter + digit); `session-expired` / `logout` does not reset `activeTab`/hash/`selectedRecipe`. |
