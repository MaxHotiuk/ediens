# 07. Модель даних (Data Model)

> **Статус:** Фактична специфікація за кодом (`EdiensDbContext`, `EntityConfigurations.cs`, міграції EF Core 8, PostgreSQL 17)  
> **Версія:** 4.0.0  
> **Модуль SRS:** Розділ 07 (Повна ER-модель усіх 18 сутностей, Data Retention Policy, Consensus / Batching / Streaming / Consistency)  
> **Пов'язані розділи:** [08. Resiliency (CID & RMA)](./08-resiliency-model.md) · [09. Security & Threat Model](./09-security-model.md) · [10. Deployment & Infra](./10-deployment-model.md) · [11. Functional Analytics](./11-analytics-model.md) · [12. Monitoring & Alerting](./12-monitoring-alerting-model.md)

---

## 1. Архітектурні принципи моделі даних (`EdiensDbContext`)

Модель даних платформи **ēdiens** складається з **18 реляційних таблиць** у PostgreSQL 17 (`postgres:17-alpine` у `compose.yaml`), описаних у `src/Ediens.Api/Data/EdiensDbContext.cs` та `src/Ediens.Api/Data/Configurations/EntityConfigurations.cs`:

1. **Первинні ключі та час:** Усі доменні сутності використовують `uuid` (`Guid.NewGuid()`), а часові мітки зберігаються у `TIMESTAMP WITH TIME ZONE` (UTC, `CURRENT_TIMESTAMP`). Денні зрізи (`EffectiveFrom` у `nutrition_targets` та `Date` у `daily_nutrition_summaries`) використовують тип `DATE` (`DateOnly`).
2. **Інваріанти на рівні СУБД (`CHECK` constraints):**
   - `inventory_items`: `"Quantity" >= 0`, `"Location" IN ('Fridge', 'Freezer', 'Pantry')`, `"Unit" IN ('g', 'ml', 'pcs')`.
   - `prepared_dishes`: `"TotalServings" > 0`, `"RemainingServings" >= 0 AND "RemainingServings" <= "TotalServings"`.
   - `household_members`: `"Role" IN ('Owner', 'Member', 'Guest')`.
3. **Багатоорендна ізоляція (Multi-Tenant Scoping):** Спільні сутності (`inventory_items`, кастомні `recipes`, `planned_recipes`, `prepared_dishes`, `shopping_list_items`, `product_receipt_aliases`) прив'язані до `HouseholdId` і перевіряються на кожному запиті через `HouseholdAccessValidator`. Персональні сутності (`nutrition_targets`, `daily_nutrition_summaries`, `meal_logs`, `refresh_tokens`, `idempotency_records`) ізольовані за `UserId`.
4. **Оптимістичний контроль конкурентності (`xmin` OCC):** Системний стовпець PostgreSQL `xmin` (`IsRowVersion()`) використовується для `inventory_items` та `prepared_dishes` і передається клієнту через HTTP-заголовки `ETag` / `If-Match`.
5. **Захист мутацій та подій:** `idempotency_records` (ключ = SHA-256 від `UserId:Method:Path:IdempotencyKey`) зберігає результати ідемпотентних запитів на 24 години, а `outbox_messages` фіксує доменні події (`InventoryBatchCreated` та `InventoryItemSpoiled` при `deleteReason == "SPOILED"` у `InventoryEndpoints.cs` / `AiEndpoints.cs`) в межах тієї ж транзакції БД.
6. **Ефемерність фото для AI Vision:** Зображення страв та чеків (`multipart/form-data`) передаються в оперативну пам'ять (`UploadedImageData`) до Google Gemini API і не зберігаються в PostgreSQL чи на диску.

---

## 2. Повна ER-діаграма системи (усі 18 сутностей)

