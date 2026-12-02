# Wave 1 Audit & Architecture Blueprint: Authentication, Authorization & Multi-Tenant Security

**Inspector:** Inspector 1C — Authorization & Security Architect  
**Date:** 2026-12-02  
**Target Baseline:** `docs/Ediens_SRS/09-security-model.md`, `docs/Ediens_OpenAPI.yaml`  
**Status:** Read-Only Architectural Inspection & Blueprint  

---

## Executive Summary

The `ediens` platform currently has **zero real authentication** and **critical identity-spoofing & IDOR vulnerabilities**. Although `docs/Ediens_SRS/09-security-model.md`, `docs/Ediens_OpenAPI.yaml`, `compose.yaml`, and `SwaggerExtensions.cs` all declare JWT Bearer authentication, the backend (`src/Ediens.Api`) has no `JwtBearer` middleware, no `/api/v1/auth/*` endpoints, no password hashing, and no refresh token persistence.

Instead, `UserContext.GetCurrentUserId` (`src/Ediens.Api/Features/Common/UserContext.cs:14-33`) trusts an unauthenticated `X-User-Id` HTTP header (explicitly forwarded by `infra/nginx/nginx.conf:87`) and silently falls back to `OlegUserId` (`0192e2b0-0000-7000-8000-000000000001`) when no header or claim is present. Multiple endpoints also expose cross-user IDOR (`?userId=`), unauthenticated global catalog mutation (`POST /api/v1/products`), and global recipe overwrite/delete vulnerabilities (`PUT/DELETE /api/v1/recipes/{id}`).

This document provides:
1. A line-accurate **Current State vs. `09-security-model.md` Audit**.
2. A **Concrete End-to-End Auth & Security Architecture Blueprint** across Database, Backend, Frontend, and Tests/Seeding, aligned with the repository's actual `.NET 8` runtime (`net8.0`, SDK `8.0.134`), RFC 9457 error contracts, and `scripts/verify.sh` constraints.

---

## 1. Current State vs. `09-security-model.md` Audit

### 1.1 Findings Matrix

