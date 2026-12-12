# 08. Модель надійності та стійкості (Resiliency Model: CID & RMA Workbook)

> **Статус:** Фактична специфікація за кодом (`Ediens.Api`, `compose.yaml`, `compose.monitoring.yaml`, `infra/nginx/nginx.conf`, `.github/workflows/ci-cd.yml`)  
> **Версія:** 4.0.0  
> **Модуль SRS:** Розділ 08 (Component Interaction Diagram для всіх 8 реальних взаємодій `I-01..I-08` та повний RMA Workbook `8 × 3 = 24` режими відмов)  
> **Пов'язані розділи:** [07. Data Model](./07-data-model.md) · [09. Security & Threat Model](./09-security-model.md) · [10. Deployment & Infra](./10-deployment-model.md) · [11. Functional Analytics](./11-analytics-model.md) · [12. Monitoring & Alerting](./12-monitoring-alerting-model.md)

---

## 1. Реальні механізми стійкості в системі

У поточній реалізації **ēdiens** стійкість забезпечується комбінацією мережевих, транзакційних і прикладних механізмів (без вигаданих зовнішніх воркерів):
- **PostgreSQL 17 + EF Core 8:** `EnableRetryOnFailure(maxRetryCount: 3, maxRetryDelay: TimeSpan.FromSeconds(5))`, стартовий цикл очікування БД (5 спроб по 2с у `Program.cs`), `xmin` OCC (`IsRowVersion()`) для `inventory_items` і `prepared_dishes`, декларативні `CHECK` обмеження.
- **Redis 7 (AOF) з Fail-Open поведінкою:** Якщо Redis недоступний, перевірка відкликання JWT у `OnTokenValidated`, кешування AI-відповідей (`AiEndpoints`) та `IdempotencyMiddleware` не падають — запити коректно обслуговуються або переходять на PostgreSQL (`idempotency_records`, `AddDistributedMemoryCache()` при відсутності `RedisConnection`).
- **Gemini Vision Model Failover (`GeminiVisionService.cs`):** Автоматичний 2-хвилинний cooldown (`ModelCooldownDuration = 2m`) при `ServerError` (503) і перемикання на наступну модель із `FallbackModels`, авто-повтор без `ThinkingConfig` при `ClientError`, обмежений `CancellationTokenSource` (`TimeoutSeconds`, clamp `5..120s`).
- **Open Food Facts Fallback (`ProductEndpoints.cs`):** Перевірка локальної БД `products` і Redis кешу (`24h`) до зовнішнього виклику, жорсткий таймаут (`OpenFoodFacts:TimeoutSeconds`, за замовчуванням `4s`, clamp `1..15s`), опціональний `FallbackTo482Stub` та повернення `503` (RFC 9457) при недоступності.

---

## 2. Діаграма взаємодії компонентів (CID — усі 8 реальних взаємодій `I-01` .. `I-08`)

