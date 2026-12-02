# Wave 6 QA 6D — Repo Hygiene & Documentation Sync Audit

**Agent:** QA 6D — Repo Hygiene & Documentation Syncer (Read-Only Audit)  
**Date:** 2026-12-02  
**Branch / Context:** `feat/ediens-overhaul` (uncommitted Wave 2–5 changes present in working tree)  
**Status:** COMPLETE

---

## Executive Summary

A read-only cross-repository hygiene and documentation synchronization audit was conducted across `.agents/`, `docs/Ediens_OpenAPI.yaml`, `docs/`, `src/Ediens.Api/`, `src/ediens-web/`, `compose*.yaml`, `infra/`, `scripts/`, and `.github/`.

Key findings:
1. **OpenAPI 3.1 (`docs/Ediens_OpenAPI.yaml`):** All 51 implemented feature endpoints across Auth, Inventory, Meals, Nutrition, Recipes, Planned Recipes, Products, Households, and Shopping List are present with **0 broken `$ref`s** and **0 unused schemas**. However, there are **8 concrete contract/schema mismatches** (stale `localhost:5000` server URL, missing `calories`/`protein`/`fat`/`carbs` fields on `CreateMealLogRequest`, `MealLogItemInput`, and `CreateOrUpdateRecipeRequest`, phantom `search` query param on `GET /recipes`, wrong enum/default on `DELETE /inventory/items/{id}?reason=`, missing `400`/`403` responses on several endpoints, inline `object` schemas on `transfer-to-inventory`, and undocumented global `Idempotency-Key` / `422 COMPLETED_WITH_DIFFERENT_PAYLOAD` / `403 FORBIDDEN_ACTION`).
2. **`.agents/KNOWLEDGE.md` & `.agents/AUDIT_REPORT.md`:** Both documents are significantly stale relative to the current codebase. `KNOWLEDGE.md` still specifies `.NET 10` / `EF Core 10` / `HybridCache` (actual: `.NET 8.0` + `IDistributedCache`), "ElevenLabs Zinc/Slate" dark styling with outdated component names (actual: **Dark Botanical Obsidian** `#0A0D0B` / `#C8F560` / `#52D6A8` with `SegmentedNutritionArc`, `ScoreRingCard`, `MiniMacroRingTile`, etc.), only 10 API endpoints (actual: 51 feature endpoints + 3 system endpoints), and an outdated 13-table DB schema (missing `refresh_tokens` and `planned_recipes`). `AUDIT_REPORT.md` describes the pre-Phase 2 `mockStore.ts` baseline that has long been resolved.
3. **`.agents/tasks/*.json`:** All 39 task files parse as valid JSON and have `"status": "DONE"`, but `scripts/verify.sh` only validates `TASK-*`, `FIX-*`, and `QOL-*` (skipping `DOC-*` and `W2-*..W5-*`), `W2..W5` JSONs diverge from the `AGENTS.md` schema (`deliverables`, `assigned_to`, `updated_at`), and `W3-3D.json` still lists the now-deleted `RecipesPage.tsx`.
4. **Dead / Duplicate Files & Stale Configs:**
   - **Infra duplicates:** `infra/docker/Dockerfile.api`, `infra/docker/Dockerfile.web`, `infra/monitoring/prometheus.yml` (which also references a phantom `ediens-worker:8081` and `.NET 10`), `infra/monitoring/alerts.yml`, and `infra/monitoring/.gitkeep` are unreferenced/unmounted duplicates.
   - **CI & Docs drift:** `.github/workflows/ci-cd.yml` installs .NET `9.0.x`/`10.0.x` instead of `8.0.x`; `docs/LOCAL_DEVELOPMENT.md` lists stale ports (`:80`, `:8080` instead of `compose.yaml` defaults `:8088`, `:8089` and `launchSettings.json` `:5158`).
   - **Frontend dead code:** `src/ediens-web/src/components/ui/MacroRing.tsx` is completely unused; `CardDescription`, `CardFooter` (`Card.tsx`), `getSmartShoppingList` (`recipesAndPlanning.ts`), and `InventoryInsufficientStockExtensions` (`types/api.ts`) have no external callers.

