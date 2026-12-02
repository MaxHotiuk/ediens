# Wave 6 QA Report — Backend, Auth & Security Regression Verification (QA 6A)

- **Date (UTC):** 2026-12-02
- **Scope:** Full backend test suite, repository verification gate, line-by-line audit of `scripts/smoke-test.sh` against all API endpoints, and PostgreSQL / Auth / Security runtime risk analysis across `20261202000000_AddPlannedRecipesAndAuth.cs`, `EntityConfigurations.cs`, `Program.cs`, and `IdempotencyMiddleware.cs`.
- **Overall Verdict:** **PASS WITH FINDINGS** — Build, static gates, and all 64 automated tests pass cleanly against EF Core InMemory, and core RBAC / IDOR / RFC 9457 / RTR protections are solid in code. However, **2 P1** and **6 P2** runtime, security, PostgreSQL-specific, and smoke-test defects were identified and must be tracked before live PostgreSQL production rollout.

---

## 1. Automated Verification Executed

| Check | Command | Result | Notes |
| --- | --- | --- | --- |
| Backend Test Suite | `dotnet test src/Ediens.Tests/Ediens.Tests.csproj --verbosity normal` | **PASS (64/64 passed, 0 failed, 0 skipped, 0 warnings)** | Executes in `Testing` environment against EF Core **InMemory** (`UseInMemoryDatabase`) and `DistributedMemoryCache` (`src/Ediens.Tests/EdiensTestApplication.cs:49-69`). |
| Repo Verification Gate | `./scripts/verify.sh` | **PASS (exit 0, 7/7 checks)** | Validated 21 task JSONs, required docs/configs, static anti-mock & zero-browser-storage gate, `.NET` build + 64 tests, React 19 `tsc -b && vite build`, `docker compose config --quiet` (both stacks), Prometheus rules & Grafana dashboard JSON. Did **not** invoke `--smoke`. |
| Live Smoke Suite | `scripts/smoke-test.sh` | **Static line-by-line audit only** | Not executed live (`verify.sh` omits `--smoke`; `smoke-test.sh` skips with exit 0 if no live API is listening unless `--boot` is passed). |

---

## 2. Prioritized Findings (P0 / P1 / P2)

### Summary Counts
- **P0 (Critical):** 0
- **P1 (High — Security / PostgreSQL Runtime Failure):** 2
- **P2 (Medium — Edge-Case PostgreSQL Overflow / Auth Hardening / Smoke & Test Gaps):** 6

---

### P1 Findings

#### [P1-01] `UseRateLimiter()` Runs Before `UseAuthentication()` and Reads Unverified `X-Forwarded-For` (Rate-Limit Bypass & Broken Per-User Partitioning)
- **Files & Lines:**
  - `src/Ediens.Api/Program.cs:190-195, 241-258`
  - `src/Ediens.Api/Middleware/RateLimiterExtensions.cs:40-65, 146-175`
  - `infra/nginx/nginx.conf:80`
- **Evidence:**
  1. In `Program.cs`, `app.UseRateLimiter()` is registered at **line 244**, while `app.UseAuthentication()` is at **line 257**. Consequently, when `RateLimiterExtensions.GetUserOrIpPartitionKey` (`RateLimiterExtensions.cs:146-159`) checks `context.User.Identity?.IsAuthenticated == true`, it is **always `false`**. Every `barcode` (30/min) and `sliding` (120/min) rate-limit bucket therefore falls back to `ip:{GetClientIp(context)}` instead of `user:{userId}`.
  2. `GetClientIp` (`RateLimiterExtensions.cs:161-175`) manually parses the **leftmost** entry of the raw `X-Forwarded-For` header instead of `context.Connection.RemoteIpAddress`. Meanwhile, `Program.cs:193-194` clears `KnownNetworks` and `KnownProxies`, and `nginx.conf:80` uses `$proxy_add_x_forwarded_for` (which appends `$remote_addr` to the *end* of any client-supplied `X-Forwarded-For`).
- **Impact:**
  - Any unauthenticated or authenticated client can spoof `X-Forwarded-For: <random-ip>` on every request to **completely bypass** `auth-login` (5/min), `auth-sensitive` (15/min), `barcode` (30/min), and `sliding` (120/min) rate limits.
  - Legitimate users behind a shared NAT/corporate IP collide on a single IP bucket rather than per-user quotas.
