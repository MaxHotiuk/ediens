# Wave 1 Audit Report — Frontend↔Backend Contract & Logic (`ediens-web` ↔ `Ediens.Api`)

- **Inspector:** Inspector 1B — Frontend↔Backend Contract & Logic Auditor
- **Date:** 2026-12-01
- **Scope Inspected:**
  - `src/ediens-web/src/api/**`, `src/ediens-web/src/types/api.ts`, `src/ediens-web/src/App.tsx`, `src/ediens-web/src/pages/**`, `src/ediens-web/src/features/**`, `src/ediens-web/src/components/ui/{ConflictResolutionModal,RateLimitBanner,Badge,Toast}.tsx`, `src/ediens-web/vite.config.ts`
  - `src/Ediens.Api/Program.cs`, `src/Ediens.Api/Features/**`, `src/Ediens.Api/Common/Errors/**`, `src/Ediens.Api/Middleware/**`, `infra/nginx/nginx.conf`
- **Verification Baseline:** `cd src/ediens-web && npx tsc --noEmit` exits `0` (TypeScript compiles, masking runtime payload/field mismatches due to structural casts and unused/optional fields).

---

## 1. Frontend↔Backend Contract Mismatches

### 1.1 Meals & Nutrition Contracts

| # | Area | Frontend (`ediens-web`) | Backend (`Ediens.Api`) | Impact |
|---|---|---|---|---|
| **M-1** | `POST /api/v1/meals/log` missing required `loggedAt` | `src/ediens-web/src/api/client.ts:347-374` (`ediensApi.meals.logMeal`) and `src/ediens-web/src/features/macros/MacroTrackerView.tsx:87-107` (`handleLogMeal`) omit `loggedAt` from the request JSON. | `src/Ediens.Api/Features/Meals/MealModels.cs:16-24` (`CreateMealLogRequest.LoggedAt` is non-nullable `DateTime` with no default) and `MealEndpoints.cs:195,227` (`request.LoggedAt.Date.ToUniversalTime()`). | **CRITICAL:** System.Text.Json deserializes missing `loggedAt` as `DateTime.MinValue` (`0001-01-01T00:00:00`). Every meal logged from `MealLogForm` is stored at year `0001`, so `GET /api/v1/nutrition/progress` (`NutritionEndpoints.cs:180`) **never** counts it toward today's macros. |
| **M-2** | `POST /api/v1/meals/log` response type | `src/ediens-web/src/api/client.ts:368` types return as `Promise<MealLog>` (`types/api.ts:211-222`, expecting `items?`, `idempotencyKey?`, no `itemsCount`/`remainingBudgetToday`). | `src/Ediens.Api/Features/Meals/MealModels.cs:33-44` (`MealLogResponse`) returns `{ id, userId, mealType, loggedAt, calories, protein, fat, carbs, itemsCount, remainingBudgetToday }` (no `items`). | Type contract drift; `remainingBudgetToday` and `itemsCount` are untyped and unused. |
| **M-3** | `GET /api/v1/meals` `MealLogItem` fields | `src/ediens-web/src/types/api.ts:204-209` (`MealLogItem`) defines only `{ productId?, productName, quantity, unit }`. | `src/Ediens.Api/Features/Meals/MealModels.cs:46-56` (`MealLogItemDto`) returns `{ id, productId, productName, quantity, unit, calories, protein, fat, carbs }`. | Per-item nutrition breakdown from backend is dropped from TS types. |
| **M-4** | `PUT /api/v1/nutrition/targets` validation bounds & `updatedAt` | `src/ediens-web/src/features/macros/EditTargetsModal.tsx:64-114` sets HTML `min="10"` for protein, `min="5"` for fat, `min="10"` for carbs, no `max` limits on macros, and JS checks only `<= 0` (`line 29`). `types/api.ts:134-142` (`NutritionTargets`) omits `updatedAt`. | `src/Ediens.Api/Features/Nutrition/NutritionEndpoints.cs:30-37` enforces `targetCalories` `500..10000`, `targetProtein` `20..500`, `targetFat` `10..300`, `targetCarbs` `20..1000`. `NutritionModels.cs:13-22` (`NutritionTargetsResponse`) includes `updatedAt`. | Submitting protein `10..19`, fat `5..9`, carbs `10..19`, or values above max passes FE validation and fails on BE with `400 VALIDATION_FAILED`. |
| **M-5** | `GET /api/v1/nutrition/targets` unused `userId` param | `src/ediens-web/src/api/client.ts:323-328` (`getTargets(userId?)`) sends `?userId=...`. | `src/Ediens.Api/Features/Nutrition/NutritionEndpoints.cs:100-105` accepts no `userId` query param; always uses `UserContext.GetCurrentUserId(context)`. | `userId` query param is silently ignored by backend. |
| **M-6** | `GET /api/v1/nutrition/progress` response fields | `src/ediens-web/src/types/api.ts:144-149` (`MacroProgress`) omits `remainingCalories`, `remainingProtein`, `percentages`. | `src/Ediens.Api/Features/Nutrition/NutritionModels.cs:37-45` (`MacroProgressResponse`) returns `{ calories, protein, fat, carbs, remainingCalories, remainingProtein, percentages }`. | FE recalculates percentages client-side (`MacroTrackerView.tsx:214,250,286,322`) instead of reading `percentages`. |

---

### 1.2 Products & Barcode Contracts