| Security Area | `09-security-model.md` Requirement | Current Codebase Reality | Severity | Evidence |
| :--- | :--- | :--- | :---: | :--- |
| **Target Framework** | `.NET 10`, EF Core 10, `HybridCache`, `PartitionedRateLimiter` | `.NET 8` (`net8.0`), SDK `8.0.134`, `IDistributedCache` + `IMemoryCache` | **Info / Drift** | `src/Ediens.Api/Ediens.Api.csproj:4`, `Dockerfile:11,26` |
| **JWT Authentication Middleware** | `JwtBearer` validating signature (`HS256`, $\ge 256$-bit key), issuer, audience, lifetime | Completely absent. No `JwtBearer` package, no `AddAuthentication`, no `UseAuthentication`/`UseAuthorization`. | **Critical** | `src/Ediens.Api/Ediens.Api.csproj`, `src/Ediens.Api/Program.cs` |
| **Identity Resolution (`UserContext`)** | Strictly extracted from cryptographically verified `HttpContext.User` claims | Reads spoofable `X-User-Id` header first; falls back to hardcoded `DefaultUserId` (Oleg). | **Critical** | `src/Ediens.Api/Features/Common/UserContext.cs:12-33` |
| **Ingress Header Forwarding** | Strip untrusted identity headers at Nginx | Nginx explicitly forwards `X-User-Id` from external clients to backend. | **Critical** | `infra/nginx/nginx.conf:87` |
| **Password Hashing** | Argon2id (64 MB, 3 iterations, parallelism 4, 128-bit salt) | Plaintext dummy strings (`"hash_oleg_demo"`, `"system_generated_hash"`). No hashing/verification code exists. | **Critical** | `DatabaseSeeder.cs:52,60,68`, `HouseholdEndpoints.cs:137` |
| **Refresh Tokens & RTR** | `refresh_tokens` table (SHA-256 hash), `HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth` cookie, Rotation + Reuse Detection | No `RefreshToken` entity or table. No `/api/v1/auth/*` endpoints in API or OpenAPI. | **Critical** | `EdiensDbContext.cs`, `docs/Ediens_OpenAPI.yaml` |
| **Endpoint Protection** | `.RequireAuthorization()` on all non-auth endpoints | Zero endpoints call `.RequireAuthorization()`. Every endpoint is publicly accessible anonymously. | **Critical** | `src/Ediens.Api/Features/**/*.cs` |
| **Cross-User IDOR (`?userId=`)** | Ignore client-supplied `userId`; derive from JWT `sub` | `GET /api/v1/nutrition/progress` and `GET /api/v1/meals` accept optional `?userId=` query param with zero ownership check. | **High** | `NutritionEndpoints.cs:148-154`, `MealEndpoints.cs:259-265` |
| **Global Recipe & Product Mutation** | Global catalog modification restricted to `GlobalAdmin`; tenant isolation on custom items | Any caller can `POST /api/v1/recipes` with `householdId: null`, or `PUT`/`DELETE` seeded global recipes (`recipe.HouseholdId == null` skips `IsMemberAsync`). `POST /api/v1/products` is unauthenticated. | **High** | `RecipeEndpoints.cs:345,417-433,483-499`, `ProductEndpoints.cs:131-220` |
| **Idempotency Scoping & Auth Leak** | Keyed by `(UserId, IdempotencyKey)` + SHA-256 body hash; never cache auth secrets | `IdempotencyMiddleware` falls back to `OlegUserId`, looks up `IdempotencyKey` globally without `UserId` or body hash, and runs on all `POST`s (would cache `/auth/login` tokens!). | **High** | `IdempotencyMiddleware.cs:38-45,72-81,132-158,195-201` |
| **Household RBAC** | `Owner` / `Editor` / `Guest` policies; Owner-only invite/member/delete actions | `HouseholdAccessValidator` only checks `IsMemberAsync`. Codebase uses `"Owner"` and `"Member"` strings (vs SRS `Owner`/`Editor`/`Guest`). No Owner-only endpoints or checks exist. | **High** | `HouseholdAccessValidator.cs:9-20`, `HouseholdMember.cs:14`, `HouseholdEndpoints.cs` |
| **Auto-Provisioning on Join** | Registered users join via invite code | `POST /api/v1/households/join` silently creates a `User` row for any random `X-User-Id` GUID. | **Medium** | `HouseholdEndpoints.cs:130-143` |
| **Rate Limiting** | Redis/partitioned Sliding Window: 5 req/min on `/auth/login` per `(IP, Email)` | Global unpartitioned limiters (`sliding` 60/min unused; `barcode` 30/min shared across all users). No auth rate limiter. `OnRejected` hardcodes limit `"60"`. | **High** | `RateLimiterExtensions.cs:26-68`, `Program.cs:83` |
| **EF Core Global Query Filters** | `HasQueryFilter(b => b.HouseholdId == _tenantContext.CurrentHouseholdId)` | Not implemented; relies on per-endpoint `IsMemberAsync` checks. | **Medium** | `EdiensDbContext.cs`, `EntityConfigurations.cs` |
| **CORS & Proxy Hygiene** | Strict origin allowlist + `AllowCredentials()` + TLS forwarding | `Program.cs:51-59` calls `.WithOrigins(...).SetIsOriginAllowed(...)` where `SetIsOriginAllowed` overrides `WithOrigins` to allow only `localhost`/`127.0.0.1` (breaks prod domain!). No `UseForwardedHeaders()`. Swagger exposed in `Production`. | **Medium** | `Program.cs:39-64,86-91` |
| **Audit Logging** | Immutable `audit_logs` table with `no_update_audit`/`no_delete_audit` rules | No `AuditLog` entity or table exists. | **Low / Deferred** | `EdiensDbContext.cs` |
| **Frontend Auth State** | In-memory `accessToken`, silent `/auth/refresh` on 401 with retry queue, no `localStorage`/`sessionStorage` | `client.ts` has unused `activeAuthToken`; `withCredentials` not set; no 401 refresh queue; `App.tsx` uses `sessionStorage` for household and hardcodes `DEFAULT_HOUSEHOLD_ID`; no Login/Register UI. | **Critical** | `client.ts:65-144`, `errorHandler.ts:240-243,309-335`, `App.tsx:76-123` |
| **Test Harness** | Auth security tests (`AuthSecurityTests`, `RbacSecurityTests`, real JWTs) | `EdiensTestApplication.CreateUserClient(Guid)` injects `X-User-Id` header. 47 tests pass, all bypassing real auth. `smoke-test.sh` also uses `X-User-Id`. | **High** | `EdiensTestApplication.cs:50-55`, `MultiTenantSecurityTests.cs`, `smoke-test.sh:146` |

### 1.2 Critical Discrepancies Requiring Explicit Architectural Decisions
1. **`.NET 8` vs `.NET 10`:** Both `Ediens.Api.csproj` and `Ediens.Tests.csproj` target `net8.0`, and the host/Docker SDK is `8.0`. All NuGet packages (`JwtBearer`, EF Core, etc.) must target `8.0.x` (matching `8.0.11` already used in `Ediens.Api.csproj`), while keeping APIs forward-compatible with `.NET 10`.
2. **RBAC Role Naming (`Owner`/`Member` vs `Owner`/`Editor`/`Guest`):**
   - `09-security-model.md` §4.10 specifies `Owner`, `Editor`, `Guest`.
   - The live database (`HouseholdMember.cs:14`, `DatabaseSeeder.cs:108-122`), `Ediens_OpenAPI.yaml:1172`, `HouseholdSelector.tsx:95`, and `HouseholdAndMemberManagementTests.cs:30,47,55,102,103` all use **`"Owner"`** and **`"Member"`**.
   - **Decision:** Standardize on **`"Owner"`**, **`"Member"`** (equivalent to `Editor`: read/write household inventory, cook, shopping list), and optionally **`"Guest"`** (read-only access). This enforces `Owner` vs `Member` vs `Guest` RBAC without breaking existing seeded data, UI badges, or tests.