- **Note:** `AuthSecurityTests.cs` (`75, 128, 166, 187`) intentionally sends `X-Forwarded-For` to isolate test runs, so fixing this requires aligning test headers or `ForwardedHeadersOptions` + moving `UseRateLimiter()` after `UseAuthentication()` (or parsing JWT / using `RemoteIpAddress` cleanly).

#### [P1-02] Global Unique Index `uq_meal_logs_idempotency` Causes PostgreSQL HTTP 500 Across Different Users
- **Files & Lines:**
  - `src/Ediens.Api/Data/Configurations/EntityConfigurations.cs:202-205`
  - `src/Ediens.Api/Data/Migrations/20261031100009_InitialCreate.cs:388-392`
  - `src/Ediens.Api/Features/Meals/MealEndpoints.cs:224-247`
  - `src/Ediens.Api/Middleware/IdempotencyMiddleware.cs:91-92`
  - `src/Ediens.Tests/RbacAndIdorSecurityTests.cs:140-182`
- **Evidence:**
  - `MealLogConfiguration` defines `uq_meal_logs_idempotency` as unique on `"IdempotencyKey"` alone (`WHERE "IdempotencyKey" IS NOT NULL`), rather than composite `("UserId", "IdempotencyKey")`.
  - `IdempotencyMiddleware` isolates keys per `{userId:D}:{method}:{requestPath}:{idempotencyKey}` and allows User B to execute `POST /api/v1/meals/log` with the same UUID `Idempotency-Key` that User A already used (`RbacAndIdorSecurityTests.IdempotencyKey_ScopedPerUser_AndDifferentPayloadReturns422` explicitly asserts this works).
  - `MealEndpoints.cs:225-241` parses that `Idempotency-Key` header into `mealLog.IdempotencyKey` and saves to `meal_logs`.
- **Impact:**
  - The test passes against EF Core InMemory because InMemory ignores unique indexes. On **PostgreSQL**, User B's request fails with `23505: duplicate key value violates unique constraint "uq_meal_logs_idempotency"` and returns **HTTP 500 Internal Server Error**.

---

### P2 Findings

#### [P2-01] PostgreSQL `numeric(p,s)` Overflow & `varchar` Length Truncation Risks (HTTP 500 on Validated/Unvalidated Inputs)
- **Files & Lines:**
  - `src/Ediens.Api/Features/ShoppingList/ShoppingListEndpoints.cs:443-463` vs `EntityConfigurations.cs:136`
  - `src/Ediens.Api/Features/Meals/MealEndpoints.cs:113-132, 368-397` vs `EntityConfigurations.cs:113-116, 195-198, 225-228`
  - `src/Ediens.Api/Features/Recipes/RecipeEndpoints.cs:695, 721, 799, 1301-1347, 1393` vs `EntityConfigurations.cs:105, 378`
- **Evidence:**
  1. `ShoppingListEndpoints.cs` allows `rawQuantity <= 100000m` (`MaxQuantity`), then `UnitHelper.TryNormalizeToBaseUnit` multiplies `kg`->`g` or `l`->`ml` by `1000`, producing up to `100,000,000`. PostgreSQL `inventory_items.Quantity` is `numeric(10, 2)` (max `99,999,999.99`), causing `22003: numeric field overflow` (HTTP 500).
  2. `MealEndpoints.cs` has no upper bounds on `Quantity`, `Calories`, `Protein`, `Fat`, `Carbs`. Logging e.g. `quantity: 1` (g) with `calories: 1500` computes `CaloriesPer100g = 150000` when auto-creating a `Product`, overflowing `numeric(7, 2)` (`99,999.99`) or `numeric(6, 2)` (`9,999.99`) -> HTTP 500.
  3. `RecipeEndpoints.cs` (`ValidateRecipeRequest`) does not check `ProductName.Length <= 255` (`products.Name` is `varchar(255)`), and `AddPlannedRecipe` / `UpdatePlannedRecipe` do not check `Notes.Length <= 500` (`planned_recipes.Notes` is `varchar(500)`) -> PostgreSQL `22001: value too long` (HTTP 500).