| # | Area | Frontend (`ediens-web`) | Backend (`Ediens.Api`) | Impact |
|---|---|---|---|---|
| **M-7** | `GET /api/v1/products/barcode/{code}` missing `id` | `src/ediens-web/src/api/client.ts:475-487` (`getByBarcode`) types response with `id: string` and omits `dataSource`/`isCached`. `AddInventoryModal.tsx:145` calls `setProductId(product.id)`. | `src/Ediens.Api/Features/Products/ProductModels.cs:5-15` (`ProductBarcodeDetailsResponse`) and `ProductEndpoints.cs:90-118` return `{ barcode, name, brand, caloriesPer100g, proteinPer100g, fatPer100g, carbsPer100g, dataSource, isCached }` — **no `id` property** (even for local DB hits). | `product.id` is always `undefined`; `AddInventoryModal` submits `productId: null`, forcing backend to fall back to case-insensitive name lookup. |
| **M-8** | `GET /api/v1/products/search` redundant `q` param | `src/ediens-web/src/api/client.ts:460-462` sends `{ q: clean, query: clean, limit }`. | `src/Ediens.Api/Features/Products/ProductEndpoints.cs:23-25` binds only `(string? query, int? limit)`. | `q` is ignored; `query` carries the value. |
| **M-9** | `POST /api/v1/products` request `barcode` & `409` errorCode | `src/ediens-web/src/types/api.ts:162-168` (`CreateProductRequest`) omits optional `barcode?: string`. | `src/Ediens.Api/Features/Products/ProductModels.cs:28-35` accepts `barcode?`. `ProductEndpoints.cs:169-188` returns HTTP `409` with `errorCode: ErrorCodes.ValidationFailed` and `extensions.existingProduct` on duplicate name. | Because `status === 409` and `errorCode !== 'IDEMPOTENCY_CONFLICT'`, `errorHandler.ts:255-268` misclassifies duplicate-product `409` as `'concurrent-modification'` and pops up `ConflictResolutionModal` in `App.tsx:199`! |

---

### 1.3 Inventory Contracts

| # | Area | Frontend (`ediens-web`) | Backend (`Ediens.Api`) | Impact |
|---|---|---|---|---|
| **M-10** | `MeasurementUnit` enum vs `'kg'` / `'l'` | `src/ediens-web/src/types/api.ts:11` defines `MeasurementUnit = 'g' \| 'ml' \| 'pcs'`. All UI `<select>` dropdowns (`AddInventoryModal.tsx:468`, `RecipeFormModal.tsx:653`, `MealLogForm.tsx:348`, `ShoppingListView.tsx:329`) only list `g`, `ml`, `pcs`. | `DatabaseSeeder.cs:631` seeds `"Банани свіжі"` with `Unit = "kg"`. `ShoppingListEndpoints.cs:441,480,836-874` supports `"kg"` and `"l"` and transfers them verbatim into `InventoryItems.Unit`. Meanwhile `InventoryEndpoints.cs:54` (`POST /inventory/items`) rejects anything except `g`, `ml`, `pcs`. | Seeded `"kg"` shopping item transfers into inventory with `unit: "kg"`, breaking `MeasurementUnit` type assumptions and causing `InventoryItemCard.tsx:27-31` to default deduction step to `100 kg` with `min="1"`. |
| **M-11** | `GET /api/v1/inventory/items` `sortBy` param | `src/ediens-web/src/api/client.ts:253` defines `sortBy?: 'expiresAt' \| 'createdAt' \| 'quantity'`. | `src/Ediens.Api/Features/Inventory/InventoryEndpoints.cs:136-166` accepts only `householdId, location?, status?` and always sorts FEFO (`ExpiresAt, CreatedAt`). | `sortBy` query param is ignored by backend (currently unused by UI). |
| **M-12** | `PATCH /api/v1/inventory/items/{id}` `422` payload mismatch | `src/ediens-web/src/types/api.ts:48-57` (`InsufficientInventoryExtensions`) only models `{ missingIngredients: [...] }`. | `src/Ediens.Api/Features/Inventory/InventoryEndpoints.cs:314-325` returns `422` with `{ currentQuantity, requestedDeduction, unit }` (no `missingIngredients`). | A `422` on inventory deduction hits `App.tsx:225` toast (`errorBus`), and if any modal tries to read `missingIngredients`, it is `undefined`. |
| **M-13** | `DELETE /api/v1/inventory/items/{id}` default `reason` | `src/ediens-web/src/features/inventory/InventoryItemCard.tsx:198` (`onDelete(item)`) passes no `reason`; `client.ts:312-316` omits `?reason=` when undefined. | `src/Ediens.Api/Features/Inventory/InventoryEndpoints.cs:381-400` defaults empty/null `reason` to `"SPOILED"` and writes an `InventoryItemSpoiled` `OutboxMessage`. | Clicking the normal Trash delete button silently records the batch as **SPOILED** in the Outbox! |

---

### 1.4 Recipes & Planned Recipes Contracts