3. **Multi-Household Tenancy & EF Core Global Query Filters:**
   - Users belong to **multiple** households (`HouseholdSelector.tsx`), so `HouseholdId` cannot be hardcoded permanently inside a single access token without forcing token re-minting on every household switch.
   - **Decision:** Keep explicit `householdId` route/query/body scoping validated via `HouseholdAccessValidator` (DB membership + role check on every request), and optionally pair it with a scoped `ITenantContext` populated from route/query/`X-Household-Id` after membership verification for defense-in-depth `HasQueryFilter`.

---

## 2. Concrete End-to-End Auth Architecture Blueprint

### 2.1 High-Level Flow

```mermaid
sequenceDiagram
    autonumber
    actor User as React 19 SPA (In-Memory Token)
    participant Nginx as Nginx Proxy (Strip X-User-Id)
    participant API as Ediens.Api (.NET 8)
    participant DB as PostgreSQL (users, refresh_tokens)
    participant Redis as Redis 7 (Revocation / RateLimit)

    User->>Nginx: POST /api/v1/auth/login (email, password, withCredentials)
    Nginx->>API: Forward (X-Forwarded-For, X-Forwarded-Proto)
    API->>Redis: SlidingWindow Check (5 req/min per IP+Email)
    API->>DB: Lookup User + Verify Argon2id Hash
    API->>DB: Insert RefreshToken (SHA-256 hash, FamilyId, 30d TTL)
    API-->>User: 200 OK { accessToken (15m), user, households } + Set-Cookie: ediens_refresh_token (HttpOnly, Path=/api/v1/auth)

    Note over User,API: Access token expires after 15m -> Single-Flight Silent Refresh
    User->>API: GET /api/v1/inventory/items (Bearer expired)
    API-->>User: 401 RFC 9457 ProblemDetails (UNAUTHORIZED_ACCESS)
    User->>API: POST /api/v1/auth/refresh (HttpOnly Cookie)
    API->>DB: Find RefreshToken by SHA-256(cookie)
    alt Token already revoked (Reuse Attack!)
        API->>DB: Revoke all tokens in FamilyId (REUSE_DETECTED)
        API->>Redis: Set jwt:revoked_family:{FamilyId} (15m TTL)
        API-->>User: 401 TOKEN_REUSE_DETECTED (Clear Cookie)
    else Valid active token
        API->>DB: Mark old token Revoked (ROTATED) + Insert new RefreshToken
        API-->>User: 200 OK { new accessToken } + Set-Cookie (rotated token)
        User->>API: Retry queued request with new Bearer token
    end
```

---

### 2.2 Database Layer Blueprint

#### 2.2.1 Password Hashing Choice (`.NET 8` / `.NET 10` Ecosystem)
- **Primary Choice:** **Argon2id** via `Konscious.Security.Cryptography.Argon2` (`v1.3.1`), fulfilling `09-security-model.md` §5.
  - Parameters: `MemorySize = 65536` (64 MiB), `Iterations = 3`, `DegreeOfParallelism = 4`, 16-byte CSPRNG salt (`RandomNumberGenerator.GetBytes(16)`), 32-byte digest.
  - Storage format: Standard PHC string `$argon2id$v=19$m=65536,t=3,p=4$<base64_salt>$<base64_hash>` in `users.PasswordHash` (`text`).
  - Verification: Constant-time comparison via `CryptographicOperations.FixedTimeEquals`.
  - Abstraction: `IPasswordHashingService` (`HashPassword`, `VerifyPassword` returning `bool` / `RehashNeeded`) with configurable parameters via `AuthSettings:Argon2` (production defaults `65536 KB / t=3 / p=4`; `Testing` environment may use `8192 KB / t=2 / p=1` for fast CI execution without weakening verification logic).
  - *(Zero-dependency fallback if offline package restore is ever needed: `Microsoft.AspNetCore.Identity.PasswordHasher<User>` using PBKDF2-HMAC-SHA512).*

#### 2.2.2 Entity & Schema Updates

1. **Update `src/Ediens.Api/Entities/User.cs`:**
   - `Guid Id` (PK)
   - `string Email` (`varchar(255)`, unique index `uq_users_email`, always trimmed + `.ToLowerInvariant()`)
   - `string PasswordHash` (`text`, required)
   - `string? DisplayName` (`varchar(100)`)
   - `string SecurityStamp` (`varchar(64)`, initialized to `Guid.NewGuid().ToString("N")`, rotated on password change or security revocation)
   - `int FailedLoginAttempts` (`default 0`)
   - `DateTime? LockoutEndUtc` (`timestamptz`)
   - `DateTime? LastLoginAt` (`timestamptz`)
   - `DateTime CreatedAt`, `DateTime UpdatedAt`
   - Navigation: `ICollection<RefreshToken> RefreshTokens`

