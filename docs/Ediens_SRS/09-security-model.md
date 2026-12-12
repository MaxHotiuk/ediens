# 09. Модель безпеки та моделювання загроз (Security & Threat Model)

> **Статус:** Фактична специфікація за кодом (`Program.cs`, `RateLimiterExtensions.cs`, `IdempotencyMiddleware.cs`, `infra/nginx/nginx.conf`, `compose.yaml`, `.github/workflows/ci-cd.yml`)  
> **Версія:** 4.0.0  
> **Модуль SRS:** Розділ 09 (STRIDE Threat Model для всіх 5 реальних потоків + Mitigation Plan для 15 найкритичніших загроз)  
> **Пов'язані розділи:** [07. Data Model](./07-data-model.md) · [08. Resiliency (CID & RMA)](./08-resiliency-model.md) · [10. Deployment & Infra](./10-deployment-model.md) · [11. Functional Analytics](./11-analytics-model.md) · [12. Monitoring & Alerting](./12-monitoring-alerting-model.md)

---

## 1. Реальний конвеєр захисту (Defense in Depth у `nginx.conf` та `Program.cs`)

```mermaid
flowchart TD
    subgraph L1 ["1. Nginx Reverse Proxy (ediens-web, infra/nginx/nginx.conf)"]
        Req["Вхідний HTTP запит (:8088 -> :80)"] --> Nginx["• client_max_body_size 10m (для /api/)<br/>• proxy_set_header X-User-Id '' (anti-spoofing)<br/>• /metrics ACL: allow RFC 1918 + 127.0.0.1, deny all<br/>• Headers: nosniff, SAMEORIGIN, X-XSS-Protection, Referrer-Policy"]
    end

    subgraph L2 ["2. ASP.NET Core 8 Middleware Pipeline (Program.cs)"]
        Nginx --> Fwd["UseForwardedHeaders (RFC 1918 KnownNetworks, ForwardLimit=1)"]
        Fwd --> ExHandler["EdiensExceptionHandlerMiddleware (RFC 9457 ProblemDetails)"]
        ExHandler --> Cors["EdiensCorsPolicy (AllowedOrigins + AllowCredentials)"]
        Cors --> AuthN["UseAuthentication (JWT HS256 + Redis Revocation Check)"]
        AuthN -->|401| Err401["401 Unauthorized (canRefresh: true)"]
        AuthN --> AuthZ["UseAuthorization + HouseholdAccessValidator (Owner/Member/Guest)"]
        AuthZ -->|403| Err403["403 Forbidden (RFC 9457)"]
        AuthZ --> RL["UseRateLimiter (5 Partitioned SlidingWindow Policies)"]
        RL -->|429| Err429["429 Too Many Requests + Retry-After"]
        RL --> Idem["IdempotencyMiddleware (UserId+Method+Path+Key + SHA-256 Body)"]
    end

    subgraph L3 ["3. Доменна ізоляція та Цілісність даних"]
        Idem --> Domain["Vertical Slice Endpoints<br/>• HouseholdId / UserId Scoping<br/>• xmin OCC (ETag / If-Match -> 409)<br/>• Gemini ResponseJsonSchema + Math.Clamp"]
        Domain --> DB[("ediens-postgres (PostgreSQL 17)")]
        Domain --> Redis[("ediens-redis (Redis 7 AOF)")]
    end
```

> **Примітка щодо CORS та TLS у Production (`compose.yaml` + `nginx.conf`):** У `compose.yaml` задано `ASPNETCORE_ENVIRONMENT=Production` без `CorsSettings__AllowedOrigins` (cross-origin запити заблоковані за замовчуванням; клієнт працює same-origin через `/api/` у Nginx). Також `nginx.conf` слухає лише HTTP `:80` (`8088` на хості), тому для шифрування трафіку та прапорця `Secure` на `ediens_refresh_token` (`AuthEndpoints.cs`) потрібен зовнішній TLS-проксі з `X-Forwarded-Proto: https` з мережі RFC 1918.

---

## 2. Моделювання загроз (STRIDE) для всіх 5 основних потоків проекту

