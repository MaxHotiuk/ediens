# 04. Архітектура системи (System Architecture)

> **Статус:** Фактична специфікація, узгоджена з кодом (`Ediens.Api.csproj`, `EndpointExtensions.cs`, `Program.cs`, `compose.yaml`, `compose.monitoring.yaml`, `09-security-model.md`, `10-deployment-model.md`)  
> **Версія:** 2.0.0  
> **Авторство:** ēdiens System Architecture Working Group  
> **Пов'язані розділи:** [07. Data Model](./07-data-model.md) · [08. Resiliency](./08-resiliency-model.md) · [09. Security & Threat Model](./09-security-model.md) · [10. Deployment & Infra](./10-deployment-model.md)

---

## 4.1 Загальний огляд архітектурного стилю

Архітектура системи **ēdiens** реалізована як **модульний моноліт (Modular Monolith)** із використанням **Vertical Slice Architecture** на бекенді (**`.NET 8` / `net8.0`**, 10 вертикальних слайсів, 66 бізнес + 4 системні маршрути) та реактивного клієнтського застосунку **Single Page Application (React 19 + TypeScript + Vite 6 PWA)**. Такий підхід забезпечує нульову мережеву затримку між модулями, ACID-гарантії в межах єдиної СУБД PostgreSQL 17 (18 таблиць), чітку ізоляцію фіч і просте розгортання через Docker Compose.

Система описана за рівнями **C4 Model** (Context, Containers, Components) із чітким розмежуванням **фактично розгорнутих компонентів** та **запланованих елементів Phase 2** (див. розділ 4.7).

---

## 4.2 C4 Рівень 1: Діаграма контексту системи (System Context)

Діаграма контексту показує межі системи **ēdiens**, ролі користувачів (`Owner`, `Member`, `Guest`) та активні зовнішні інтеграції (`Open Food Facts API`, `Google Gemini Vision API`), а також запланований у Phase 2 канал сповіщень (`Web Push Gateway`).

```mermaid
flowchart TB
    subgraph Users ["Користувачі системи ēdiens (RBAC: Owner / Member / Guest)"]
        user1["Meal Prepper (Owner / Member)\nКонтролює КБЖВ, логує прийоми їжі,\nвикористовує 1-Click Cook та AI Vision"]
        user2["Household Member / Guest\nВеде запаси холодильника, список покупок\nабо переглядає дані у режимі read-only (Guest)"]
    end

    subgraph EdiensSystemBoundary ["Контур системи ēdiens"]
        ediensApp["Платформа ēdiens\nУправління запасами за FEFO,\nтрекінг КБЖВ, Smart-рецепти, Prepared Dishes,\nспільний список покупок та AI Vision OCR"]
    end

    subgraph ExternalSystems ["Активні зовнішні сервіси"]
        offApi["Open Food Facts API\nПошук КБЖВ за EAN-8/13\nHTTPS, timeout 4s + 24h Redis кеш"]
        geminiApi["Google Gemini Vision API\ngemini-3.8-flash + FallbackModels\nАналіз фото страв і чеків"]
    end

    subgraph PlannedExternal ["Заплановано (Phase 2 — не розгорнуто)"]
        pushProvider["Web Push Gateway [Planned]\nVAPID сповіщення про термін придатності"]
    end

    user1 -->|"HTTPS/HTTP REST + Multipart\nJWT + HttpOnly Refresh Cookie"| ediensApp
    user2 -->|"HTTPS/HTTP REST\nRBAC HouseholdAccessValidator"| ediensApp

    ediensApp -->|"EAN-8/13 Lookup [HTTPS]"| offApi
    ediensApp -->|"Photo/Receipt Analysis [HTTPS TLS 1.3]"| geminiApi
    ediensApp -.->|"Planned Phase 2 [VAPID]"| pushProvider
```

---

## 4.3 C4 Рівень 2: Діаграма контейнерів (Container Diagram)

Контейнерна топологія відповідає фактичним файлам `compose.yaml` (4 контейнери) та `compose.monitoring.yaml` (3 контейнери).