```mermaid
erDiagram
    users ||--o{ refresh_tokens : "owns sessions"
    users ||--o{ household_members : "belongs to"
    users ||--o{ nutrition_targets : "sets targets"
    users ||--o{ daily_nutrition_summaries : "aggregates daily"
    users ||--o{ meal_logs : "logs meals"
    users ||--o{ shopping_list_items : "adds items"
    users ||--o{ idempotency_records : "scopes keys"
    users ||--o{ prepared_dishes : "prepares dishes"

    households ||--|{ household_members : "contains members"
    households ||--o{ inventory_items : "owns stock"
    households ||--o{ recipes : "creates custom"
    households ||--o{ planned_recipes : "plans meals"
    households ||--o{ prepared_dishes : "stores cooked"
    households ||--o{ shopping_list_items : "manages list"
    households ||--o{ product_receipt_aliases : "learns OCR aliases"
    households ||--o{ meal_logs : "optional context"

    products ||--o{ inventory_items : "stocked as"
    products ||--o{ recipe_ingredients : "used in recipe"
    products ||--o{ meal_log_items : "optional link"
    products ||--o{ shopping_list_items : "optional link"
    products ||--o{ product_receipt_aliases : "aliased from receipt"

    recipes ||--|{ recipe_ingredients : "composed of"
    recipes ||--o{ planned_recipes : "scheduled as"
    recipes ||--o{ prepared_dishes : "cooked into"

    meal_logs ||--|{ meal_log_items : "contains items"

    users {
        uuid id PK
        varchar email UK
        text password_hash "Argon2id"
        varchar display_name
        varchar security_stamp
        int failed_login_attempts
        timestamptz lockout_end_utc
        timestamptz last_login_at
        timestamptz created_at
        timestamptz updated_at
    }

    refresh_tokens {
        uuid id PK
        uuid user_id FK
        uuid family_id "RTR Session Family"
        varchar token_hash UK "SHA-256"
        timestamptz expires_at
        timestamptz created_at
        varchar created_by_ip
        varchar user_agent
        timestamptz revoked_at
        varchar revoked_reason
        varchar replaced_by_token_hash
    }

    households {
        uuid id PK
        varchar name
        varchar invite_code UK
        timestamptz created_at
        timestamptz updated_at
    }

    household_members {
        uuid household_id PK,FK
        uuid user_id PK,FK
        varchar role "Owner, Member, Guest"
        timestamptz joined_at
    }

    products {
        uuid id PK
        varchar name
        varchar barcode UK "EAN-8/13 nullable"
        varchar brand
        numeric calories_per_100g
        numeric protein_per_100g
        numeric fat_per_100g
        numeric carbs_per_100g
        timestamptz created_at
        timestamptz updated_at
    }

    product_receipt_aliases {
        uuid id PK
        uuid household_id FK
        varchar normalized_receipt_text UK "Per household"
        varchar raw_receipt_text
        uuid product_id FK
        timestamptz created_at
        timestamptz last_used_at
    }

    inventory_items {
        uuid id PK
        uuid household_id FK
        uuid product_id FK
        varchar location "Fridge, Freezer, Pantry"
        numeric quantity "CHECK >= 0"
        varchar unit "g, ml, pcs"
        timestamptz expires_at "FEFO index"
        timestamptz opened_at "Nullable"
        boolean is_quantity_approximate
        timestamptz created_at
        timestamptz updated_at
        xid xmin "OCC RowVersion"
    }

    nutrition_targets {
        uuid id PK
        uuid user_id FK
        numeric target_calories
        numeric target_protein
        numeric target_fat
        numeric target_carbs
        date effective_from
        timestamptz created_at
    }

    daily_nutrition_summaries {
        uuid id PK
        uuid user_id FK
        date date UK "Per user"
        numeric total_calories
        numeric total_protein
        numeric total_fat
        numeric total_carbs
        int meals_count
        numeric target_calories
        numeric target_protein
        numeric target_fat
        numeric target_carbs
        timestamptz updated_at
    }

    meal_logs {
        uuid id PK
        uuid user_id FK
        uuid household_id FK "Nullable"
        timestamptz logged_at
        varchar meal_type "Breakfast, Lunch, Dinner, Snack"
        numeric calories
        numeric protein
        numeric fat
        numeric carbs
        varchar source_type "PreparedDish, Recipe, DirectProduct, Manual, PhotoAi"
        uuid source_id "Nullable"
        numeric servings "Nullable"
        uuid idempotency_key UK "Per user"
        timestamptz created_at
    }

    meal_log_items {
        uuid id PK
        uuid meal_log_id FK
        uuid product_id FK "Nullable for AI/manual"
        varchar custom_product_name "Nullable"
        numeric quantity
        varchar unit "g, ml, pcs"
        numeric calories
        numeric protein
        numeric fat
        numeric carbs
    }

    recipes {
        uuid id PK
        uuid household_id FK "Nullable: Global vs Custom"
        varchar title
        text instructions
        numeric total_calories
        numeric total_protein
        numeric total_fat
        numeric total_carbs
        int prep_time_minutes
        timestamptz created_at
        timestamptz updated_at
    }

    recipe_ingredients {
        uuid id PK
        uuid recipe_id FK
        uuid product_id FK
        numeric quantity "Nullable if unmeasured"
        varchar unit "g, ml, pcs"
        boolean is_unmeasured
        boolean is_optional
        varchar option_group_key "Alternative ingredient group"
        varchar group_label
        int sort_order
    }

    planned_recipes {
        uuid id PK
        uuid household_id FK
        uuid recipe_id FK
        int servings
        timestamptz planned_date "Nullable"
        varchar notes
        jsonb chosen_ingredients_json
        timestamptz created_at
        timestamptz updated_at
    }

    prepared_dishes {
        uuid id PK
        uuid household_id FK
        uuid recipe_id FK "Nullable"
        varchar name
        int total_servings "CHECK > 0"
        int remaining_servings "CHECK 0..total"
        numeric calories_per_serving
        numeric protein_per_serving
        numeric fat_per_serving
        numeric carbs_per_serving
        jsonb chosen_ingredients_json
        timestamptz prepared_at
        timestamptz expires_at
        uuid prepared_by_user_id FK "Nullable"
        xid xmin "OCC RowVersion"
        timestamptz created_at
        timestamptz updated_at
    }

    shopping_list_items {
        uuid id PK
        uuid household_id FK
        varchar product_name
        numeric quantity
        numeric planned_quantity
        varchar unit "g, ml, pcs"
        boolean is_purchased
        boolean is_imported_to_inventory
        uuid added_by_user_id FK "Nullable"
        uuid product_id FK "Nullable"
        bigint version "Offline LWW vector"
        timestamptz created_at
        timestamptz updated_at
    }

    outbox_messages {
        uuid id PK
        varchar event_type
        jsonb payload
        varchar status "PENDING, PROCESSED, FAILED"
        int retry_count
        text error_message
        timestamptz created_at
        timestamptz processed_at
    }

    idempotency_records {
        varchar idempotency_key PK "SHA-256 composite key"
        uuid user_id FK
        varchar request_path
        int status_code
        jsonb response_body
        timestamptz created_at
        timestamptz expires_at
    }
```

