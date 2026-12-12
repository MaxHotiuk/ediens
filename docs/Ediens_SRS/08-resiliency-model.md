# 08. Модель надійності та стійкості (Resiliency Model: CID & RMA Workbook)

> **Статус:** Актуальна специфікація, синхронізована з кодовою базою (`Ediens.Api` .NET 8, `compose.yaml`, `compose.monitoring.yaml`, `ci-cd.yml`)  
> **Версія:** 3.0.0  
> **Модуль SRS:** Розділ 08 (Component Interaction Diagram для всіх 9 взаємодій `I-01..I-09` та повний RMA Workbook `9 × 3 = 27` режимів відмов)  
> **Зв'язок із вимогами:** NFR-01 (Latency), NFR-03 (Resiliency & Fault Tolerance), FR-01..FR-12, Gemini Vision AI  
> **Стандарти:** Microsoft .NET 8 Resilience Guidelines, Martin Kleppmann Fencing Tokens, RFC 9457 (ProblemDetails)  
> **Пов'язані розділи:** [07. Data Model](./07-data-model.md) · [09. Security & Threat Model](./09-security-model.md) · [10. Deployment & Infra](./10-deployment-model.md) · [11. Functional Analytics](./11-analytics-model.md) · [12. Monitoring & Alerting](./12-monitoring-alerting-model.md)

---

## 1. Архітектурні принципи надійності

Модель стійкості **ēdiens** формалізує поведінку системи при часткових або повних збоях кожного компонента — від обриву мобільної мережі в супермаркеті до 503-деградації Google Gemini API, вичерпання пулу з'єднань PostgreSQL або збою CI/CD-деплою.

Цільові показники:
- **Доступність (SLA):** $99.9\%$ ($\le 43.8$ хв простою/міс) для базових операцій інвентарю, рецептів та трекінгу КБЖВ.
- **Zero Data Loss (RPO $\to 0$ для транзакцій):** Усі мутації захищені ACID-транзакціями PostgreSQL 17, `xmin` OCC та `Idempotency-Key`.
- **Graceful Degradation:** Недоступність зовнішніх провайдерів (Open Food Facts, Google Gemini Vision) або Redis L2 кешу **не блокує** роботу ядра системи (ручне введення, fail-open кешу, model failover cooldown).