```mermaid
flowchart TB
    subgraph Clients ["Клієнтський рівень (Browser / Mobile PWA)"]
        spa["Web Single Page App\nReact 19, TypeScript, Vite 6, Tailwind CSS\nService Worker, вирішення конфліктів 409"]
    end

    subgraph Edge ["Мережевий шлюз (DMZ / Edge)"]
        proxy["ediens-web (Nginx 1.27 Alpine)\nHost :8088 -> :80\nСтатика SPA, проксі /api/* (max 10m),\nзатирання X-User-Id, ACL /metrics"]
    end

    subgraph ApplicationTier ["Прикладний рівень (.NET 8 / net8.0)"]
        api["ediens-api (.NET 8 Minimal APIs)\nHost :8089 -> :8080\n10 Vertical Slices, RFC 9457, JWT HS256 + Argon2id,\nRBAC, 5x SlidingWindowRateLimiter, Idempotency, EF Core 8"]
        worker["Background Worker Daemon [Planned Phase 2]\nOutbox SKIP LOCKED Consumer & FEFO Alerts\n(Не розгорнуто в compose.yaml)"]
    end

    subgraph DataTier ["Рівень збереження даних (Stateful)"]
        db[("ediens-postgres (PostgreSQL 17)\n18 таблиць, ACID Tx, CHECK >= 0,\nxmin RowVersion, outbox_messages, idempotency_records")]
        redis[("ediens-redis (Redis 7 AOF)\nIDistributedCache (Ediens:): JWT Revocation (15m),\nIdempotency L2 (24h), Barcode (24h), AI JSON (10m)")]
    end

    subgraph ObservabilityTier ["Стек спостережуваності (compose.monitoring.yaml)"]
        prom["Prometheus v2.54.1 (:9090)\nScrape /metrics кожні 5s, alert_rules.yml"]
        am["Alertmanager v0.27.0 (:9093)\nRouting & Inhibit Rules"]
        graf["Grafana 11.2.0 (:3000)\nДашборд ediens_overview.json"]
    end

    subgraph ExternalTier ["Зовнішні SaaS API"]
        off["Open Food Facts API\nHTTPS (4s timeout)"]
        gemini["Google Gemini Vision API\nHTTPS TLS 1.3 (2m cooldown + fallbacks)"]
    end

    spa -->|"HTTP/HTTPS REST + Multipart"| proxy
    proxy -->|"HTTP/1.1 Proxy /api/*"| api

    api -->|"EF Core 8 / Npgsql (TCP :5432)"| db
    api -->|"StackExchange.Redis (TCP :6379, Fail-Open)"| redis
    api -->|"EAN-8/13 Lookup"| off
    api -->|"Meal/Receipt Vision"| gemini

    worker -.->|"Planned Phase 2: SKIP LOCKED"| db
    prom -->|"GET /metrics (5s)"| api
    prom -->|"Alerts"| am
    graf -->|"PromQL"| prom

    style worker stroke-dasharray: 5 5
```

---

## 4.4 C4 Рівень 3: Компонентна архітектура Web API (10 Vertical Slices)

Бекенд `src/Ediens.Api/` реалізує **10 вертикальних зрізів**, зареєстрованих у `Features/EndpointExtensions.cs` (66 бізнес-ендпоінтів + 4 системні маршрути `/`, `/health`, `/api/v1/ping`, `/metrics`):