| # | Area | Frontend (`ediens-web`) | Backend (`Ediens.Api`) | Impact |
|---|---|---|---|---|
| **M-14** | `Recipe` DTO shape (`GET /recipes` vs `/recipes/recommendations`) | `src/ediens-web/src/types/api.ts:178-191` (`Recipe`) requires `totalCalories, totalProtein, totalFat, totalCarbs`, omits `calories, protein, fat, carbs, canCookImmediately, expiringIngredientsCount, matchScore`. | `RecipeModels.cs:98-112` (`RecipeSummaryDto` from `GET /recipes`, `GET /recipes/{id}`, `POST`, `PUT`) returns `calories, protein, fat, carbs` (**no `totalCalories/totalProtein/totalFat/totalCarbs`**). `RecipeRecommendationItem` (`RecipeModels.cs:15-48`) returns both `calories..carbs` and `[JsonPropertyName("total*")]` aliases. | Reading `recipe.totalCalories` on objects from `GET /recipes` or `POST/PUT /recipes` yields `undefined` unless wrapped in defensive `rAny.calories` fallbacks (as in `RecipeCard.tsx:73`, `HomePage.tsx:114`, `RecipeDetailPage.tsx:289`). |
| **M-15** | `PlannedRecipeItem` & `PlannedRecipeIngredientStatus` mismatch | `src/ediens-web/src/api/recipesAndPlanning.ts:41-69` expects `title?`, `totalCalories?`, `totalProtein?`, `totalFat?`, `totalCarbs?`, `canCookImmediately?`, `missingIngredientsCount?`, `recipe?: RecipeWithMeta`, and ingredient `{ requiredQuantity, availableQuantity, shortfall, isAvailable }`. | `src/Ediens.Api/Features/Recipes/RecipeModels.cs:127-143` (`PlannedRecipeDto`) returns `{ id, householdId, recipeId, recipeTitle, prepTimeMinutes, calories, protein, fat, carbs, servings, plannedDate, notes, ingredients: RecipeIngredientDto[], createdAt, updatedAt }` where `RecipeIngredientDto` has `quantity` (**not `requiredQuantity`**) and **no `shortfall`**. | `item.recipe`, `item.missingIngredientsCount`, `item.canCookImmediately`, `item.totalCalories`, `ing.requiredQuantity`, and `ing.shortfall` are all `undefined` at runtime (`HomePage.tsx:446-454`). |
| **M-16** | `POST /api/v1/recipes/{id}/cook` response & `422` shape | `src/ediens-web/src/api/client.ts:156-177` (`CookRecipeResponsePayload`) expects `success: boolean`, `message?`, `consumedIngredients?`. `types/api.ts:48-57` omits `recipeId`, `requestedServings`, `shortfall`. | `RecipeModels.cs:70-77` (`CookRecipeResponse`) returns `{ recipeId, mealLogId, servingsCooked, deductedBatches, loggedMacros, mealType }`. `ProblemDetailsModels.cs:63-94` returns `recipeId`, `requestedServings`, and `shortfall` on each `missingIngredients` item. | `client.ts:448` has to polyfill `success: res.data.success ?? true`. FE `handleAddMissingToShopping` recomputes shortfall via `Math.max(1, required - available)` instead of using `m.shortfall`. |
| **M-17** | `CreateOrUpdateRecipePayload` vs `RecipeEndpoints` macro & piece calculation | `RecipeFormModal.tsx:258` labels product creation `"значення на 100 г / 1 шт"`; `RecipeFormModal.tsx:418` previews `pcs` as `qty * caloriesPer100g`. | `RecipeEndpoints.cs:1100-1102` and `MealLogItem` in `TryCookRecipeAsync` (`RecipeEndpoints.cs:978-980`) multiply `pcs` by `qty` (ignoring `MealEndpoints.GetPieceWeightRatio`), whereas `MealEndpoints.cs:153-155` multiplies `pcs` by `qty * GetPieceWeightRatio(name)`. | Logging a meal via `1-Click Cook` vs logging the same food via `MealLogForm` calculates different macros for `"pcs"` items (e.g., 2 eggs = `2 * 155 = 310 kcal` in recipes vs `2 * 0.55 * 155 = 170.5 kcal` in `MealLogForm`). |
| **M-18** | Recommendation scoring formula mismatch | `RecipeRecommendationView.tsx:238` states `Score = w1 * ExpiringStockMatch + w2 * MacroBudgetFit - w3 * MissingIngredientsCount` (`types/api.ts:189` has `macroBudgetFitScore`). | `RecipeEndpoints.cs:114-115` computes `55 + (expiringCount * 20) - (missingCount * 25)` — `MacroBudgetFit` is not computed or returned. | UI formula description overstates backend behavior. |

---

### 1.5 Shopping List Contracts