2. **Add `src/Ediens.Api/Entities/RefreshToken.cs` (`refresh_tokens` table):**
   - `Guid Id` (PK)
   - `Guid UserId` (FK -> `users.Id`, `OnDelete(DeleteBehavior.Cascade)`)
   - `Guid FamilyId` (Session family identifier for Refresh Token Rotation & reuse detection)
   - `string TokenHash` (`varchar(64)`, SHA-256 hex of raw 32-byte CSPRNG token; unique index `uq_refresh_tokens_token_hash`)
   - `DateTime ExpiresAt` (`timestamptz`, UTC)
   - `DateTime CreatedAt` (`timestamptz`, UTC)
   - `string? CreatedByIp` (`varchar(45)`)
   - `string? UserAgent` (`varchar(512)`)
   - `DateTime? RevokedAt` (`timestamptz`, UTC)
   - `string? RevokedReason` (`varchar(64)` — `"ROTATED"`, `"LOGOUT"`, `"REUSE_DETECTED"`, `"PASSWORD_CHANGED"`)
   - `string? ReplacedByTokenHash` (`varchar(64)`)
   - Indexes: `uq_refresh_tokens_token_hash` (Unique on `TokenHash`), `idx_refresh_tokens_user_family` on `(UserId, FamilyId)`, `idx_refresh_tokens_expires` on `ExpiresAt`.

3. **Household Roles (`HouseholdMember.cs`):**
   - Enforce allowed values via validation & DB check constraint (PostgreSQL): `Role IN ('Owner', 'Member', 'Guest')`. Default `"Member"`.

4. **EF Core Migration Plan:**
   - Register `DbSet<RefreshToken> RefreshTokens => Set<RefreshToken>();` in `EdiensDbContext.cs`.
   - Add `RefreshTokenConfiguration` and update `UserConfiguration` in `src/Ediens.Api/Data/Configurations/EntityConfigurations.cs`.
   - Remove the raw SQL `CREATE TABLE IF NOT EXISTS planned_recipes` / `EnsureCreatedAsync` branch from `Program.cs:211-240` once migrations are reconciled; generate a single clean migration:
     - `dotnet ef migrations add AddAuthAndRefreshTokens --project src/Ediens.Api`
   - Startup executes `await db.Database.MigrateAsync()` for relational PostgreSQL databases.

---

### 2.3 Backend Layer Blueprint (`src/Ediens.Api`)

#### 2.3.1 Packages & Configuration
- Add NuGet packages to `src/Ediens.Api/Ediens.Api.csproj`:
  - `Microsoft.AspNetCore.Authentication.JwtBearer` (`8.0.11`)
  - `Konscious.Security.Cryptography.Argon2` (`1.3.1`)
- Configuration section `JwtSettings` in `appsettings.json` (overridden by env vars in `compose.yaml` / production):
  - `Issuer`: `"https://api.ediens.app"` (or `"ediens-api"`)
  - `Audience`: `"ediens-web"`
  - `Secret`: **NO insecure fallback in `Production`!** On startup, if `app.Environment.IsProduction()` and `JwtSettings:Secret` is missing or `< 32` UTF-8 bytes, throw `InvalidOperationException` immediately. (Development/Testing only may provide an explicit dev key in `appsettings.Development.json`).
  - `AccessTokenMinutes`: `15`
  - `RefreshTokenDays`: `30`

#### 2.3.2 JWT Token & Cookie Design
- **Access Token Claims (RFC 7519 + ASP.NET Core):**
  - `sub`: `user.Id.ToString()` (also mapped cleanly with `MapInboundClaims = false` or reading both `ClaimTypes.NameIdentifier` and `"sub"`)
  - `email`: `user.Email`
  - `jti`: `Guid.NewGuid().ToString()`
  - `sid` (Session Family ID): `familyId.ToString()` (enables Redis family revocation check on access tokens during reuse detection!)
  - `sstamp` (Security Stamp): `user.SecurityStamp`
- **Refresh Cookie (`ediens_refresh_token`):**
  - `HttpOnly = true`
  - `SameSite = SameSiteMode.Strict` (works across same-origin Vite `/api` proxy, Nginx `/api` proxy, and same-site localhost ports)
  - `Path = "/api/v1/auth"` (cookie is never sent to `/api/v1/inventory`, `/recipes`, etc.)
  - `Expires = expiresAt`
  - `Secure = context.Request.IsHttps` (with `app.UseForwardedHeaders()` enabled for `X-Forwarded-Proto` behind Nginx/Cloudflare TLS termination; allows local HTTP dev/Docker on `http://localhost:8088` to function without silently dropping cookies while guaranteeing `Secure` on HTTPS).

#### 2.3.3 Auth Endpoints (`/api/v1/auth`)
Create vertical slice `src/Ediens.Api/Features/Auth/`:
- `AuthEndpoints.cs`, `AuthModels.cs`, `JwtTokenService.cs`, `PasswordHashingService.cs`, `RefreshTokenService.cs`.
- All responses use camelCase JSON and RFC 9457 `EdiensResults` on error:

| Method & Route | Auth | Rate Limit | Behavior & Contracts |
| :--- | :---: | :---: | :--- |
| `POST /api/v1/auth/register` | Anonymous | `auth-register` (10/min IP) | Validates email + password ($\ge 8$ chars, max 128, at least 1 letter + 1 digit). Normalizes email lowercase. Duplicate email -> `409 Conflict` (`EMAIL_ALREADY_EXISTS`). Creates `User` + default `Household` (`"Мій дім"`, `Owner`) unless `inviteCode` is provided (optional) + default `NutritionTarget` (2200 kcal). Issues JWT + `HttpOnly` refresh cookie. Returns `201 Created` (`AuthResponse`). |
| `POST /api/v1/auth/login` | Anonymous | `auth-login` (5/min IP+Email) | Checks lockout (`LockoutEndUtc > UtcNow` -> `429` or `401` with `Retry-After`). Performs Argon2id verify (runs dummy hash verify if email not found to prevent timing enumeration). Invalid credentials -> increments `FailedLoginAttempts` (locks 15 min after 10 failures) and returns generic `401` (`INVALID_CREDENTIALS`). Success -> resets lockout, creates `RefreshToken` (`FamilyId`), sets `HttpOnly` cookie, returns `200 OK` (`AuthResponse`). |
| `POST /api/v1/auth/refresh` | Anonymous (Cookie) | `auth-refresh` (20/min IP) | Reads `ediens_refresh_token` cookie (`401` if absent). Hashes with SHA-256, looks up `RefreshToken`. If missing/expired -> `401` + delete cookie. **If `RevokedAt != null`:** revokes entire `FamilyId` in DB + writes `jwt:revoked_family:{FamilyId}` to Redis/cache (`15m` TTL), logs `CRITICAL`, deletes cookie, returns `401` (`TOKEN_REUSE_DETECTED`). Otherwise rotates token, sets new cookie, returns `200 OK` (`AuthResponse`). |
| `POST /api/v1/auth/logout` | Anonymous (Cookie) | `sliding` | Reads `ediens_refresh_token` cookie if present, marks token + family `RevokedAt = UtcNow` (`"LOGOUT"`), deletes cookie, returns `204 No Content`. |
| `POST /api/v1/auth/logout-all` | Bearer JWT | `sliding` | Revokes all active `RefreshToken` rows for `userId`, rotates `user.SecurityStamp`, writes `jwt:revoked_user:{userId}` (`15m` TTL), deletes cookie, returns `204 No Content`. |
| `GET /api/v1/auth/me` | Bearer JWT | `sliding` | Returns current `AuthUserDto` (`id`, `email`, `displayName`) + `households` list (`HouseholdSummaryResponse`). Never returns `PasswordHash` or `SecurityStamp`. |

Add `EMAIL_ALREADY_EXISTS`, `INVALID_CREDENTIALS`, `TOKEN_REUSE_DETECTED`, and `FORBIDDEN_ACTION` to `src/Ediens.Api/Common/Errors/ErrorCodes.cs` and document all `/auth/*` endpoints in `docs/Ediens_OpenAPI.yaml`.

#### 2.3.4 Middleware Pipeline & Hardening (`Program.cs`, `UserContext.cs`, `IdempotencyMiddleware.cs`)
1. **Correct Middleware Ordering in `Program.cs`:**
   1. `app.UseForwardedHeaders(...)` (configured for `XForwardedFor | XForwardedProto`)
   2. `app.UseMiddleware<EdiensExceptionHandlerMiddleware>()`
   3. `app.UseCors("EdiensCorsPolicy")` — **Fix `Program.cs:41-59`:** remove `.SetIsOriginAllowed(...)` override that blocks production origins; bind allowed origins from `CorsSettings:AllowedOrigins` (defaulting to localhost ports only in Development). Keep `.AllowCredentials()` and `.WithExposedHeaders("ETag", "Retry-After", "X-Correlation-Id", "Location")`.
   4. `app.UseRateLimiter()`
   5. `app.UseAuthentication()` — with `JwtBearerEvents.OnTokenValidated` checking Redis/cache revocation keys (`jwt:revoked_family:{sid}`, `jwt:revoked_user:{sub}`), and `OnChallenge` writing RFC 9457 `EdiensResults.Unauthorized(...)` (`application/problem+json`).
   6. `app.UseAuthorization()` — with custom `IAuthorizationMiddlewareResultHandler` writing RFC 9457 `EdiensResults.Forbidden(...)` on `403` / `EdiensResults.Unauthorized(...)` on `401`.
   7. `app.UseMiddleware<IdempotencyMiddleware>()` — **MUST run after Auth!**
   8. Gate Swagger (`app.UseSwagger()` / `UseSwaggerUI()`) behind `if (app.Environment.IsDevelopment() || builder.Configuration.GetValue<bool>("Swagger:Enabled"))`.
2. **Eliminate `UserContext` Bypasses (`src/Ediens.Api/Features/Common/UserContext.cs`):**
   - **Remove** `X-User-Id` header reading and **remove** `DefaultUserId` fallback completely.
   - `GetCurrentUserId(HttpContext context)` extracts `ClaimTypes.NameIdentifier` / `"sub"` only when `context.User.Identity?.IsAuthenticated == true`. Otherwise throws `UnauthorizedEdiensException` (mapped to `401` RFC 9457).
   - Remove `proxy_set_header X-User-Id $http_x_user_id;` from `infra/nginx/nginx.conf:87`.