---

## 1. `docs/Ediens_OpenAPI.yaml` vs `src/Ediens.Api/Features/**` Audit

### 1.1 Endpoint Coverage Summary
- **OpenAPI 3.1.0** (`docs/Ediens_OpenAPI.yaml`): **51 operations** across **38 paths**, **0 broken `$ref` pointers**, **0 unused schemas**.
- **Backend Feature Endpoints (`src/Ediens.Api/Features/**`):** **51 endpoints** across 8 feature slices (`Auth`: 6, `Households`: 10, `Inventory`: 5, `Meals`: 3, `Nutrition`: 3, `Products`: 3, `Recipes`: 7, `PlannedRecipes`: 6, `ShoppingList`: 8) — **100% route & HTTP verb coverage** in `Ediens_OpenAPI.yaml`.
- **System Endpoints (`src/Ediens.Api/Program.cs:264-342`):** `GET /health` and `GET /api/v1/ping` have `.WithOpenApi()` in `Program.cs` but are not included in `docs/Ediens_OpenAPI.yaml` (informational; `/metrics` and `/` are `.ExcludeFromDescription()`).

### 1.2 Contract, Schema & Error Mismatches

| # | Location in `docs/Ediens_OpenAPI.yaml` | Backend Reality (`src/Ediens.Api/`) | Severity | Required Update |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `servers[0].url` (`:22`): `http://localhost:5000/api/v1`; `description` (`:1194`): `.NET 10 HybridCache` | `launchSettings.json:16` uses `http://localhost:5158`; `compose.yaml:101,130` exposes API on `8089` (container `8080`) & Nginx on `8088`; `Ediens.Api.csproj:4` targets `net8.0` with `IDistributedCache`. | **Medium** | Update local server URL(s) to `:5158` / `:8089` / `:8088` and replace `.NET 10 HybridCache` text with `.NET 8 IDistributedCache (Redis/Memory)`. |
| 2 | `MealLogItemInput` & `CreateMealLogRequest` schemas | `MealModels.cs:5-24` and `MealEndpoints.cs:101-104` accept optional `calories`, `protein`, `fat`, `carbs` on both `MealLogItemInput` and `CreateMealLogRequest` for custom macro logging. | **High** | Add optional `calories`, `protein`, `fat`, `carbs` (`number`, nullable) to both `MealLogItemInput` and `CreateMealLogRequest`. |
| 3 | `CreateOrUpdateRecipeRequest` schema | `RecipeModels.cs:89-99` includes optional `calories`, `protein`, `fat`, `carbs` macro override fields. | **High** | Add optional `calories`, `protein`, `fat`, `carbs` (`number`, nullable) to `CreateOrUpdateRecipeRequest`. |
| 4 | `GET /recipes` parameter `search` | `RecipeEndpoints.cs:331-335` only binds `Guid? householdId`. There is **no `search` query parameter** or title filtering implemented in backend. | **Medium** | Remove `search` parameter from `GET /recipes` in OpenAPI (or implement server-side filtering if intended). |
| 5 | `DELETE /inventory/items/{id}` (`:420-437`): `reason` enum `[SPOILED, CONSUMED_UNTRACKED, ENTERED_IN_ERROR]`, `default: SPOILED`, no `400` response | `InventoryEndpoints.cs:21-27, 443-451` permits `SPOILED`, `CONSUMED_UNTRACKED`, `ENTERED_IN_ERROR`, **`MANUAL`**, defaults to **`MANUAL`**, and returns **`400 VALIDATION_FAILED`** on invalid reason. | **Medium** | Add `MANUAL` to enum, set `default: MANUAL`, and add `'400': $ref: '#/components/responses/400ValidationError'`. |
| 6 | `GET /meals` & `GET /nutrition/progress`: only `200` and `401` responses declared | `MealEndpoints.cs:275-296` and `NutritionEndpoints.cs:179-196` return `403` when `userId != currentUserId` and `400` when `date` is not valid `YYYY-MM-DD`. | **Medium** | Add `'400'` (`400ValidationError`) and `'403'` (`403HouseholdAccessDenied` or forbidden problem) to both endpoints. |
| 7 | `DELETE /households/{id}/members/{memberUserId}` missing `400`; `POST /households/{id}/shopping-list/items` lists `201` + `200` | `HouseholdEndpoints.cs:511` returns `400 VALIDATION_FAILED` when attempting to remove the last Owner. `ShoppingListEndpoints.cs:283` always returns `200 OK` (`Results.Ok`), never `201`. | **Low** | Add `'400'` to `DELETE /households/{id}/members/{memberUserId}`; keep `200` (remove `201` or align code) on `POST .../shopping-list/items`. |
| 8 | `POST /households/{id}/shopping-list/transfer-to-inventory` (`:1686-1750`): inline anonymous `object` schemas for request and `200` response | `ShoppingListModels.cs:44-70` defines named DTOs: `TransferShoppingListToInventoryRequest`, `TransferShoppingListItemRequest`, `TransferShoppingListResponse`, `TransferredInventoryItemSummary`. | **Low** | Extract inline objects into named `components/schemas` entries matching `ShoppingListModels.cs`. |
| 9 | Global `Idempotency-Key`, `422 COMPLETED_WITH_DIFFERENT_PAYLOAD`, `403 FORBIDDEN_ACTION` | `IdempotencyMiddleware.cs:52-59, 104-112` applies `Idempotency-Key` to **all** non-auth `POST`/`PUT`/`PATCH`/`DELETE` routes (matching `SwaggerExtensions.cs:77`) and returns `422 COMPLETED_WITH_DIFFERENT_PAYLOAD` (`EdiensResults.cs:164-181`) on payload hash mismatch. `ErrorCodes.cs:21` also defines `FORBIDDEN_ACTION`. | **Low** | Document `IdempotencyKeyHeader` on remaining mutating non-auth operations (or globally note it) and add `COMPLETED_WITH_DIFFERENT_PAYLOAD` & `FORBIDDEN_ACTION` to RFC 9457 error docs. |
| 10 | Schema name aliases: `ProductSearchItem` vs `ProductSearchItemDto`; `UpdateInventoryItemQuantityRequest` vs `UpdateInventoryItemRequest` | `ProductModels.cs:18` names the DTO `ProductSearchItemDto`; `InventoryEndpoints.cs:267` binds `UpdateInventoryItemRequest` (`InventoryModels.cs:16-30`). Wire JSON properties match. | **Info** | Optional rename for 1:1 C# parity (wire format is unaffected). |