| # | Area | Frontend (`ediens-web`) | Backend (`Ediens.Api`) | Impact |
|---|---|---|---|---|
| **M-19** | `ShoppingListItem` missing `householdId` & `addedByUserId` | `src/ediens-web/src/types/api.ts:193-202` declares `householdId: string` and `addedByUserId?: string`. `ShoppingItemRow.tsx:51` checks `item.addedByUserId === 'user-anna-02' ? 'Анна' : 'Олег'`. | `src/Ediens.Api/Features/ShoppingList/ShoppingListModels.cs:26-33` (`ShoppingListItemResponse`) returns ONLY `{ id, productName, quantity, unit, isPurchased, updatedAt }`. Also backend user IDs are GUIDs (`0192e2b0-...-000000000002`), not `'user-anna-02'`. | `item.householdId` and `item.addedByUserId` are always `undefined`; every shopping item displays `'Олег'` even when added by Anna! |
| **M-20** | Smart Shopping List DTO field names | `src/ediens-web/src/api/recipesAndPlanning.ts:77-93` (`SmartShoppingItem`, `SmartShoppingListResponse`) expects `{ productName, unit, plannedQuantity, inFridgeQuantity, manualQuantity, totalToBuyQuantity, recipeNames?, recipes?, isPurchased? }` and `{ householdId?, items, totalItemsCount? }`. | `src/Ediens.Api/Features/ShoppingList/ShoppingListModels.cs:69-87` (`SmartShoppingItemDto`, `SmartShoppingListResponse`) returns `{ productId, productName, unit, plannedRequiredQuantity, inStockQuantity, missingFromPlannedQuantity, manualQuantity, totalToBuyQuantity, source, recipeTitles }` and `{ householdId, plannedRecipesCount, items, manualItems }`. | 5 mismatched field names (`plannedQuantity` vs `plannedRequiredQuantity`, `inFridgeQuantity` vs `inStockQuantity`, `recipeNames`/`recipes` vs `recipeTitles`, missing `missingFromPlannedQuantity`/`source`/`productId`, `totalItemsCount` vs `plannedRecipesCount`/`manualItems`). |
| **M-21** | `syncFromPlanned` response shape | `src/ediens-web/src/api/recipesAndPlanning.ts:95-100` (`SyncFromPlannedResponse`) expects `{ addedCount?, updatedCount?, items?, message? }`. | `src/Ediens.Api/Features/ShoppingList/ShoppingListEndpoints.cs:658-662` returns `ShoppingListSyncResponse` `{ householdId, serverTimestamp, items }`. | `addedCount`, `updatedCount`, `message` are never returned. |
| **M-22** | `TransferReviewModal` `expiresAt` timezone boundary | `src/ediens-web/src/features/shopping/TransferReviewModal.tsx:275` converts date-only string `YYYY-MM-DD` via `new Date(c.expiresAt).toISOString()` (`T00:00:00.000Z`), while `EditInventoryModal.tsx:80` uses `${expiresAt}T23:59:59.000Z`. | `ShoppingListEndpoints.cs:431` stores `itemOverride.ExpiresAt.Value.ToUniversalTime()`. `InventoryEndpoints.cs:418-420` compares `(expiresAt - now).TotalHours <= 24` for `CRITICAL` and `< now` for `EXPIRED`. | A date selected as tomorrow (`YYYY-MM-DD`) becomes UTC midnight, which can immediately classify as `CRITICAL` (<24h) or `EXPIRED` depending on time of day. |

---

### 1.6 RFC 9457 ProblemDetails, Headers, Idempotency & Rate Limiting

| # | Area | Frontend (`ediens-web`) | Backend (`Ediens.Api`) | Impact |
|---|---|---|---|---|
| **M-23** | Validation `errors` placement in ProblemDetails | `src/ediens-web/src/api/errorHandler.ts:218` reads `data.errors` at JSON root (`errors: data.errors as Record<string, string[]> \| undefined`). | `src/Ediens.Api/Common/Errors/EdiensResults.cs:60-77` (`ValidationProblem`) puts `errors` and `invalidParams` inside `problem.Extensions["errors"]`, NOT at the root of `EdiensProblemDetails`. | `apiError.problem.errors` is ALWAYS `undefined`; field-level errors end up nested under `problem.extensions.errors` instead of `problem.errors`. |
| **M-24** | `409` error dispatching ignores non-OCC 409s | `src/ediens-web/src/api/errorHandler.ts:255-268` emits `'concurrent-modification'` for every `409` except `IDEMPOTENCY_CONFLICT`. | `ProductEndpoints.cs:171-177` returns `409` with `errorCode: "VALIDATION_FAILED"` on duplicate product creation. | Duplicate product `409` opens `App.tsx`'s inventory ETag `ConflictResolutionModal`! |
| **M-25** | `429` RateLimit `X-RateLimit-Limit` / `limit` mismatch | `RateLimitBanner.tsx:21` captures `initialSeconds` once on mount (`useState`), never resetting on subsequent `429` events. | `RateLimiterExtensions.cs:36-65` applies `30 req/min` on `BarcodePolicyName` (`ProductEndpoints.cs:127`), yet `OnRejected` hardcodes `"X-RateLimit-Limit": "60"` and `limit: 60`. `SlidingPolicyName` (`60 req/min`) is defined at `line 26` but never applied to any endpoint! | Rate limiting only protects `/products/barcode/{code}`, and its 429 metadata reports `limit: 60` instead of `30`. |
| **M-26** | CORS `WithExposedHeaders` & `IdempotencyMiddleware` gaps | `client.ts:128-131` reads `etag`; `errorHandler.ts:91-92,160-162` reads `etag`, `retry-after`, `traceparent`, `x-trace-id`, `x-correlation-id`. | `Program.cs:63` exposes only `ETag`, `Retry-After`, `X-Correlation-Id`, `Location` (omits `X-Idempotency-Replayed`, `X-RateLimit-*`, `traceparent`). `IdempotencyMiddleware.cs:77,195-201` replays 4xx cached bodies with `application/json` instead of `application/problem+json` and ignores `X-User-Id` header. | Cross-origin callers (without Vite/Nginx proxy) cannot read rate-limit or idempotency replay headers; replayed errors lose `problem+json` content-type. |
| **M-27** | `Idempotency-Key` format & retry lifecycle | `client.ts:43,109-117` generates UUIDv4 (`generateUuid()`) on every `POST/PUT/PATCH/DELETE` if absent. `MealLogForm.tsx:199` resets `idempotencyKey` synchronously before `onLogMeal` finishes. | `SwaggerExtensions.cs:81` documents UUIDv7; `IdempotencyMiddleware.cs:55` accepts any string `<= 64` chars; `MealEndpoints.cs:217` requires `Guid.TryParse`. | If `POST /meals/log` fails transiently and the user retries, `MealLogForm` already generated a **new** `Idempotency-Key`, defeating idempotent retry protection. |