#### [P2-02] `IdempotencyMiddleware` Expired-Record PK Collision & Non-Atomic Distributed Lock
- **Files & Lines:** `src/Ediens.Api/Middleware/IdempotencyMiddleware.cs:177-217, 267-341`, `EntityConfigurations.cs:348-368`
- **Evidence:**
  - `FindExistingEntryAsync` filters `r.ExpiresAt > DateTime.UtcNow`. Once a record expires (>24h), reusing the same `(UserId, Method, Path, Idempotency-Key)` causes `FindExistingEntryAsync` to return `null`, executes the handler, and calls `dbContext.IdempotencyRecords.Add(record)` (`line 334`) with the identical PK `dbKey`. PostgreSQL raises `23505` on `PK_idempotency_records`, which is caught and swallowed at `line 338`. No cleanup/upsert ever replaces the stale row in PostgreSQL.
  - `TryAcquireInFlightLockAsync` (`lines 195-209`) uses non-atomic `GetStringAsync` + `SetStringAsync` on `IDistributedCache`, which is only safe on single-instance deployments (local `InFlightRequests` catches same-process races).

#### [P2-03] `RefreshTokenService.RotateAsync` Concurrency Race & `AuthEndpoints` Reverse-Proxy Cookie / Lockout Oracle
- **Files & Lines:**
  - `src/Ediens.Api/Features/Auth/RefreshTokenService.cs:97-143`
  - `src/Ediens.Api/Features/Auth/AuthEndpoints.cs:189-199, 411-432`
  - `infra/nginx/nginx.conf:81`
- **Evidence:**
  - `RotateAsync` performs read-check-save without row-level locking or an atomic `WHERE "RevokedAt" IS NULL` conditional update. Two simultaneous `/auth/refresh` requests can either both succeed before commit (forking two active tokens in the family) or trigger false-positive `REUSE_DETECTED` and revoke the user's session family if one commits milliseconds earlier.
  - `SetRefreshCookie` sets `Secure = context.Request.IsHttps`. In `infra/nginx/nginx.conf:81`, nginx sets `proxy_set_header X-Forwarded-Proto $scheme;`. If an external TLS load balancer terminates HTTPS and proxies HTTP to `ediens-web` port 80, nginx overwrites `X-Forwarded-Proto` with `http`, stripping the `Secure` flag from `ediens_refresh_token`.
  - `AuthEndpoints.cs:189-199` checks `LockoutEndUtc > now` and returns `429 RATE_LIMIT_EXCEEDED` (`AccountLockout`) before verifying the password, exposing whether an email exists and is locked out.

#### [P2-04] `scripts/smoke-test.sh` Contract & Hygiene Defects
- **Files & Lines:** `scripts/smoke-test.sh:489, 251, 326, 513-538`
- **Evidence:**
  1. **Line 489 (Over-escaped `If-Match` header):** `-H "If-Match: \"W/\\\"99999999\\\"\""` sends literal `"W/\"99999999\""` to the API. `ETagHelper.Parse` (`ETagHelper.cs:10-25`) strips the outer quotes, fails `uint.TryParse("W/\\\"99999999\\\"", ...)`, and returns `null`. The 409 response is therefore triggered by an unparseable header rather than a genuine stale-version mismatch (`99999999 != item.Version`).
  2. **Line 251 (`IK_MEAL` malformed UUID):** `"0192e2b9-$(head -c 6 /dev/urandom | xxd -p)-7000-8000-000000000001"` generates 44 chars (12 hex chars in the 2nd segment instead of 4), so `Guid.TryParse` in `MealEndpoints.cs:226` returns `false` and `MealLog.IdempotencyKey` is saved as `null` (middleware still caches the string key).
  3. **Line 326 (Unused query parameter):** Passes `?householdId=$MAIN_HOUSEHOLD` to `GET /api/v1/nutrition/progress`, which only accepts `userId` and `date` (`NutritionEndpoints.cs:171-173`).
  4. **Lines 513-538 (Repeat-run flakiness risk once P1-01 is fixed):** Exhausts `OLEG_TOKEN`'s 30-req/min barcode quota; if P1-01 is fixed so `barcode` partitions by `user:{userId}`, a second run within 60s will fail Route 9 (`line 291`) with 429.
  5. **Coverage Gaps:** `smoke-test.sh` does not test `/auth/register`, `/auth/refresh`, `/auth/logout`, `/auth/logout-all`, `POST/PUT/DELETE /recipes`, `/planned-recipes/*`, `POST /products`, `POST/PATCH/DELETE /households`, `PATCH/DELETE .../members/{memberUserId}`, `POST .../shopping-list/items`, `GET .../shopping-list/smart`, or `POST .../shopping-list/sync-from-planned`.

