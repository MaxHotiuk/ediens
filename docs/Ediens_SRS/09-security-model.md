# 09. Модель безпеки та моделювання загроз (Security & Threat Model)

> **Статус:** Фактична специфікація за кодом (`Program.cs`, `RateLimiterExtensions.cs`, `IdempotencyMiddleware.cs`, `infra/nginx/nginx.conf`, `compose.yaml`, `compose.monitoring.yaml`, `.github/workflows/ci-cd.yml`)  
> **Версія:** 5.0.0  
> **Модуль SRS:** Розділ 09 (Trust Boundaries, Типи зв'язків між компонентами, STRIDE Threat Model для 5 потоків + Mitigation Plan із прив'язкою кожної загрози до конкретного зв'язку)  
> **Пов'язані розділи:** [07. Data Model](./07-data-model.md) · [08. Resiliency (CID & RMA)](./08-resiliency-model.md) · [10. Deployment & Infra](./10-deployment-model.md) · [11. Functional Analytics](./11-analytics-model.md) · [12. Monitoring & Alerting](./12-monitoring-alerting-model.md)

---

## 1. Межі довіри (Trust Boundaries) та Типи зв'язків між компонентами

У моделі загроз **ēdiens** система поділена на **5 формальних зон/меж довіри (`TB-01` .. `TB-05`)**. Кожен міжкомпонентний зв'язок (`L-01` .. `L-10`), що перетинає межу довіри, має визначений транспортний протокол, тип взаємодії, модель автентифікації та власну поверхню атаки.

### 1.1 Каталог меж довіри (Trust Boundaries)

| ID межі | Назва межі довіри | Зони, що розділяються | Рівень довіри (Зліва $\to$ Справа) | Ключовий контроль на межі |
| :-: | :--- | :--- | :--- | :--- |
| **`TB-01`** | **Client / Edge Ingress Boundary** | Браузер / PWA (`React 19`) $\leftrightarrow$ `ediens-web` (`Nginx`) | Untrusted Client $\to$ DMZ Reverse Proxy | `client_max_body_size 10m`, затирання `X-User-Id`, ACL `/metrics` (RFC 1918 + `deny all`), Security Headers (`nosniff`, `SAMEORIGIN`). *(Примітка: без зовнішнього TLS-проксі HTTP `:8088` нешифрований).* |
| **`TB-02`** | **DMZ / Application Boundary** | `ediens-web` (`Nginx`) $\leftrightarrow$ `ediens-api` (`.NET 8 Kestrel`) | DMZ Proxy $\to$ Application Core | `UseForwardedHeaders` (RFC 1918, `ForwardLimit=1`), `EdiensCorsPolicy`, JWT `HS256` AuthN, `HouseholdAccessValidator` AuthZ, `SlidingWindowRateLimiter`, `IdempotencyMiddleware`. *(Ризик обходу: хост-порт `8089`).* |
| **`TB-03`** | **Application / Data Store Boundary** | `ediens-api` $\leftrightarrow$ `ediens-postgres` / `ediens-redis` | Application Core $\to$ Stateful Data Layer | Окремі TCP-протоколи (`Npgsql` / `RESP`), параметризований EF Core LINQ, `CHECK` інваріанти БД, `xmin` OCC, ізольована мережа `ediens-network`. *(Ризик обходу: відкриті на хості порти `5432`/`6379`).* |
| **`TB-04`** | **Internal Core / External SaaS Boundary** | `ediens-api` $\leftrightarrow$ `Google Gemini API` / `Open Food Facts API` | Trusted Core $\to$ Untrusted External Internet | Outbound HTTPS (TLS), фіксований `BaseUrl`, `ResponseJsonSchema`, `Math.Clamp`, жорсткі таймаути (`4s` OFF / `5..120s` Gemini), серверний `GEMINI_API_KEY`. |
| **`TB-05`** | **CI/CD & Admin Control Plane Boundary** | `GitHub Actions` / `Admin` $\leftrightarrow$ `Tailscale VPN` $\leftrightarrow$ `Homeserver Host` | External CI Runner $\to$ Production Host OS | Tailscale OAuth (`tag:ci`), обов'язковий gate `needs: verify` (`./scripts/verify.sh`), `/opt/ediens/.env` (`chmod 600`). *(Ризик: `StrictHostKeyChecking=no` у `ci-cd.yml` та порти `9090/9093/3000`).* |

### 1.2 Каталог типів зв'язків між компонентами (`L-01` .. `L-10`)

| ID | Компоненти (`Джерело` $\to$ `Приймач`) | Тип зв'язку та протокол | Межа довіри | Дані та автентифікація у каналі | Яку загрозу створює цей зв'язок |
| :-: | :--- | :--- | :---: | :--- | :--- |
| **`L-01`** | `React 19 PWA` $\to$ `ediens-web (Nginx)` | **Sync HTTP/1.1 REST & Multipart** (`:8088 -> :80`; HTTPS через зовнішній проксі) | **`TB-01`** | JSON DTO, `Bearer JWT`, `ediens_refresh_token` cookie, `Idempotency-Key`, `If-Match`, фото до 10 MB | Перехоплення токенів/паролів (якщо без TLS), підміна `X-User-Id`, завантаження великих фото (DoS), XSS/CSRF, brute-force. |
| **`L-02`** | `ediens-web (Nginx)` $\to$ `ediens-api` | **Sync HTTP/1.1 Reverse Proxy** (`proxy_pass :8080`, `keep-alive`) | **`TB-02`** | Проксовані заголовки (`X-Forwarded-For/Proto`, `traceparent`, очищений `X-User-Id`), REST тіла | Спуфінг IP-адреси, обхід CORS/WAF, виснаження пулу потоків або квот через флуд, витік `StackTrace` при 500 помилках. |
| **`L-03`** | `Direct Client` $\to$ `ediens-api` *(bypass)* | **Direct Host TCP/HTTP** (`0.0.0.0:8089 -> :8080` у `compose.yaml`) | **`TB-01` + `TB-02`** | Прямий HTTP-трафік до Kestrel в обхід `nginx.conf` | **Обхід Nginx-контролів:** клієнт може передати підроблений `X-User-Id` або звернутися напряму до `/metrics` без RFC 1918 ACL. |
| **`L-04`** | `ediens-api` $\to$ `ediens-postgres` | **Sync TCP/5432 PostgreSQL Wire** (`EF Core 8 / Npgsql Pool`) | **`TB-03`** | SQL-запити, PII (`users`, `meal_logs`), `Argon2id` хеші, `TokenHash`, інвентар | SQL-ін'єкції (якщо непараметризовані), стани гонки / Lost Update, double-spend, IDOR між домогосподарствами, прямий доступ до порту `5432`. |
| **`L-05`** | `ediens-api` $\to$ `ediens-redis` | **Sync TCP/6379 RESP** (`StackExchange.Redis`, prefix `Ediens:`) | **`TB-03`** | Ключі відкликання `jwt:revoked_*`, `idempotency:*`, кеш штрих-кодів та AI JSON | Підміна/витік кешу між користувачами, fail-open вікно при падінні Redis (відкликані JWT діють до 15 хв), прямий доступ до порту `6379`. |
| **`L-06`** | `ediens-api` $\to$ `Google Gemini API` | **Outbound Sync HTTPS (TLS 1.3)** (`Google.GenAI SDK`) | **`TB-04`** | `GEMINI_API_KEY`, сирі байти фото чеків/страв, `hint`, промпт + каталог (до 400 позицій) | **Prompt Injection** через `hint`/текст чека, маніпуляція КБЖВ, витік PII з фото чеків у зовнішній LLM, вичерпання білінг-квоти. |
| **`L-07`** | `ediens-api` $\to$ `Open Food Facts` | **Outbound Sync HTTPS** (`HttpClient`, timeout `4s`) | **`TB-04`** | EAN-8/13 штрих-код, JSON метадані продукту | **SSRF / Path Traversal** (при невалідному `{code}`), MITM/підміна каталогу, виснаження зовнішнього API (DoS). |
| **`L-08`** | `ediens-prometheus` $\to$ `ediens-api` | **Internal HTTP Pull Scrape** (`GET :8080/metrics` кожні `5s`) | **`TB-02` / Internal** | Prometheus text metrics (`ediens_api_up`, CPU, RAM) | Витік внутрішньої телеметрії через `:8089` або `:9090`/`:3000` (Grafana з дефолтним `admin/admin`), флуд на `/health`. |
| **`L-09`** | `GitHub Actions` $\to$ `Tailscale` $\to$ `Host` | **Encrypted WireGuard Tunnel + SSH** (`tag:ci`, `ubuntu-latest` $\to$ `/opt/ediens`) | **`TB-05`** | `TS_OAUTH_CLIENT_ID/SECRET`, `GEMINI_API_KEY`, `GITHUB_TOKEN`, `.env` (`chmod 600`) | MITM SSH (`StrictHostKeyChecking=no`), запуск деплою з `push`/`workflow_dispatch` у `develop` (баг `ci-cd.yml:56`), компрометація `.env` секретів. |
| **`L-10`** | `External Attacker / Local Net` $\to$ `Host Ports` | **Direct TCP Host Exposure** (`0.0.0.0:{5432,6379,8089,9090,9093,3000}`) | **`TB-03` / `TB-05`** | Неавтентифікований або слабко захищений TCP-доступ до інфраструктури | Прямий перебір пароля БД (`ediens_secure_password`), читання/запис Redis без пароля, доступ до Prometheus/Alertmanager/Grafana (`admin/admin`). |

### 1.3 Загальна діаграма меж довіри та типів зв'язків

```mermaid
flowchart TB
    subgraph ZoneUntrusted ["Зона 0: Недовірений клієнт (Untrusted Client)"]
        Client["React 19 SPA / PWA"]
        DirectClient["Прямий HTTP-клієнт / Скан мережі"]
    end

    subgraph TB1 ["══ Trust Boundary TB-01 (Edge / Ingress) ══"]
        subgraph ZoneDMZ ["Зона 1: DMZ / Reverse Proxy"]
            Nginx["ediens-web (Nginx :8088->:80)<br/>strip X-User-Id | max 10m | /metrics ACL"]
        end
    end

    subgraph TB2 ["══ Trust Boundary TB-02 (Application Core) ══"]
        subgraph ZoneApp ["Зона 2: .NET 8 Web API (ediens-network)"]
            Api["ediens-api (:8089->:8080)<br/>AuthN JWT | AuthZ RBAC | RateLimiter | Idempotency"]
        end
    end

    subgraph TB3 ["══ Trust Boundary TB-03 (Stateful Data Layer) ══"]
        subgraph ZoneData ["Зона 3: БД та Кеш"]
            PG[("ediens-postgres (:5432)<br/>18 Tables, xmin OCC, CHECK")]
            Redis[("ediens-redis (:6379)<br/>AOF, Revocation, AI/Barcode Cache")]
        end
    end

    subgraph TB4 ["══ Trust Boundary TB-04 (External SaaS APIs) ══"]
        Gemini["Google Gemini Vision API"]
        OFF["Open Food Facts API"]
    end

    subgraph TB5 ["══ Trust Boundary TB-05 (CI/CD & Observability) ══"]
        GH["GitHub Actions (verify -> deploy)"]
        TS["Tailscale WireGuard VPN (tag:ci)"]
        Mon["Prometheus (:9090) / Alertmanager (:9093) / Grafana (:3000)"]
    end

    Client -->|"L-01: Sync HTTP/HTTPS REST + Multipart"| Nginx
    Nginx -->|"L-02: Sync HTTP/1.1 Proxy (:8080)"| Api
    DirectClient -.->|"L-03: Direct Host Bypass (:8089)"| Api
    DirectClient -.->|"L-10: Direct TCP (:5432, :6379, :9090, :3000)"| ZoneData
    Api -->|"L-04: Sync TCP/5432 Npgsql SQL"| PG
    Api -->|"L-05: Sync TCP/6379 RESP"| Redis
    Api -->|"L-06: Outbound HTTPS TLS 1.3 (GenAI)"| Gemini
    Api -->|"L-07: Outbound HTTPS (4s Timeout)"| OFF
    Mon -->|"L-08: HTTP Pull Scrape /metrics (5s)"| Api
    GH -->|"L-09: WireGuard OAuth + SSH"| TS --> ZoneApp
```

---

## 2. Моделювання загроз (STRIDE) для всіх 5 основних потоків проекту

### 2.1 Потік 1: Автентифікація, JWT/Refresh сесії та RBAC домогосподарств
**Ендпоінти:** `POST /api/v1/auth/{register,login,refresh,logout,logout-all}`, `GET/PATCH /api/v1/auth/me`, `/api/v1/households/*`.  
**Задіяні зв'язки та межі:** `L-01` (`TB-01`), `L-02` (`TB-02`), `L-03` (`TB-01+TB-02` bypass), `L-04` (`TB-03`), `L-05` (`TB-03`).

```mermaid
flowchart LR
    subgraph TB1_Client ["Untrusted Client"]
        Client["React 19 SPA"]
    end
    subgraph TB1_DMZ ["TB-01: DMZ Proxy"]
        Nginx["Nginx (:8088->:80)<br/>strip X-User-Id"]
    end
    subgraph TB2_App ["TB-02: Application Core"]
        Auth["AuthEndpoints & HouseholdEndpoints<br/>• auth-login (5/60s), auth-sensitive (15/60s)<br/>• Argon2id (64MB, 3 iter, 4 threads)<br/>• Lockout: 10 fails -> 15 min"]
    end
    subgraph TB3_Data ["TB-03: Data & Cache"]
        PG[("PostgreSQL 17<br/>users, refresh_tokens,<br/>households, household_members")]
        Redis[("Redis 7<br/>jwt:revoked_family:*<br/>jwt:revoked_user:*")]
    end

    Client -->|"L-01: HTTP REST + Refresh Cookie"| Nginx
    Nginx -->|"L-02: HTTP/1.1 Proxy :8080"| Auth
    Auth -->|"L-04: TCP/5432 Npgsql (TokenHash, RTR)"| PG
    Auth -->|"L-05: TCP/6379 RESP (Revocation TTL 15m)"| Redis
```

- **Spoofing (`L-01`, `L-02`, `L-03`):** Перехоплення `ediens_refresh_token` по нешифрованому HTTP `L-01` або підміна `X-User-Id` на `L-01`/`L-03`. *Захист:* `nginx.conf` затирає `X-User-Id`, `UserContext` бере ID лише з підписаного JWT, RTR (`FamilyId` revocation); `[Open]` потрібен зовнішній TLS-проксі перед `L-01` і закриття `L-03` (`:8089`).
- **Tampering (`L-01`, `L-02`):** Підробка JWT claims (`sub`, `sid`, `sstamp`). *Захист:* Підпис `HS256` (`JwtSettings:Secret >= 32` байтів у Production), валідація `Issuer`, `Audience`, `Lifetime` (`ClockSkew = 30s`).
- **Repudiation (`L-04`):** Заперечення входів чи відкликання сесій. *Захист:* `refresh_tokens` фіксує `CreatedByIp`, `UserAgent`, `CreatedAt`, `RevokedAt`, `RevokedReason`; `users` — `LastLoginAt`, `FailedLoginAttempts`.
- **Information Disclosure (`L-04`, `L-10`):** Злам паролів із дампа БД або прямий доступ до `:5432`. *Захист:* **Argon2id** (`65536 KB`, 3 ітерації, 4 потоки); `[Open]` закрити `L-10` (`:5432`).
- **Denial of Service (`L-01`, `L-02`):** Brute-force на `/auth/login` для перевантаження CPU на Argon2id. *Захист:* `auth-login` (`5 req/60s` per IP), `auth-sensitive` (`15 req/60s` per IP), lockout (`10` спроб $\to$ `15` хв).
- **Elevation of Privilege (`L-02`, `L-04`):** `Guest` або `Member` намагається видалити домогосподарство чи керувати ролями. *Захист:* `HouseholdAccessValidator` перевіряє роль у `household_members` (`Owner`/`Member`/`Guest`).

---

### 2.2 Потік 2: Інвентар (FEFO), приготування рецептів, `PreparedDishes` та трекінг КБЖВ
**Ендпоінти:** `/api/v1/inventory/items/*`, `POST /api/v1/recipes/{id}/cook`, `/api/v1/households/{id}/planned-recipes/*`, `/api/v1/households/{id}/prepared-dishes/*`, `POST /api/v1/meals/log`, `POST /api/v1/households/{id}/meals/eat`.  
**Задіяні зв'язки та межі:** `L-01` (`TB-01`), `L-02` (`TB-02`), `L-04` (`TB-03`), `L-05` (`TB-03`).

```mermaid
flowchart LR
    subgraph TB1_Client ["Untrusted Client"]
        Client["React 19 SPA<br/>(Idempotency-Key, If-Match)"]
    end
    subgraph TB1_DMZ ["TB-01: DMZ Proxy"]
        Nginx["Nginx (:8088->:80)"]
    end
    subgraph TB2_App ["TB-02: Application Core"]
        Pipe["IdempotencyMiddleware (SHA-256 Body)"]
        Slice["Inventory / Recipe / PreparedDish / Meal<br/>• HouseholdAccessValidator • xmin OCC"]
        Pipe --> Slice
    end
    subgraph TB3_Data ["TB-03: Data & Cache"]
        PG[("PostgreSQL 17<br/>inventory_items, prepared_dishes,<br/>meal_logs, daily_nutrition_summaries,<br/>outbox_messages, idempotency_records")]
        Redis[("Redis 7<br/>Ediens:idempotency:*")]
    end

    Client -->|"L-01: HTTP REST + Headers"| Nginx
    Nginx -->|"L-02: HTTP/1.1 Proxy :8080"| Pipe
    Slice -->|"L-04: TCP/5432 ACID Tx + xmin"| PG
    Pipe -->|"L-05: TCP/6379 RESP (24h TTL)"| Redis
```

- **Spoofing (`L-01`, `L-02`):** Спроба списання запасів чужого домогосподарства. *Захист:* `HouseholdAccessValidator` звіряє `UserId` з JWT із `household_members`.
- **Tampering (`L-01`, `L-04`, `L-05`):** Double-spend при повторі `POST /cook` або `/meals/log`, чи Lost Update на `PATCH` `inventory_items` / `prepared_dishes`. *Захист:* `IdempotencyMiddleware` (SHA-256 тіла запиту при наявності заголовка `Idempotency-Key`), `xmin` OCC (`If-Match` $\to$ `409 Conflict` на `inventory_items`), БД `CHECK ("Quantity" >= 0)` і `CHECK ("RemainingServings" BETWEEN 0 AND "TotalServings")`. *(Примітка: на `PATCH prepared_dishes` у `PreparedDishEndpoints` `IsRowVersion()` сконфігуровано в БД, але заголовок `If-Match`/`ETag` ще не перевіряється.)*
- **Repudiation (`L-04`):** Спір між членами сім'ї, хто приготував або залогував страву. *Захист:* `PreparedByUserId` у `prepared_dishes`, `UserId` у `meal_logs`, `AddedByUserId` у `shopping_list_items`.
- **Information Disclosure (`L-02`):** Витік SQL або `StackTrace` при винятках БД. *Захист:* `EdiensExceptionHandlerMiddleware` санітизує відповіді в RFC 9457 `ProblemDetails`.
- **Denial of Service (`L-01`, `L-02`):** Флуд запитами на рекомендації чи мутації. *Захист:* Політика `sliding` (`120 req/60s` per user/IP) підключена до `GET /api/v1/recipes/recommendations` та auth-сесійних маршрутів; на мутаціях Потоку 2 глобальний rate limit наразі відсутній (`[Open]`).
- **Elevation of Privilege (`L-02`, `L-04`):** Роль `Guest` намагається змінювати інвентар або `prepared_dishes`. *Захист:* Заборона мутацій для `Guest` через `HouseholdAccessValidator`.

---

### 2.3 Потік 3: AI Vision — аналіз фото страв і чеків через Google Gemini API
**Ендпоінти:** `POST /api/v1/ai/meals/analyze-photo`, `POST /api/v1/households/{id}/shopping-list/receipt/analyze`, `POST /api/v1/households/{id}/shopping-list/receipt/commit`.  
**Задіяні зв'язки та межі:** `L-01` (`TB-01`), `L-02` (`TB-02`), `L-04` & `L-05` (`TB-03`), `L-06` (`TB-04`).

```mermaid
flowchart LR
    subgraph TB1_Client ["Untrusted Client"]
        User["User Photo (multipart/form-data)"]
    end
    subgraph TB1_DMZ ["TB-01: DMZ Proxy"]
        Nginx["Nginx (client_max_body_size 10m)"]
    end
    subgraph TB2_App ["TB-02: Application Core"]
        AiEp["AiEndpoints<br/>• ai-vision (15/60s) • MIME whitelist<br/>• MaxImageBytes • ResponseJsonSchema + Clamp"]
    end
    subgraph TB4_Ext ["TB-04: External Untrusted LLM"]
        Gemini["Google Gemini Vision API"]
    end
    subgraph TB3_Data ["TB-03: Data & Cache"]
        PG[("PostgreSQL 17<br/>products, inventory_items, product_receipt_aliases")]
        Redis[("Redis 7<br/>ai:meal-photo:*, ai:receipt:* (10m)")]
    end

    User -->|"L-01: HTTP Multipart <= 10MB"| Nginx
    Nginx -->|"L-02: HTTP/1.1 Stream :8080"| AiEp
    AiEp -->|"L-06: Outbound HTTPS TLS 1.3 + API Key"| Gemini
    AiEp -->|"L-04: TCP/5432 Commit Tx"| PG
    AiEp -->|"L-05: TCP/6379 SHA-256 Cache"| Redis
```

- **Spoofing (`L-01`, `L-06`):** Неавторизоване використання серверного `GEMINI_API_KEY`. *Захист:* Обов'язковий JWT (`protectedApi`), `GEMINI_API_KEY` зберігається лише на сервері.
- **Tampering — Prompt Injection (`L-01` $\to$ `L-06`):** Шкідливі інструкції в полі `hint` або тексті чека, щоб змусити LLM повернути абсурдні КБЖВ чи XSS-рядки. *Захист:* `ResponseJsonSchema` з жорсткими `enum`, `Math.Clamp` для чеків (`CaloriesPer100g: 0..1000`, `P/F/C: 0..100`) і `Math.Max(0, ...)` для фото страв, ліміти `MaxQuantity = 100000` і `MaxProductNameLength = 255` при `/receipt/commit`, двокроковий Human-in-the-Loop (`/analyze` $\to$ підтвердження через `/receipt/commit` або `/meals/log`).
- **Repudiation (`L-04`):** Оскарження автоматичного створення аліасів чека. *Захист:* `product_receipt_aliases` зберігає `RawReceiptText`, `NormalizedReceiptText`, `CreatedAt`, `LastUsedAt`.
- **Information Disclosure (`L-05`, `L-06`):** Передача фото чека до зовнішнього сервісу по `L-06` або перетин кешу на `L-05`. *Захист:* Нульове збереження сирих фото на диску/в БД; ключі кешу ізольовані за `userId`/`householdId` із TTL `10m`.
- **Denial of Service (`L-01`, `L-06`):** Спам великими фото для вичерпання білінг-квоти Gemini або RAM API. *Захист:* `ai-vision` (`15 req/60s`), `client_max_body_size 10m`, `MaxImageBytes`, whitelist MIME, `MaxCatalogItemsInPrompt = 400`, `MaxOutputTokens` (700/2500), SHA-256 кеш повторів.
- **Elevation of Privilege (`L-02`, `L-04`):** Коміт чека в чуже домогосподарство. *Захист:* `HouseholdAccessValidator`.

---

### 2.4 Потік 4: Пошук штрих-кодів (Open Food Facts) та офлайн-синхронізація списку покупок
**Ендпоінти:** `GET /api/v1/products/barcode/{code}`, `POST /api/v1/households/{id}/shopping-list/{sync,transfer-to-inventory,sync-from-planned}`.  
**Задіяні зв'язки та межі:** `L-01` (`TB-01`), `L-02` (`TB-02`), `L-04` & `L-05` (`TB-03`), `L-07` (`TB-04`).

```mermaid
flowchart LR
    subgraph TB1_Client ["Untrusted Client"]
        Mobile["React 19 PWA"]
    end
    subgraph TB1_DMZ ["TB-01: DMZ Proxy"]
        Nginx["Nginx (:8088->:80)"]
    end
    subgraph TB2_App ["TB-02: Application Core"]
        Ep["ProductEndpoints & ShoppingListEndpoints<br/>• Regex ^\d{8,13}$ + barcode RL (30/60s)<br/>• HouseholdAccessValidator + LWW Version"]
    end
    subgraph TB3_Data ["TB-03: Data & Cache"]
        PG[("PostgreSQL 17<br/>products, shopping_list_items")]
        Redis[("Redis 7<br/>product:barcode:* (24h)")]
    end
    subgraph TB4_Ext ["TB-04: External Catalog"]
        OFF["Open Food Facts API"]
    end

    Mobile -->|"L-01: HTTP REST (EAN / Batch)"| Nginx
    Nginx -->|"L-02: HTTP/1.1 Proxy :8080"| Ep
    Ep -->|"L-04: TCP/5432 LINQ"| PG
    Ep -->|"L-05: TCP/6379 RESP"| Redis
    Ep -->|"L-07: Outbound HTTPS (4s)"| OFF
```

- **Spoofing (`L-07`):** Підміна зовнішнього провайдера штрих-кодів. *Захист:* Фіксований `OpenFoodFacts:BaseUrl` із конфігурації сервера.
- **Tampering — SQLi / SSRF (`L-01` $\to$ `L-04` / `L-07`):** Ін'єкція або path traversal у параметрі `{code}`. *Захист:* `[GeneratedRegex(@"^\d{8,13}$")]` до будь-якого запиту в БД/HTTP + параметризований EF Core LINQ.
- **Repudiation (`L-04`):** Спір щодо зміни списку покупок при офлайн-злитті. *Захист:* `AddedByUserId`, `Version`, `UpdatedAt` у `shopping_list_items`.
- **Information Disclosure (`L-02`, `L-04`):** IDOR на `/shopping-list/*`. *Захист:* `HouseholdAccessValidator`.
- **Denial of Service (`L-01`, `L-07`):** Флуд випадковими кодами для виснаження зовнішнього API. *Захист:* `barcode` (`30 req/60s`), Redis кеш `24h`, таймаут `4s`.
- **Elevation of Privilege (`L-02`, `L-04`):** `Guest` модифікує список покупок. *Захист:* Перевірка ролі у `HouseholdAccessValidator`.

---

### 2.5 Потік 5: Спостережуваність (`/metrics`, `/swagger`, `/health`) та CI/CD-деплой
**Компоненти:** `infra/nginx/nginx.conf`, `Program.cs`, `.github/workflows/ci-cd.yml`, `compose.yaml`, `compose.monitoring.yaml`.  
**Задіяні зв'язки та межі:** `L-03` (`TB-01+TB-02` bypass), `L-08` (`TB-02`/Internal), `L-09` (`TB-05`), `L-10` (`TB-03`/`TB-05`).

```mermaid
flowchart LR
    subgraph TB5_CI ["TB-05: External CI/CD"]
        GH["GitHub Actions (verify -> deploy)"]
    end
    subgraph TB5_VPN ["TB-05: Encrypted Mesh"]
        TS["Tailscale WireGuard VPN (tag:ci)"]
    end
    subgraph HostZone ["Production Host (/opt/ediens)"]
        Nginx["Nginx (/metrics RFC 1918 ACL)"]
        Api["ediens-api (:8089 -> :8080)"]
        Mon["Prometheus (:9090) / Alertmanager (:9093) / Grafana (:3000)"]
    end

    GH -->|"L-09: WireGuard OAuth + SSH"| TS
    TS -->|"L-09: .env (600) + docker compose up"| Api
    Mon -->|"L-08: HTTP Pull /metrics (5s)"| Api
    Nginx -.->|"L-02: /metrics blocked externally"| Api
```

- **Spoofing / Tampering (`L-09`):** Підміна хоста при SSH (`StrictHostKeyChecking=no`) або запуск деплою при `push`/`workflow_dispatch` у `develop` (`ci-cd.yml:56`). *Захист:* `needs: verify` (`./scripts/verify.sh`), Tailscale OAuth `tag:ci`, `.env` (`chmod 600`); `[Open]` виправити дужки в `ci-cd.yml:56` та `StrictHostKeyChecking`.
- **Information Disclosure / EoP (`L-03`, `L-08`, `L-10`):** Незважаючи на те, що Nginx блокує `/metrics` (лише RFC 1918 + `deny all`) і Swagger вимкнено в Production, відкриті хост-порти `8089`, `9090`, `9093`, `3000` (Grafana `admin/admin`), `5432`, `6379` створюють прямий вектор обходу. *Захист:* `[Open]` прив'язати ці порти до `127.0.0.1` / Tailscale та змінити паролі.

---

## 3. План пом'якшення 15 найкритичніших загроз (із прив'язкою до зв'язків між компонентами)

| ID | STRIDE | Назва загрози | Зв'язок між компонентами та межа довіри | Чому саме цей зв'язок створює загрозу | CVSS v3.1 | Статус та технічний механізм пом'якшення |
| :-: | :--- | :--- | :--- | :--- | :---: | :--- |
| **T-01** | Tampering | SQL-ін'єкція / SSRF через штрих-код | **`L-01`** (`Client` $\to$ `Nginx`, `TB-01`) $\to$ **`L-04`** (`API` $\to$ `PG`) / **`L-07`** (`API` $\to$ `OFF`, `TB-04`) | Недовірений параметр `{code}` перетинає `TB-01` і транзитивно потрапляє у SQL-запит (`L-04`) та формування URL до зовнішнього API (`L-07`). | **9.8 (Critical)** | `[Implemented]` Regex `^\d{8,13}$` у `ProductEndpoints`, параметризований EF Core LINQ (`L-04`), фіксований `OpenFoodFacts:BaseUrl` (`L-07`). |
| **T-02** | Info Disclosure | Прямий доступ до портів БД, Redis, API та моніторингу | **`L-10`** (`External/Net` $\to$ `PG/Redis/Mon`, `TB-03`/`TB-05`) та **`L-03`** (`Client` $\to$ `API :8089`) | Відкриті на `0.0.0.0` порти `5432`, `6379`, `8089`, `9090`, `9093`, `3000` дозволяють атакувати сховища та Grafana (`admin/admin`) напряму, оминаючи `Nginx` і межі `TB-01`/`TB-02`. | **9.0 (Critical)** | `[Open Hardening Action]` Перекрити `ports:` у `compose.yaml` та `compose.monitoring.yaml` прив'язкою до `127.0.0.1` / Tailscale і змінити дефолтні паролі `POSTGRES_PASSWORD` та `GRAFANA_ADMIN_PASSWORD`. |
| **T-03** | Info Disclosure | Міждомогосподарчий IDOR | **`L-01`/`L-02`** (`Client` $\to$ `API`, `TB-01`/`TB-02`) $\to$ **`L-04`** (`API` $\to$ `PG`, `TB-03`) | Клієнт передає `{id}` домогосподарства або ресурсу в URL (`L-01`), і без перевірки приналежності на `L-04` БД поверне чужі дані. | **8.8 (High)** | `[Implemented]` `HouseholdAccessValidator` перевіряє членство `UserId` з JWT у `household_members` перед кожним запитом `L-04`. |
| **T-04** | Spoofing | Викрадення / повторне використання JWT та Refresh Token | **`L-01`** (`Client` $\to$ `Nginx`, `TB-01`) та **`L-04`/`L-05`** (`API` $\to$ `PG/Redis`, `TB-03`) | По нешифрованому HTTP (`L-01 :8088`) токени й cookie (`Secure = false`) передаються відкритим текстом; без відкликання на `L-04`/`L-05` крадений токен діє до кінця TTL. | **8.1 (High)** | `[Implemented]` Access TTL `15m`, SHA-256 `TokenHash` (`L-04`), RTR `FamilyId` revocation, Redis `jwt:revoked_*` (`L-05`), заборона `localStorage` у `verify.sh`. `[Open]` Зовнішній TLS-проксі перед `L-01` (`X-Forwarded-Proto: https`). |
| **T-05** | Spoofing | Підміна ідентичності через заголовок `X-User-Id` | **`L-01` $\to$ `L-02`** (`Nginx` $\to$ `API`, `TB-02`) та **`L-03`** (`Direct` $\to$ `API :8089`) | Якщо клієнт передасть `X-User-Id` по `L-01` або зайде напряму по `L-03` в обхід `Nginx`, API без затирання заголовка міг би довіритися фальшивому ID. | **8.1 (High)** | `[Implemented]` `nginx.conf` затирає `X-User-Id ""` на `L-02`, а `UserContext` ігнорує заголовки і читає `sub` лише з JWT. `[Open]` Закрити `L-03` (`:8089`). |
| **T-06** | Tampering | Prompt Injection та маніпуляція КБЖВ через AI Vision | **`L-01`** (`Client` $\to$ `API`) $\leftrightarrow$ **`L-06`** (`API` $\to$ `Gemini`, `TB-04`) $\to$ **`L-04`** | Недовірений текст у `hint` або на фото чека (`L-01`) передається в LLM (`L-06`), чия непередбачувана відповідь без валідації пошкодила б `products`/`meal_logs` (`L-04`). | **7.5 (High)** | `[Implemented]` `ResponseJsonSchema` з `enum`, `Math.Clamp` (`0..1000` kcal, `0..100` P/F/C) на чеках і `Math.Max(0, ...)` на фото страв, `MaxQuantity=100000`/`MaxProductNameLength=255` на `/receipt/commit`, Human-in-the-Loop перед записом у `L-04`. |
| **T-07** | DoS | Виснаження квоти Gemini API або RAM через фото | **`L-01`** (`Client` $\to$ `Nginx`, `TB-01`) $\to$ **`L-06`** (`API` $\to$ `Gemini`, `TB-04`) | Необмежене завантаження великих фото по `L-01` перевантажує RAM (`MemoryStream`) та створює дорогі виклики на платному зовнішньому каналі `L-06`. | **7.5 (High)** | `[Implemented]` `ai-vision` (`15 req/60s`), Nginx `client_max_body_size 10m` (`L-01`), `MaxImageBytes` (8 MB), whitelist MIME, SHA-256 Redis кеш `10m` (`L-05`), `MaxOutputTokens`. |
| **T-08** | Info Disclosure | Витік `JWT_SECRET` або `GEMINI_API_KEY` | **`L-09`** (`CI/CD` $\to$ `Host`, `TB-05`) та **`L-06`** (`API` $\to$ `Gemini`, `TB-04`) | Секрети доставляються або конфігуруються у `.env` на хості (`L-09`) і використовуються для підпису JWT / запитів `L-06`; наявність відкритого fallback `JWT_SECRET` у `compose.yaml:99` (і відсутність його синку в `ci-cd.yml`) створює ризик запуску з публічним ключем. | **7.5 (High)** | `[Implemented]` Fail-fast у `Program.cs` (без fallback у `compose.yaml`), `GEMINI_API_KEY` у GitHub Secrets та `/opt/ediens/.env` (`chmod 600`). `[Open Hardening Action]` Прибрати fallback `JWT_SECRET` у `compose.yaml:99` і синхронізувати `JWT_SECRET` через CI/CD. |
| **T-09** | Tampering | Double-Spend при готуванні або логуванні їжі | **`L-01` $\to$ `L-02`** (`Client` $\to$ `API`, `TB-01`/`TB-02`) $\to$ **`L-04`/`L-05`** (`TB-03`) | Нестабільність мережі на `L-01` провокує повторні POST-запити, які без координації на `L-04`/`L-05` двічі списують інгредієнти та дублюють калорії. | **7.1 (High)** | `[Implemented]` `IdempotencyMiddleware` (SHA-256 body hash у `L-04` + `L-05` при передачі `Idempotency-Key`), `uq_meal_logs_idempotency`, БД `CHECK ("Quantity" >= 0)` (`L-04`). |
| **T-10** | DoS | Brute-force паролів і CPU-атака на Argon2id | **`L-01` $\to$ `L-02`** (`Client` $\to$ `AuthEndpoints`, `TB-01`/`TB-02`) | Публічний маршрут `/auth/login` на `L-01` веде до CPU-місткого хешування `Argon2id` (64 MB / 3 iter) при кожній спробі входу. | **7.0 (High)** | `[Implemented]` Політика `auth-login` (`5 req/60s` per IP) на `L-02` + account lockout (`10` невдалих спроб $\to$ `15` хв) у `users` (`L-04`). |
| **T-11** | Elev of Privilege | Мутації домогосподарства роллю `Guest` | **`L-02`** (`Nginx` $\to$ `API`, `TB-02`) $\to$ **`L-04`** (`API` $\to$ `PG`, `TB-03`) | Аутентифікований користувач із валідним JWT проходить `UseAuthentication` на `L-02`, але має лише права читання (`Guest`) щодо записів у `L-04`. | **6.5 (Medium)** | `[Implemented]` `HouseholdAccessValidator` перевіряє роль (`Owner`/`Member`/`Guest`) у `household_members` (`L-04`) для кожної мутації. |
| **T-12** | Info Disclosure | Витік приватних фото чеків/страв | **`L-01`** (`Client` $\to$ `API`) $\to$ **`L-06`** (`API` $\to$ `Gemini`, `TB-04`) та **`L-05`** (`Redis`) | Фото чеків можуть містити платіжні реквізити; збереження їх на диску або змішування кешу JSON у Redis (`L-05`) призвело б до витоку PII. | **6.5 (Medium)** | `[Implemented]` Сирі фото існують лише в RAM (0с на диску/в БД); кеш JSON у `L-05` ізольовано за `userId`/`householdId` із TTL `10m`. |
| **T-13** | Tampering | Lost Update при паралельному редагуванні запасів / страв | **`L-01`/`L-02`** (`Two Clients` $\to$ `API`) $\to$ **`L-04`** (`API` $\to$ `PG`, `TB-03`) | Два паралельні `PATCH` запити від членів сім'ї по `L-01` конкурують за один рядок `inventory_items` / `prepared_dishes` у транзакціях `L-04`. | **5.9 (Medium)** | `[Implemented]` Для `inventory_items`: PostgreSQL `xmin` OCC (`IsRowVersion()`) на `L-04` + `ETag` / `If-Match` на `L-01`/`L-02` $\to$ `409 Conflict`. `[Open Hardening Action]` Додати перевірку `If-Match`/`ETag` у `PreparedDishEndpoints` і `EdiensExceptionHandlerMiddleware` (у БД `IsRowVersion()` вже ввімкнено). |
| **T-14** | Info Disclosure | Витік `StackTrace`, `/swagger` або `/metrics` | **`L-02`** (`API` $\to$ `Nginx`) та **`L-03`/`L-08`** (`Direct :8089` / `Scrape`) | Необроблені винятки на `L-02` або доступ до `/metrics` через `L-03` розкривають внутрішню архітектуру й метрики сервісу. | **5.3 (Medium)** | `[Implemented]` RFC 9457 санітизація в `EdiensExceptionHandlerMiddleware`, `/swagger` вимкнено в Production, `/metrics` закрито в `nginx.conf` (лише RFC 1918). `[Open]` Закрити `L-03` (`:8089`). |
| **T-15** | Tampering / Supply Chain | Деплой неперевіреного коду або незахищений SSH | **`L-09`** (`GitHub Actions` $\to$ `Tailscale` $\to$ `Homeserver`, `TB-05`) | Канал `L-09` має прямий SSH-доступ до продакшн-хоста; `StrictHostKeyChecking=no` не перевіряє ключ хоста, а умова `ci-cd.yml:56` без дужок реагує на `push`/`workflow_dispatch` у `develop`. | **7.2 (High)** | `[Implemented]` Обов'язковий `verify` job (`./scripts/verify.sh`), деплой через Tailscale OAuth (`tag:ci`). `[Open Hardening Action]` Увімкнути перевірку host key і додати дужки в `ci-cd.yml:56`. |