### 2.1 Потік 1: Автентифікація, JWT/Refresh сесії та RBAC домогосподарств
**Ендпоінти:** `POST /api/v1/auth/{register,login,refresh,logout,logout-all}`, `GET/PATCH /api/v1/auth/me`, `/api/v1/households/*` (створення, `/join`, `/invite-code/regenerate`, `/members/*`).  
**Межі довіри:** `TB-01` (Client $\leftrightarrow$ `ediens-web` Nginx), `TB-02` (`ediens-web` $\leftrightarrow$ `ediens-api`), `TB-03` (`ediens-api` $\leftrightarrow$ `ediens-postgres` / `ediens-redis`).

```mermaid
flowchart LR
    Client["React 19 SPA"] -->|"TB-01: REST + Refresh Cookie"| Nginx["Nginx (strip X-User-Id)"]
    Nginx -->|"TB-02: HTTP :8080"| Auth["AuthEndpoints & HouseholdEndpoints<br/>• RateLimit: auth-login (5/60s), auth-sensitive (15/60s)<br/>• Argon2id (65536 KB, 3 iter, 4 threads)<br/>• Lockout: 10 fails -> 15 min"]
    Auth -->|"TB-03: SHA-256 TokenHash + RTR FamilyId"| PG[("PostgreSQL 17<br/>users, refresh_tokens,<br/>households, household_members")]
    Auth -->|"TB-03: jwt:revoked_family:*<br/>jwt:revoked_user:*"| Redis[("Redis 7")]
```

- **Spoofing:** Підміна `X-User-Id` або крадіжка токенів. *Реалізований захист:* `nginx.conf` примусово очищує `X-User-Id ""`; `UserContext` читає `userId` лише з підписаного JWT; Refresh Token зберігається у cookie, а в БД — лише SHA-256 `TokenHash`; діє Refresh Token Rotation (`FamilyId` + `ReplacedByTokenHash`).
- **Tampering:** Підробка JWT claims (`sub`, `sid`, `sstamp`). *Реалізований захист:* Підпис `HS256` (`ValidateIssuerSigningKey`, `ValidateIssuer`, `ValidateAudience`, `ValidateLifetime`, `ClockSkew = 30s`); у Production `Program.cs` вимагає `JwtSettings:Secret >= 32` UTF-8 байтів (fail-fast).
- **Repudiation:** Заперечення входів чи зміни ролей. *Реалізований захист:* `refresh_tokens` фіксує `CreatedByIp`, `UserAgent`, `CreatedAt`, `RevokedAt`, `RevokedReason`; `users` фіксує `LastLoginAt`, `FailedLoginAttempts`, `LockoutEndUtc`.
- **Information Disclosure:** Злам паролів із дампа БД. *Реалізований захист:* **Argon2id** (`MemorySizeKb = 65536`, `Iterations = 3`, `DegreeOfParallelism = 4` у `AuthSettings.cs`).
- **Denial of Service:** Brute-force на `/auth/login`. *Реалізований захист:* `auth-login` (`5 req/60s` per IP), `auth-sensitive` (`15 req/60s` per IP), lockout (`MaxFailedLoginAttempts = 10`, `LockoutMinutes = 15`).
- **Elevation of Privilege:** Роль `Guest` або `Member` намагається видалити домогосподарство чи керувати учасниками. *Реалізований захист:* Перевірка ролі в `household_members` (`Owner` / `Member` / `Guest`) через `HouseholdAccessValidator`.

---

### 2.2 Потік 2: Інвентар (FEFO), приготування рецептів, `PreparedDishes` та трекінг КБЖВ
**Ендпоінти:** `/api/v1/inventory/items/*`, `POST /api/v1/recipes/{id}/cook`, `/api/v1/households/{id}/planned-recipes/*`, `/api/v1/households/{id}/prepared-dishes/*`, `POST /api/v1/meals/log`, `POST /api/v1/households/{id}/meals/eat`.  
**Межі довіри:** `TB-01` (Client $\leftrightarrow$ Nginx), `TB-02` (Nginx $\leftrightarrow$ `ediens-api` з `Idempotency-Key` та `If-Match`), `TB-03` (`ediens-api` $\leftrightarrow$ PostgreSQL / Redis).