---

## 2. `.agents/KNOWLEDGE.md` & `.agents/AUDIT_REPORT.md` Sync Findings

### 2.1 `.agents/KNOWLEDGE.md` Stale Sections
1. **Section 5.1 Backend Stack (`.agents/KNOWLEDGE.md:147-153`):**
   - Claims `.NET 10 (Target: net10.0)`, `C# 13`, `Entity Framework Core 10`, and `.NET 10 HybridCache`.
   - **Reality:** `src/Ediens.Api/Ediens.Api.csproj:4-20` targets **`net8.0`** with EF Core **`8.0.11`**, `Swashbuckle.AspNetCore 6.6.2`, `Konscious.Security.Cryptography.Argon2 1.3.1`, `Microsoft.AspNetCore.Authentication.JwtBearer 8.0.11`, and `Microsoft.Extensions.Caching.StackExchangeRedis 8.0.11` (`IDistributedCache` + in-memory fallback). Neither `HybridCache` nor `Polly` is installed.
2. **Section 5.2 Frontend Design System (`.agents/KNOWLEDGE.md:157-169`):**
   - Claims "ElevenLabs Design System" (`bg-zinc-950`, `bg-zinc-900`, `border-zinc-800`, `Geist Mono`) and lists non-existent component names `<MacroProgressRing>` and `<InventoryBatchRow>`.
   - **Reality:** Wave 4/5 implemented the **Dark Botanical Obsidian** design system (`src/ediens-web/src/index.css:5-65`, `src/ediens-web/tailwind.config.js:11-69`) using `#0A0D0B` (`--bg-canvas`), `#141916` (`--bg-card`), `#C8F560` (`--accent-lime`), `#52D6A8` (`--accent-mint`), `Plus Jakarta Sans`, and `JetBrains Mono`. Actual components are under `components/ui/`, `components/viz/` (`SegmentedNutritionArc`, `ScoreRingCard`, `MiniMacroRingTile`, `MacroDotSummary`, `FoodMediaCard`, `CompactItemRow`), `components/layout/` (`AppShell`, `QuickActionSheet`), and `features/home/`, `features/auth/`.