#### [P2-05] `InventoryEndpoints` Retry-Strategy `ChangeTracker` Side Effects
- **Files & Lines:** `src/Ediens.Api/Features/Inventory/InventoryEndpoints.cs:117-161, 388-425, 476-520`
- **Evidence:** `NpgsqlRetryingExecutionStrategy` (`EnableRetryOnFailure` in `Program.cs:27`) re-invokes the `strategy.ExecuteAsync` lambda on transient PostgreSQL errors using the same `EdiensDbContext`. In `POST`, `db.InventoryItems.Add(item)` and `db.OutboxMessages.Add(new OutboxMessage ...)` execute inside the lambda without clearing `ChangeTracker` on retry, which would enqueue duplicate `OutboxMessage` rows on a retry.

#### [P2-06] Zero PostgreSQL / Redis Execution in Automated Test Suite
- **Files & Lines:** `src/Ediens.Tests/EdiensTestApplication.cs:49-69`, `scripts/verify.sh:224-231`
- **Evidence:** All 64 integration tests run on EF Core InMemory and `DistributedMemoryCache`. PostgreSQL-only behaviors (`xmin` row-version SQL, `CHECK` constraints, `jsonb`, `numeric(p,s)` bounds, partial unique indexes, `timestamptz` UTC validation, `MigrateAsync()` idempotency, and `ProductEndpoints` `.ToLower().Contains()` Cyrillic locale folding) are unverified against a live PostgreSQL instance in CI/local verification.

---

## 3. Line-by-Line Verification Matrix: `scripts/smoke-test.sh` vs API Endpoints

| Smoke Lines | Request | Target Endpoint & File | Expected vs Actual Contract | Status |
| --- | --- | --- | --- | --- |
| `132-136` | `GET /health`, `GET /api/v1/ping` | `Program.cs:270-316` | Anonymous 200 OK | Match |
| `140-143` | `GET /api/v1/households` (no auth) | `HouseholdEndpoints.cs:31`, `Program.cs:159-182` | 401 `UNAUTHORIZED_ACCESS`, `application/problem+json` | Match |
| `145-148` | `GET /api/v1/households` (`X-User-Id` spoof) | `UserContext.cs:12-28` | Ignores `X-User-Id`, returns 401 | Match |
| `150-169` | `POST /api/v1/auth/login` (Oleg & Stranger) | `AuthEndpoints.cs:161-235`, `DatabaseSeeder.cs:51,53` | 200 OK with `accessToken` + HttpOnly cookie | Match |
| `171-174` | `GET /api/v1/auth/me` | `AuthEndpoints.cs:339-365` | 200 OK (`AuthMeResponse`) | Match |
| `181-217` | `POST /api/v1/inventory/items` + `psql` check | `InventoryEndpoints.cs:35-170` | 201 Created, `ETag: W/"<xmin>"`, row in `inventory_items` | Match |
| `220-248` | `GET` list, `GET /{id}`, `PATCH /{id}` (`If-Match`), `DELETE /{id}` | `InventoryEndpoints.cs:173-525` | 200 / 200 / 200 / 204 | Match |
| `251-264` | `POST /api/v1/meals/log` (`Idempotency-Key`) | `MealEndpoints.cs:26-265`, `IdempotencyMiddleware.cs` | 201 Created (note: `IK_MEAL` is 44 chars, not a valid UUID -> `P2-04`) | Match w/ note |
| `267-282` | `PUT` & `GET /api/v1/nutrition/targets` | `NutritionEndpoints.cs:27-168` | 200 OK (Atwater deviation `4.17% <= 15%`) | Match |
| `285-288` | `GET /api/v1/recipes/recommendations` | `RecipeEndpoints.cs:26-174` | 200 OK | Match |
| `291-295` | `GET /api/v1/products/barcode/4820000112233` | `ProductEndpoints.cs:77-218`, `DatabaseSeeder.cs:159` | 200 OK (`LocalDatabase`) | Match |
| `298-321` | `POST .../shopping-list/sync` & `GET .../shopping-list` | `ShoppingListEndpoints.cs:24-202` | 200 OK / 200 OK | Match |
| `324-327` | `GET /api/v1/nutrition/progress?householdId=...` | `NutritionEndpoints.cs:171-252` | 200 OK (unused `householdId` query param ignored -> `P2-04`) | Match w/ note |
| `330-344` | `GET /api/v1/meals`, `GET /api/v1/households`, `GET /metrics` | `MealEndpoints.cs:267`, `HouseholdEndpoints.cs:31`, `Program.cs:318` | 200 OK | Match |
| `347-358` | `GET /api/v1/products/search?query=вівсяні&limit=5` | `ProductEndpoints.cs:39-75` | 200 OK (`> 0` items; depends on PostgreSQL UTF-8 `lower()` locale) | Match |
| `361-372` | `POST /api/v1/households/join` (`EDIENS-77`), `GET .../members` | `HouseholdEndpoints.cs:268-373` | 200 OK / 200 OK | Match |
| `375-427` | `POST .../shopping-list/sync` + `transfer-to-inventory` + `psql` | `ShoppingListEndpoints.cs:361-577` | 200 OK, `transferredCount >= 1`, `Pantry` row in `inventory_items` | Match |
| `433-446` | `POST /api/v1/inventory/items` (invalid payload) | `InventoryEndpoints.cs:43-47, 530-559` | 400 `VALIDATION_FAILED` | Match |
| `449-461` | Cross-household `GET /inventory/items` (Oleg & Stranger) | `InventoryEndpoints.cs:183-190` | 403 `HOUSEHOLD_ACCESS_DENIED` | Match |
| `464-468` | `GET /api/v1/inventory/items/0000...0000` | `InventoryEndpoints.cs:240-247` | 404 `ITEM_NOT_FOUND` | Match |
| `471-496` | `PATCH /api/v1/inventory/items/{id}` stale ETag | `InventoryEndpoints.cs:316-333`, `ETagHelper.cs` | 409 `CONCURRENT_MODIFICATION` (over-escaped header -> `P2-04`) | Match w/ note |
| `499-510` | `POST /api/v1/recipes/{id}/cook` (`servings: 20`) | `RecipeEndpoints.cs:177-257, 1122-1132` | 422 `INSUFFICIENT_INVENTORY` | Match |
| `513-538` | 35x `GET /api/v1/products/barcode/4820000112233` | `RateLimiterExtensions.cs:53-98` | 429 `RATE_LIMIT_EXCEEDED` + `Retry-After` (see `P1-01` & `P2-04`) | Match w/ note |

