# 09. Модель безпеки та моделювання загроз (Security & Threat Model)

> **Статус:** Фактична специфікація за кодом (`Program.cs`, `AuthEndpoints.cs`, `HouseholdEndpoints.cs`, `AiEndpoints.cs`, `GeminiVisionService.cs`, `RateLimiterExtensions.cs`, `IdempotencyMiddleware.cs`, `HouseholdAccessValidator.cs`, `infra/nginx/nginx.conf`, `compose.yaml`, `compose.monitoring.yaml`, `Dockerfile`, `.github/workflows/ci-cd.yml`)  
> **Версія:** 6.0.0  
> **Модуль SRS:** Розділ 09 (Trust Boundaries, DFD, STRIDE Threat Model 5×6 = 30 категорій, Actionable Residual-Risk Mitigation Plan із CVSS v3.1 векторами та критеріями верифікації)  
> **Узгодженість із архітектурою (`04-architecture.md`):** Модель безпеки охоплює **фактично розгорнутий стек**: `.NET 8` (`net8.0`, `EF Core 8`, `StackExchange.Redis`), **10 вертикальних слайсів** (66 бізнес + 4 системні маршрути), **18 таблиць** PostgreSQL 17, RBAC-ролі **`Owner` / `Member` / `Guest`**, зовнішні сервіси **`Google Gemini Vision API`** та **`Open Food Facts API`**. Заплановані компоненти Phase 2 (`Background Worker / Outbox Consumer` та `Web Push VAPID`) наразі не розгорнуті в `compose.yaml` і не входять в активну поверхню атаки (див. [04. System Architecture](./04-architecture.md#47-узгодженість-реалізованого-стеку-та-цільової-фази-phase-2)).  
> **Пов'язані розділи:** [04. Architecture](./04-architecture.md) · [07. Data Model](./07-data-model.md) · [08. Resiliency (CID & RMA)](./08-resiliency-model.md) · [10. Deployment & Infra](./10-deployment-model.md) · [11. Functional Analytics](./11-analytics-model.md) · [12. Monitoring & Alerting](./12-monitoring-alerting-model.md)

---

## 1. Межі довіри (Trust Boundaries) та Типи зв'язків між компонентами

У моделі загроз **ēdiens** система поділена на **5 формальних меж довіри (`TB-01` .. `TB-05`)**. Кожен міжкомпонентний зв'язок (`L-01` .. `L-10`), що перетинає межу довіри, має визначений протокол, напрямки потоків даних, модель автентифікації та конкретну поверхню атаки.

### 1.1 Каталог меж довіри (Trust Boundaries)

| ID межі | Назва межі довіри | Зони, що розділяються | Рівень довіри (Зліва $\to$ Справа) | Ключові контролі та відомі прогалини на межі |
| :-: | :--- | :--- | :--- | :--- |
| **`TB-01`** | **Client / Edge Ingress Boundary** | Браузер / PWA (`React 19`) $\leftrightarrow$ `ediens-web` (`Nginx`) | Untrusted Client $\to$ DMZ Reverse Proxy | `client_max_body_size 10m`, затирання `X-User-Id ""`, ACL `/metrics` (RFC 1918 + `deny all`). **Прогалини:** немає зовнішнього TLS (`:8088` HTTP, `Secure=false`), відсутній `CSP`/`HSTS`, баг успадкування `add_header` у `nginx.conf` скидає security headers на `/`. |
| **`TB-02`** | **DMZ / Application Boundary** | `ediens-web` (`Nginx`) $\leftrightarrow$ `ediens-api` (`.NET 8 Kestrel`) | DMZ Proxy $\to$ Application Core | JWT `HS256` AuthN, `HouseholdAccessValidator` RBAC (`Owner`/`Member`/`Guest`), `SlidingWindowRateLimiter` (5 політик), `IdempotencyMiddleware`, RFC 9457. **Прогалини:** хост-порт `8089` обходить Nginx; `UseForwardedHeaders` довіряє всьому RFC 1918 (включно з Docker NAT `172.x.0.1`); хардкодний fallback `JWT_SECRET` у `compose.yaml:99`; відсутній rate limit на `/households/join` та мутаціях Потоку 2. |
| **`TB-03`** | **Application / Data Store Boundary** | `ediens-api` $\leftrightarrow$ `ediens-postgres` / `ediens-redis` | Application Core $\to$ Stateful Data Layer | Окремі протоколи (`Npgsql` / `RESP`), параметризований EF Core 8 LINQ, `CHECK` інваріанти БД, `xmin` OCC, ізольована bridge-мережа `ediens-network`. **Прогалини:** відкриті на `0.0.0.0` хост-порти `5432` (дефолтний пароль) і `6379` (без пароля); fail-open відкликання JWT при падінні Redis; відсутній незмінний аудит-лог. |
| **`TB-04`** | **Internal Core / External SaaS Boundary** | `ediens-api` $\leftrightarrow$ `Google Gemini API` / `Open Food Facts API` | Trusted Core $\to$ Untrusted External Internet | Outbound HTTPS (TLS), фіксований `OpenFoodFacts:BaseUrl`, `ResponseJsonSchema`, `Math.Clamp` на чеках, таймаути (`4s` OFF / `5..120s` Gemini), серверний `GEMINI_API_KEY`. **Прогалини:** передача неочищених фото чеків/страв із PII та EXIF у Gemini без згоди/DPA; перевірка MIME лише за клієнтським `Content-Type` без magic bytes. |
| **`TB-05`** | **CI/CD & Admin Control Plane Boundary** | `GitHub Actions` / `Admin` $\leftrightarrow$ `Tailscale VPN` $\leftrightarrow$ `Homeserver Host` | External CI Runner $\to$ Production Host OS | Tailscale OAuth (`tag:ci`), обов'язковий gate `needs: verify` (`./scripts/verify.sh`), `/opt/ediens/.env` (`chmod 600`). **Прогалини:** `StrictHostKeyChecking=no`; баг умови гілки `ci-cd.yml:56`; непінені Docker-образи та Actions без CVE-сканування; відкриті `9090/9093/3000` (`admin/admin`). |

### 1.2 Каталог типів зв'язків між компонентами (`L-01` .. `L-10`)

| ID | Компоненти (`Джерело` $\to$ `Приймач`) | Тип зв'язку та протокол | Межа довіри | Дані та автентифікація у каналі | Загрози, прив'язані до зв'язку |
| :-: | :--- | :--- | :---: | :--- | :--- |
| **`L-01`** | `React 19 PWA` $\leftrightarrow$ `ediens-web (Nginx)` | **Sync HTTP/1.1 REST & Multipart** (`:8088 -> :80`; HTTPS за зовнішнім проксі) | **`TB-01`** | JSON DTO, `Bearer JWT`, `ediens_refresh_token` cookie, `Idempotency-Key`, `If-Match`, фото до 10 MB | `T-04`, `T-07`, `T-10`, `T-12`, `T-16`, `T-17`, `T-18`, `T-19`, `T-01`, `T-06`, `T-09` |
| **`L-02`** | `ediens-web (Nginx)` $\leftrightarrow$ `ediens-api` | **Sync HTTP/1.1 Reverse Proxy** (`proxy_pass :8080`, `keep-alive`) | **`TB-02`** | `X-Forwarded-For/Proto`, `traceparent`, затертий `X-User-Id`, Bearer JWT, RFC 9457 відповіді | `T-08`, `T-16`, `T-17`, `T-18`, `T-10`, `T-13`, `T-03`, `T-05`, `T-11` |
| **`L-03`** | `Direct Client` $\leftrightarrow$ `ediens-api` *(bypass)* | **Direct Host TCP/HTTP** (`0.0.0.0:8089 -> :8080` у `compose.yaml:103`) | **`TB-01` + `TB-02`** | Прямий HTTP-трафік до Kestrel в обхід Nginx через Docker NAT (`172.x.0.1`) | `T-02`, `T-14`, `T-18` (обхід Nginx ACL на `/metrics` та спуфінг `X-Forwarded-For`) |
| **`L-04`** | `ediens-api` $\leftrightarrow$ `ediens-postgres` | **Sync TCP/5432 PostgreSQL Wire** (`EF Core 8 / Npgsql Pool`) | **`TB-03`** | Параметризований SQL, PII (`users`, `meal_logs`), `Argon2id`, `TokenHash`, інвайт-коди, інвентар | `T-16`, `T-17`, `T-13`, `T-21`, `T-01`, `T-03`, `T-09`, `T-11` |
| **`L-05`** | `ediens-api` $\leftrightarrow$ `ediens-redis` | **Sync TCP/6379 RESP** (`StackExchange.Redis`, prefix `Ediens:`) | **`TB-03`** | `jwt:revoked_*` (15m), `idempotency:*` (24h), кеш штрих-кодів (24h) та AI JSON (10m) | `T-04` (fail-open вікно відкликання JWT), `T-02` (відкритий Redis без пароля) |
| **`L-06`** | `ediens-api` $\leftrightarrow$ `Google Gemini API` | **Outbound Sync HTTPS (TLS 1.3)** (`Google.GenAI` SDK 2.2.0) | **`TB-04`** | `GEMINI_API_KEY`, сирі байти фото чеків/страв (з EXIF/PII), `hint`, каталог (до 400 позицій), JSON | `T-12` (передача PII/EXIF), `T-07` (підроблені файли / квота), `T-06` (Prompt Injection) |
| **`L-07`** | `ediens-api` $\leftrightarrow$ `Open Food Facts` | **Outbound Sync HTTPS** (`HttpClient`, timeout `4s`) | **`TB-04`** | Валідований EAN-8/13 `{code}`, JSON метадані КБЖВ продукту | `T-01` (SSRF/Path Traversal — закрито Regex + fixed `BaseUrl`), DoS зовнішнього API |
| **`L-08`** | `ediens-prometheus` $\leftrightarrow$ `ediens-api` | **Internal HTTP Pull Scrape** (`GET :8080/metrics` кожні `5s`) | **`TB-02` / Internal** | Prometheus text metrics (`ediens_api_up`, CPU, RAM) | `T-14` (витік метрик через `:8089`), `T-02` (доступ до `:9090`/`:9093`/`:3000`) |
| **`L-09`** | `GitHub Actions` $\to$ `Tailscale` $\to$ `Host` | **Encrypted WireGuard Tunnel + SSH** (`tag:ci`, `ubuntu-latest` $\to$ `/opt/ediens`) | **`TB-05`** | `TS_OAUTH_*`, `GEMINI_API_KEY`, `GITHUB_TOKEN`, `.env` (`chmod 600`), Docker build/deploy | `T-08` (відсутній синк `JWT_SECRET`), `T-15` (SSH MITM + `ci-cd.yml:56`), `T-20` (Supply Chain), `T-21` |
| **`L-10`** | `External / Local Net` $\leftrightarrow$ `Host Ports` | **Direct TCP Host Exposure** (`0.0.0.0:{5432,6379,8089,9090,9093,3000}`) | **`TB-03` / `TB-05`** | Прямий TCP-доступ до PG (`ediens_secure_password`), Redis (без пароля), Grafana (`admin/admin`) | `T-02` (Critical), `T-14` |

### 1.3 Загальна DFD-діаграма рівня 0 (System Data Flow Diagram & Trust Boundaries)

> **Нотація DFD (Yourdon-DeMarco):** `[Прямокутник]` — зовнішня сутність (External Entity / Actor); `(["Закруглений блок"])` — процес (Process); `[("Циліндр")]` — сховище даних (Data Store); пунктирний контур — межа довіри (Trust Boundary); стрілки — іменовані потоки даних.

```mermaid
flowchart TB
    subgraph ZoneUntrusted ["Зона 0: Untrusted External Entities"]
        EE_User["External Entity: React 19 PWA / User"]
        EE_Attacker["External Entity: Unauthenticated Network Client"]
    end

    subgraph TB1 ["Trust Boundary TB-01: DMZ / Edge Ingress"]
        P_Nginx(["P1: ediens-web Nginx :8088->:80\nStatic SPA, Proxy /api/*, /metrics ACL"])
    end

    subgraph TB2 ["Trust Boundary TB-02: Application Core (.NET 8)"]
        P_Api(["P2: ediens-api :8080\n10 Vertical Slices, JWT HS256, RBAC,\nRateLimiter, Idempotency, RFC 9457"])
    end

    subgraph TB3 ["Trust Boundary TB-03: Stateful Data Stores"]
        DS_PG[("DS1: PostgreSQL 17 :5432\n18 Tables, Argon2id, xmin OCC, CHECK")]
        DS_Redis[("DS2: Redis 7 AOF :6379\nJWT Revocation, Idempotency, AI/EAN Cache")]
    end

    subgraph TB4 ["Trust Boundary TB-04: External SaaS APIs"]
        EE_Gemini["External Entity: Google Gemini Vision API"]
        EE_OFF["External Entity: Open Food Facts API"]
    end

    subgraph TB5 ["Trust Boundary TB-05: CI/CD & Observability Control Plane"]
        EE_GH["External Entity: GitHub Actions Runner"]
        P_TS(["P3: Tailscale WireGuard VPN + SSH"])
        DS_Env[("DS3: /opt/ediens/.env + compose.yaml")]
        P_Mon(["P4: Prometheus :9090 / Alertmanager :9093 / Grafana :3000"])
    end

    EE_User <-->|"L-01: JSON/Multipart, JWT, Refresh Cookie"| P_Nginx
    P_Nginx <-->|"L-02: Proxied HTTP + XFF + TraceParent"| P_Api
    EE_Attacker <-.->|"L-03: Direct HTTP Bypass :8089 (Docker NAT)"| P_Api
    EE_Attacker <-.->|"L-10: Direct TCP :5432/:6379/:9090/:3000"| TB3
    EE_Attacker <-.->|"L-10: Direct HTTP :9090/:9093/:3000"| P_Mon
    P_Api <-->|"L-04: Parameterized SQL / Rows"| DS_PG
    P_Api <-->|"L-05: RESP Keys / JSON Values"| DS_Redis
    P_Api <-->|"L-06: Raw Image Bytes + Hint / Structured JSON"| EE_Gemini
    P_Api <-->|"L-07: EAN-8/13 / Product Macros JSON"| EE_OFF
    P_Mon -->|"L-08: GET /metrics (5s Pull)"| P_Api
    EE_GH -->|"L-09: Tailscale OAuth + Code/Secrets"| P_TS
    P_TS -->|"L-09: Write .env + docker compose up"| DS_Env
    DS_Env -.->|"Env Vars (incl. JWT_SECRET fallback)"| P_Api

    style TB1 stroke-dasharray: 6 4
    style TB2 stroke-dasharray: 6 4
    style TB3 stroke-dasharray: 6 4
    style TB4 stroke-dasharray: 6 4
    style TB5 stroke-dasharray: 6 4
```

---

## 2. Моделювання загроз (DFD + STRIDE) для 5 потоків проєкту

Кожен потік змодельовано у вигляді **Data Flow Diagram (DFD)** із пронумерованими потоками даних (`DF-*`) та повним покриттям усіх **6 категорій STRIDE** (`5 × 6 = 30` записів аналізу).

### 2.1 Потік 1: Автентифікація, JWT/Refresh сесії, інвайт-коди та RBAC домогосподарств
**Ендпоінти:** `POST /api/v1/auth/{register,login,refresh,logout,logout-all}`, `GET/PATCH /api/v1/auth/me`, `/api/v1/households/*` (включно з `POST /api/v1/households/join` та `POST /api/v1/households/{id}/invite-code/regenerate`).  
**Задіяні зв'язки та межі:** `L-01` (`TB-01`), `L-02` (`TB-02`), `L-03` (`TB-01+TB-02`), `L-04` (`TB-03`), `L-05` (`TB-03`), `L-09` (`TB-05`).

```mermaid
flowchart LR
    EE_Client["External Entity:\nReact 19 PWA / Attacker"]

    subgraph TB1 ["TB-01: DMZ Proxy"]
        P_Nginx(["P1.1: Nginx :8088->:80\nstrip X-User-Id, XFF append"])
    end

    subgraph TB2 ["TB-02: Application Core (.NET 8)"]
        P_MW(["P1.2: ForwardedHeaders + RateLimiter\nauth-login 5/60s, auth-sensitive 15/60s"])
        P_Auth(["P1.3: AuthEndpoints + JwtTokenService\nArgon2id, HS256, RTR, Lockout 10/15m"])
        P_HH(["P1.4: HouseholdEndpoints + AccessValidator\nOwner/Member/Guest, Static InviteCode"])
    end

    subgraph TB3 ["TB-03: Stateful Data Stores"]
        DS_Users[("DS1.1: users, refresh_tokens")]
        DS_HH[("DS1.2: households, household_members")]
        DS_Rev[("DS1.3: Redis jwt:revoked_* 15m")]
        DS_Cfg[("DS1.4: compose.yaml JWT_SECRET fallback")]
    end

    EE_Client -->|"DF-1.1 (L-01): Credentials / InviteCode / Cookie"| P_Nginx
    P_Nginx -->|"DF-1.2 (L-02): Proxied Request + XFF"| P_MW
    EE_Client -.->|"DF-1.3 (L-03): Direct :8089 + Spoofed XFF"| P_MW
    P_MW --> P_Auth
    P_MW --> P_HH
    P_Auth -->|"DF-1.4 (L-04): Argon2 Verify / TokenHash / Lockout"| DS_Users
    P_Auth -->|"DF-1.5 (L-05): Set/Check Revocation Key"| DS_Rev
    DS_Cfg -.->|"DF-1.6: Hardcoded HS256 Key"| P_Auth
    P_HH -->|"DF-1.7 (L-04): InviteCode Lookup / Insert Member"| DS_HH
    P_Auth -->|"DF-1.8 (L-02->L-01): JWT + HttpOnly Cookie / 401/429"| EE_Client

    style TB1 stroke-dasharray: 6 4
    style TB2 stroke-dasharray: 6 4
    style TB3 stroke-dasharray: 6 4
```

- **Spoofing (`L-01`, `L-02`, `L-03`, `L-09`):**
  1. **Критична прогалина (`T-08`, `[Open]`):** `compose.yaml:99` задає відкритий fallback `JWT_SECRET` (`EdiensSecretKeyLongEnoughForHMACSHA256Security2026!`, 52 байти), а `ci-cd.yml` не синхронізує `JWT_SECRET` у `.env`. Через це перевірка fail-fast у `Program.cs:54-60` **ніколи не спрацьовує** у Compose-деплої — будь-хто може підробити валідний JWT для будь-якого `UserId`.
  2. **Перехоплення токенів (`T-04`, `[Partially Mitigated]`):** `HttpOnly`/`SameSite=Strict`, Access TTL `15m`, RTR (`FamilyId`) та заборона `localStorage` (`verify.sh`) реалізовані, але без зовнішнього TLS перед `L-01` (`:8088`) cookie передається з `Secure = false`, а при падінні Redis (`Program.cs:132-135, 157-160`) відкликані JWT працюють fail-open до 15 хв.
  3. **Спуфінг `X-Forwarded-For` (`T-18`, `[Open]`):** `Program.cs:209-213` довіряє всім підмережам RFC 1918 (включно з Docker NAT-шлюзом `172.x.0.1` при зверненні на `:8089`), а `nginx.conf:98` використовує `$proxy_add_x_forwarded_for`, що дозволяє підмінювати IP клієнта та обходити IP-ліміти.
  4. **Підміна `X-User-Id` (`T-05`, `[Implemented]`):** `UserContext` ігнорує заголовки і читає `sub` виключно з підписаного JWT; Nginx додатково затирає `X-User-Id ""`.
- **Tampering (`L-01`, `L-02`):** Підробка JWT claims (`sub`, `sid`, `sstamp`) блокується `HS256` + валідацією `Issuer`/`Audience`/`Lifetime` (`ClockSkew=30s`), але лише за умови усунення публічного fallback-секрету (`T-08`). У клієнтському SPA відсутній `Content-Security-Policy`, а баг успадкування `add_header` у `nginx.conf:60-63` скидає `X-Content-Type-Options`/`X-Frame-Options` на `/` (`T-19`, `[Open]`).
- **Repudiation (`L-04`):** Таблиця `refresh_tokens` фіксує `CreatedByIp`, `UserAgent`, `RevokedAt`, `RevokedReason`, а `users` — `LastLoginAt` та `FailedLoginAttempts`, але це **звичайні змінювані колонки БД**, а не незмінний журнал аудиту (події входу, зміни ролей, регенерації інвайт-коду чи видалення домогосподарства каскадно стираються або перезаписуються) (`T-21`, `[Open]`).
- **Information Disclosure (`L-04`, `L-10`, `L-01`):** Паролі захищені **Argon2id** (`65536 KB`, 3 ітерації, 4 потоки), але відкритий порт `:5432` із дефолтним паролем (`T-02`, `[Open]`) відкриває прямий дамп БД. Додатково `AuthEndpoints.cs:189-199` повертає `429 AccountLockout` лише для існуючих email (проти `401` для неіснуючих після `VerifyDummy`), створюючи канал енумерації акаунтів (`T-17`, `[Open]`), а `GET /households` показує `InviteCode` усім `Member`, не лише `Owner` (`HouseholdEndpoints.cs:560`).
- **Denial of Service (`L-01`, `L-02`, `L-03`):**
  1. **Цільове блокування чужого акаунта (`T-17`, `[Open]`):** `AuthEndpoints.cs:204-208` блокує акаунт на 15 хв після 10 невдалих спроб глобально за `Email` (без прив'язки до IP/прогресивної затримки). Знаючи email жертви, зловмисник може нескінченно утримувати акаунт заблокованим.
  2. **Обхід brute-force/Argon2id ліміту (`T-18`, `[Open]`):** Захист `auth-login` (`5/60s` per IP) обходиться через підроблений `X-Forwarded-For` на `L-03 :8089`, що відкриває CPU/RAM-атаку на Argon2id (64 MB/запит).
- **Elevation of Privilege (`L-01`, `L-02`, `L-04`):**
  1. **Найбільша пропущена бізнес-вразливість — статичний інвайт-код (`T-16`, `[Open]`):** `POST /api/v1/households/join` (`HouseholdEndpoints.cs:268-328`) не має **жодного rate limit**, 8-символьний код не має **терміну дії (TTL)** та ліміту використань, а кожен, хто пред'явив код (зокрема й анонімно через `POST /api/v1/auth/register` у `AuthEndpoints.cs:57-72`), миттєво отримує роль **`Member` із повним правом запису** без підтвердження від `Owner`!
  2. **Рольова модель для існуючих учасників (`T-03`, `T-11`, `[Implemented]`):** `HouseholdAccessValidator` коректно блокує доступ чужих користувачів (IDOR) та мутації від `Guest` (покрито `RbacAndIdorSecurityTests` і `MultiTenantSecurityTests`).

---

### 2.2 Потік 2: Інвентар (FEFO), приготування рецептів (`1-Click Cook`), `PreparedDishes` та трекінг КБЖВ
**Ендпоінти:** `/api/v1/inventory/items/*`, `POST /api/v1/recipes/{id}/cook`, `/api/v1/households/{id}/planned-recipes/*`, `/api/v1/households/{id}/prepared-dishes/*`, `POST /api/v1/meals/log`, `POST /api/v1/households/{id}/meals/eat`.  
**Задіяні зв'язки та межі:** `L-01` (`TB-01`), `L-02` (`TB-02`), `L-04` (`TB-03`), `L-05` (`TB-03`).

```mermaid
flowchart LR
    EE_Client["External Entity:\nReact 19 PWA (Owner/Member/Guest)"]

    subgraph TB1 ["TB-01: DMZ Proxy"]
        P_Nginx(["P2.1: Nginx :8088->:80\nForward Idempotency-Key & If-Match"])
    end

    subgraph TB2 ["TB-02: Application Core (.NET 8)"]
        P_Idem(["P2.2: IdempotencyMiddleware\nSHA-256 Body Hash + In-Flight Lock"])
        P_Slices(["P2.3: Inventory / Recipe / PreparedDish / Meal\nHouseholdAccessValidator, xmin OCC on Inventory"])
    end

    subgraph TB3 ["TB-03: Stateful Data Stores"]
        DS_PG[("DS2.1: PostgreSQL 17\ninventory_items, prepared_dishes,\nmeal_logs, outbox_messages, idempotency_records")]
        DS_Redis[("DS2.2: Redis 7\nEdiens:idempotency:* 24h")]
    end

    EE_Client -->|"DF-2.1 (L-01): Mutation JSON + JWT + Headers"| P_Nginx
    P_Nginx -->|"DF-2.2 (L-02): Proxied Request"| P_Idem
    P_Idem -->|"DF-2.3 (L-05): Lookup/Store SHA-256 Response"| DS_Redis
    P_Idem --> P_Slices
    P_Slices -->|"DF-2.4 (L-04): RBAC Check + ACID Tx + CHECK >= 0"| DS_PG
    DS_PG -->|"DF-2.5 (L-04): Updated Rows + xmin ETag"| P_Slices
    P_Slices -->|"DF-2.6 (L-02->L-01): 200/201/409/422 + ETag"| EE_Client

    style TB1 stroke-dasharray: 6 4
    style TB2 stroke-dasharray: 6 4
    style TB3 stroke-dasharray: 6 4
```

- **Spoofing (`L-01`, `L-02`):** Спроба списати запаси чужого домогосподарства блокується `HouseholdAccessValidator` (`T-03`, `[Implemented]`), але лише якщо JWT не підроблений через відкритий `JWT_SECRET` (`T-08`, `[Open]`) або користувач не приєднався через статичний інвайт-код (`T-16`, `[Open]`).
- **Tampering (`L-01`, `L-04`, `L-05`):**
  - Double-spend на `POST /cook` та `/meals/log` закрито `IdempotencyMiddleware` (SHA-256 хеш тіла), `uq_meal_logs_idempotency` і БД `CHECK ("Quantity" >= 0)` (`T-09`, `[Implemented]`).
  - Lost Update на `inventory_items` закрито через `xmin` OCC + `If-Match` $\to$ `409 Conflict`, **але** на `PATCH /prepared-dishes/{dishId}` у `PreparedDishEndpoints` заголовок `If-Match`/`ETag` не перевіряється, попри наявність `IsRowVersion()` у БД (`T-13`, `[Partially Mitigated]`).
- **Repudiation (`L-04`):** Поля `PreparedByUserId`, `UserId`, `UpdatedAt` є змінюваними стовпцями БД і не утворюють захищеного від підробки журналу аудиту (наприклад, видалення запису чи домогосподарства стирає історію дій) (`T-21`, `[Open]`).
- **Information Disclosure (`L-02`, `L-04`):** `EdiensExceptionHandlerMiddleware` санітизує всі винятки в RFC 9457 без `StackTrace`, а `HouseholdAccessValidator` блокує міждомогосподарчий IDOR (`T-03`, `[Implemented]`).
- **Denial of Service (`L-01`, `L-02`):** Політика `sliding` (`120 req/60s`) підключена лише до `GET /recipes/recommendations` та auth-маршрутів; на бізнес-мутаціях (`POST /cook`, `POST/PATCH /inventory`, `/meals/log`) rate limit відсутній (`T-10`, `[Partially Mitigated]`).
- **Elevation of Privilege (`L-02`, `L-04`):** Мутації для ролі `Guest` заблоковано через `HouseholdAccessValidator.CanMutateAsync` (`T-11`, `[Implemented]`).

---

### 2.3 Потік 3: AI Vision — аналіз фото страв і чеків через Google Gemini API
**Ендпоінти:** `POST /api/v1/ai/meals/analyze-photo`, `POST /api/v1/households/{id}/shopping-list/receipt/analyze`, `POST /api/v1/households/{id}/shopping-list/receipt/commit`.  
**Задіяні зв'язки та межі:** `L-01` (`TB-01`), `L-02` (`TB-02`), `L-04` & `L-05` (`TB-03`), `L-06` (`TB-04`).

```mermaid
flowchart LR
    EE_User["External Entity:\nReact 19 PWA (Photo Upload + Hint)"]

    subgraph TB1 ["TB-01: DMZ Proxy"]
        P_Nginx(["P3.1: Nginx\nclient_max_body_size 10m"])
    end

    subgraph TB2 ["TB-02: Application Core (.NET 8)"]
        P_Ai(["P3.2: AiEndpoints + GeminiVisionService\nai-vision 15/60s, MaxImageBytes 8MB,\nClient Content-Type Check (no magic bytes),\nResponseJsonSchema + Math.Clamp"])
    end

    subgraph TB4 ["TB-04: External Untrusted LLM"]
        EE_Gemini["External Entity:\nGoogle Gemini Vision API"]
    end

    subgraph TB3 ["TB-03: Stateful Data Stores"]
        DS_PG[("DS3.1: PostgreSQL 17\nproducts, inventory_items,\nproduct_receipt_aliases")]
        DS_Redis[("DS3.2: Redis 7\nai:meal-photo:*, ai:receipt:* 10m")]
    end

    EE_User -->|"DF-3.1 (L-01): Multipart Image <= 10MB + Hint"| P_Nginx
    P_Nginx -->|"DF-3.2 (L-02): Streamed Form Data"| P_Ai
    P_Ai -->|"DF-3.3 (L-05): SHA-256 Cache Lookup/Set"| DS_Redis
    P_Ai -->|"DF-3.4 (L-06): Unredacted Image Bytes + EXIF + Prompt + API Key"| EE_Gemini
    EE_Gemini -->|"DF-3.5 (L-06): Structured JSON Output"| P_Ai
    P_Ai -->|"DF-3.6 (L-04): Catalog Read / Confirmed Commit Tx"| DS_PG
    P_Ai -->|"DF-3.7 (L-02->L-01): Preview JSON / Commit Summary"| EE_User

    style TB1 stroke-dasharray: 6 4
    style TB2 stroke-dasharray: 6 4
    style TB3 stroke-dasharray: 6 4
    style TB4 stroke-dasharray: 6 4
```

- **Spoofing (`L-01`, `L-06`):** Неавторизований доступ до серверного `GEMINI_API_KEY` заблоковано обов'язковою JWT-авторизацією (`protectedApi`) та серверним зберіганням ключа (залежить від закриття `T-08`).
- **Tampering (`L-01` $\to$ `L-06` $\to$ `L-04`):**
  1. **Prompt Injection (`T-06`, `[Implemented]` із застереженням):** `ResponseJsonSchema` з `enum`, `Math.Clamp` (`0..1000` kcal, `0..100` P/F/C) на чеках, `MaxQuantity=100000`/`MaxProductNameLength=255` на `/receipt/commit` і Human-in-the-Loop перед записом у БД. *(Незначний залишковий ризик: `hint` у `AiEndpoints.cs:70` не має обмеження довжини, а фото страв використовує `Math.Max(0, ...)` без верхньої межі).*
  2. **Підробка MIME-типу (`T-07`, `[Partially Mitigated]`):** `AiEndpoints.cs:854-868` (`ReadAndValidateImageAsync`) довіряє **виключно клієнтському заголовку `file.ContentType`** без перевірки сигнатур magic bytes (`FF D8 FF`, `89 50 4E 47`, `RIFF..WEBP`, `ftypheic`), дозволяючи завантажувати довільні неграфічні/поліглотні файли до 8 MB у RAM та надсилати їх у Gemini.
- **Repudiation (`L-04`):** Таблиця `product_receipt_aliases` зберігає змінювані колонки `RawReceiptText`, `CreatedAt`, `LastUsedAt`, які перезаписуються при повторному коміті (`AiEndpoints.cs:689-691`) і не ведуть історію змін (`T-21`, `[Open]`).
- **Information Disclosure (`L-05`, `L-06`):**
  - Сирі фото не зберігаються на диску/в БД (0 с), а Redis-кеш JSON ізольовано за `userId`/`householdId` із TTL `10m`.
  - **Відкрита загроза передачі PII в Gemini (`T-12`, `[Partially Mitigated]`):** Сирі фото чеків (останні цифри платіжних карток, адреси магазинів, номери лояльності, телефони, касири) та фото страв із **EXIF/GPS-метаданими** надсилаються напряму у зовнішній сервіс Google Gemini по `L-06` без видалення EXIF, без попередження/згоди користувача на передачу даних третій стороні та без зафіксованого DPA / zero-retention політики.
- **Denial of Service (`L-01`, `L-06`):** `ai-vision` (`15 req/60s`), `client_max_body_size 10m`, `MaxImageBytes` (8 MB), `MaxCatalogItemsInPrompt = 400`, `MaxOutputTokens` (700/2500) та SHA-256 кеш повторів реалізовані, проте відсутність перевірки magic bytes дозволяє спамити довільним сміттям до 8 MB із підробленим `Content-Type: image/jpeg` (`T-07`, `[Partially Mitigated]`).
- **Elevation of Privilege (`L-02`, `L-04`):** Коміт чека в чуже домогосподарство або роллю `Guest` заблоковано `HouseholdAccessValidator.CanMutateAsync` (`T-03`, `T-11`, `[Implemented]`).

---

### 2.4 Потік 4: Пошук штрих-кодів (Open Food Facts) та офлайн-синхронізація списку покупок
**Ендпоінти:** `GET /api/v1/products/barcode/{code}`, `POST /api/v1/households/{id}/shopping-list/{sync,transfer-to-inventory,sync-from-planned}`.  
**Задіяні зв'язки та межі:** `L-01` (`TB-01`), `L-02` (`TB-02`), `L-04` & `L-05` (`TB-03`), `L-07` (`TB-04`).

```mermaid
flowchart LR
    EE_Mobile["External Entity:\nReact 19 PWA (Barcode / Offline Sync)"]

    subgraph TB1 ["TB-01: DMZ Proxy"]
        P_Nginx(["P4.1: Nginx :8088->:80"])
    end

    subgraph TB2 ["TB-02: Application Core (.NET 8)"]
        P_Prod(["P4.2: ProductEndpoints\nRegex ^\\d{8,13}$, barcode RL 30/60s"])
        P_Shop(["P4.3: ShoppingListEndpoints\nHouseholdAccessValidator, LWW Version"])
    end

    subgraph TB3 ["TB-03: Stateful Data Stores"]
        DS_PG[("DS4.1: PostgreSQL 17\nproducts, shopping_list_items")]
        DS_Redis[("DS4.2: Redis 7\nproduct:barcode:* 24h")]
    end

    subgraph TB4 ["TB-04: External Catalog"]
        EE_OFF["External Entity:\nOpen Food Facts API (Fixed BaseUrl)"]
    end

    EE_Mobile -->|"DF-4.1 (L-01): EAN Code / Sync Batch + JWT"| P_Nginx
    P_Nginx -->|"DF-4.2 (L-02): Proxied REST"| P_Prod
    P_Nginx -->|"DF-4.3 (L-02): Proxied Sync Batch"| P_Shop
    P_Prod -->|"DF-4.4 (L-05): Cache Hit/Miss 24h"| DS_Redis
    P_Prod -->|"DF-4.5 (L-07): HTTPS GET /product/{code}.json (4s)"| EE_OFF
    EE_OFF -->|"DF-4.6 (L-07): Product Nutrition JSON"| P_Prod
    P_Prod -->|"DF-4.7 (L-04): Parameterized LINQ Read/Upsert"| DS_PG
    P_Shop -->|"DF-4.8 (L-04): Transactional LWW Merge"| DS_PG
    P_Shop -->|"DF-4.9 (L-02->L-01): Merged List JSON"| EE_Mobile

    style TB1 stroke-dasharray: 6 4
    style TB2 stroke-dasharray: 6 4
    style TB3 stroke-dasharray: 6 4
    style TB4 stroke-dasharray: 6 4
```

- **Spoofing (`L-07`, `L-01`):** Підміна зовнішнього каталогу унеможливлена фіксованим `OpenFoodFacts:BaseUrl` із серверної конфігурації; автентифікація клієнта забезпечується JWT.
- **Tampering (`L-01` $\to$ `L-04` / `L-07`):** SQL-ін'єкція та SSRF / Path Traversal у `{code}` повністю заблоковані `[GeneratedRegex(@"^\d{8,13}$")]` до будь-якого SQL/HTTP виклику + параметризованим EF Core LINQ (`T-01`, `[Implemented]`). Рендеринг зовнішніх назв продуктів у SPA потребує `CSP` як defense-in-depth проти XSS (`T-19`, `[Open]`).
- **Repudiation (`L-04`):** `AddedByUserId`, `Version`, `UpdatedAt` у `shopping_list_items` є змінюваними колонками БД (останній запис LWW перезаписує попередній стан без журналу змін) (`T-21`, `[Open]`).
- **Information Disclosure (`L-02`, `L-04`):** IDOR на `/shopping-list/*` закрито `HouseholdAccessValidator` (`T-03`, `[Implemented]`).
- **Denial of Service (`L-01`, `L-07`):** Ліміт `barcode` (`30 req/60s` per user/IP), Redis-кеш `24h` і таймаут `4s` захищають зовнішній API; для маршрутів `/shopping-list/sync` глобальний rate limit відсутній (`T-10`), а IP-fallback лімітера вразливий до спуфінгу `XFF` (`T-18`).
- **Elevation of Privilege (`L-02`, `L-04`):** `Guest` не може модифікувати список покупок (`T-11`, `[Implemented]`).

---

### 2.5 Потік 5: Спостережуваність (`/metrics`, `/swagger`, `/health`), Supply Chain та CI/CD-деплой
**Компоненти:** `infra/nginx/nginx.conf`, `Program.cs`, `.github/workflows/ci-cd.yml`, `Dockerfile`, `compose.yaml`, `compose.monitoring.yaml`, `Ediens.Api.csproj`, `src/ediens-web/package.json`.  
**Задіяні зв'язки та межі:** `L-03` (`TB-01+TB-02`), `L-08` (`TB-02`/Internal), `L-09` (`TB-05`), `L-10` (`TB-03`/`TB-05`).

```mermaid
flowchart LR
    EE_Dev["External Entity:\nGit Repo / NuGet / npm / Docker Hub"]
    EE_Net["External Entity:\nExternal Network Scanner"]

    subgraph TB5_CI ["TB-05: CI/CD & VPN Control Plane"]
        P_GH(["P5.1: GitHub Actions\nverify.sh -> deploy\n(unpinned @v4/@v3, ci-cd.yml:56 bug)"])
        P_TS(["P5.2: Tailscale WireGuard VPN\nOAuth tag:ci + SSH StrictHostKeyChecking=no"])
    end

    subgraph TB_Host ["Production Host (/opt/ediens)"]
        DS_Env[("DS5.1: /opt/ediens/.env 600\n+ compose.yaml (hardcoded JWT_SECRET)")]
        P_Api(["P5.3: ediens-api :8089->:8080\n/health, /metrics (no auth)"])
        P_Mon(["P5.4: Prometheus :9090\nAlertmanager :9093 / Grafana :3000"])
        DS_Data[("DS5.2: PG :5432 / Redis :6379")]
    end

    EE_Dev -->|"DF-5.1: Code Push + Mutable Packages/Base Images"| P_GH
    P_GH -->|"DF-5.2 (L-09): GEMINI_API_KEY + Deploy Script"| P_TS
    P_TS -->|"DF-5.3 (L-09): Write .env + git reset + compose up"| DS_Env
    DS_Env -->|"DF-5.4: Runtime Env + Compose Config"| P_Api
    P_Mon -->|"DF-5.5 (L-08): GET /metrics (5s Pull)"| P_Api
    EE_Net <-.->|"DF-5.6 (L-03/L-10): Direct Access :8089/:5432/:6379/:9090/:3000"| P_Api
    EE_Net <-.->|"DF-5.7 (L-10): Direct TCP/HTTP"| DS_Data
    EE_Net <-.->|"DF-5.8 (L-10): Direct HTTP (admin/admin)"| P_Mon

    style TB5_CI stroke-dasharray: 6 4
    style TB_Host stroke-dasharray: 6 4
```

- **Spoofing (`L-09`):** `StrictHostKeyChecking=no` і `UserKnownHostsFile=/dev/null` у `.github/workflows/ci-cd.yml:71,86` дозволяють підміну SSH-хоста при деплої (MITM навіть усередині VPN-сегмента) (`T-15`, `[Partially Mitigated]`).
- **Tampering (`L-09`, Build Supply Chain):**
  1. У `ci-cd.yml:56` відсутність дужок у виразі `(push || workflow_dispatch) && ref == main || ref == develop` призводить до запуску job `deploy` на будь-яку подію в `develop` (включно з PR!) (`T-15`, `[Partially Mitigated]`).
  2. **Supply Chain (`T-20`, `[Open]`):** GitHub Actions прив'язані до змінних тегів (`@v4`, `@v3`) замість commit SHA; Docker-образи (`postgres:17-alpine`, `redis:7-alpine`, `dotnet/aspnet:8.0`, `node:22-alpine`, `nginx:1.27-alpine`) без SHA-256 digest; `package.json` містить caret-діапазони (`^`), відсутній `packages.lock.json` для .NET та жодного автоматичного CVE/SBOM-сканування (`dotnet list package --vulnerable`, `npm audit`, Trivy) у `verify`.
- **Repudiation (`L-09`, `L-08`):** Деплой виконується під спільним `SERVER_USER` через `git reset --hard origin/main` без підписаних commit/SLSA-атестацій та без незмінного журналу змін конфігурації `/opt/ediens/.env` на хості (`T-21`, `[Open]`).
- **Information Disclosure (`L-03`, `L-08`, `L-10`, `L-09`):**
  1. Відкриті на `0.0.0.0` порти `5432` (PG із дефолтним `ediens_secure_password`), `6379` (Redis без пароля), `9090` (Prometheus), `9093` (Alertmanager) та `3000` (Grafana `admin/admin`) відкривають прямий доступ до даних та метрик (`T-02`, `[Open]`).
  2. Хост-порт `8089` (`L-03`) віддає `/metrics` напряму без проходження RFC 1918 ACL у `nginx.conf` (`T-14`, `[Partially Mitigated]`), хоча `/swagger` у Production вимкнено.
  3. Захардкоджений fallback `JWT_SECRET` у `compose.yaml:99` є публічним у Git-репозиторії (`T-08`, `[Open]`).
- **Denial of Service (`L-03`, `L-08`, `L-10`):** Неавтентифікований доступ до `Redis :6379` дозволяє виконати `FLUSHALL` або вичерпати пам'ять (`T-02`); флуд на публічний `GET /health` через `:8089` навантажує пул з'єднань PostgreSQL (`CanConnectAsync()` без rate limit) (`T-14`).
- **Elevation of Privilege (`L-09`, `L-10`):** Компрометація залежності під час збірки (`T-20`), запуск деплою з неперевіреної гілки `develop` (`T-15`) або прямий доступ до PG/Redis/Grafana з дефолтними обліковими даними (`T-02`) надає зловмиснику контроль над продакшн-даними або контейнерами хоста.

---

## 3. План мітигації загроз (Residual-Risk Mitigation Plan)

Усього змодельовано **21 загрозу (`T-01` .. `T-21`)**, які розділено на дві окремі таблиці:
- **Розділ 3.1 — Активний план мітигації (15 відкритих / частково закритих загроз):** відсортовано **строго за спаданням залишкового ризику (Residual CVSS v3.1 ↓)** — **2 Critical (P0), 4 High (P1), 7 Medium (P2), 2 Low (P3)**. Кожен рядок містить точні вектори CVSS v3.1 (Base та Residual), пріоритет, відповідального, термін (SLA), конкретні дії та об'єктивний спосіб верифікації виправлення.
- **Розділ 3.2 — Базовий реєстр реалізованих контролів (6 закритих загроз):** захисти, які вже працюють у коді та підтверджені автотестами (відсортовано за Base CVSS v3.1 ↓).

### 3.1 Активний план мітигації відкритих загроз (відсортовано за Residual CVSS v3.1 ↓)

| Пріоритет | ID | STRIDE & Зв'язок / Межа | Загроза та фактична прогалина в коді | Base CVSS v3.1 (Вектор) | Residual CVSS v3.1 (Вектор) | Статус | План виправлення (Action) | Відповідальний / SLA | Спосіб перевірки (Verification Criteria) |
| :-: | :-: | :--- | :--- | :--- | :--- | :-: | :--- | :--- | :--- |
| **P0** | **T-08** | **Spoofing / Info Disclosure**<br/>`L-09` (`TB-05`), `L-01`/`L-02` (`TB-01`/`TB-02`) | Захардкоджений 52-байтний fallback `JWT_SECRET` у `compose.yaml:99` (`EdiensSecretKeyLongEnoughForHMACSHA256Security2026!`) та відсутність синку `JWT_SECRET` у `ci-cd.yml` **нейтралізують fail-fast** у `Program.cs:54-60` — будь-хто може підробити JWT будь-якого `Owner`. | **9.8 (Critical)**<br/>`CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H` | **9.8 (Critical)**<br/>`CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H` | `[Open]` | 1) Замінити `${JWT_SECRET:-...}` у `compose.yaml:99` на `${JWT_SECRET:?JWT_SECRET must be set}`.<br/>2) Додати `JWT_SECRET` у GitHub Secrets і синхронізацію у `/opt/ediens/.env` (`chmod 600`) в `ci-cd.yml`.<br/>3) Перегенерувати продакшн-ключ (≥ 64 байти CSPRNG) та ротувати активні сесії. | **DevOps / Backend Lead**<br/>Блокер релізу (`24h`) | 1) `JWT_SECRET="" docker compose config` завершується з non-zero exit code.<br/>2) `grep -rn "EdiensSecretKey" compose.yaml` повертає 0 рядків.<br/>3) JWT, підписаний старим ключем, повертає `401` на `/api/v1/auth/me`. |
| **P0** | **T-02** | **Info Disclosure / EoP / Tampering**<br/>`L-10` (`TB-03`/`TB-05`), `L-03` (`TB-01`+`TB-02`) | Хост-порти `5432` (PG із дефолтним `ediens_secure_password`), `6379` (Redis без пароля), `8089` (API в обхід Nginx), `9090`, `9093`, `3000` (Grafana `admin/admin`) опубліковані на `0.0.0.0` у `compose.yaml` та `compose.monitoring.yaml`. | **9.8 (Critical)**<br/>`CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H` | **9.8 (Critical)**<br/>`CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H` | `[Open]` | 1) Прибрати `ports:` для `postgres`, `redis`, `ediens-api` у продакшн-конфігу (залишити лише `ediens-network`, dev-порти винести у `compose.override.yaml`).<br/>2) Прив'язати `9090/9093/3000` до `127.0.0.1` або Tailscale IP.<br/>3) Увімкнути Redis `--requirepass`, вимагати `${POSTGRES_PASSWORD:?}` та `${GRAFANA_ADMIN_PASSWORD:?}`. | **DevOps / Infra Lead**<br/>Блокер релізу (`24h`) | 1) `ss -tulpn` на хості не показує `0.0.0.0:{5432,6379,8089,9090,9093,3000}`.<br/>2) Зовнішній `nc -zv <host> 5432 6379 8089 3000` повертає `Connection refused`.<br/>3) `redis-cli ping` без пароля повертає `NOAUTH`. |
| **P1** | **T-15** | **Spoofing / Tampering / EoP**<br/>`L-09` (`TB-05`) | У `ci-cd.yml:71,86` `StrictHostKeyChecking=no` не перевіряє ключ SSH-хоста; у `ci-cd.yml:56` умова без дужок `(push \|\| workflow_dispatch) && ref == main \|\| ref == develop` запускає деплой при будь-якій події в `develop` (включно з PR). *(Частковий захист: `needs: verify` + Tailscale `tag:ci`).* | **9.0 (Critical)**<br/>`CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:C/C:H/I:H/A:H` | **8.4 (High)**<br/>`CVSS:3.1/AV:N/AC:H/PR:L/UI:N/S:C/C:H/I:H/A:L` | `[Partially Mitigated]` | 1) Додати дужки в `ci-cd.yml:56`: `(github.event_name == 'push' \|\| github.event_name == 'workflow_dispatch') && github.ref == 'refs/heads/main'` (прибрати `develop`).<br/>2) Передати `SSH_HOST_PUBLIC_KEY` через GitHub Secret у `known_hosts` і виставити `StrictHostKeyChecking=yes` (або використовувати Tailscale SSH). | **DevOps / Infra Lead**<br/>Sprint 1 (`3d`) | 1) PR/push у гілку `develop` не запускає job `deploy` (перевірено у GitHub Actions log).<br/>2) `grep "StrictHostKeyChecking=no" .github/workflows/ci-cd.yml` повертає 0 рядків; підключення до іншого host key завершується помилкою. |
| **P1** | **T-16** | **Elevation of Privilege / Spoofing**<br/>`L-01` $\to$ `L-02` $\to$ `L-04` (`TB-01`/`TB-02`/`TB-03`) | **Інвайт-код домогосподарства:** `POST /api/v1/households/join` (`HouseholdEndpoints.cs:268-328`) не має rate limit, код безстроковий і багаторазовий, видимий для `Member`, приймається також при `/auth/register` (`AuthEndpoints.cs:57`), і миттєво надає роль **`Member` із правом запису** без підтвердження `Owner`. | **8.3 (High)**<br/>`CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:H/A:L` | **8.3 (High)**<br/>`CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:H/A:L` | `[Open]` | 1) Підключити суворий rate limit (`auth-login` 5/60s per user+IP) на `POST /households/join`.<br/>2) Додати `InviteCodeExpiresAt` (TTL 24h) і опціонально одноразові токени (`household_invites`, ≥ 128 біт ентропії) з видимістю коду лише для `Owner`.<br/>3) Перевести приєднання на роль **`Guest`** за замовчуванням або створити чергу `PendingApproval` із підтвердженням від `Owner`. | **Backend Lead**<br/>Sprint 1 (`5d`) | 1) xUnit-тест: 6-й запит на `/households/join` за 60с повертає `429`.<br/>2) xUnit-тест: прострочений код повертає `400/410`; приєднання за кодом створює `Pending`/`Guest`, а мутація інвентарю до схвалення `Owner` повертає `403`.<br/>3) `GET /households` для `Member` маскує `InviteCode`. |
| **P1** | **T-18** | **Spoofing / DoS**<br/>`L-03` / `L-01` $\to$ `L-02` (`TB-01`/`TB-02`) | **Обхід Rate Limit через підроблений `X-Forwarded-For`:** `Program.cs:209-213` довіряє всім RFC 1918 підмережам (включно з Docker NAT-шлюзом `172.x.0.1` при прямому доступі на `:8089`), а `nginx.conf:98` передає `$proxy_add_x_forwarded_for`, дозволяючи підробляти IP і обходити `auth-login` (5/60s) та Argon2id захист. | **8.2 (High)**<br/>`CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:L/A:H` | **8.2 (High)**<br/>`CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:L/A:H` | `[Open]` | 1) Закрити `:8089` (`T-02`).<br/>2) У `Program.cs` замінити широкі `KnownNetworks` (RFC 1918) на точну IP-адресу/підмережу довіреного проксі `ediens-web` через конфігурацію `ForwardedHeaders:KnownProxies`.<br/>3) У `nginx.conf:98` замінити `$proxy_add_x_forwarded_for` на `$remote_addr` (якщо Nginx є edge-точкою) або налаштувати `set_real_ip_from` лише для зовнішнього TLS-проксі. | **Backend + DevOps Lead**<br/>Sprint 1 (`5d`) | 1) Інтеграційний тест: 6 запитів на `/auth/login` з різними підробленими `X-Forwarded-For` від одного клієнта отримують `429` на 6-му запиті.<br/>2) Перевірка `RemoteIpAddress` у логах API відповідає реальному IP клієнта, а не підробленому заголовку. |
| **P1** | **T-20** | **Tampering / Supply Chain**<br/>`L-09` (`TB-05`), Build Pipeline | **Ланцюг постачання (Supply Chain):** GitHub Actions прив'язані до змінних тегів (`@v4`, `@v3`), базові Docker-образи без SHA-256 digest, `package.json` із `^`, відсутній NuGet `packages.lock.json`, у `verify` немає автоматичного сканування CVE та SBOM. | **7.7 (High)**<br/>`CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:H/A:L` | **7.7 (High)**<br/>`CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:H/A:L` | `[Open]` | 1) Запінити всі GitHub Actions за повним 40-символьним commit SHA та базові Docker-образи за `@sha256:...`.<br/>2) Увімкнути `RestorePackagesWithLockFile` (`.NET`) і `npm audit --audit-level=high` + `dotnet list package --vulnerable --include-transitive` + Trivy-скан Docker-образу в `ci-cd.yml`.<br/>3) Увімкнути Dependabot / Renovate. | **DevSecOps / Infra Lead**<br/>Sprint 1 (`7d`) | 1) CI job `verify` падає при наявності High/Critical CVE у NuGet, npm або образах.<br/>2) У `.github/workflows/ci-cd.yml` усі `uses:` містять 40-hex commit SHA; у `Dockerfile` та `compose.yaml` усі `image:`/`FROM` містять `@sha256:`. |
| **P2** | **T-04** | **Spoofing / Info Disclosure**<br/>`L-01` (`TB-01`), `L-05` (`TB-03`) | Нешифрований HTTP на `L-01` (`:8088`, refresh cookie отримує `Secure=false`) дозволяє MITM-перехоплення JWT/cookie; при падінні Redis відкликання JWT (`OnTokenValidated`) працює fail-open до 15 хв. *(Частковий захист: JWT 15m, RTR `FamilyId`, `HttpOnly`, `SameSite=Strict`, заборона `localStorage`).* | **7.4 (High)**<br/>`CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:H/A:N` | **6.8 (Medium)**<br/>`CVSS:3.1/AV:N/AC:H/PR:N/UI:R/S:U/C:H/I:H/A:N` | `[Partially Mitigated]` | 1) Розгорнути TLS-термінацію (Caddy / Cloudflare Tunnel / Nginx TLS 1.3 + редирект 80 $\to$ 443 + `HSTS`) перед `L-01` із передачею `X-Forwarded-Proto: https`.<br/>2) У `AuthEndpoints.SetRefreshCookie` примусово виставити `Secure = true` у Production.<br/>3) Для `logout-all` при недоступності Redis додати fallback-перевірку `Users.SecurityStamp` у PostgreSQL. | **DevOps + Backend Lead**<br/>Sprint 2 (`14d`) | 1) `curl -I http://<domain>` повертає `301 https://...`; `Set-Cookie` містить `Secure; HttpOnly; SameSite=Strict`.<br/>2) xUnit-тест: після `logout-all` при зупиненому Redis старий JWT відхиляється (`401`). |
| **P2** | **T-17** | **Denial of Service / Info Disclosure**<br/>`L-01` $\to$ `L-02` $\to$ `L-04` (`TB-01`/`TB-02`/`TB-03`) | **Блокування чужого акаунта (Account Lockout DoS) та енумерація email:** `AuthEndpoints.cs:189-213` блокує будь-який акаунт на 15 хв після 10 хибних паролів глобально за `Email` і повертає `429 AccountLockout` лише для існуючих користувачів (проти `401` для неіснуючих). | **6.5 (Medium)**<br/>`CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:L` | **6.5 (Medium)**<br/>`CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:L` | `[Open]` | 1) Замінити жорсткий глобальний lockout за `Email` на партиціонований ліміт за `(Email, ClientIP)` + прогресивну затримку або Turnstile/CAPTCHA-challenge.<br/>2) Повертати уніфіковану відповідь `401 Invalid credentials` без розкриття `AccountLockout` для неавтентифікованих клієнтів (сповіщення власнику надсилати поза каналом). | **Backend Lead**<br/>Sprint 2 (`14d`) | 1) xUnit-тест: 10 невдалих входів з IP-A не блокують легітимний вхід того самого користувача з IP-B.<br/>2) Відповідь для існуючого й неіснуючого email після 10 спроб має однаковий HTTP-код і структуру тіла. |
| **P2** | **T-12** | **Information Disclosure**<br/>`L-01` $\to$ `L-06` (`TB-04`) | **Передача PII та EXIF у Google Gemini API:** попри 0с зберігання фото на диску та ізольований Redis-кеш (`10m`), сирі фото чеків (останні цифри карток, адреси, номери лояльності, телефони) та EXIF/GPS-метадані передаються по `L-06` у зовнішній LLM без очищення, явної згоди користувача та зафіксованого DPA/zero-retention. | **6.5 (Medium)**<br/>`CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:N/A:N` | **5.7 (Medium)**<br/>`CVSS:3.1/AV:N/AC:L/PR:L/UI:R/S:U/C:H/I:N/A:N` | `[Partially Mitigated]` | 1) Додати серверний реенкодинг/очищення EXIF (наприклад, `SixLabors.ImageSharp`) перед відправкою в `GeminiVisionService`.<br/>2) Додати на UI явне попередження та згоду перед завантаженням фото чека (із порадою обрізати шапку/підвал чека з платіжними даними).<br/>3) Використовувати платний Gemini API tier із вимкненим навчанням на даних і зафіксувати DPA в документації приватності. | **Backend + Frontend Lead**<br/>Sprint 2 (`14d`) | 1) Unit-тест: завантажений JPEG з EXIF GPS-тегами після препроцесингу `AiEndpoints` містить 0 EXIF-сегментів перед передачею в `IGeminiVisionService`.<br/>2) E2E-перевірка показу банера згоди при першому використанні AI Vision. |
| **P2** | **T-07** | **Tampering / DoS**<br/>`L-01` $\to$ `L-02` $\to$ `L-06` (`TB-01`/`TB-04`) | **Перевірка MIME довіряє лише заголовку клієнта:** `AiEndpoints.cs:854-868` перевіряє тільки `file.ContentType` без інспекції magic bytes файлу; довільний файл до 8 MB із підробленим `Content-Type: image/jpeg` проходить валідацію у RAM і Gemini. *(Частковий захист: `ai-vision` 15/60s, Nginx `10m`, `MaxImageBytes` 8 MB, SHA-256 кеш).* | **7.1 (High)**<br/>`CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:N/I:L/A:H` | **5.4 (Medium)**<br/>`CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:N/I:L/A:L` | `[Partially Mitigated]` | 1) Додати перевірку magic bytes у `ReadAndValidateImageAsync` (JPEG `FF D8 FF`, PNG `89 50 4E 47`, WebP `RIFF....WEBP`, HEIC/HEIF `ftypheic`/`ftypmif1`) і визначати MIME з байтів, а не з `file.ContentType`.<br/>2) Додати денну квоту AI-викликів на користувача/домогосподарство у Redis. | **Backend Lead**<br/>Sprint 2 (`14d`) | 1) xUnit-тест: завантаження текстового/ELF/HTML файлу з `Content-Type: image/jpeg` повертає `400 ValidationProblem` і не викликає `IGeminiVisionService`.<br/>2) Тест із валідним JPEG/PNG/WebP проходить успішно. |
| **P2** | **T-19** | **Tampering / Info Disclosure**<br/>`L-01` (`TB-01`) | **XSS, відсутність CSP та баг `add_header` у Nginx:** у `nginx.conf` відсутні `Content-Security-Policy`, `HSTS`, `Permissions-Policy`; директиви `add_header Cache-Control` усередині `location /` та статики (`nginx.conf:62,84`) **повністю скидають** `X-Content-Type-Options`, `X-Frame-Options` і `Referrer-Policy` із блоку `server`; зовнішні Google Fonts підключаються без SRI. | **6.1 (Medium)**<br/>`CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N` | **5.4 (Medium)**<br/>`CVSS:3.1/AV:N/AC:L/PR:L/UI:R/S:C/C:L/I:L/A:N` | `[Open]` | 1) Винести спільні security headers (включно зі строгим `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'` та `Permissions-Policy`) в окремий `security_headers.conf` та підключати через `include` у кожен `location`, що має власний `add_header`.<br/>2) Прибрати застарілий `X-XSS-Protection` і хостити шрифти локально (self-hosted WOFF2) замість зовнішнього CDN. | **Frontend + DevOps Lead**<br/>Sprint 2 (`14d`) | 1) `curl -sI http://localhost:8088/` і `curl -sI http://localhost:8088/assets/*.js` містять `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`.<br/>2) Відсутні зовнішні запити до `fonts.googleapis.com` у Network-вкладці браузера. |
| **P2** | **T-14** | **Information Disclosure / DoS**<br/>`L-03` (`TB-01`+`TB-02`), `L-08` | Прямий хост-порт `:8089` віддає `GET /metrics` та `GET /health` в обхід Nginx RFC 1918 ACL (кожний `/health` викликає `db.Database.CanConnectAsync()` без rate limit). *(Частковий захист: RFC 9457, `/swagger` вимкнено в Production, Nginx ACL працює на `:8088`).* | **5.3 (Medium)**<br/>`CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N` | **5.3 (Medium)**<br/>`CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N` | `[Partially Mitigated]` | 1) Закрити публікацію хост-порту `8089` (`T-02`).<br/>2) Додати в `Program.cs` обмеження `/metrics` лише внутрішніми IP або окремим внутрішнім портом Kestrel, а `/health` кешувати на 5с або обмежити `sliding` rate limiter. | **Backend + DevOps Lead**<br/>Sprint 2 (`14d`) | 1) Зовнішній запит до `/metrics` через Nginx повертає `403`, а порт `8089` недоступний ззовні.<br/>2) Внутрішній scrape `ediens-prometheus -> ediens-api:8080/metrics` повертає `200`. |
| **P2** | **T-10** | **Denial of Service**<br/>`L-01` $\to$ `L-02` (`TB-01`/`TB-02`) | Відсутній глобальний Rate Limit на бізнес-мутаціях Потоку 2 і Потоку 4 (`POST/PATCH /inventory`, `POST /cook`, `/meals/log`, `/shopping-list/sync`). *(Частковий захист: `auth-login` 5/60s, `auth-sensitive` 15/60s, `ai-vision` 15/60s, `barcode` 30/60s, `sliding` 120/60s на рекомендаціях).* | **7.5 (High)**<br/>`CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H` | **4.3 (Medium)**<br/>`CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:N/I:N/A:L` | `[Partially Mitigated]` | Підключити `.RequireRateLimiting(RateLimiterExtensions.SlidingPolicyName)` на рівень усієї групи `protectedApi` в `EndpointExtensions.cs:24-25` (із збереженням вужчих лімітів на AI, barcode та join). | **Backend Lead**<br/>Sprint 2 (`14d`) | xUnit-тест: 121-й мутаційний запит на `/api/v1/inventory/items` або `/recipes/{id}/cook` за 60с повертає `429 Too Many Requests` із заголовком `Retry-After`. |
| **P3** | **T-13** | **Tampering**<br/>`L-01`/`L-02` $\to$ `L-04` (`TB-01`/`TB-03`) | Lost Update на `PATCH /households/{id}/prepared-dishes/{dishId}`: `IsRowVersion()` (`xmin`) у БД налаштовано, але `PreparedDishEndpoints` не повертає `ETag` і не перевіряє `If-Match`. *(Частковий захист: для `inventory_items` OCC + `If-Match` $\to$ `409` працює).* | **5.3 (Medium)**<br/>`CVSS:3.1/AV:N/AC:H/PR:L/UI:N/S:U/C:N/I:H/A:N` | **3.1 (Low)**<br/>`CVSS:3.1/AV:N/AC:H/PR:L/UI:N/S:U/C:N/I:L/A:N` | `[Partially Mitigated]` | Додати видачу `ETag` (`ETagHelper`) та обов'язкову перевірку `If-Match` у `PreparedDishEndpoints`, обробляти `DbUpdateConcurrencyException` поверненням RFC 9457 `409 Conflict`. | **Backend Lead**<br/>Sprint 3 (`30d`) | xUnit-тест: два паралельні `PATCH` на ту саму `PreparedDish` із тим самим `If-Match` завершуються `200` (перший) і `409 CONCURRENT_MODIFICATION` (другий). |
| **P3** | **T-21** | **Repudiation**<br/>`L-04` (`TB-03`), `L-09` (`TB-05`) | **Відсутність незмінного журналу аудиту безпеки:** поточний «захист» від Repudiation покладається на звичайні змінювані колонки БД (`UpdatedAt`, `AddedByUserId`, `PreparedByUserId`, `refresh_tokens`), які перезаписуються при мутаціях або каскадно знищуються при `DELETE /households/{id}`; SSH-деплої не фіксуються у WORM-аудиті. | **3.1 (Low)**<br/>`CVSS:3.1/AV:N/AC:H/PR:L/UI:N/S:U/C:N/I:L/A:N` | **3.1 (Low)**<br/>`CVSS:3.1/AV:N/AC:H/PR:L/UI:N/S:U/C:N/I:L/A:N` | `[Open]` | 1) Впровадити append-only таблицю `security_audit_logs` (без `CASCADE DELETE`, з обмеженими правами БД-ролі: лише `INSERT`/`SELECT`) або структурований JSON-потік в окремий immutable log sink для подій: login/lockout, logout-all, role change, invite-code regenerate/join, household delete.<br/>2) Логувати `traceId`, `actorUserId`, `clientIp`, `action`, `targetId`, `utcTimestamp`. | **Backend + DevOps Lead**<br/>Sprint 3 (`30d`) | 1) xUnit-тест: після зміни ролі або видалення домогосподарства запис аудиту лишається в `security_audit_logs`.<br/>2) Перевірка прав PG-ролі: `UPDATE`/`DELETE` на `security_audit_logs` повертає `permission denied`. |