3. **Section 4.1 API Endpoint List (`.agents/KNOWLEDGE.md:102-112`):**
   - Lists only the original 10 endpoints from Phase 1. Missing all 6 `/api/v1/auth/*` endpoints, all 10 `/api/v1/households/*` endpoints (`Owner`/`Member`/`Guest` RBAC), 5 Recipe CRUD endpoints, 6 `planned-recipes` endpoints, `GET /meals`, `DELETE /meals/{id}`, `GET /nutrition/targets`, `GET /nutrition/progress`, `GET /products/search`, `POST /products`, and 7 additional ShoppingList endpoints.
4. **Section 4.3 Error Matrix & Section 1.2 Roles (`.agents/KNOWLEDGE.md:18, 133-141`):**
   - Glossary mentions only `Owner`, `Member` — backend now also enforces **`Guest`** read-only role (`HouseholdAccessValidator`, `HouseholdEndpoints`, `householdRoles.ts`).
   - Error matrix omits `EMAIL_ALREADY_EXISTS` (409), `INVALID_CREDENTIALS` (401), `TOKEN_REUSE_DETECTED` (401), `FORBIDDEN_ACTION` (403), `IDEMPOTENCY_CONFLICT` (409), `COMPLETED_WITH_DIFFERENT_PAYLOAD` (422), and `EXTERNAL_SERVICE_UNAVAILABLE` (503).
5. **Section 5.3 Database Schema (`.agents/KNOWLEDGE.md:171-185`):**
   - Missing tables added in migrations (`EntityConfigurations.cs:32, 374`): **`refresh_tokens`** and **`planned_recipes`**.
   - Missing columns on existing tables: `users` (`display_name`, `security_stamp`, `failed_login_attempts`, `lockout_end_utc`, `last_login_at`), `households` (`invite_code`), `recipes` (`household_id`, `description` removed), `shopping_list_items` (`planned_quantity`, `product_id`, `version`).
6. **Section 3 Concurrency Patterns & Observability (`.agents/KNOWLEDGE.md:64, 83-96`):**
   - Transactional Outbox consumer (`FOR UPDATE SKIP LOCKED` worker) is not implemented (`OutboxMessages` rows are persisted by `InventoryEndpoints`, no background worker reads them).
   - `Program.cs:318-338` exposes `/metrics` with static hardcoded values for `http_requests_total{status="200"} 1` and `inventory_concurrency_conflicts_total 0`.
   - Note: `docs/Ediens_SRS.md` and `docs/Ediens_SRS/*.md` also retain Phase 1 references to `.NET 10`, `ElevenLabs`, and `ediens-worker`.

### 2.2 `.agents/AUDIT_REPORT.md` Status
- Dated `2026-10-31` for Phase 2 (`FIX-01..FIX-06`). Every major issue it documents (`mockStore.ts`, Vite port `5000`, missing CORS, missing EF `Migrations/`, missing `GET /nutrition/progress`, `GET /meals`, `GET /households`, empty seed data) has been resolved in Phase 2, Phase 3 QoL, and Waves 2–5.
- **Recommendation:** Add a `[SUPERSEDED / ARCHIVED]` banner at the top of `.agents/AUDIT_REPORT.md` pointing to Wave 1–6 reports, or archive it so future agents do not mistake Phase 1 findings for current state.

---

## 3. `.agents/tasks/*.json` Hygiene Audit

All **39 task JSON files** in `.agents/tasks/` are valid JSON and have `"status": "DONE"`:
- `TASK-01..08` (8), `FIX-01..07` (7), `QOL-01..06` (6), `DOC-01..03` (3), `W2-2A..2D` (4), `W3-3A..3D` (4), `W4-4A..4C` (3), `W5-5A..5D` (4).