```mermaid
flowchart TB
    subgraph ClientTier ["Клієнтський рівень"]
        ReactPWA["<b>React 19 SPA / PWA</b><br/>Vite + Tailwind, TanStack Query,<br/>Axios Interceptors, Service Worker"]
    end

    subgraph IngressTier ["Рівень зворотного проксі (ediens-web)"]
        NginxWeb["<b>ediens-web (Nginx Alpine)</b><br/>Static SPA + Proxy /api/, /swagger, /health, /metrics<br/>client_max_body_size 10m, strip X-User-Id"]
    end

    subgraph ComputeTier ["Рівень обчислень (ediens-api, .NET 8)"]
        ApiCore["<b>ediens-api (ASP.NET Core 8 Kestrel)</b><br/>10 Vertical Slices, JWT + Argon2id,<br/>RateLimiter (5 policies), IdempotencyMiddleware"]
    end

    subgraph DataTier ["Рівень стану та кешу (ediens-network)"]
        PostgresDB[("<b>ediens-postgres (PostgreSQL 17 Alpine)</b><br/>TCP/5432, 18 Tables, Npgsql Pool,<br/>xmin OCC, CHECK Constraints, pgdata")]
        RedisStore[("<b>ediens-redis (Redis 7 Alpine)</b><br/>TCP/6379, --appendonly yes (AOF),<br/>IDistributedCache (Ediens:), redisdata")]
    end

    subgraph ExternalTier ["Зовнішні HTTPS API"]
        OpenFoodFacts["<b>Open Food Facts API</b><br/>world.openfoodfacts.org<br/>EAN-8/13 Nutrition Lookup"]
        GeminiAPI["<b>Google Gemini Vision API</b><br/>gemini-3.8-flash + FallbackModels<br/>Meal Photo & Receipt OCR"]
    end

    subgraph MonitoringTier ["Стек моніторингу (compose.monitoring.yaml)"]
        Prometheus["<b>ediens-prometheus (v2.54.1)</b><br/>Scrape 5s/10s, alert_rules.yml"]
        Alertmanager["<b>ediens-alertmanager (v0.27.0)</b><br/>Routing, Group, Inhibit Rules"]
        Grafana["<b>ediens-grafana (11.2.0)</b><br/>ediens_overview.json"]
    end

    subgraph DeliveryTier ["CI/CD та Доставка (ci-cd.yml)"]
        GitHubCI["<b>GitHub Actions + Tailscale VPN</b><br/>./scripts/verify.sh -> SSH Deploy (tag:ci)"]
    end

    %% 8 реальних взаємодій
    ReactPWA <-->|"<b>I-01</b>: HTTP/HTTPS (REST, HttpOnly Cookie,<br/>Idempotency-Key, If-Match, multipart 10MB)"| NginxWeb
    NginxWeb <-->|"<b>I-02</b>: HTTP/1.1 Proxy :8080<br/>(X-Forwarded-For, traceparent, connect 15s, read 60s)"| ApiCore
    ApiCore <-->|"<b>I-03</b>: TCP/5432 EF Core 8 / Npgsql<br/>(ACID Tx, xmin OCC, EnableRetryOnFailure x3)"| PostgresDB
    ApiCore <-->|"<b>I-04</b>: TCP/6379 StackExchange.Redis<br/>(Revocation, Idempotency L2, Barcode & AI Cache)"| RedisStore
    ApiCore <-->|"<b>I-05</b>: Outbound HTTPS (Timeout 4s)<br/>OpenFoodFactsLookupAsync"| OpenFoodFacts
    ApiCore <-->|"<b>I-06</b>: Outbound HTTPS (Google.GenAI SDK)<br/>Structured JSON + 2m Model Cooldown"| GeminiAPI
    Prometheus -->|"<b>I-07</b>: HTTP Scrape GET /metrics (5s)<br/>Alert Eval -> Alertmanager / Grafana"| ApiCore
    Prometheus --> Alertmanager
    Grafana --> Prometheus
    GitHubCI -->|"<b>I-08</b>: Tailscale WireGuard SSH<br/>.env Sync + docker compose up -d --build"| ComputeTier
    GitHubCI -.->|"Rebuild & Restart Stack"| IngressTier
```

---

## 3. RMA Workbook (Failure Mode Analysis: 8 взаємодій × 3 відмови = 24 сценарії)

У таблицях нижче задокументовано по **3 реальні режими відмови** для кожної з 8 взаємодій (`I-01`..`I-08`).

### 3.1 Рівень Edge та API (`I-01` .. `I-02`: 6 сценаріїв)