3. **Fix `IdempotencyMiddleware.cs`:**
   - Bypass `/api/v1/auth/` paths completely (never cache auth tokens/cookies in `idempotency_records` or Redis!).
   - Require authenticated `UserId` from claims (`Guid.Empty` / skip if unauthenticated); scope cache key and DB lookup by `(UserId, RequestPath, IdempotencyKey)` (`idempotency:{userId}:{key}`) + verify SHA-256 request body hash (`422` on mismatch per SRS §4.3).

#### 2.3.5 Endpoint Authorization, IDOR Fixes & RBAC (`Features/**`)
1. **Default-Secure Endpoints:** Apply `.RequireAuthorization()` to all groups in `EndpointExtensions.cs` (`Inventory`, `Meals`, `Nutrition`, `Recipes`, `PlannedRecipes`, `Products`, `ShoppingList`, `Households`). Keep `/health`, `/api/v1/ping`, and `/api/v1/auth/{register,login,refresh,logout}` explicitly `.AllowAnonymous()`. Restrict `/metrics` to internal Docker network via `nginx.conf` (do not expose publicly).
2. **Close IDOR & Global Write Bugs:**
   - `NutritionEndpoints.cs:148-154` (`GET /api/v1/nutrition/progress`) & `MealEndpoints.cs:259-265` (`GET /api/v1/meals`): **remove `Guid? userId` override** (or reject `userId.HasValue && userId.Value != currentUserId` with `403 Forbidden`). Always query strictly for `currentUserId`.
   - `RecipeEndpoints.cs`:
     - `POST /api/v1/recipes`: require non-null `request.HouseholdId` and verify `HouseholdAccessValidator.CanEditAsync(db, request.HouseholdId.Value, userId, ct)`.
     - `PUT /api/v1/recipes/{id}` & `DELETE /api/v1/recipes/{id}`: if `recipe.HouseholdId == null` (seeded global recipe), return `403 Forbidden` (`FORBIDDEN_ACTION`); if non-null, require `CanEditAsync` and disallow changing `HouseholdId`.
   - `HouseholdEndpoints.cs:130-143` (`POST /api/v1/households/join`): remove auto-provisioning of fake `User` rows! Look up authenticated `userId` in `db.Users`; if missing, return `401 Unauthorized`.
3. **Role-Based Access Control (`HouseholdAccessValidator.cs` & `HouseholdEndpoints.cs`):**
   - Extend `HouseholdAccessValidator` with:
     - `GetRoleAsync(db, householdId, userId, ct)` -> `string?` (`"Owner"`, `"Member"`, `"Guest"`, or `null`)
     - `IsMemberAsync(...)` (any valid role: `Owner`, `Member`, `Guest`)
     - `CanMutateAsync(...)` (`Owner` or `Member` — blocks `Guest` with `403 Forbidden`, `requiredRole: "Member"`)
     - `IsOwnerAsync(...)` (`Owner` only — blocks `Member`/`Guest` with `403 Forbidden`, `requiredRole: "Owner"`)
   - Add Owner-managed Household endpoints (all `.RequireAuthorization()`):
     - `POST /api/v1/households` (any authenticated user; creates household + `Owner` membership)
     - `PATCH /api/v1/households/{id}` (`IsOwnerAsync` -> rename household)
     - `DELETE /api/v1/households/{id}` (`IsOwnerAsync` -> delete household)
     - `POST /api/v1/households/{id}/invite-code/regenerate` (`IsOwnerAsync` -> rotate 8-char invite code)
     - `PATCH /api/v1/households/{id}/members/{memberUserId}` (`IsOwnerAsync` -> update role `Member`/`Guest`/`Owner`; prevent demoting last Owner)
     - `DELETE /api/v1/households/{id}/members/{memberUserId}` (`IsOwnerAsync` or `memberUserId == currentUserId` to leave; prevent removing last Owner)
     - Mask/omit `InviteCode` from `HouseholdSummaryResponse` when `membership.Role == "Guest"` (or restrict regeneration to `Owner`).
4. **Partitioned Rate Limiting (`RateLimiterExtensions.cs`):**
   - Convert all limiters to `PartitionedRateLimiter` via `options.AddPolicy(...)`:
     - `AuthLoginPolicy` (`"auth-login"`): key = `"{ip}:{email}"` (parsed safely or IP-partitioned), **5 permits / 60s** (`SlidingWindowRateLimiter`, configurable via `RateLimiting:AuthLoginPermitLimit`).
     - `AuthSensitivePolicy` (`"auth-sensitive"`): key = `ip`, **15 permits / 60s** for `/register` and `/refresh`.
     - `BarcodePolicy` (`"barcode"`): key = `userId ?? ip`, **30 permits / 60s**.
     - `SlidingPolicy` (`"sliding"`): key = `userId ?? ip`, **120 permits / 60s** applied globally to authenticated API groups.
   - Fix `OnRejected` so `X-RateLimit-Limit` and `EdiensResults.RateLimitExceeded` reflect the actual policy's limit rather than hardcoded `"60"`.

---

### 2.4 Frontend Layer Blueprint (`src/ediens-web`)