```mermaid
flowchart LR
    Client["React 19 SPA<br/>(Idempotency-Key, If-Match)"] -->|"TB-01/02"| Pipe["IdempotencyMiddleware<br/>(SHA-256 Body Hash)"]
    Pipe --> Slice["Inventory / Recipe / PreparedDish / Meal Endpoints<br/>• HouseholdAccessValidator<br/>• xmin OCC (ETag)"]
    Slice -->|"TB-03: ACID Tx"| PG[("PostgreSQL 17<br/>inventory_items, prepared_dishes,<br/>meal_logs, daily_nutrition_summaries,<br/>outbox_messages, idempotency_records")]
    Pipe -->|"TB-03: L2 Cache"| Redis[("Redis 7")]
```

- **Spoofing:** Списання запасів чужого домогосподарства. *Реалізований захист:* `HouseholdAccessValidator` перевіряє зв'язок `UserId` з JWT та `HouseholdId` у `household_members`.
- **Tampering:** Double-spend через повторний запит або Lost Update при одночасному редагуванні. *Реалізований захист:* `IdempotencyMiddleware` звіряє SHA-256 тіла запиту (`IdempotencyPayloadMismatch`), `xmin` OCC (`IsRowVersion()`) повертає `409 Conflict` при застарілому `If-Match`, БД `CHECK` забороняє `"Quantity" < 0` і `"RemainingServings" < 0`.
- **Repudiation:** Спір, хто приготував страву або додав покупку. *Реалізований захист:* `PreparedByUserId` у `prepared_dishes`, `UserId` у `meal_logs`, `AddedByUserId` у `shopping_list_items`.
- **Information Disclosure:** Витік SQL/StackTrace у помилках. *Реалізований захист:* `EdiensExceptionHandlerMiddleware` повертає санітизований RFC 9457 `ProblemDetails`.
- **Denial of Service:** Масові запити на мутації/рекомендації. *Реалізований захист:* Політика `sliding` (`120 req/60s` per user/IP).
- **Elevation of Privilege:** Роль `Guest` намагається змінювати інвентар або `prepared_dishes`. *Реалізований захист:* Перевірка прав запису у `HouseholdAccessValidator`.

---

### 2.3 Потік 3: AI Vision — аналіз фото страв і чеків через Google Gemini API
**Ендпоінти:** `POST /api/v1/ai/meals/analyze-photo`, `POST /api/v1/households/{id}/shopping-list/receipt/analyze`, `POST /api/v1/households/{id}/shopping-list/receipt/commit`.  
**Межі довіри:** `TB-01` (Media Upload), `TB-02` (Nginx $\leftrightarrow$ `AiEndpoints`), `TB-03` (`ediens-api` $\leftrightarrow$ DB/Redis), `TB-04` (`ediens-api` $\leftrightarrow$ Google Gemini API over HTTPS).

```mermaid
flowchart LR
    User["User Photo<br/>(multipart/form-data)"] -->|"TB-01: <= 10MB"| Nginx["Nginx (client_max_body_size 10m)"]
    Nginx -->|"TB-02"| AiEp["AiEndpoints<br/>• RateLimit: ai-vision (15/60s)<br/>• MIME whitelist (jpeg/png/webp/heic)<br/>• MaxImageBytes + SHA-256 Cache (10m)"]
    AiEp -->|"TB-04: HTTPS + GEMINI_API_KEY"| Gemini["Google Gemini Vision API<br/>(ResponseJsonSchema + Math.Clamp)"]
    AiEp -->|"TB-03: Receipt Commit"| PG[("PostgreSQL 17<br/>products, inventory_items,<br/>product_receipt_aliases")]
```