---

## 2. Broken / Partial Frontend Features & State Bugs

### 2.1 Household Switching & Mount Race Condition (`App.tsx`, `HouseholdSelector.tsx`, `AddInventoryModal.tsx`, `InventoryDashboard.tsx`)
1. **Initial Mount Race Condition (`App.tsx:76-91`):**
   - `activeHouseholdId` is read synchronously from `sessionStorage` in `useState` (`App.tsx:76-82`), while `setActiveHouseholdId(activeHouseholdId)` is deferred to a `useEffect` (`App.tsx:87-91`).
   - Because React runs child `useEffect` hooks *before* parent `useEffect` hooks, on page refresh with a saved non-default household ID in `sessionStorage`, `HomePage` (`HomePage.tsx:92`), `InventoryDashboard` (`InventoryDashboard.tsx:54`), `ShoppingListView` (`ShoppingListView.tsx:53`), and `HouseholdSelector` execute their initial API calls while `DEFAULT_HOUSEHOLD_ID` in `client.ts` is **still the hardcoded default** `'0192e2b0-8812-7001-9011-aa9988776655'`!
2. **Inline `onShowToast` Re-Fetch Cascade (`App.tsx:290-292, 380-423`):**
   - `App.tsx` creates new inline arrow functions `(title, description, variant) => addToast(...)` on every render and passes them as `onShowToast`.
   - `HouseholdSelector.tsx:50`, `HomePage.tsx:147`, `InventoryDashboard.tsx:64`, `MacroTrackerView.tsx:57`, and `ShoppingListView.tsx:63` all include `onShowToast` in their `useCallback` dependency arrays for `fetchHouseholds` / `loadDashboard` / `loadItems` / `loadData`.
   - Result: **Every toast shown or dismissed triggers a full re-fetch across the active page and `HouseholdSelector`**. If any fetch fails and calls `onShowToast`, it can trigger an infinite re-fetch loop!
3. **`AddInventoryModal.tsx:6, 214` & `InventoryDashboard.tsx:3, 54`:**
   - Import `DEFAULT_HOUSEHOLD_ID` directly instead of calling `getActiveHouseholdId()`.
4. **No `403 HOUSEHOLD_ACCESS_DENIED` Reaction (`App.tsx:189-247`):**
   - `errorHandler.ts:247` emits `'household-access-denied'`, and `ErrorListeners.onHouseholdAccessDenied` exists, but **nothing subscribes to it**. If a user receives `403`, no household-switch prompt or fallback occurs.

### 2.2 Global vs Local `409 ConflictResolutionModal` Bugs (`App.tsx`, `InventoryDashboard.tsx`, `ConflictResolutionModal.tsx`)
1. **Duplicate Stacked 409 Modals:**
   - When `InventoryDashboard` (`handleConsume` line 121, `handleSimulateConflict` line 182, or `EditInventoryModal` line 99) receives a `409`, `axiosInstance` response interceptor (`client.ts:141`) fires `errorBus.emit('concurrent-modification')` **AND** rejects with `EdiensApiError`.
   - Both `App.tsx:199` (`setGlobalConflict(...)`) AND `InventoryDashboard.tsx` (`setConflictItem(...)`) open their own `ConflictResolutionModal` simultaneously!
2. **`App.tsx` `globalConflict` Stub Handlers (`App.tsx:201-207, 449-464`):**
   - `App.tsx:202-206` hardcodes `itemName: 'Складський продукт'` (ignoring `ext?.productName`) and sets `attemptedQuantity: (ext?.currentQuantity as number) || 500` (wrong field, shows server quantity as attempted quantity).
   - `onAcceptServer` (`App.tsx:449-456`) and `onReapplyWithServerQuantity` (`App.tsx:457-464`) are **no-op stubs** that only display fake success toasts (`"Запит повторено з If-Match..."`) without making any API call or updating any state!
3. **Stale State in `ConflictResolutionModal.tsx:35-38`:**
   - `adjustedQuantity` uses `useState(() => Math.max(0, currentServerQuantity))` with no `useEffect` sync when props change, and `InventoryDashboard.tsx:518` does not remove the item from `items` when `adjustedQty === 0` returns `quantity: 0`.
4. **Hardcoded Fallback Name (`InventoryDashboard.tsx:494`):**
   - Falls back to `'користувачем Anna'` instead of `conflictItem.modifiedBy` / generic label.

### 2.3 Macros Tracker Bugs (`MacroTrackerView.tsx`, `EditTargetsModal.tsx`, `MealLogForm.tsx`, `MealHistoryList.tsx`)
1. **`MealLogForm` Meals Excluded from Today's Progress (see M-1):**
   - Omitting `loggedAt` stores meals at `0001-01-01T00:00:00Z`, so macro rings and remaining calories never update for manually logged meals.
2. **Stale `EditTargetsModal` Form State (`MacroTrackerView.tsx:358-363`, `EditTargetsModal.tsx:15-43`):**
   - `EditTargetsModal` stays mounted while closed; its `useState(String(targets.targetCalories))` runs only once on initial mount with `defaultTargets` (`2200 / 160 / 65 / 240`) and **never updates** when `loadData()` fetches actual user targets from `GET /api/v1/nutrition/targets`.
   - `EditTargetsModal.tsx:42` calls `onClose()` synchronously before `await ediensApi.nutrition.updateTargets(...)` resolves, hiding validation errors (`400`) inside the modal.