---

## 3. Повний опис усіх 18 сутностей

| # | Таблиця (Сутність) | Доменна група | Призначення | Ключові індекси та обмеження (`EntityConfigurations.cs`) | Ізоляція / Конкурентність |
| :-: | :--- | :--- | :--- | :--- | :--- |
| **1** | `users` (`User`) | Identity & Auth | Облікові записи користувачів: email, Argon2id-хеш пароля, `DisplayName`, `SecurityStamp`, лічильник `FailedLoginAttempts`, `LockoutEndUtc`, `LastLoginAt`. | `PK (Id)`, `UK uq_users_email (Email)` | `UserId` scope; lockout при 10 невдалих входах на 15 хв (`AuthSettings`). |
| **2** | `refresh_tokens` (`RefreshToken`) | Identity & Auth | Реєстр Refresh-токенів (лише SHA-256 `TokenHash`), згрупованих у `FamilyId` для Refresh Token Rotation, з полями `CreatedByIp`, `UserAgent`, `RevokedAt`, `RevokedReason`, `ReplacedByTokenHash`. | `PK (Id)`, `UK uq_refresh_tokens_token_hash`, `idx_refresh_tokens_user_family`, `idx_refresh_tokens_expires` | `ON DELETE CASCADE` від `users`; reuse відкликаного токена інвалідує всю `FamilyId`. |
| **3** | `households` (`Household`) | Multi-Tenancy | Домогосподарство — корінь спільного володіння запасами, рецептами, стравами та списком покупок; містить `Name` та `InviteCode`. | `PK (Id)`, `UK uq_households_invite_code (InviteCode)` | Tenant root; регенерація `InviteCode` доступна `Owner`. |
| **4** | `household_members` (`HouseholdMember`) | Multi-Tenancy & RBAC | Зв'язок Many-to-Many між `users` і `households` із роллю доступу. | `PK (HouseholdId, UserId)`, `CHECK Role IN ('Owner','Member','Guest')`, `idx_household_members_user` | Каскадне видалення; перевірка через `HouseholdAccessValidator`. |
| **5** | `products` (`Product`) | Product Catalog | Довідник харчових продуктів: `Name`, `Barcode` (EAN-8/13), `Brand`, КБЖВ на 100 г (`CaloriesPer100g`, `ProteinPer100g`, `FatPer100g`, `CarbsPer100g`). | `PK (Id)`, partial `UK idx_products_barcode WHERE Barcode IS NOT NULL` | Глобальний довідник; `ON DELETE RESTRICT` для `inventory_items` і `recipe_ingredients`. |
| **6** | `product_receipt_aliases` (`ProductReceiptAlias`) | AI Receipt OCR | Збережені відповідності між текстом позицій у чеку (`NormalizedReceiptText`, `RawReceiptText`) та `ProductId` конкретного домогосподарства. | `PK (Id)`, `UK uq_product_receipt_aliases_household_text`, `idx_product_receipt_aliases_product` | Tenant `HouseholdId`; оновлюється при `POST .../receipt/commit`. |
| **7** | `inventory_items` (`InventoryItem`) | Inventory & FEFO | Партійний облік запасів у зонах (`Fridge`, `Freezer`, `Pantry`) з `Quantity`, `Unit`, `ExpiresAt`, `OpenedAt`, `IsQuantityApproximate`. | `PK (Id)`, `CHECK Quantity >= 0`, `CHECK Location/Unit`, partial `idx_inventory_fefo (HouseholdId, ExpiresAt) WHERE Quantity > 0`, `idx_inventory_product` | **OCC через `xmin`** (`IsRowVersion()` $\to$ `ETag` / `If-Match`); Tenant `HouseholdId`. |
| **8** | `nutrition_targets` (`NutritionTarget`) | Nutrition | Історія персональних добових цілей КБЖВ користувача з датою початку дії `EffectiveFrom`. | `PK (Id)`, `idx_nutrition_targets_user (UserId, EffectiveFrom)` | Персональна ізоляція `UserId`; `ON DELETE CASCADE`. |
| **9** | `daily_nutrition_summaries` (`DailyNutritionSummary`) | Nutrition | Добовий зріз фактичних (`TotalCalories/P/F/C`, `MealsCount`) і цільових (`TargetCalories/P/F/C`) показників за `Date`. | `PK (Id)`, `UK uq_daily_nutrition_summaries_user_date (UserId, Date)` | Персональна ізоляція `UserId`; перераховується синхронно при зміні `meal_logs`. |
| **10** | `meal_logs` (`MealLog`) | Nutrition & Meals | Факт прийому їжі (`Breakfast`, `Lunch`, `Dinner`, `Snack`) з підсумковими КБЖВ, `SourceType` (`PreparedDish`, `Recipe`, `DirectProduct`, `Manual`, `PhotoAi`), `SourceId`, `Servings`, `IdempotencyKey`. | `PK (Id)`, partial `UK uq_meal_logs_idempotency (UserId, IdempotencyKey)`, `idx_meal_logs_user_date`, `idx_meal_logs_household` | Ідемпотентність per user; `HouseholdId` `ON DELETE SET NULL`. |
| **11** | `meal_log_items` (`MealLogItem`) | Nutrition & Meals | Позиційна деталізація продуктів або AI-компонентів у прийомі їжі (`ProductId` nullable, `CustomProductName`, `Quantity`, `Unit`, КБЖВ). | `PK (Id)`, `idx_meal_log_items_parent (MealLogId)` | Каскадне видалення з `meal_logs`; `ProductId` `ON DELETE SET NULL`. |
| **12** | `recipes` (`Recipe`) | Recipes | Кулінарні рецепти: глобальні (`HouseholdId IS NULL`) або кастомні домогосподарства, з `Title`, `Instructions`, `PrepTimeMinutes` і сумарними КБЖВ. | `PK (Id)`, `idx_recipes_household (HouseholdId)` | Tenant `HouseholdId` для кастомних; глобальні спільні. |
| **13** | `recipe_ingredients` (`RecipeIngredient`) | Recipes | Склад інгредієнтів рецепта з підтримкою `Quantity` (nullable при `IsUnmeasured = true`), `IsOptional`, `OptionGroupKey`, `GroupLabel`, `SortOrder`. | `PK (Id)`, `idx_recipe_ingredients_recipe`, `idx_recipe_ingredients_product`, `idx_recipe_ingredients_recipe_group` | Каскадне видалення з `recipes`; `ON DELETE RESTRICT` на `products`. |
| **14** | `planned_recipes` (`PlannedRecipe`) | Meal Planning | Заплановані рецепти домогосподарства (`Servings`, `PlannedDate`, `Notes`, `ChosenIngredientsJson` в `jsonb`). | `PK (Id)`, `idx_planned_recipes_household_recipe (HouseholdId, RecipeId)` | Tenant `HouseholdId`; джерело для `/shopping-list/sync-from-planned`. |
| **15** | `prepared_dishes` (`PreparedDish`) | Batch Cooking | Приготовані багатопорційні страви у холодильнику (`TotalServings`, `RemainingServings`, КБЖВ на порцію, `ChosenIngredientsJson`, `ExpiresAt`, `PreparedByUserId`). | `PK (Id)`, `CHECK TotalServings > 0`, `CHECK RemainingServings BETWEEN 0 AND TotalServings`, partial `idx_prepared_dishes_household_active WHERE RemainingServings > 0` | **OCC через `xmin`** (`IsRowVersion()` $\rightarrow$ `ETag` / `If-Match`); Tenant `HouseholdId`. |
| **16** | `shopping_list_items` (`ShoppingListItem`) | Shopping List | Позиції списку покупок: `ProductName`, `Quantity`, `PlannedQuantity`, `Unit`, `IsPurchased`, `IsImportedToInventory`, `AddedByUserId`, `ProductId`, `Version`. | `PK (Id)`, `idx_shopping_list_household (HouseholdId, IsPurchased)` | Версіонування `Version BIGINT` для `/shopping-list/sync`; Tenant `HouseholdId`. |
| **17** | `outbox_messages` (`OutboxMessage`) | Transactional Outbox | Таблиця доменних подій (`EventType`, `Payload` jsonb, `Status` `PENDING`/`PROCESSED`/`FAILED`, `RetryCount`, `ErrorMessage`, `ProcessedAt`). | `PK (Id)`, partial `idx_outbox_pending (CreatedAt) WHERE Status = 'PENDING'` | Записується в транзакціях `InventoryEndpoints` та `AiEndpoints`. |
| **18** | `idempotency_records` (`IdempotencyRecord`) | API Idempotency | Реєстр виконаних ідемпотентних мутацій (`IdempotencyKey` SHA-256, `UserId`, `RequestPath`, `StatusCode`, `ResponseBody` jsonb, `ExpiresAt`). | `PK (IdempotencyKey VARCHAR(64))`, `idx_idempotency_expiry (ExpiresAt)` | `UserId` scope + перевірка SHA-256 тіла запиту в `IdempotencyMiddleware`. |