| ID | Взаємодія | Режим відмови | Першопричина | Механізм детекції | Реалізований патерн стійкості | Вплив на SLA / UX |
| :-: | :--- | :--- | :--- | :--- | :--- | :--- |
| **I-01-F1** | `I-01` (Client $\leftrightarrow$ Nginx) | Втрата мережі / повторний запит мутації | Нестабільний 4G/Wi-Fi під час натискання «Приготувати» або логування їжі. | Помилка мережі в браузері / `499` у Nginx `access.log`. | `IdempotencyMiddleware` (`Idempotency-Key` + SHA-256 тіла) повертає кешовану відповідь без повторного списання. | **Цілісність збережена.** Дублі мутацій виключені. |
| **I-01-F2** | `I-01` (Client $\leftrightarrow$ Nginx) | Перевищення ліміту розміру фото (`413` / `400`) | Завантаження фото чека/страви $> 10\text{ MB}$ або $> \text{MaxImageBytes}$ чи непідтримуваний MIME-тип. | Nginx `client_max_body_size 10m` (`413`) або `AiEndpoints.ReadAndValidateImageAsync` (`400`). | Whitelist MIME (`jpeg/jpg/png/webp/heic/heif`) та рання перевірка розміру до передавання в AI-запит. | **Без 500 помилок.** Захист RAM сервера. |
| **I-01-F3** | `I-01` (Client $\leftrightarrow$ Nginx) | Закінчення терміну Access Token (15 хв) | Сесія не оновлювалася $> 15$ хв (`JwtSettings.AccessTokenMinutes = 15`). | `JwtBearerEvents.OnChallenge` повертає `401` (RFC 9457) з `canRefresh: true`. | Клієнтський інтерцептор викликає `POST /api/v1/auth/refresh` з HttpOnly cookie і повторює запит. | **Безшовне оновлення** без повторного логіну. |
| **I-02-F1** | `I-02` (Nginx $\leftrightarrow$ API) | Таймаут проксування (`504 Gateway Timeout`) | Довгий запит до Gemini Vision перевищив `proxy_read_timeout 60s` у `nginx.conf`. | Nginx `error.log` (`upstream timed out`); HTTP `504`. | `GeminiVisionService` обмежує час `CancellationTokenSource` (`TimeoutSeconds`, clamp `5..120s`). | **Інші ендпоінти не блокуються** (async I/O). |
| **I-02-F2** | `I-02` (Nginx $\leftrightarrow$ API) | Спрацювання Rate Limiter (`429`) | $>5$ спроб/хв на `/auth/login`, $>15$/хв на `/ai/*`, $>30$/хв на `/barcode` або $>120$/хв загалом. | `RateLimiterOptions.OnRejected` виставляє `429`, `Retry-After`, `X-RateLimit-*`. | 5 ізольованих `SlidingWindowRateLimiter` політик (`SegmentsPerWindow = 6`), RFC 9457 JSON. | **Ізолюється лише зловмисник/клієнт.** |
| **I-02-F3** | `I-02` (Nginx $\leftrightarrow$ API) | Падіння або рестарт `ediens-api` (`502`) | OOMKilled (ліміт `1024M` у `compose.yaml`) або перезапуск при деплої. | Nginx `connect() failed`; `/health` fail (`503` або connection refused). | Docker `restart: unless-stopped`, `depends_on: condition: service_healthy`, `proxy_connect_timeout 15s`. | **Автоматичний рестарт** контейнера (~15с). |

### 3.2 Рівень стану: PostgreSQL та Redis (`I-03` .. `I-04`: 6 сценаріїв)