3. **Async Error Swallowing & Premature Reset in `MealLogForm.tsx:184-199`:**
   - `onLogMeal` is called without `await`; `productName` is cleared and `idempotencyKey` is regenerated immediately even if `POST /meals/log` fails.
4. **Misleading "Today" History (`MacroTrackerView.tsx:41`, `MealHistoryList.tsx:31`):**
   - Header states `"Історія прийомів їжі за сьогодні"`, but `ediensApi.meals.getMeals()` sends no `date` query parameter, returning meals from all dates.
5. **No Cross-Tab Event Subscription (`MacroTrackerView.tsx`):**
   - Does not listen to `'ediens:macros-updated'` or `'ediens:refresh-data'` (mitigated only when tab unmounts/remounts on tab switch).

### 2.4 Inventory Bugs (`InventoryDashboard.tsx`, `InventoryItemCard.tsx`, `AddInventoryModal.tsx`)
1. **Normal Delete Logs `SPOILED` Outbox Event (see M-13):**
   - `InventoryItemCard.tsx:198` (`onDelete(item)`) sends no `reason` query param, causing backend to treat every delete as `SPOILED`.
2. **Error Field Mis-mapping (`AddInventoryModal.tsx:234`):**
   - Catches all submit errors (including 403/422/quantity errors) and assigns them to `errorName` (under the Product Name input).
3. **Missing Cross-View Refresh Events (`InventoryDashboard.tsx`):**
   - `handleConsume`, `handleDelete`, `handleSpoil`, `handleAddItem`, and `EditInventoryModal.onSave` do NOT dispatch `'ediens:inventory-updated'` or `'ediens:refresh-data'` (unlike `HomePage` / `RecipeDetailPage`), and `InventoryDashboard` does not listen for `'ediens:inventory-updated'`.
4. **Hardcoded `min="1"` & Unit Step (`InventoryItemCard.tsx:27-31, 114`):**
   - Prevents fractional deductions (e.g. `0.5 kg`) and defaults step to `100` for any unit other than `pcs` or `ml`.

### 2.5 Recipes & Home Planning Bugs (`HomePage.tsx`, `RecipeDetailPage.tsx`, `RecipesPage.tsx`, `RecipeRecommendationView.tsx`)
1. **Orphaned `RecipesPage.tsx` & `RecipeRecommendationView.tsx`:**
   - `App.tsx:36-45` maps `#recipes` to `'home'` and never renders `RecipesPage`. `RecipeRecommendationView` and `RecipesPage` are unreachable dead code (though `RecipeRecommendationView` still duplicates `RecipeFormModal`, `MissingIngredientsModal`, and `cookRecipe` logic).
2. **`RecipeDetailPage.tsx` Ignores Planned Status When Cooking (`RecipeDetailPage.tsx:161-170`):**
   - Even when `isRecipePlanned` (`plannedItemId !== null`), clicking `"Спожити зараз (1-Click Cook)"` calls `POST /recipes/{id}/cook` instead of `POST /households/{id}/planned-recipes/{plannedId}/consume`, leaving the recipe in `planned_recipes` and keeping its ingredients reserved/on the shopping list!
   - Also hardcodes `mealType: 'Dinner'` (as does `HomePage.tsx:226`), with no `mealType` selector.
3. **Global Seeded Recipes Show Edit/Delete Buttons (`RecipeDetailPage.tsx:333-352`):**
   - `RecipeDetailPage` renders Edit and Delete buttons for global recipes (`householdId === null`), and backend `PUT/DELETE /api/v1/recipes/{id}` (`RecipeEndpoints.cs:417,483`) permits mutating/deleting global seeded recipes across all households.
4. **Missing Ingredients Shortfall Clamped to `>= 1` (`HomePage.tsx:301`, `RecipeDetailPage.tsx:214`, `RecipeRecommendationView.tsx:120`):**
   - Uses `Math.max(1, m.requiredQuantity - (m.availableQuantity || 0))` instead of exact `m.shortfall`, inflating fractional shortfalls (e.g. `0.5 kg` becomes `1 kg`).

### 2.6 Shopping List & Offline-First Bugs (`ShoppingListView.tsx`, `ShoppingItemRow.tsx`, `TransferReviewModal.tsx`, `App.tsx`)
1. **No Offline Queue / Persistence Despite "Offline-First" Claims (`App.tsx:146,349-364,430`, `ShoppingListView.tsx`):**
   - `App.tsx` displays an `ONLINE`/`OFFLINE` badge and `"Offline-First"` footer, but **zero** offline storage (`localStorage`/`IndexedDB`) or mutation queue exists. When offline, every shopping list action fails immediately and reverts via `await loadItems()`.
2. **Sync Discards `serverTimestamp` (`client.ts:531,540-542`, `ShoppingListView.tsx`):**
   - Always sends `lastSyncTimestamp: new Date(0).toISOString()` instead of persisting the last `serverTimestamp`.
3. **Author Attribution Always Renders `'Олег'` (`ShoppingItemRow.tsx:51`):**
   - Compares `item.addedByUserId === 'user-anna-02'` when backend neither returns `addedByUserId` nor uses `'user-anna-02'`.
4. **Missing Event Dispatch After Transfer (`ShoppingListView.tsx:176-238`):**
   - `handleQuickTransfer` and `handleConfirmBatchTransfer` do not dispatch `'ediens:inventory-updated'` or `'ediens:refresh-data'`.