*(Повна схема стовпців, типів і обмежень визначена безпосередньо в [`EntityConfigurations.cs`](../../src/Ediens.Api/Data/Configurations/EntityConfigurations.cs) та EF Core міграціях у `src/Ediens.Api/Data/Migrations/`.)*

---

## 4. Класифікація даних за Data Retention Policy (фактичні дані та TTL)

У таблиці нижче класифіковано всі реальні таблиці БД, ключі Redis, ефемерні медіа та логи/метрики в системі:

| Клас даних | Сховище / Таблиці | Рівень чутливості | Фактичний термін зберігання (Implemented) | Механізм очищення / Припинення дії |
| :--- | :--- | :--- | :--- | :--- |
| **Identity & Credentials** | PostgreSQL `users` | **Restricted PII** | Безстроково (поки існує обліковий запис) у локальному Docker-томі `ediens_pgdata`. | Зміна пароля ротує `SecurityStamp`. `[Not Implemented / Open Gap]`: ендпоінт `DELETE /api/v1/users/me` у `AuthEndpoints.cs` відсутній; при прямому SQL-видаленні користувача-власника необхідно спершу передати роль `Owner` іншому учаснику домогосподарства. |
| **Refresh Tokens & Session Metadata** | PostgreSQL `refresh_tokens` (`CreatedByIp`, `UserAgent`, `TokenHash`) | **Restricted Security / PII** | `RefreshTokenDays = 30` діб (`JwtSettings`); відкликані токени лишаються в БД із `RevokedAt` для детекції RTR reuse. | При повторному використанні відкликаного токена вся `FamilyId` позначається `RevokedAt = UtcNow`. `[Not Implemented / Open Gap]`: індекс `idx_refresh_tokens_expires` існує, але фонове cron-очищення прострочених рядків не реалізоване. |
| **Session Revocation Cache** | Redis `Ediens:jwt:revoked_family:{sid}`, `Ediens:jwt:revoked_user:{userId}` | **Internal Security State** | TTL **15 хвилин** (дорівнює `AccessTokenMinutes = 15`). | Автоматичне видалення ключа в Redis за TTL після закінчення терміну дії Access Token. |
| **Multi-Tenant Membership** | PostgreSQL `households`, `household_members` | **Confidential Household Data** | Поки існує домогосподарство. | `DELETE /api/v1/households/{id}` або видалення учасника `DELETE .../members/{memberUserId}` (каскад `ON DELETE CASCADE`). |
| **Inventory & Prepared Dishes** | PostgreSQL `inventory_items`, `prepared_dishes` | **Confidential Household Data** | Поки існує запис; списані партії (`Quantity = 0`) та страви (`RemainingServings = 0`) виключаються з активних запитів і часткових індексів (`WHERE Quantity > 0` / `WHERE RemainingServings > 0`). | Ручне видалення (`DELETE /api/v1/inventory/items/{id}`, `DELETE .../prepared-dishes/{dishId}`) або каскадне видалення з `households`. |
| **Meal Planning & Shopping List** | PostgreSQL `planned_recipes`, `shopping_list_items` | **Confidential Household Data** | До виконання/видалення користувачем. | `DELETE .../planned-recipes/{plannedId}`, `DELETE .../shopping-list/purchased` або `POST .../planned-recipes/{plannedId}/consume`. |
| **Health & Nutrition Data** | PostgreSQL `meal_logs`, `meal_log_items`, `nutrition_targets`, `daily_nutrition_summaries` | **Restricted Health PII** (Art. 9 GDPR) | Поки існує обліковий запис користувача. | Ручне видалення прийому їжі `DELETE /api/v1/meals/{id}` (перераховує `daily_nutrition_summaries`) або каскад при видаленні `users`. |
| **Learned Receipt Aliases** | PostgreSQL `product_receipt_aliases` | **Confidential Household Data** | Поки існує домогосподарство та продукт каталогу. | Каскадне видалення при видаленні `households` або `products`. |
| **Product & Recipe Catalog** | PostgreSQL `products`, `recipes`, `recipe_ingredients` + Redis `Ediens:product:barcode:*` | **Public Catalog** (`HouseholdId IS NULL`) / **Confidential** (`HouseholdId IS NOT NULL`) | PostgreSQL: постійно. Redis кеш штрих-кодів: **24 години** (`TimeSpan.FromHours(24)`). | Для кастомних рецептів — `DELETE /api/v1/recipes/{id}` або каскад із `households`; Redis-кеш витісняється автоматично за TTL. |
| **Idempotency Store** | PostgreSQL `idempotency_records` + Redis `Ediens:idempotency:*` | **Internal Operational State** | **24 години** (`ExpiresAt = DateTime.UtcNow.AddHours(24)`). | Redis автоматично видаляє ключ по TTL 24h. `[Not Implemented / Open Gap]`: індекс `idx_idempotency_expiry` існує в PostgreSQL, але планового purge-воркера немає. |
| **Transactional Outbox** | PostgreSQL `outbox_messages` | **Internal Operational State** | Безстроково у стані `Status = 'PENDING'` (індекс `idx_outbox_pending`). | `[Not Implemented / Open Gap]`: консюмер/воркер для обробки та архівування `outbox_messages` у коді відсутній. |
| **AI Vision Payloads & Cache** | RAM (`UploadedImageData`) + Redis `Ediens:ai:meal-photo:*`, `Ediens:ai:receipt:*` | **Sensitive User Media (Ephemeral)** | Сирі байти зображень: **0 секунд на диску/в БД** (лише RAM на час HTTP-запиту). Кеш JSON-результату в Redis: **10 хвилин**. | Звільнення пам'яті GC після завершення запиту; автоматичний Redis TTL 10 хв. |
| **Monitoring & Metrics** | Prometheus TSDB (`ediens_promdata`) | **Internal Telemetry** | Дефолтний retention Prometheus v2.54.1 (**15 діб** у `compose.monitoring.yaml`, без `--storage.tsdb.retention.size`). | Автоматична ротація блоків TSDB за часом у томі `ediens_promdata`. |