> **Constraint Check (`scripts/verify.sh:97-102`):** `localStorage` and `sessionStorage` are strictly prohibited in `src/features/`, `src/pages/`, `src/api/`, and `src/store/`! Keeping the access token **in-memory only** and the refresh token in an **`HttpOnly` cookie** satisfies both `09-security-model.md` §4.1 and `scripts/verify.sh`'s Anti-Mock Persistence Gate.

1. **Axios Client & Single-Flight 401 Refresh Queue (`src/api/client.ts`):**
   - Enable `withCredentials: true` on `axiosInstance` so `ediens_refresh_token` `HttpOnly` cookie is automatically included on `/api/v1/auth/*` calls.
   - Remove hardcoded `DEFAULT_HOUSEHOLD_ID = '0192e2b0-8812-7001-9011-aa9988776655'` fallback and `sessionStorage` usage (`App.tsx:76-82,130-132`). Active `householdId` comes strictly from `AuthContext` / React state hydrated from `/api/v1/auth/me` or `/api/v1/households`.
   - Skip `Idempotency-Key` injection on `/auth/*` routes.
   - Add a **Single-Flight Refresh Mutex** in the response interceptor:
     - Maintain `let refreshInFlight: Promise<string> | null = null`.
     - When a request fails with HTTP `401` and `!config._retry` and `!config.url?.startsWith('/auth/')`:
       - Call (or await existing) `refreshInFlight` which executes `axiosInstance.post<AuthResponse>('/auth/refresh', {})`.
       - On success: `setAuthToken(res.data.accessToken)`, set `config.headers.set('Authorization', 'Bearer ' + res.data.accessToken)`, set `config._retry = true`, and replay `axiosInstance(config)`. Concurrent 401 requests await the same `refreshInFlight` promise and replay seamlessly.
       - On refresh failure: `setAuthToken(null)`, emit `errorBus.emit('session-expired', problem)`, and reject without retrying.
   - Add `ediensApi.auth` methods (`register`, `login`, `refresh`, `logout`, `me`).

2. **`AuthContext` Provider (`src/context/AuthContext.tsx`):**
   - Holds `{ status: 'loading' | 'authenticated' | 'unauthenticated', user: AuthUser | null, households: HouseholdSummary[], activeHouseholdId: string | null }`.
   - **Silent Session Hydration on App Mount:** Calls `POST /api/v1/auth/refresh` once on startup. If valid cookie exists -> populates `activeAuthToken` + `user` + `households` + selects first household -> `status = 'authenticated'`. If 401 -> `status = 'unauthenticated'` (renders `<AuthView />`).
   - Subscribes to `errorBus` `'session-expired'` -> clears in-memory state and transitions to `'unauthenticated'`.
   - Exposes `login`, `register`, `logout`, `setActiveHouseholdId`, `refreshHouseholds`.

3. **Auth UI, Protected Shell & Account Controls:**
   - Create `src/pages/AuthPage.tsx` (Login & Register tabs, RFC 9457 `VALIDATION_FAILED` field error mapping, `429` cooldown display, and optional Dev-only quick-fill demo button guarded by `import.meta.env.DEV`).
   - Gate `<App />` main navigation/workspace behind `AuthContext`:
     - `loading`: centered spinner/skeleton.
     - `unauthenticated`: `<AuthPage />`.
     - `authenticated`: full app shell with `<HouseholdSelector />` and header User Account pill (`user.email`, Logout button).
   - **Clean Logout:** `logout()` calls `POST /api/v1/auth/logout`, resets `setAuthToken(null)`, clears `activeHousehold`, `selectedRecipe`, `toasts`, `globalConflict`, and resets React state so zero previous-user data remains visible on screen.
   - **RBAC-Aware Household UI (`HouseholdModal.tsx`):** Show "Regenerate Invite Code", "Remove Member", "Role Toggle", and "Delete Household" controls only when `activeHousehold.role === 'Owner'`, and "Leave Household" when `Member`/`Guest`.

---

### 2.5 Tests & Seeding Blueprint (`DatabaseSeeder.cs`, `Ediens.Tests`, `smoke-test.sh`)

1. **`src/Ediens.Api/Features/Common/DatabaseSeeder.cs`:**
   - Add deterministic demo passwords (documented for `Development`/testing only):
     - `oleg@ediens.app` -> `"EdiensOleg2026!"` (`Role = "Owner"` in `MainHouseholdId`)
     - `anna@ediens.app` -> `"EdiensAnna2026!"` (`Role = "Member"` in `MainHouseholdId`)
     - `stranger@ediens.app` -> `"EdiensStranger2026!"` (`Role = "Owner"` in `StrangerHouseholdId`)
   - Hash each password via `IPasswordHashingService` (`Argon2id`) when inserting missing users; populate `SecurityStamp` and `DisplayName`.
   - Update `DbInitializer.SeedAsync(EdiensDbContext db, IPasswordHashingService passwordHasher)` (or resolve from `IServiceProvider` in `Program.cs` and `EdiensTestApplication.cs`).