5. **Unused `POST .../shopping-list/items` and `GET .../shopping-list/smart`:**
   - `AddShoppingListItem` endpoint (`ShoppingListEndpoints.cs:204`) and `getSmartShoppingList` (`recipesAndPlanning.ts:274`) are never used by `ShoppingListView`; `ShoppingListView` also does not expose `kg`/`l` units in `<select>` even though seeded data uses `kg`.

### 2.7 Unhandled Error Event Channels & Banner Bugs (`errorHandler.ts`, `RateLimitBanner.tsx`, `App.tsx`)
1. **Unhandled `errorBus` Events:**
   - `errorHandler.ts:235-296` emits `'validation-error'` (400), `'unauthorized'` (401), `'household-access-denied'` (403), `'idempotency-conflict'` (409), and `'service-unavailable'` (503), none of which have subscribers in `App.tsx`.
2. **`RateLimitBanner.tsx:21,27-45`:**
   - `initialSeconds` never updates if `retryAfterSeconds` changes on a subsequent 429; `useEffect` depends on `[timeLeft, onTimerExpired]`, recreating `setInterval` every second.

---

## 3. Exact List of API Client & Type Fixes Required (Wave 3 Checklist)

### 3.1 `src/ediens-web/src/types/api.ts`
- [ ] Add `'kg' | 'l'` (or widen `InventoryItem.unit` / `ShoppingListItem.unit` / `MeasurementUnit` consistently with backend unit conversion in `ShoppingListEndpoints.cs:833-878`).
- [ ] Update `NutritionTargets`: add `updatedAt?: string`.
- [ ] Update `MacroProgress`: add `remainingCalories: number`, `remainingProtein: number`, `percentages: { calories: number; protein: number; fat: number; carbs: number }`.
- [ ] Update `MealLogItem`: add `id?: string`, `calories?: number`, `protein?: number`, `fat?: number`, `carbs?: number`.
- [ ] Add `CreateMealLogRequest` & `MealLogResponse` (with required `loggedAt: string`, `itemsCount`, `remainingBudgetToday`).
- [ ] Update `CreateProductRequest`: add `barcode?: string`.
- [ ] Add `ProductBarcodeDetailsResponse` (no `id`; includes `barcode, name, brand?, caloriesPer100g, proteinPer100g, fatPer100g, carbsPer100g, dataSource, isCached`).
- [ ] Update `Recipe` & `RecipeIngredient`: align `calories/protein/fat/carbs` (from `RecipeSummaryDto`) vs `totalCalories/...` (from `RecipeRecommendationItem`), add `householdId?: string | null`, `canCookImmediately?: boolean`, `expiringIngredientsCount?: number`, `matchScore?: number`, and `availableQuantity?: number` on `RecipeIngredient`.
- [ ] Update `InsufficientInventoryExtensions`: add `recipeId?: string`, `requestedServings?: number`, and `shortfall?: number` on `missingIngredients` items; add `InventoryInsufficientStockExtensions` (`{ currentQuantity, requestedDeduction, unit }`) for `PATCH /inventory/items/{id}` `422`.
- [ ] Update `ConcurrentModificationExtensions`: align `lastModifiedBy?: string`, `lastModifiedAt?: string`, `productName?: string`, `clientExpectedETag?: string`.
- [ ] Update `ShoppingListItem`: make `householdId?: string` and `addedByUserId?: string` optional (or add `addedByUserId` to backend `ShoppingListItemResponse` in Wave 2).

### 3.2 `src/ediens-web/src/api/client.ts` & `errorHandler.ts` & `recipesAndPlanning.ts`
- [ ] **`client.ts` (`meals.logMeal`, lines 347-374):** Inject `loggedAt: meal.loggedAt || new Date().toISOString()` in the `POST /meals/log` payload; update return type to `MealLogResponse`.
- [ ] **`client.ts` (`products.getByBarcode`, lines 475-487):** Remove nonexistent `id: string` from return type (use `ProductBarcodeDetailsResponse`); resolve `productId` via `products.search(res.name)` if needed or add `id` on backend in Wave 2.
- [ ] **`client.ts` (`products.search`, line 461):** Send `{ query: clean, limit }` (drop redundant `q`).
- [ ] **`client.ts` (`recipes.cookRecipe`, lines 156-177, 445-449):** Remove fake `success`/`message`/`consumedIngredients` fields or document them as optional client-normalized fields.
- [ ] **`client.ts` (`inventory.deleteItem`, lines 312-316):** Pass explicit default `reason` (e.g. `'MANUAL'` or `'CONSUMED'`) when not spoiling, so normal deletes don't default to `'SPOILED'` on the backend.
- [ ] **`client.ts` (`nutrition.getTargets`, lines 323-328):** Remove unused `userId` query param or keep signature clean.
- [ ] **`client.ts` (`shoppingList.sync`, lines 508-547):** Preserve and return `serverTimestamp` alongside `items` (or track last `serverTimestamp` in a helper/store).
- [ ] **`errorHandler.ts` (`parseProblemDetails`, line 218):** Extract `errors` from `data.errors ?? extensions.errors` and preserve `extensions.invalidParams`.
- [ ] **`errorHandler.ts` (`handleApiError`, lines 255-268):** Only emit `'concurrent-modification'` when `problem.errorCode === 'CONCURRENT_MODIFICATION'` (not for `POST /products` duplicate `409` with `VALIDATION_FAILED`).
- [ ] **`recipesAndPlanning.ts` (`PlannedRecipeItem`, `PlannedRecipeIngredientStatus`, lines 41-69):** Align with backend `PlannedRecipeDto` (`recipeTitle, calories, protein, fat, carbs, ingredients: [{ productId, productName, quantity, unit, isAvailable, availableQuantity }]`).
- [ ] **`recipesAndPlanning.ts` (`SmartShoppingItem`, `SmartShoppingListResponse`, `SyncFromPlannedResponse`, lines 77-100):** Align field names to backend `SmartShoppingItemDto` (`plannedRequiredQuantity`, `inStockQuantity`, `missingFromPlannedQuantity`, `recipeTitles`, `source`, `productId`), `SmartShoppingListResponse` (`plannedRecipesCount`, `manualItems`), and `ShoppingListSyncResponse` (`householdId, serverTimestamp, items`).