---

## 4. PostgreSQL Migration & Schema Audit Checklist

- **`20261202000000_AddPlannedRecipesAndAuth.cs` & `EdiensDbContextModelSnapshot.cs`:**
  - Snapshot and entity configurations (`EntityConfigurations.cs`) are in sync with migrations (`InitialCreate` -> `RemoveRecipeDescription` -> `AddPlannedRecipesAndAuth`).
  - `users.SecurityStamp` uses `defaultValueSql: "replace(gen_random_uuid()::text, '-', '')"` (valid in PostgreSQL 17, 32 hex chars `<= varchar(64)`).
  - All 4 `CHECK` constraints (`chk_household_members_role`, `chk_inventory_items_location`, `chk_inventory_items_quantity`, `chk_inventory_items_unit`) match canonical values normalized by `HouseholdEndpoints.cs`, `InventoryEndpoints.cs`, `ShoppingListEndpoints.cs`, and `UnitHelper.cs`.
- **`xmin` Optimistic Concurrency (`InventoryItem.Version`):**
  - Mapped cleanly via `.IsRowVersion()` to `xmin` (`type: "xid"`).
  - `InventoryEndpoints.cs` (`PATCH`) and `EdiensExceptionHandlerMiddleware.cs` (`HandleConcurrencyExceptionAsync`) properly read `OriginalValue` and `GetDatabaseValuesAsync().GetValue<uint>(nameof(InventoryItem.Version))`, and `RecipeEndpoints.cs` (`TryCookRecipeAsync`) runs FEFO deductions inside `ExecuteInTransactionAsync` where concurrent deductions trigger `DbUpdateConcurrencyException` -> 409.
- **JSONB & `timestamptz` Handling:**
  - `outbox_messages.Payload` and `idempotency_records.ResponseBody` both receive valid serialized JSON strings matching PostgreSQL `jsonb`.
  - All persisted `DateTime` values are normalized via `.ToUniversalTime()` or `DateTime.UtcNow` / `DateTime.SpecifyKind(..., DateTimeKind.Utc)`, avoiding Npgsql `Kind=Unspecified` write rejections on `timestamp with time zone`.
- **RBAC & Multi-Tenant Isolation:**
  - Verified across all endpoint groups (`EndpointExtensions.cs` applies `.RequireAuthorization()` to all non-auth API routes; `HouseholdAccessValidator` enforces `IsMemberAsync` for reads including `Guest`, `CanMutateAsync` blocking `Guest` on mutations, and `IsOwnerAsync` for household admin actions; `MealEndpoints` and `NutritionEndpoints` block cross-user `userId` queries with 403).