- **Spoofing:** Неавторизований виклик Gemini за рахунок сервера. *Реалізований захист:* Ендпоінти вимагають JWT (`protectedApi`), `GEMINI_API_KEY` існує лише на сервері.
- **Tampering (Prompt Injection):** Зловмисний текст у `hint` або на фото чека. *Реалізований захист:* `ResponseJsonSchema` з фіксованими типами та `enum`, `Math.Clamp` (`CaloriesPer100g: 0..1000`, `P/F/C: 0..100`, `MaxQuantity = 100000`, `MaxProductNameLength = 255`), двокроковий потік (`analyze` повертає чернетку $\to$ користувач підтверджує через `/receipt/commit` або `/meals/log`).
- **Repudiation:** Зміна каталогу чи аліасів чеків. *Реалізований захист:* `product_receipt_aliases` зберігає `RawReceiptText`, `NormalizedReceiptText`, `CreatedAt`, `LastUsedAt`; коміт виконується від `UserId`.
- **Information Disclosure:** Збереження чутливих фото чеків або витік кешу між користувачами. *Реалізований захист:* Сирі фото не зберігаються на диску чи в БД; ключі Redis кешу (`ai:meal-photo:{userId}:{sha256}`, `ai:receipt:*`) ізольовані за `userId`/`householdId` із TTL 10 хв.
- **Denial of Service:** Спам великими фото для вичерпання квоти Gemini або RAM. *Реалізований захист:* Політика `ai-vision` (`15 req/60s`), `client_max_body_size 10m`, `MaxImageBytes`, `MaxCatalogItemsInPrompt = 400`, `MaxOutputTokens` (700 / 2500), SHA-256 кеш повторів.
- **Elevation of Privilege:** Зловживання `/receipt/commit` у чужому домогосподарстві. *Реалізований захист:* `HouseholdAccessValidator` на `id` домогосподарства.

---

### 2.4 Потік 4: Пошук штрих-кодів (Open Food Facts) та офлайн-синхронізація списку покупок
**Ендпоінти:** `GET /api/v1/products/barcode/{code}`, `POST /api/v1/households/{id}/shopping-list/{sync,transfer-to-inventory,sync-from-planned}`.  
**Межі довіри:** `TB-01` (Client Input), `TB-03` (DB/Redis), `TB-04` (`ediens-api` $\leftrightarrow$ `world.openfoodfacts.org`).

```mermaid
flowchart LR
    Mobile["React 19 PWA"] -->|"TB-01: EAN / Batch JSON"| Nginx["Nginx Gateway"]
    Nginx -->|"TB-02"| Ep["ProductEndpoints & ShoppingListEndpoints<br/>• Regex ^\d{8,13}$ + barcode RL (30/60s)<br/>• HouseholdAccessValidator + LWW Version"]
    Ep -->|"TB-03"| Data[("PostgreSQL 17 & Redis 7<br/>products, shopping_list_items,<br/>product:barcode:*")]
    Ep -->|"TB-04: Fixed HTTPS BaseUrl (4s)"| OFF["Open Food Facts API"]
```

- **Spoofing:** Підміна зовнішнього API штрих-кодів. *Реалізований захист:* Фіксований `OpenFoodFacts:BaseUrl` із конфігурації сервера.
- **Tampering (SQLi / SSRF):** Передача довільного рядка замість штрих-коду. *Реалізований захист:* `[GeneratedRegex(@"^\d{8,13}$")]` + параметризований EF Core LINQ.
- **Repudiation:** Зміна позицій списку покупок. *Реалізований захист:* `AddedByUserId`, `Version`, `UpdatedAt` у `shopping_list_items`.
- **Information Disclosure:** Доступ до списку покупок іншого домогосподарства. *Реалізований захист:* `HouseholdAccessValidator`.
- **Denial of Service:** Вичерпання ліміту Open Food Facts. *Реалізований захист:* Політика `barcode` (`30 req/60s`), Redis кеш `product:barcode:{code}` (24h), таймаут 4s.
- **Elevation of Privilege:** Роль `Guest` модифікує список покупок. *Реалізований захист:* Перевірка ролі у `HouseholdAccessValidator`.

---