| ID | Взаємодія | Режим відмови | Першопричина | Механізм детекції | Реалізований патерн стійкості | Вплив на SLA / UX |
| :-: | :--- | :--- | :--- | :--- | :--- | :--- |
| **I-03-F1** | `I-03` (API $\leftrightarrow$ PostgreSQL) | Тимчасовий мережевий збій або холодний старт БД | Контейнер `ediens-postgres` ще ініціалізується або короткий розрив bridge-мережі. | `CanConnectAsync() == false`; `NpgsqlException` у логах API. | У `Program.cs`: 5 спроб підключення по 2с на старті + `EnableRetryOnFailure(maxRetryCount: 3, maxRetryDelay: 5s)`; `/health` повертає `503`. | **Стійкість до транзієнтних збоїв.** |
| **I-03-F2** | `I-03` (API $\leftrightarrow$ PostgreSQL) | Колізія `xmin` OCC (`409 Conflict`) | Двоє членів сім'ї одночасно змінюють ту саму `inventory_items` або `prepared_dishes`. | EF Core `DbUpdateConcurrencyException`, перехоплений `EdiensExceptionHandlerMiddleware`. | Повернення RFC 9457 `409 Conflict` з актуальним `ETag`; дані не перезаписуються наосліп. | **100% захист від Lost Update.** |
| **I-03-F3** | `I-03` (API $\leftrightarrow$ PostgreSQL) | Порушення інваріанту БД (`CHECK` / `UNIQUE`) | Спроба списати більше за наявний залишок (що дало б `Quantity < 0`) або дубль `IdempotencyKey`. | `PostgresException` (constraint violation) або доменна перевірка перед записом. | Атомарний `ROLLBACK` транзакції, RFC 9457 `422`/`409` відповідь без витоку SQL. | **Неможливість від'ємних залишків.** |
| **I-04-F1** | `I-04` (API $\leftrightarrow$ Redis) | Недоступність або падіння `ediens-redis` | Перезапуск контейнера Redis або відсутність `ConnectionStrings:RedisConnection`. | `catch` блоки в `Program.cs`, `AiEndpoints`, `IdempotencyMiddleware`. | **Fail-Open:** `Program.cs` перемикається на `AddDistributedMemoryCache()` при порожньому рядку; при runtime-помилці кеш ігнорується, а ідемпотентність працює через PostgreSQL `idempotency_records`. | **Система лишається працездатною.** |
| **I-04-F2** | `I-04` (API $\leftrightarrow$ Redis) | Втрата даних при перезапуску Redis | Аварійне вимкнення хоста. | Перезапуск `ediens-redis`. | У `compose.yaml` увімкнено `redis-server --appendonly yes` + том `ediens_redisdata`. | **Мінімальна втрата кешу.** |
| **I-04-F3** | `I-04` (API $\leftrightarrow$ Redis) | Розбіжність кешу відкликання JWT після збою Redis | Redis був недоступний під час `POST /auth/logout-all`. | Помилка запису `jwt:revoked_user:{userId}` у `catch`. | `POST /auth/refresh` завжди перевіряє `refresh_tokens` у PostgreSQL; Access Token діє не довше `15 хв`. | **Обмежене вікно (<= 15 хв).** |

### 3.3 Рівень зовнішніх API (`I-05` .. `I-06`: 6 сценаріїв)

| ID | Взаємодія | Режим відмови | Першопричина | Механізм детекції | Реалізований патерн стійкості | Вплив на SLA / UX |
| :-: | :--- | :--- | :--- | :--- | :--- | :--- |
| **I-05-F1** | `I-05` (API $\leftrightarrow$ OpenFoodFacts) | Недоступність провайдера (`503` / мережевий збій) | Аварія `world.openfoodfacts.org`. | `LookupOpenFoodFactsAsync` повертає помилку. | Локальна БД + Redis кеш (`24h`) перевіряються першими; опціональний `FallbackTo482Stub`, інакше RFC 9457 `503`. | **Локальний каталог і ручне введення працюють.** |
| **I-05-F2** | `I-05` (API $\leftrightarrow$ OpenFoodFacts) | Таймаут зовнішнього запиту | Висока затримка відповіді Open Food Facts. | `CancellationToken` після `OpenFoodFacts:TimeoutSeconds` (4s, clamp 1..15s). | Жорсткий таймаут + `barcode` rate limit (`30 req/60s`) не дають зависнути потокам API. | **Обмежений час очікування (<= 4s).** |
| **I-05-F3** | `I-05` (API $\leftrightarrow$ OpenFoodFacts) | Невалідний формат штрих-коду або 404 | Введено нецифровий рядок або товар відсутній у базі. | `BarcodeRegex` (`^\d{8,13}$`) $\to$ `400`; `NotFound` $\to$ `404`. | Валідація regex до запиту в БД/HTTP; коректний `404` з `resourceId`. | **Нуль 500 помилок.** |
| **I-06-F1** | `I-06` (API $\leftrightarrow$ Gemini Vision) | Перевантаження моделі (`503 ServerError`) | Високе навантаження на основну модель `gemini-3.8-flash`. | `catch (ServerError)` у `GeminiVisionService.GenerateStructuredJsonAsync`. | **2-хвилинний Cooldown (`_modelCooldownUntilUtc`)** на проблемну модель + автоматичний failover на наступну з `FallbackModels`. | **Прозоре перемикання на резервну модель.** |
| **I-06-F2** | `I-06` (API $\leftrightarrow$ Gemini Vision) | Таймаут або відсутній `GEMINI_API_KEY` | Розмите/важке фото (при `TimeoutSeconds` до `120s` перевищує Nginx `proxy_read_timeout 60s`) або не задано ключ у `.env`. | `GEMINI_TIMEOUT` / `GEMINI_NOT_CONFIGURED` / `GEMINI_UPSTREAM_ERROR` або Nginx `504`. | Linked `CancellationTokenSource` (`5..120s`), Redis-кеш повторів за SHA-256 (`10m`), зрозуміла відповідь `503` (RFC 9457). | **Ручне логування та чеки не блокуються.** |
| **I-06-F3** | `I-06` (API $\leftrightarrow$ Gemini Vision) | Відхилення `ThinkingConfig` або битий JSON | Резервна модель не підтримує `ThinkingConfig` або повернула неповний JSON. | `ClientError` ("Thinking") / `JsonException` (`GEMINI_INVALID_RESPONSE`). | Авто-retry без `ThinkingConfig`; жорстка `ResponseJsonSchema` + `Math.Clamp` для КБЖВ (0..1000 / 0..100). | **Захист БД від невалідних значень.** |