> *Детальний опис парадигм Consensus, Batching, Streaming та Consistency наведено в [07-data-model.md — Розділ 6](./07-data-model.md#6-consensus-batching-streaming-та-consistency).*

---

## 2. Повна діаграма взаємодії компонентів (Component Interaction Diagram — CID)

На діаграмі нижче відображено **всі 9 міжкомпонентних взаємодій (`I-01` .. `I-09`)**, які існують у реальній архітектурі платформи **ēdiens** (runtime + observability + delivery).

```mermaid
flowchart TB
    subgraph ClientTier ["Клієнтський рівень"]
        ReactPWA["<b>React 19 SPA / PWA</b><br/>Vite + Tailwind, TanStack Query,<br/>Service Worker, Offline Sync Queue"]
    end

    subgraph IngressTier ["Рівень вхідного шлюзу (DMZ)"]
        NginxWeb["<b>ediens-web (Nginx Alpine)</b><br/>Static SPA + Reverse Proxy /api/*<br/>client_max_body_size 10m, Security Headers"]
    end

    subgraph ComputeTier ["Рівень обчислень (.NET 8 Kestrel)"]
        ApiCore["<b>ediens-api (ASP.NET Core 8)</b><br/>10 Vertical Slices, JWT + Argon2id,<br/>SlidingWindowRateLimiter, IdempotencyMiddleware"]
        OutboxProc["<b>Outbox & Background Processor [Target Worker]</b><br/>SKIP LOCKED Batch Polling (TOP 50),<br/>FEFO Expiry & Cleanup Jobs"]
        BarcodeClient["<b>OpenFoodFacts Lookup</b><br/>EAN-8/13 Regex, 4s Timeout,<br/>Redis L2 Cache + Local Fallback"]
        GeminiService["<b>GeminiVisionService</b><br/>Google.GenAI SDK, Structured JSON,<br/>2m Model Cooldown + FallbackModels"]
    end

    subgraph DataTier ["Рівень стану та кешу (ediens-network)"]
        PostgresDB[("<b>ediens-postgres (PostgreSQL 17)</b><br/>TCP/5432, 18 Tables, Npgsql Pool,<br/>xmin OCC, CHECK Constraints, ACID")]
        RedisStore[("<b>ediens-redis (Redis 7 Alpine)</b><br/>TCP/6379, AOF Persistence,<br/>IDistributedCache (Ediens:), Revocation & AI Cache")]
    end

    subgraph ExternalTier ["Зовнішні сервіси (Public HTTPS)"]
        OpenFoodFacts["<b>Open Food Facts API</b><br/>world.openfoodfacts.org<br/>Product Nutrition Metadata"]
        GeminiAPI["<b>Google Gemini Vision API</b><br/>gemini-3.8-flash + Fallbacks<br/>Meal Photo & Receipt OCR"]
    end

    subgraph OpsTier ["Спостережуваність та CI/CD"]
        Prometheus["<b>Prometheus v2.54.1</b><br/>Scrape 5s/10s, alert_rules.yml"]
        Alertmanager["<b>Alertmanager v0.27.0</b><br/>Routing, Dedup, Inhibit Rules"]
        Grafana["<b>Grafana 11.2.0</b><br/>Dashboards & PromQL"]
        GitHubCI["<b>GitHub Actions + Tailscale</b><br/>Verify & SSH Deploy (tag:ci)"]
    end

    %% 9 взаємодій I-01..I-09
    ReactPWA <-->|"<b>I-01</b>: HTTPS/TLS 1.3 (REST, Cookies,<br/>Idempotency-Key, If-Match, multipart 10MB)"| NginxWeb
    NginxWeb <-->|"<b>I-02</b>: HTTP/1.1 Keep-Alive Proxy :8080<br/>(X-Forwarded-For, traceparent, strip X-User-Id)"| ApiCore
    ApiCore <-->|"<b>I-03</b>: TCP/5432 EF Core 8 / Npgsql<br/>(ACID Tx, xmin OCC, RetryOnFailure x3)"| PostgresDB
    ApiCore <-->|"<b>I-04</b>: TCP/6379 StackExchange.Redis<br/>(Revocation, Idempotency L2, Barcode & AI Cache)"| RedisStore
    OutboxProc <-->|"<b>I-05</b>: TCP/5432 SKIP LOCKED Polling<br/>& Redis Cache Invalidation"| PostgresDB
    OutboxProc -.->|"I-05b: Invalidate"| RedisStore
    ApiCore --- BarcodeClient
    BarcodeClient <-->|"<b>I-06</b>: Outbound HTTPS (Timeout 4s)<br/>EAN-13 Nutrition Lookup"| OpenFoodFacts
    ApiCore --- GeminiService
    GeminiService <-->|"<b>I-07</b>: Outbound HTTPS (Google.GenAI)<br/>Multimodal Vision + Model Failover"| GeminiAPI
    Prometheus -->|"<b>I-08</b>: HTTP Scrape /metrics (5s)<br/>Alert Eval -> Alertmanager / Grafana"| ApiCore
    Prometheus --> Alertmanager
    Grafana --> Prometheus
    GitHubCI -->|"<b>I-09</b>: Tailscale WireGuard SSH<br/>.env Sync + docker compose up --build"| ComputeTier
    GitHubCI -.->|"I-09b: Rebuild SPA & Orchestrate Stack"| IngressTier
```

---

## 3. Повний RMA Workbook (Failure Mode Analysis: 9 взаємодій × 3 відмови = 27 сценаріїв)

Для **кожної** з 9 взаємодій (`I-01` .. `I-09`) задокументовано по **3 критичних режими відмови** (загалом **27 сценаріїв**), згрупованих за 3 інфраструктурними рівнями: Edge/API (`I-01..I-02`), State/Async (`I-03..I-05`) та External/Ops (`I-06..I-09`). Алерти `AL-*` деталізовано у [12-monitoring-alerting-model.md](./12-monitoring-alerting-model.md#3-матриця-правил-алертингу-12-правил-al-01--al-12-мінмакс-межі-тип-і-критичність).

### 3.1 Рівень Edge та API (`I-01` .. `I-02`: 6 сценаріїв)

| ID | Взаємодія | Режим відмови (Failure Mode) | Першопричина (Root Cause) | Механізм детекції (Metric / Log / Exception) | Автоматичний патерн стійкості та відновлення | RTO | Вплив на SLA / UX |
| :--- | :--- | :--- | :--- | :--- | :--- | :---: | :--- |
| **I-01-F1** | `I-01` (Client $\leftrightarrow$ Nginx) | Втрата зв'язку / мережевий таймаут у супермаркеті | Слабкий сигнал 4G/LTE або підвальне приміщення під час відмітки покупок чи мутації. | Браузерний `TypeError: Failed to fetch`; у Nginx `499 Client Closed Request`. | TanStack Query retry з exponential backoff; локальна черга офлайн-синхронізації `/shopping-list/sync`; захист мутацій `Idempotency-Key`. | $\le 5\text{ с}$ | **SLA збережено.** Нуль дублювань; зміни синхронізуються при появі мережі. |
| **I-01-F2** | `I-01` (Client $\leftrightarrow$ Nginx) | Перевищення розміру фото (`413 Payload Too Large`) | Користувач завантажує RAW/HEIC фото чека або страви розміром $> 10\text{ MB}$. | Nginx повертає `413` (`client_max_body_size 10m`) або API валідація `MaxImageBytes` повертає `400/413`. | Клієнтське стиснення зображень у Canvas/WebP перед відправкою; зрозумілий RFC 9457 error у UI. | Миттєво | **Без 500 помилок.** Захист RAM сервера від OOM. |
| **I-01-F3** | `I-01` (Client $\leftrightarrow$ Nginx) | Прострочений Access Token (15 хв) або застарілий Service Worker | Сесія користувача неактивна $> 15$ хв або вийшов новий деплой SPA. | API повертає `401 Unauthorized` з `canRefresh: true` (`OnChallenge`); Nginx віддає `/sw.js` з `Cache-Control: no-cache`. | Прозорий клієнтський інтерцептор викликає `POST /api/v1/auth/refresh` (HttpOnly cookie) і повторює запит; SW оновлюється автоматично. | $\le 1\text{ с}$ | **Безшовний UX.** Користувач не вилітає з форми. |
| **I-02-F1** | `I-02` (Nginx $\leftrightarrow$ API) | Перевищення таймауту проксування (`504 Gateway Timeout`) | Довгий виклик Gemini Vision API або блокування потоку Kestrel $> 60\text{ с}$. | Nginx error log `upstream timed out (110: Connection timed out)`; `http_server_requests_total{status="504"}`. | Nginx `proxy_read_timeout 60s`; `GeminiVisionService` має власний `CancellationTokenSource` (`TimeoutSeconds`, clamp 5..120s) для раннього завершення. | $\le 15\text{ с}$ | **Часткова деградація AI.** Інші CRUD-ендпоінти не блокуються (async I/O). |
| **I-02-F2** | `I-02` (Nginx $\leftrightarrow$ API) | Сплеск відхилень Rate Limiter (`429 Too Many Requests`) | Brute-force на `/auth/login` (>5/хв), флуд `/ai/*` (>15/хв) або retry-шторм клієнта. | Заголовки `Retry-After`, `X-RateLimit-Remaining: 0`; алерт `AL-09` (`RateLimiterAbuseSpike`). | `RateLimiterExtensions` з 5 ізольованими політиками (`auth-login`, `auth-sensitive`, `ai-vision`, `barcode`, `sliding`) на базі `SlidingWindowRateLimiter`. | $\le 1\text{ с}$ | **Захист ядра.** Ізолюється лише проблемний IP/користувач. |
| **I-02-F3** | `I-02` (Nginx $\leftrightarrow$ API) | Недоступність upstream `ediens-api` (`502 Bad Gateway`) | Рестарт контейнера `ediens-api` під час деплою або OOMKilled (ліміт 1024M). | Nginx `connect() failed (111: Connection refused)`; Docker healthcheck `/health` fail; алерт `AL-03`. | Docker `restart: unless-stopped`; `depends_on: condition: service_healthy`; Nginx `proxy_connect_timeout 15s`. | $\le 15\text{ с}$ | **Короткочасна недоступність.** Автоматичний рестарт контейнера. |

### 3.2 Рівень стану та асинхронної обробки (`I-03` .. `I-05`: 9 сценаріїв)

| ID | Взаємодія | Режим відмови (Failure Mode) | Першопричина (Root Cause) | Механізм детекції (Metric / Log / Exception) | Автоматичний патерн стійкості та відновлення | RTO | Вплив на SLA / UX |
| :--- | :--- | :--- | :--- | :--- | :--- | :---: | :--- |
| **I-03-F1** | `I-03` (API $\leftrightarrow$ PostgreSQL) | Вичерпання пулу з'єднань Npgsql | Завислі `idle in transaction` запити або пік одночасних транзакцій. | `NpgsqlException: The connection pool has been exhausted`; алерт `AL-04` (>80%). | `EnableRetryOnFailure(maxRetryCount: 3, maxRetryDelay: 5s)` у `Program.cs`; таймаути транзакцій; примусове завершення завислих сесій за Runbook AL-04. | $\le 10\text{ с}$ | **Деградація запису.** Повторні спроби згладжують короткі піки. |
| **I-03-F2** | `I-03` (API $\leftrightarrow$ PostgreSQL) | Колізія оптимістичного блокування `xmin` (`409 Conflict`) | Двоє членів сім'ї одночасно списують ту саму партію `inventory_items` або порції `prepared_dishes`. | EF Core `DbUpdateConcurrencyException`; `EdiensExceptionHandlerMiddleware` $\to$ `409 Conflict`; алерт `AL-08`. | Повернення RFC 9457 `409 Conflict` із актуальним `ETag` та станом; UI показує діалог оновлення/повтору без втрати даних. | Миттєво ($< 20\text{ ms}$) | **100% цілісність.** Жодних Lost Updates чи від'ємних залишків. |
| **I-03-F3** | `I-03` (API $\leftrightarrow$ PostgreSQL) | Дедлок транзакцій (`40P01`) або недоступність БД на старті | Різнонаправлене блокування рядків у багатокроковому `/cook` або холодний старт PostgreSQL повільніший за API. | PostgreSQL `40P01: deadlock detected` (`AL-05`); на старті `CanConnectAsync() == false`. | Детерміноване сортування партій (`ORDER BY ExpiresAt ASC, Id ASC`); на старті `Program.cs` виконує 5 ретраїв по 2с перед `MigrateAsync()`; `/health` повертає `503`. | $\le 10\text{ с}$ | **Атомарний відкат.** Без пошкодження цілісності даних. |
| **I-04-F1** | `I-04` (API $\leftrightarrow$ Redis) | Повна недоступність або розрив сокета Redis | Рестарт контейнера `ediens-redis` або мережевий збій `ediens-network`. | `RedisConnectionException`; `up{job="redis"} == 0`. | **Fail-Open дизайн** у `Program.cs` (`OnTokenValidated`), `IdempotencyMiddleware` (fallback на PostgreSQL `idempotency_records`) та `AiEndpoints` (ігнорування збою кешу, прямий виклик). | $\le 2\text{ с}$ | **SLA збережено.** Система продовжує роботу через PostgreSQL. |
| **I-04-F2** | `I-04` (API $\leftrightarrow$ Redis) | Переповнення пам'яті Redis (OOM / Eviction при 512M) | Накопичення кешів штрих-кодів, AI-відповідей та ключів ідемпотентності. | Redis `OOM command not allowed`; алерт `AL-07` (>80% RAM). | Політика витіснення `allkeys-lru` + короткі TTL (`ai:*` = 10 хв, `jwt:revoked_*` = 15 хв, `idempotency` = 24 год) + персистентність AOF (`--appendonly yes`). | $\le 1\text{ с}$ | **Зростання cache miss.** Основна функціональність працює. |
| **I-04-F3** | `I-04` (API $\leftrightarrow$ Redis) | Втрата/застарівання кешу відкликання JWT (`jwt:revoked_*`) | Очищення Redis або його тимчасова недоступність після `POST /auth/logout-all`. | Логи `catch` у `JwtBearerEvents.OnTokenValidated`; розбіжність `SecurityStamp`. | Access Token має короткий TTL (**15 хв**), що обмежує вікно ризику; `POST /auth/refresh` завжди перевіряє `refresh_tokens` та `SecurityStamp` безпосередньо в PostgreSQL. | $\le 15\text{ хв}$ (max) | **Обмежений ризик.** Refresh-потік заблокований миттєво в БД. |
| **I-05-F1** | `I-05` (Outbox $\leftrightarrow$ DB/Redis) | «Отруйне» повідомлення в черзі (`Poison Pill`) | Невалідний JSON у `Payload` або посилання на видалену сутність. | `JsonException` при обробці; зростання `RetryCount` до ліміту (5); алерт `AL-06`. | Переведення запису в `Status = 'FAILED'` із записом `ErrorMessage` (Dead-Letter Isolation), щоб не блокувати решту пачки. | Миттєво | **Черга не стоїть.** Проблема локалізована до 1 події. |
| **I-05-F2** | `I-05` (Outbox $\leftrightarrow$ DB/Redis) | Падіння обробника посеред пачки (Crash mid-batch) | OOM або SIGKILL контейнера під час обробки 50 записів `outbox_messages`. | Зростання `ediens_outbox_oldest_unprocessed_age_seconds > 120s` (`AL-06`). | Вибірка через `SELECT ... FOR UPDATE SKIP LOCKED` у транзакції гарантує автоматичний rollback; після рестарту події повторно обробляються (At-Least-Once). | $\le 15\text{ с}$ | **Нульова втрата подій.** Ідемпотентні консюмери ігнорують дублі. |
| **I-05-F3** | `I-05` (Outbox $\leftrightarrow$ DB/Redis) | Відставання обробки (Backlog Spike / Cache Stampede) | Масовий імпорт чеків або синхронізація списків покупок багатьма домогосподарствами. | `ediens_outbox_pending_messages_count > 100` (`AL-06`). | Пакетна обробка по 50 записів (`ExecuteUpdateAsync`) + дедуплікація інвалідації кешу по `HouseholdId`. | $\le 60\text{ с}$ | **Тимчасова затримка** фонових агрегатів; OLTP не страждає. |

### 3.3 Рівень зовнішніх сервісів, моніторингу та CI/CD (`I-06` .. `I-09`: 12 сценаріїв)

| ID | Взаємодія | Режим відмови (Failure Mode) | Першопричина (Root Cause) | Механізм детекції (Metric / Log / Exception) | Автоматичний патерн стійкості та відновлення | RTO | Вплив на SLA / UX |
| :--- | :--- | :--- | :--- | :--- | :--- | :---: | :--- |
| **I-06-F1** | `I-06` (API $\leftrightarrow$ OpenFoodFacts) | Недоступність або 5xx від Open Food Facts | Аварія зовнішнього сервісу `world.openfoodfacts.org`. | HTTP 5xx / `HttpRequestException` у `LookupOpenFoodFactsAsync`. | Перевірка локальної БД `products` та Redis `product:barcode:*` **до** зовнішнього виклику; при збої — Graceful Fallback на `482*` stub (якщо увімкнено) або ручне створення продукту (`POST /api/v1/products`). | $\le 4\text{ с}$ | **Повна працездатність** через локальний каталог та ручне введення. |
| **I-06-F2** | `I-06` (API $\leftrightarrow$ OpenFoodFacts) | Таймаут зовнішнього запиту (> 4с) | Висока затримка відповіді стороннього сервера. | `TaskCanceledException` після `OpenFoodFacts:TimeoutSeconds` (4s, clamp 1..15s). | Жорсткий per-request таймаут + rate limiting політика `barcode` (30 req/60s) захищають пул сокетів. | $\le 4\text{ с}$ | **Захист latency.** Користувач не чекає нескінченно. |
| **I-06-F3** | `I-06` (API $\leftrightarrow$ OpenFoodFacts) | Невалідний штрих-код або бита JSON-схема відповіді | Зміна формату відповіді OpenFoodFacts або введення сміття замість EAN-8/13. | `BarcodeRegex` (`^\d{8,13}$`) $\to$ `400`; `JsonException` при парсингу відповіді. | Regex-фільтрація до мережевого виклику; безпечний парсинг із fallback на `404 Not Found` (RFC 9457) замість `500`. | Миттєво | **Нуль 500 помилок.** Пропозиція створити товар вручну. |
| **I-07-F1** | `I-07` (API $\leftrightarrow$ Gemini Vision) | Перевантаження моделі (`503 ServerError` / High Demand) | Пікове навантаження на основну модель `gemini-3.8-flash`. | `Google.GenAI.ServerError` у `GeminiVisionService.GenerateStructuredJsonAsync`. | **Вбудований Cooldown + Model Failover:** проблемна модель ставиться на 2-хвилинний cooldown (`_modelCooldownUntilUtc`), запит автоматично перемикається на наступну модель із `FallbackModels`. | $\le 3\text{ с}$ | **Прозорий failover** для користувача без помилки. |
| **I-07-F2** | `I-07` (API $\leftrightarrow$ Gemini Vision) | Таймаут або відсутній/невалідний `GEMINI_API_KEY` | Велике/розмите фото чека перевищує `TimeoutSeconds`, або ключ не задано/вичерпано квоту. | `OperationCanceledException` (`GEMINI_TIMEOUT`) або `GEMINI_NOT_CONFIGURED` / `GEMINI_UPSTREAM_ERROR`. | Linked `CancellationTokenSource` (5..120s); повернення структурованого `503 Service Unavailable` (RFC 9457) з підказкою повторити або ввести дані вручну; повторні ідентичні фото обслуговуються з Redis кешу (10 хв). | $\le 1\text{ с}$ | **Локалізована деградація.** Ручне додавання їжі/інвентарю працює. |
| **I-07-F3** | `I-07` (API $\leftrightarrow$ Gemini Vision) | Відхилення `ThinkingConfig` або невалідний JSON від LLM | Резервна модель не підтримує `ThinkingConfig` або модель повернула обрізаний/порожній JSON. | `ClientError` ("Thinking") або `JsonException` (`GEMINI_INVALID_RESPONSE` / `GEMINI_EMPTY_RESPONSE`). | Автоматичний retry без `ThinkingConfig` (рядки 427–436 `GeminiVisionService.cs`); жорсткий `ResponseJsonSchema` + `Math.Clamp` для КБЖВ (0..1000 kcal, 0..100g) + нормалізація одиниць (`g/ml/pcs`). | $\le 2\text{ с}$ | **Захист БД від галюцинацій** та некоректних чисел. |
| **I-08-F1** | `I-08` (Monitoring Stack) | Недоступність `/metrics` або падіння Prometheus | Контейнер `ediens-prometheus` перезавантажується або `ediens-api` не відповідає протягом 5с. | `up{job="ediens-api"} == 0` (`AL-03`); Docker healthcheck `/-/healthy`. | Docker `restart: unless-stopped`; `scrape_timeout: 5s`; дані TSDB збережені в named volume `promdata`. | $\le 15\text{ с}$ | **Нульовий вплив на користувачів.** Короткий розрив графіка. |
| **I-08-F2** | `I-08` (Monitoring Stack) | Недоступність Alertmanager або зациклення алертів (Alert Storm) | Збій `ediens-alertmanager` або каскадне спрацювання `warning` + `critical` правил. | `up{job="alertmanager"} == 0`; дублювання сповіщень. | Конфігурація `inhibit_rules` у `alertmanager.yml` (critical пригнічує warning), `group_wait: 10s`, `group_interval: 30s`, `repeat_interval: 30m/1h`. | $\le 30\text{ с}$ | **Запобігання alert fatigue** чергового інженера. |
| **I-08-F3** | `I-08` (Monitoring Stack) | Переповнення тому `promdata` або збій Grafana | Аномальна кардинальність міток (high cardinality labels) у метриках. | Зростання диска (`AL-10`); падіння `ediens-grafana` (`/api/health`). | Заборона необмежених label values (наприклад, raw UUID у `http_route`); жорсткий TSDB retention 30d; авто-провізіонування дашбордів із `infra/monitoring/grafana/provisioning`. | $\le 30\text{ с}$ | **Без втрати конфігів** (IaC provisioning). |
| **I-09-F1** | `I-09` (CI/CD $\leftrightarrow$ Homeserver) | Провал перевірок `scripts/verify.sh` у CI | Синтаксична помилка, провал `dotnet test`, використання забороненого `localStorage` або моків. | Job `verify` у `.github/workflows/ci-cd.yml` завершується з non-zero exit code. | Job `deploy` має жорстку залежність `needs: verify` — невалідний код **фізично блокується** від деплою в продакшн. | N/A (Prevented) | **100% захист продакшну** від зламаних релізів. |
| **I-09-F2** | `I-09` (CI/CD $\leftrightarrow$ Homeserver) | Розрив Tailscale WireGuard VPN або SSH під час деплою | Тимчасова недоступність OAuth Tailscale або домашнього сервера. | Помилка кроку `Connect to Tailscale` або `ssh` у GitHub Actions. | `set -e` зупиняє деплой до `docker compose up`; поточні контейнери на сервері продовжують працювати без змін; підтримується ручний перезапуск `workflow_dispatch`. | $\le 2\text{ хв}$ | **Нульовий простій.** Стара версія лишається живою. |
| **I-09-F3** | `I-09` (CI/CD $\leftrightarrow$ Homeserver) | Збій міграції EF Core після `docker compose up -d --build` | Несумісна міграція схеми або недоступність PostgreSQL при старті нового контейнера `ediens-api`. | `Program.cs` кидає `InvalidOperationException` у Production; healthcheck `/health` не проходить. | `ediens-web` чекає `condition: service_healthy`; швидкий rollback через `git checkout <prev_sha> && docker compose up -d --build` + відновлення з щоденного `pg_dump`. | $\le 5\text{ хв}$ | **Швидкий відкат** без втрати даних. |