```mermaid
classDiagram
    class AuthSlice {
        +Register / Login / Refresh
        +Logout / LogoutAll / Me (GET, PATCH)
        -Argon2id (64MB, 3 iter, 4 thr)
        -JwtHS256 + RTR FamilyId + Lockout
    }

    class HouseholdSlice {
        +CRUD Households
        +JoinByInviteCode / RegenerateInviteCode
        +MembersList / UpdateRole / RemoveMember
        -Roles: Owner, Member, Guest
    }

    class InventorySlice {
        +CreateBatch / GetBatchesFEFO
        +PatchQuantity (If-Match xmin -> 409)
        +DeleteBatch / OutboxEventWrite
    }

    class RecipeAndPlanSlice {
        +GetRecommendations (FEFO + Macros)
        +CookRecipe1Click (Idempotency + ACID)
        +PlannedRecipes CRUD
    }

    class PreparedDishSlice {
        +Create / List / Patch / Consume / Delete
        -RemainingServings CHECK 0..Total
        -IsRowVersion (xmin in DB)
    }

    class MealAndNutritionSlice {
        +LogMeal / UnifiedEat
        +GetSetDailyTargets / MacroSummary
        -DailyNutritionSummaries
    }

    class ProductAndShoppingSlice {
        +CatalogSearch / BarcodeLookup (OFF)
        +ShoppingList Sync (LWW Version)
        +TransferToInventory / SyncFromPlanned
    }

    class AiVisionSlice {
        +AnalyzeMealPhoto (Gemini)
        +AnalyzeReceiptPhotos (Gemini)
        +CommitReceiptImport (ACID + Aliases)
    }

    class CrossCuttingPipeline {
        +UseForwardedHeaders
        +EdiensExceptionHandlerMiddleware (RFC 9457)
        +JwtBearer + Redis Revocation Check
        +HouseholdAccessValidator (Owner/Member/Guest)
        +SlidingWindowRateLimiter (5 policies)
        +IdempotencyMiddleware (SHA-256 PG+Redis)
    }

    AuthSlice ..> CrossCuttingPipeline
    HouseholdSlice ..> CrossCuttingPipeline
    InventorySlice ..> CrossCuttingPipeline
    RecipeAndPlanSlice ..> CrossCuttingPipeline
    PreparedDishSlice ..> CrossCuttingPipeline
    MealAndNutritionSlice ..> CrossCuttingPipeline
    ProductAndShoppingSlice ..> CrossCuttingPipeline
    AiVisionSlice ..> CrossCuttingPipeline
```

### Повний перелік 10 вертикальних зрізів (`src/Ediens.Api/Features/`):
1. **Features/Auth (7 маршрутів):** реєстрація, вхід (`Argon2id`, lockout 10/15 хв), ротація `HttpOnly` refresh cookie (RTR `FamilyId`), `logout`, `logout-all`, профіль `/me`.
2. **Features/Households (10 маршрутів):** багатокористувацькі домогосподарства з трьома ролями **`Owner`**, **`Member`** та **`Guest`**, генерація/приєднання за інвайт-кодом, керування учасниками; контроль доступу реалізовано через явний **`HouseholdAccessValidator`** на рівні ендпоінтів.
3. **Features/Products (7 маршрутів):** каталог продуктів, пошук, кастомні макроси, пошук штрих-кодів EAN-8/13 (`[GeneratedRegex(@"^\d{8,13}$")]` + Open Food Facts + 24h Redis кеш).
4. **Features/Inventory (5 маршрутів):** партії запасів (`inventory_items`) із FEFO-сортуванням, `xmin` OCC (`ETag`/`If-Match` $\to$ `409 Conflict`), запис подій у `outbox_messages`.
5. **Features/Recipes (13 маршрутів):** FEFO + КБЖВ скоринг рекомендацій, атомарний `1-Click Cook`, планування меню (`planned_recipes`).
6. **Features/PreparedDishes (5 маршрутів):** багатопорційні приготовані страви (`prepared_dishes`), контроль `RemainingServings` через `CHECK`, `IsRowVersion()`.
7. **Features/Meals (4 маршрути):** логування прийомів їжі (`meal_logs`, `meal_log_items`), уніфіковане споживання, мульти-учасники.
8. **Features/Nutrition (4 маршрути):** цілі КБЖВ (`nutrition_targets`), денний прогрес (`daily_nutrition_summaries`), історія харчування.
9. **Features/ShoppingList (8 маршрутів):** спільний список покупок, офлайн-синк із LWW `Version`, авто-синхронізація із запланованих рецептів та перенесення в інвентар.
10. **Features/Ai (3 маршрути):** мультимодальний аналіз фото страв і чеків через `Google.GenAI` SDK (`GeminiVisionService`), самонавчальні аліаси (`product_receipt_aliases`) та двокроковий Human-in-the-Loop коміт у запаси.

---

## 4.5 Архітектурні рішення (Architecture Decision Records — ADRs)