2. **`src/Ediens.Tests/EdiensTestApplication.cs`:**
   - Inject test `JwtSettings` (`Issuer`, `Audience`, 256-bit `Secret`) via `builder.ConfigureAppConfiguration`.
   - Replace `CreateUserClient(Guid userId)` (which injected `X-User-Id`) with:
     - `CreateUserClient(Guid userId, string? email = null)`: mints a real signed HS256 JWT (`sub = userId`, `email`, `jti`, `sid`) using the app's `IJwtTokenService` and sets `Authorization: Bearer <jwt>`! (Keeps existing call sites across the 9 test files concise while exercising real `JwtBearer` validation!).
     - `CreateAnonymousClient()`: returns `CreateClient()` with no auth headers.
     - `RegisterAndCreateClientAsync(string email, string password)` & `LoginAndCreateClientAsync(string email, string password)`: uses `WebApplicationFactoryClientOptions { HandleCookies = true }` to test the full HTTP auth & cookie flow end-to-end.
   - Update `HouseholdAndMemberManagementTests.cs:37,61,78`: instead of passing unseeded `Guid.NewGuid()` to `CreateUserClient`, call `RegisterAndCreateClientAsync(...)` so a real `User` exists in DB before testing `/households/join`.

3. **New Security Test Suites (`src/Ediens.Tests/`):**
   - `AuthSecurityTests.cs`:
     - `ProtectedEndpoints_WithoutToken_Return401WithProblemDetails`
     - `Spoofed_XUserIdHeader_IsIgnored_AndReturns401`
     - `Spoofed_XUserIdHeader_WithValidJwt_UsesJwtSubNotHeader`
     - `Register_Login_Me_And_RefreshRotation_SucceedsWithHttpOnlyCookie`
     - `RefreshToken_Reuse_InvalidatesAllSessionsInFamily_Returns401`
     - `Logout_RevokesRefreshToken_SubsequentRefreshReturns401`
     - `Login_BruteForce_ExceedingLimit_Returns429WithRetryAfter`
   - `RbacAndIdorSecurityTests.cs`:
     - `GetNutritionProgress_And_GetMeals_CannotReadAnotherUserData`
     - `UpdateOrDelete_SeededGlobalRecipe_Returns403Forbidden`
     - `MemberUser_CannotDeleteHouseholdOrRemoveMembers_Returns403WithRequiredOwnerRole`
     - `OwnerUser_CanRegenerateInviteCode_And_RemoveMember`
     - `IdempotencyKey_CannotReplayAnotherUsersResponse`

4. **`scripts/smoke-test.sh`:**
   - Add Step 1b: `POST /api/v1/auth/login` for `oleg@ediens.app` (`EdiensOleg2026!`) and `stranger@ediens.app` (`EdiensStranger2026!`), capturing Bearer tokens and verifying `401` when unauthenticated.
   - Replace all `-H "X-User-Id: ..."` flags with `-H "Authorization: Bearer $OLEG_TOKEN"` / `$STRANGER_TOKEN`.

---

## 3. Recommended Implementation Sequence & File Ownership

1. **Wave 2A — Backend Auth & DB Foundation (`Ediens.Api`):**
   - Entities (`User`, `RefreshToken`), `EdiensDbContext`, `EntityConfigurations`, EF migration `AddAuthAndRefreshTokens`, `PasswordHashingService`, `JwtTokenService`, `RefreshTokenService`, `AuthEndpoints`, `ErrorCodes`, `DatabaseSeeder`.
2. **Wave 2B — Backend Hardening & RBAC (`Ediens.Api`, `nginx.conf`, `OpenAPI`):**
   - `Program.cs` (`UseForwardedHeaders`, `UseAuthentication`, `UseAuthorization`, CORS fix, Swagger production gate, fail-fast `JwtSettings:Secret`), `UserContext` (remove `X-User-Id` & `DefaultUserId`), `IdempotencyMiddleware` (skip `/auth/`, scope by `UserId`), `RateLimiterExtensions` (partitioned auth/barcode/sliding policies), `HouseholdAccessValidator` + `HouseholdEndpoints` RBAC, `NutritionEndpoints`/`MealEndpoints`/`RecipeEndpoints`/`ProductEndpoints` IDOR & authorization fixes, `infra/nginx/nginx.conf` (remove `X-User-Id` forwarding), `docs/Ediens_OpenAPI.yaml`.
3. **Wave 2C — Frontend Auth & 401 Refresh (`src/ediens-web`):**
   - `src/api/client.ts` (`withCredentials`, single-flight 401 refresh queue, remove `DEFAULT_HOUSEHOLD_ID` hardcode), `src/api/errorHandler.ts` (`onUnauthorized` / `session-expired`), `src/context/AuthContext.tsx`, `src/pages/AuthPage.tsx`, `src/App.tsx` (auth gate + logout + remove `sessionStorage`), `HouseholdModal.tsx` (Owner-only controls).
4. **Wave 2D — Tests & Smoke Suite (`src/Ediens.Tests`, `scripts/smoke-test.sh`):**
   - `EdiensTestApplication.cs`, update `HouseholdAndMemberManagementTests.cs`, add `AuthSecurityTests.cs` and `RbacAndIdorSecurityTests.cs`, update `scripts/smoke-test.sh`, run `./scripts/verify.sh`.