### 3.4 Рівень моніторингу та CI/CD (`I-07` .. `I-08`: 6 сценаріїв)

| ID | Взаємодія | Режим відмови | Першопричина | Механізм детекції | Реалізований патерн стійкості | Вплив на SLA / UX |
| :-: | :--- | :--- | :--- | :--- | :--- | :--- |
| **I-07-F1** | `I-07` (Monitoring Stack) | Недоступність `/metrics` або падіння `ediens-api` | Контейнер `ediens-api` не відповідає протягом `scrape_timeout: 5s`. | Правило `EdiensApiDown` (`up{job="ediens-api"} == 0`). | Docker `restart: unless-stopped`; TSDB дані збережені у `ediens_promdata`. | **Детекція недоступності за 1 хв.** |
| **I-07-F2** | `I-07` (Monitoring Stack) | Дублювання/шторм алертів (Alert Storm) | Одночасне спрацювання `warning` і `critical` правил. | Потік сповіщень в Alertmanager. | `inhibit_rules` у `alertmanager.yml` (`critical` пригнічує `warning` для того ж `alertname`/`service`), `group_wait: 10s`, `repeat_interval: 30m/1h`. | **Контрольована частота сповіщень.** |
| **I-07-F3** | `I-07` (Monitoring Stack) | Відсутність зовнішніх webhook-каналів у `alertmanager.yml` | У поточному `alertmanager.yml` масиви `webhook_configs: []` порожні. | Алерти видно в UI Prometheus (:9090) та Alertmanager (:9093), але зовнішні нотифікації не йдуть. | Відома конфігураційна прогалина: перед бойовим чергуванням (on-call) необхідно прописати Telegram/PagerDuty webhook URL. | **Необхідне доналаштування приймачів.** |
| **I-08-F1** | `I-08` (CI/CD $\leftrightarrow$ Homeserver) | Провал перевірок `./scripts/verify.sh` у CI | Не пройдено анти-мок/анти-`localStorage` скан, `dotnet test` або `npm run build`. | Job `verify` у `ci-cd.yml` падає з exit code != 0. | Job `deploy` має `needs: verify`, тому деплой на сервер не запускається. | **100% захист `main` від зламаного коду.** |
| **I-08-F2** | `I-08` (CI/CD $\leftrightarrow$ Homeserver) | Розрив Tailscale VPN або SSH під час деплою | Недоступний `TS_OAUTH_CLIENT_ID`/`SECRET` або домашній сервер офлайн. | Помилка кроку `Connect to Tailscale` чи `ssh`. | `set -e` зупиняє скрипт до `docker compose up`; поточні контейнери на хості продовжують працювати. | **Нульовий простій поточної версії.** |
| **I-08-F3** | `I-08` (CI/CD $\leftrightarrow$ Homeserver) | Помилка міграції EF Core при старті `ediens-api` | Невдала міграція після `docker compose up -d --build`. | `Program.cs` кидає виняток у Production і контейнер не проходить `/health`. | `ediens-web` має `depends_on: ediens-api: condition: service_healthy`; відкат через `git checkout <prev_sha> && docker compose up -d --build`. | **Швидкий ручний відкат.** |