Issues found:
1. **Verification Script Gap (`scripts/verify.sh:22`):** Only checks `TASK-*.json`, `FIX-*.json`, and `QOL-*.json`. It ignores `DOC-*.json` and `W2-*.json`..`W5-*.json`.
2. **Task Schema Divergence (`W2..W5`):** `W2-*` through `W5-*` files use `{ id, wave, title, status, branch, dependencies, owned_files, read_only_files }` and omit `assigned_to`, `updated_at`, `deliverables`, and `allowed_paths` specified in `AGENTS.md` / `.agents/WORKFLOW.md`.
3. **Stale Deleted Path in `W3-3D.json:9`:** Lists `src/ediens-web/src/pages/RecipesPage.tsx` in `owned_files`. Both `src/ediens-web/src/pages/RecipesPage.tsx` and `src/ediens-web/src/features/recipes/RecipeRecommendationView.tsx` were deleted (`git status: D`) during Wave 5 consolidation into `HomePage.tsx` and `RecipeDetailPage.tsx`.

---

## 4. Orphaned / Dead / Duplicate Files, Unused Exports & Stale References

### 4.1 Docker, Monitoring & CI/CD (`compose*.yaml`, `infra/**`, `.github/**`, `docs/`)

| Artifact | Issue | Evidence / Impact | Recommended Action |
| :--- | :--- | :--- | :--- |
| `infra/docker/Dockerfile.api`<br>`infra/docker/Dockerfile.web` | **Dead / Duplicate Dockerfiles** | `compose.yaml:85,122`, `.github/workflows/ci-cd.yml`, and `scripts/verify.sh` exclusively use the root multi-stage `Dockerfile` (`target: api` / `target: web`). Nothing references `infra/docker/*`. | Delete `infra/docker/` or document if intentionally kept as standalone single-stage alternatives. |
| `infra/monitoring/prometheus.yml` | **Orphaned & Stale Config** | `compose.monitoring.yaml:39` mounts `infra/monitoring/prometheus/prometheus.yml` (verified in `scripts/verify.sh:54`). The top-level `infra/monitoring/prometheus.yml` (from `DOC-03`) is unmounted and contains phantom scrape targets (`ediens-worker:8081`, `.NET 10 Kestrel` comment) and broken relative `rule_files`. | Delete `infra/monitoring/prometheus.yml` (or sync & clarify if kept solely as reference). |
| `infra/monitoring/alerts.yml` | **Orphaned Duplicate Alert Rules** | Near-identical duplicate of `infra/monitoring/prometheus/alert_rules.yml` (which `compose.monitoring.yaml:40` and `scripts/verify.sh:55` actually mount and validate). | Delete `infra/monitoring/alerts.yml`. |
| `infra/monitoring/.gitkeep` | **Obsolete Placeholder** | `infra/monitoring/` is populated with active configs. | Delete `.gitkeep`. |
| `.github/workflows/ci-cd.yml:27-29` | **Stale .NET SDK Versions** | Installs `.NET 9.0.x` and `10.0.x` with `DOTNET_ROLL_FORWARD: Major`, whereas `Ediens.Api.csproj` and `Dockerfile` target **`net8.0`** (`8.0.x`). | Change `dotnet-version` to `8.0.x` to avoid roll-forward mismatches with production Docker builds. |
| `docs/LOCAL_DEVELOPMENT.md:83-85, 108` | **Stale Local Ports** | Lists `ediens-web` at `http://localhost:80`, `ediens-api` at `http://localhost:8080/swagger`, and `dotnet run` at `http://localhost:8080`. Actual `compose.yaml` defaults are `8088` (web) and `8089` (api), and `launchSettings.json` runs `dotnet run` on `http://localhost:5158`. | Update port table and bare-metal instructions in `docs/LOCAL_DEVELOPMENT.md`. |

### 4.2 Frontend (`src/ediens-web/src/**`)

All `.ts`/`.tsx` files are syntactically reachable from `main.tsx` or barrel exports, and there are **zero missing imports**. However, static export analysis identified the following dead/unused code:

| Symbol | File | Finding | Recommended Action |
| :--- | :--- | :--- | :--- |
| `MacroRing` (`MacroRingProps`, `MacroItemValue`) | `src/ediens-web/src/components/ui/MacroRing.tsx` (re-exported in `components/ui/index.ts:6`) | **Dead Component:** Zero imports or usages in any page or feature (superseded by `SegmentedNutritionArc` and `MiniMacroRingTile` in `components/viz/`). | Remove `MacroRing.tsx` and its export in `components/ui/index.ts`. |
| `CardDescription`, `CardFooter` | `src/ediens-web/src/components/ui/Card.tsx:54,72` | **Unused Exports:** Defined and re-exported via `components/ui/index.ts`, never imported in any page/feature. | Remove or mark internal if not needed by future views. |
| `getSmartShoppingList` (and `SmartShoppingItem`, `SmartShoppingListResponse`) | `src/ediens-web/src/api/recipesAndPlanning.ts:274` | **Dead API Function:** `getSmartShoppingList` is never called anywhere in `src/ediens-web/src/` (`ShoppingListView.tsx` uses `ediensApi.shoppingList.getItems` + `syncFromPlanned`). | Remove unused function (or wire it if `/shopping-list/smart` UI view is planned). |
| `InventoryInsufficientStockExtensions` | `src/ediens-web/src/types/api.ts:83` | **Unused Legacy Interface:** Never imported outside `types/api.ts`. | Remove unused alias. |
| `getAuthToken` (`client.ts:104`), `isRecipeCookable` (`useHomeDashboard.ts:50`) | `src/ediens-web/src/api/client.ts`, `src/ediens-web/src/features/home/useHomeDashboard.ts` | Used only within their defining files; `export` keyword is unnecessary. | Unexport or keep if intended for tests. |

*(Note: `src/ediens-web/src/pages/RecipesPage.tsx` and `src/ediens-web/src/features/recipes/RecipeRecommendationView.tsx` are marked deleted in `git status` and have **0 remaining imports** in `src/ediens-web/src/`.)*

### 4.3 Backend (`src/Ediens.Api/**`)

- **No orphaned feature files or dead routes:** All 8 slices (`Auth`, `Households`, `Inventory`, `Meals`, `Nutrition`, `Products`, `Recipes`, `ShoppingList`) are registered in `EndpointExtensions.cs:18-34`, and `DbInitializer.cs:16` delegates to `DatabaseSeeder.cs`.
- **Exception Classes (`EdiensExceptions.cs:18-137`):** Only `UnauthorizedException` is thrown directly (`UserContext.cs:16,27`); the remaining 8 `EdiensException` subclasses are handled by `EdiensExceptionHandlerMiddleware` as safety fallbacks while endpoints return `EdiensResults.*` directly (benign).
- **Stubbed Metrics Endpoint (`Program.cs:318-338`):** `/metrics` returns static placeholder values (`http_requests_total{status="200"} 1`, `inventory_concurrency_conflicts_total 0`) rather than live Prometheus counters.

---

## 5. Verification Executed (Read-Only)

- **Python JSON/YAML Validation:** Parsed all 39 `.agents/tasks/*.json`, `docs/Ediens_OpenAPI.yaml`, `compose.yaml`, and `compose.monitoring.yaml` cleanly with zero syntax errors.
- **OpenAPI Structural Audit:** Verified all `$ref` pointers (`0` broken) and schema usage (`0` unused schemas) in `docs/Ediens_OpenAPI.yaml`, and cross-checked all 51 operations & DTOs against `src/Ediens.Api/Features/**/*Endpoints.cs` and `*Models.cs`.
- **Frontend Static Import & Export Graph Scan:** Parsed all `.ts`/`.tsx` imports and exports across `src/ediens-web/src/**` (`0` missing imports; identified `MacroRing.tsx`, `CardDescription`, `CardFooter`, `getSmartShoppingList`, `InventoryInsufficientStockExtensions`).
- **Infra & Doc Cross-Reference Grep:** Verified references across `compose*.yaml`, `infra/**`, `scripts/*.sh`, `.github/workflows/ci-cd.yml`, `.agents/*.md`, and `docs/*.md`.