### 2.5 Потік 5: Спостережуваність (`/metrics`, `/swagger`, `/health`) та CI/CD-деплой
**Компоненти:** `infra/nginx/nginx.conf`, `Program.cs`, `.github/workflows/ci-cd.yml`, `compose.yaml`, `compose.monitoring.yaml`.  
**Межі довіри:** `TB-01` (Public HTTP), `TB-05` (GitHub Actions Runner $\leftrightarrow$ Tailscale WireGuard VPN `tag:ci` $\leftrightarrow$ Homeserver Docker Host).

```mermaid
flowchart LR
    Public["Client / Network"] -->|"TB-01: /metrics (RFC 1918 only)<br/>/swagger (disabled in Prod)"| Nginx["Nginx (infra/nginx/nginx.conf)"]
    GH["GitHub Actions<br/>(verify.sh -> deploy)"] -->|"TB-05: Tailscale OAuth (tag:ci)"| TS["Tailscale WireGuard VPN"]
    TS -->|"SSH + /opt/ediens/.env (chmod 600)"| Host["Homeserver Docker Host<br/>(compose.yaml + monitoring)"]
```

- **Spoofing / Tampering / Repudiation / Info Disclosure / DoS / EoP:**
  - `ci-cd.yml` блокує деплой, якщо `verify` job (`./scripts/verify.sh`) не пройшов; підключення до сервера відбувається через Tailscale OAuth (`tag:ci`); `GEMINI_API_KEY` записується в `/opt/ediens/.env` з правами `chmod 600`.
  - У `nginx.conf` маршрут `/metrics` доступний лише з `127.0.0.1` та RFC 1918 (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), для всіх інших — `deny all`.
  - У `Program.cs` Swagger вимкнено в Production (`Swagger:Enabled` за замовчуванням `false`).

---

## 3. План пом'якшення 15 найкритичніших загроз (Mitigation Plan)