---

## 5. Consensus, Batching, Streaming та Consistency (тільки реальна поведінка)

### 5.1 Consensus
- **Single-Primary ACID (PostgreSQL 17):** Уся система покладається на єдиний інстанс `ediens-postgres` (`compose.yaml`). Консенсус при конкурентних записах забезпечується транзакційною ізоляцією PostgreSQL, унікальними індексами (`uq_users_email`, `uq_refresh_tokens_token_hash`, `uq_daily_nutrition_summaries_user_date`, `uq_meal_logs_idempotency`, `uq_product_receipt_aliases_household_text`) та оптимістичним блокуванням `xmin` (`inventory_items`, `prepared_dishes`).
- **Координація ін-флайт ідемпотентності (`IdempotencyMiddleware`):** Використовує `ConcurrentDictionary<string, byte> InFlightRequests` у процесі API + розподілений кеш Redis (`IDistributedCache`) для дедуплікації паралельних запитів із однаковим `Idempotency-Key`.

### 5.2 Batching
- **Offline Shopping List Sync (`POST /api/v1/households/{id}/shopping-list/sync`):** Приймає пакет змін клієнта і виконує злиття в одній транзакції PostgreSQL за полем `Version`.
- **Receipt Commit (`POST /api/v1/households/{id}/shopping-list/receipt/commit`):** Атомарно в одній транзакції створює нові `products`, додає партії в `inventory_items`, позначає викуплені `shopping_list_items`, оновлює `product_receipt_aliases` і записує `outbox_messages`.
- **Transfer Purchased to Inventory (`POST /api/v1/households/{id}/shopping-list/transfer-to-inventory`):** Пакетно переносить куплені позиції списку покупок у `inventory_items`.
- **Sync from Planned Recipes (`POST /api/v1/households/{id}/shopping-list/sync-from-planned`):** Агрегує інгредієнти з усіх `planned_recipes` і пакетно формує дефіцит у `shopping_list_items`.