---

### 3.2 Базовий реєстр реалізованих контролів безпеки (Implemented Controls Baseline — відсортовано за Base CVSS v3.1 ↓)

Наведені нижче загрози мають повноцінні технічні контролі, уже реалізовані в коді й верифіковані автотестами; вони винесені окремо від відкритого плану мітигації (розділ 3.1), щоб не спотворювати пріоритизацію залишкового ризику.

| ID | STRIDE & Зв'язок / Межа | Назва загрози | Base CVSS v3.1 (Вектор) | Residual CVSS v3.1 (Вектор) | Реалізований контроль (доказ у коді) | Автоматична верифікація |
| :-: | :--- | :--- | :--- | :--- | :--- | :--- |
| **T-01** | **Tampering**<br/>`L-01` $\to$ `L-04` / `L-07` (`TB-01`/`TB-04`) | SQL-ін'єкція / SSRF через штрих-код `{code}` | **9.8 (Critical)**<br/>`CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H` | **0.0 (None)**<br/>`CVSS:3.1/AV:N/AC:H/PR:L/UI:N/S:U/C:N/I:N/A:N` | `[GeneratedRegex(@"^\d{8,13}$")]` у `ProductEndpoints` до будь-якого SQL/HTTP запиту, параметризований EF Core 8 LINQ, фіксований `OpenFoodFacts:BaseUrl`. | `ProductSearchAndCustomMacrosTests.cs`, `dotnet test` |
| **T-05** | **Spoofing**<br/>`L-01` $\to$ `L-02` (`TB-02`) | Підміна ідентичності через заголовок `X-User-Id` | **9.1 (Critical)**<br/>`CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:N` | **0.0 (None)**<br/>`CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:N/I:N/A:N` | `UserContext.GetCurrentUserId` повністю ігнорує HTTP-заголовки й читає `sub`/`NameIdentifier` лише з валідованого JWT; `nginx.conf:105` додатково затирає `X-User-Id ""`. *(Закриття `:8089` відстежується в `T-02`).* | `AuthSecurityTests.cs` |
| **T-03** | **Info Disclosure / EoP**<br/>`L-01`/`L-02` $\to$ `L-04` (`TB-03`) | Міждомогосподарчий IDOR | **8.8 (High)**<br/>`CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:H/A:H` | **0.0 (None)**<br/>`CVSS:3.1/AV:N/AC:H/PR:L/UI:N/S:U/C:N/I:N/A:N` | `HouseholdAccessValidator` звіряє `UserId` з JWT із таблицею `household_members` перед кожним запитом до даних домогосподарства. | `MultiTenantSecurityTests.cs`, `RbacAndIdorSecurityTests.cs` |
| **T-09** | **Tampering**<br/>`L-01` $\to$ `L-04`/`L-05` (`TB-03`) | Double-Spend при готуванні (`1-Click Cook`) або логуванні їжі | **7.1 (High)**<br/>`CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:N/I:H/A:L` | **0.0 (None)**<br/>`CVSS:3.1/AV:N/AC:H/PR:L/UI:N/S:U/C:N/I:N/A:N` | `IdempotencyMiddleware` (SHA-256 тіла запиту в PostgreSQL + Redis, 24h TTL), `uq_meal_logs_idempotency`, БД `CHECK ("Quantity" >= 0)`. | `Ediens.Tests` (idempotency & cook tests), `./scripts/verify.sh` |
| **T-11** | **Elevation of Privilege**<br/>`L-02` $\to$ `L-04` (`TB-02`/`TB-03`) | Мутації домогосподарства роллю `Guest` | **6.5 (Medium)**<br/>`CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:N/I:H/A:N` | **0.0 (None)**<br/>`CVSS:3.1/AV:N/AC:H/PR:L/UI:N/S:U/C:N/I:N/A:N` | `HouseholdAccessValidator.CanMutateAsync` та `IsOwnerAsync` перевіряють роль (`Owner`/`Member`/`Guest`) у `household_members` перед кожною мутацією. | `RbacAndIdorSecurityTests.cs` |
| **T-06** | **Tampering**<br/>`L-01` $\leftrightarrow$ `L-06` $\to$ `L-04` (`TB-04`) | Prompt Injection та маніпуляція КБЖВ через AI Vision | **5.7 (Medium)**<br/>`CVSS:3.1/AV:N/AC:L/PR:L/UI:R/S:U/C:N/I:H/A:N` | **2.6 (Low)**<br/>`CVSS:3.1/AV:N/AC:H/PR:L/UI:R/S:U/C:N/I:L/A:N` | `ResponseJsonSchema` з `enum`, `Math.Clamp` (`0..1000` kcal, `0..100` P/F/C) на чеках, `MaxQuantity=100000`/`MaxProductNameLength=255`, Human-in-the-Loop (`/analyze` $\to$ `/commit` або `/meals/log`). *(Defense-in-depth backlog: ліміт довжини `hint` та верхній clamp калорій фото страв).* | `AiEndpoints` schema & commit validation tests |