| ID | STRIDE | Загроза | Потік | CVSS v3.1 | Вразлива точка | Статус та технічний механізм пом'якшення |
| :-: | :--- | :--- | :-: | :---: | :--- | :--- |
| **T-01** | Tampering | SQL-ін'єкція / SSRF через штрих-код | 4 | **9.8 (Critical)** | `GET /api/v1/products/barcode/{code}` | `[Implemented]` Regex `^\d{8,13}$`, параметризований EF Core LINQ, фіксований `OpenFoodFacts:BaseUrl`. |
| **T-02** | Info Disclosure | Відкриті порти БД (`5432`), Redis (`6379`), API (`8089`) і моніторингу (`9090`, `9093`, `3000`) на хості | 5 | **9.0 (Critical)** | `compose.yaml`, `compose.monitoring.yaml` (`ports:`) | `[Open Hardening Action]` У поточному конфігу порти прив'язані до `0.0.0.0` (зокрема `8089` обходить Nginx і відкриває `/metrics`, а Grafana `:3000` має дефолтний пароль `admin/admin`). Для продакшну необхідно прив'язати до `127.0.0.1` / Tailscale та змінити паролі. |
| **T-03** | Info Disclosure | Міждомогосподарчий IDOR | 2, 4 | **8.8 (High)** | `/api/v1/inventory/items/*`, `/api/v1/households/{id}/*` | `[Implemented]` `HouseholdAccessValidator` + фільтрація всіх запитів за `HouseholdId` та `UserId` з JWT. |
| **T-04** | Spoofing | Викрадення / повторне використання JWT та Refresh Token (або відсутність `Secure` по HTTP) | 1 | **8.1 (High)** | `/api/v1/auth/refresh`, JWT, `nginx.conf` | `[Implemented]` Access TTL 15 хв; SHA-256 `TokenHash`; RTR (`FamilyId` revocation); Redis `jwt:revoked_*`; заборона `localStorage` у `verify.sh`. `[Open Hardening Action]` Поставити зовнішній TLS-проксі перед `:8088` для `Secure` cookie. |
| **T-05** | Spoofing | Підміна ідентичності через `X-User-Id` | 1 | **8.1 (High)** | `nginx.conf`, `UserContext` | `[Implemented]` Nginx затирає `X-User-Id ""`; `UserContext` бере `sub`/`NameIdentifier` лише з валідованого JWT. |
| **T-06** | Tampering | Prompt Injection та маніпуляція КБЖВ через AI Vision | 3 | **7.5 (High)** | `/api/v1/ai/meals/analyze-photo`, `/receipt/analyze` | `[Implemented]` Примусова `ResponseJsonSchema`, `Math.Clamp` (`0..1000` kcal, `0..100` макроси, `MaxQuantity = 100000`), підтвердження користувачем перед `/receipt/commit` чи `/meals/log`. |
| **T-07** | DoS | Виснаження квоти Gemini API або RAM через фото | 3 | **7.5 (High)** | `/api/v1/ai/*`, `/receipt/analyze` | `[Implemented]` Політика `ai-vision` (`15 req/60s`), Nginx `client_max_body_size 10m`, `MaxImageBytes`, whitelist MIME, SHA-256 Redis кеш (`10m`), `MaxOutputTokens` (700/2500). |
| **T-08** | Info Disclosure | Витік `JWT_SECRET` або `GEMINI_API_KEY` | 1, 3, 5 | **7.5 (High)** | `Program.cs`, `ci-cd.yml` | `[Implemented]` Fail-fast у Production без `JwtSettings:Secret >= 32` байтів; секрети зберігаються в GitHub Secrets та `/opt/ediens/.env` (`chmod 600`). |
| **T-09** | Tampering | Double-Spend при готуванні або логуванні їжі | 2 | **7.1 (High)** | `POST /recipes/{id}/cook`, `POST /meals/log` | `[Implemented]` `IdempotencyMiddleware` (SHA-256 body hash) + `uq_meal_logs_idempotency` + БД `CHECK ("Quantity" >= 0)`. |
| **T-10** | DoS | Brute-force паролів і CPU-атака на Argon2id | 1 | **7.0 (High)** | `POST /api/v1/auth/login` | `[Implemented]` Політика `auth-login` (`5 req/60s` per IP) + account lockout (`10` невдалих спроб $\to$ `15` хв блокування). |
| **T-11** | Elev of Privilege | Мутації домогосподарства роллю `Guest` | 1, 2, 4 | **6.5 (Medium)** | `/api/v1/households/*`, `/inventory/*`, `/prepared-dishes/*` | `[Implemented]` Перевірка ролей `Owner` / `Member` / `Guest` через `HouseholdAccessValidator`. |
| **T-12** | Info Disclosure | Збереження приватних фото чеків/страв | 3 | **6.5 (Medium)** | `AiEndpoints.cs` | `[Implemented]` Нульове збереження сирих зображень на диск/в БД (лише RAM на час запиту); кеш JSON ізольовано за `userId`/`householdId` (10 хв). |
| **T-13** | Tampering | Lost Update при паралельному редагуванні запасів / страв | 2 | **5.9 (Medium)** | `PATCH /inventory/items/{id}`, `PATCH .../prepared-dishes/{dishId}` | `[Implemented]` PostgreSQL `xmin` OCC (`IsRowVersion()`) + `ETag` / `If-Match` $\to$ `409 Conflict`. |
| **T-14** | Info Disclosure | Витік StackTrace, `/swagger` або `/metrics` | 2, 5 | **5.3 (Medium)** | `EdiensExceptionHandlerMiddleware`, `nginx.conf`, `Program.cs` | `[Implemented]` RFC 9457 санітизація; Swagger вимкнено в Production; `/metrics` обмежено RFC 1918 у Nginx. |
| **T-15** | Tampering / Supply Chain | Деплой неперевіреного коду або незахищений SSH | 5 | **7.2 (High)** | `.github/workflows/ci-cd.yml` | `[Implemented]` Обов'язковий `verify` job (`./scripts/verify.sh`), деплой через Tailscale VPN (`tag:ci`). `[Open Hardening Action]` Замінити `StrictHostKeyChecking=no` на перевірку host key і додати дужки в умову `if:` на рядку 56 (`ci-cd.yml`), щоб PR у `develop` не тригерив `deploy`. |