### 5.3 Streaming
- **Мультимодальне завантаження медіа (`AiEndpoints.cs`):** Фото страв (`analyze-photo`) і фото чеків (`receipt/analyze`) потоково читаються з `IFormFile.OpenReadStream()` у `MemoryStream` з перевіркою `MaxImageBytes` без запису на файлову систему.
- **Телеметрія та логи:** Контейнер `ediens-prometheus` кожні **5 секунд** скрейпить `/metrics` з `ediens-api:8080`, а Nginx і Kestrel пишуть структуровані логи потоком у `stdout`/`stderr`.

### 5.4 Consistency (Межі узгодженості)

| Підсистема | Модель узгодженості | Реалізований механізм |
| :--- | :--- | :--- |
| **`inventory_items` та `prepared_dishes`** | **Strong Consistency (ACID + OCC)** | PostgreSQL `CHECK` обмеження + `xmin` (`IsRowVersion()`) $\to$ `ETag` / `If-Match` (`409 Conflict` при розбіжності). |
| **`meal_logs` + `daily_nutrition_summaries` + `/cook`** | **Strong Consistency (ACID + Idempotency)** | Оновлення в межах однієї транзакції БД + `IdempotencyMiddleware` (SHA-256 body hash) + `uq_meal_logs_idempotency`. |
| **JWT & Refresh Token Revocation** | **Strong (DB) + Bounded Staleness (Redis 15m)** | `RefreshToken` завжди перевіряється у PostgreSQL; під час валідації Access Token API middleware перевіряє `jwt:revoked_family:*` / `jwt:revoked_user:*` у Redis (при недоступності Redis — fail-open, максимальне вікно = 15 хв TTL Access Token). |
| **`shopping_list_items` (Offline Sync)** | **Eventual (Client) $\to$ Strong (Server Merge)** | Локальна черга клієнта зливається транзакційно на `/shopping-list/sync` за монотонною версією `Version BIGINT`. |
| **Open Food Facts & Gemini Vision Cache** | **Eventual Consistency (TTL-bounded)** | Redis `IDistributedCache`: штрих-коди (`24h`), AI Vision відповіді (`10m` за SHA-256 контенту). |