### 3.3 `src/ediens-web/src/App.tsx` & `components/ui/**`
- [ ] **`App.tsx:76-91`:** Sync `setActiveHouseholdId(activeHouseholdId)` synchronously during initialization (before child effects fire), not inside `useEffect`.
- [ ] **`App.tsx:148-151, 290, 380-423`:** Wrap `addToast` (and `onShowToast` callbacks) in `useCallback` so child `useEffect`/`useCallback` hooks don't cascade-refetch on every toast!
- [ ] **`App.tsx:199-214, 440-466`:** Remove or scope `globalConflict` so it does not stack a second broken stub modal on top of `InventoryDashboard`'s real 409 modal; wire `ErrorListeners.onHouseholdAccessDenied` (403) and `onServiceUnavailable` (503).
- [ ] **`ConflictResolutionModal.tsx:35-38`:** Add `useEffect` to sync `adjustedQuantity` when `currentServerQuantity` or `isOpen` changes.
- [ ] **`RateLimitBanner.tsx:20-45`:** Update `initialSeconds` when `retryAfterSeconds` changes and stabilize interval effect with a ref for `onTimerExpired`.

### 3.4 Feature Folders (`household`, `inventory`, `macros`, `home`, `recipes`, `shopping`)
- [ ] **`household` (`HouseholdSelector.tsx`, `HouseholdModal.tsx`):** Stabilize `fetchHouseholds` dependencies (`onShowToast`, `onSelectHousehold`) to stop redundant `GET /households` calls on every render.
- [ ] **`inventory` (`InventoryDashboard.tsx`, `AddInventoryModal.tsx`, `InventoryItemCard.tsx`):**
  - Replace `DEFAULT_HOUSEHOLD_ID` imports with `getActiveHouseholdId()`.
  - Pass explicit non-`SPOILED` `reason` on regular `onDelete(item)`.
  - Remove zero-quantity items from `items` state in `onReapplyWithServerQuantity` (`InventoryDashboard.tsx:518`).
  - Handle `422 INSUFFICIENT_INVENTORY` cleanly when deducting; support fractional step/min on `kg`/`l` items; dispatch `'ediens:inventory-updated'` after mutations; separate barcode/form errors from `errorName` in `AddInventoryModal`.
- [ ] **`macros` (`MacroTrackerView.tsx`, `EditTargetsModal.tsx`, `MealLogForm.tsx`):**
  - Ensure `loggedAt: new Date().toISOString()` is sent on meal log.
  - Sync `EditTargetsModal` local state via `useEffect` when `targets` or `isOpen` changes, enforce backend bounds (`calories 500..10000`, `protein 20..500`, `fat 10..300`, `carbs 20..1000`), and `await onSave(...)` before closing modal.
  - Pass today's `date` (`YYYY-MM-DD`) to `ediensApi.meals.getMeals({ date })` (or add a date selector) so `"за сьогодні"` matches the displayed list.
  - Make `MealLogForm.handleSubmit` `await onLogMeal(...)`, show submitting state, and only clear form + rotate `idempotencyKey` on success.
- [ ] **`home` & `recipes` (`HomePage.tsx`, `RecipeDetailPage.tsx`, `RecipeFormModal.tsx`, `RecipeRecommendationView.tsx`, `RecipesPage.tsx`):**
  - In `RecipeDetailPage.tsx`, if `plannedItemId` exists, call `consumePlannedRecipe` (or offer choice) and add a `mealType` selector in both `RecipeDetailPage` and `HomePage` consume modal.
  - Use exact `m.shortfall` when adding missing ingredients to shopping list instead of `Math.max(1, ...)`.
  - Hide or guard Edit/Delete for global recipes (`householdId === null`) unless backend restricts/clones them.
  - Decide whether to wire `RecipesPage` / `RecipeRecommendationView` into navigation or deprecate/remove the orphaned view.
- [ ] **`shopping` (`ShoppingListView.tsx`, `ShoppingItemRow.tsx`, `TransferReviewModal.tsx`):**
  - Fix `ShoppingItemRow.tsx:51` hardcoded `'user-anna-02'` check (and align with backend if `addedByUserId` / author name is added).
  - Track `serverTimestamp` for `/sync`; dispatch `'ediens:inventory-updated'` after `transferToInventory`.
  - Normalize `TransferReviewModal.tsx:275` `expiresAt` to end-of-day UTC (`T23:59:59.000Z`) matching `EditInventoryModal`, and support `kg`/`l` units in `<select>` (or normalize units).
  - Implement actual offline mutation queue / local cache if Offline-First mode is required, or remove misleading offline promises.