### ADR-01: Modular Monolith (.NET 8) із Vertical Slice замість мікросервісів
- **Контекст:** Операції на кшталт `1-Click Cook` та коміт чека вимагають атомарної транзакційної узгодженості між інвентарем, списком покупок і щоденником харчування.
- **Рішення:** Модульний моноліт на **`.NET 8` (`net8.0`, `EF Core 8`)** з 10 вертикальними слайсами (CI виконує збірку на .NET 9/10 із `DOTNET_ROLL_FORWARD=Major`).
- **Наслідки:** Повні ACID-гарантії PostgreSQL без розподілених саг/2PC, єдиний контейнер `ediens-api` (1.5 vCPU / 1024 MB).

### ADR-02: Системне поле PostgreSQL `xmin` як Concurrency Token
- **Контекст:** Паралельне редагування запасів кількома членами домогосподарства.
- **Рішення:** Системний стовпець PostgreSQL `xmin` через `.IsRowVersion()` в EF Core 8 та HTTP-заголовки `ETag` / `If-Match`.
- **Наслідки:** Реалізовано на `inventory_items` (`409 Conflict`); для `prepared_dishes` `IsRowVersion()` увімкнено в БД, а перевірка `If-Match` запланована у [09-security-model.md — `T-13`](./09-security-model.md#31-активний-план-мітигації-відкритих-загроз-відсортовано-за-residual-cvss-v31-).

### ADR-03: Розподілений кеш `IDistributedCache` (Redis 7 AOF) із Fail-Open деградацією
- **Контекст:** Потрібне кешування штрих-кодів (`24h`), AI Vision JSON (`10m`), L2 ідемпотентності (`24h`) та відкликаних JWT (`15m`) без зупинки сервісу при тимчасовій недоступності Redis.
- **Рішення:** `StackExchange.Redis` (`AddStackExchangeRedisCache`, префікс `Ediens:`) із fallback на `AddDistributedMemoryCache()` та PostgreSQL `idempotency_records`. Перехід на `HybridCache` із Singleflight заплановано на Phase 2.
- **Наслідки:** Висока доступність при збоях Redis; ризик fail-open вікна відкликання JWT (15 хв) задокументовано в `09-security-model.md` (`T-04`).

### ADR-04: Transactional Outbox (`outbox_messages`)
- **Контекст:** Надійна фіксація доменних подій (`InventoryBatchCreated`, `InventoryItemSpoiled`) в одній транзакції з бізнес-даними.
- **Рішення:** Атомарний запис у таблицю `outbox_messages` реалізовано в `InventoryEndpoints` та `AiEndpoints`. Окремий фоновий воркер (`FOR UPDATE SKIP LOCKED`) та інтеграція з Web Push віднесені до **Phase 2**.

---

## 4.6 Генератор діаграми архітектури

Скрипт `scripts/generate_architecture_diagram.py` формує графічний артефакт контейнерної топології (потребує `graphviz` та пакета `diagrams`).

---

## 4.7 Узгодженість реалізованого стеку та цільової фази (Phase 2)

Для усунення розбіжностей між архітектурою (`04`), моделлю безпеки (`09`) та моделлю розгортання (`10`) зафіксовано чітку матрицю статусів:

| Аспект | Фактична реалізація (у коді та `09-security-model.md`) | Цільова фаза (Phase 2 / Backlog) |
| :--- | :--- | :--- |
| **Платформа бекенду** | `.NET 8` (`net8.0`), `EF Core 8.0.11`, `Google.GenAI 2.2.0` | Оновлення до `.NET 10` + `HybridCache` (Singleflight) |
| **Рольова модель (RBAC)** | **3 ролі:** `Owner`, `Member`, `Guest` (`HouseholdAccessValidator`) | Додавання черги схвалення `PendingApproval` для інвайт-кодів (`T-16`) |
| **Зовнішні сервіси** | `Google Gemini Vision API` + `Open Food Facts API` | `Web Push Gateway (VAPID)` для алертів терміну придатності |
| **Асинхронна обробка Outbox** | Запис у `outbox_messages` реалізовано; окремого воркера в `compose.yaml` немає | Окремий `BackgroundService` (`FOR UPDATE SKIP LOCKED`), при впровадженні потребуватиме розширення `TB-02`/`TB-04` у `09-security-model.md` |
| **Сховище клієнта (PWA)** | Пам'ять процесу SPA + `HttpOnly` cookie (заборона `localStorage`/`sessionStorage` для домену у `verify.sh`) | Офлайн-кеш у `IndexedDB` із перевіркою CSP (`T-19`) |
