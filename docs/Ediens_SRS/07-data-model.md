# 07. Модель даних (Data Model)

> **Статус:** Актуальна специфікація, синхронізована з кодовою базою (`Ediens.Api`, .NET 8 / EF Core 8 / PostgreSQL 17)  
> **Версія:** 3.0.0  
> **Модуль SRS:** Розділ 07 (Повна ER-модель усіх 18 сутностей, Data Retention Policy, Consensus / Batching / Streaming / Consistency)  
> **Зв'язок із вимогами:** FR-01..FR-12, AI Vision (Receipt & Meal Photo), Planned Recipes & Prepared Dishes, NFR-02, NFR-04  
> **Стандарти:** PostgreSQL 17 Guidelines, Entity Framework Core 8 (Npgsql), RFC 9457, GDPR (EU 2016/679)  
> **Пов'язані розділи:** [08. Resiliency (CID & RMA)](./08-resiliency-model.md) · [09. Security & Threat Model](./09-security-model.md) · [10. Deployment & Infra](./10-deployment-model.md) · [11. Functional Analytics](./11-analytics-model.md) · [12. Monitoring & Alerting](./12-monitoring-alerting-model.md)

---

## 1. Архітектурні принципи моделі даних

Модель даних платформи **ēdiens** охоплює **всі 18 реляційних сутностей** (`EdiensDbContext`), спроектованих для забезпечення строгої узгодженості (**Strong ACID Consistency**) у критичних операціях обліку запасів та макронутрієнтів, швидкої вибірки за принципом **FEFO** (*First Expired, First Out*), оптимістичного контролю конкурентності через системний стовпець PostgreSQL **`xmin`**, а також мультитенантної ізоляції домогосподарств.

### Ключові принципи та інваріанти:
1. **Ідентифікатори (`UUID`) та UTC-мітки часу (`TIMESTAMPTZ`):** Усі сутності використовують `uuid` як первинний ключ (генерація на рівні застосунку `Guid.NewGuid()` / підтримка UUIDv7). Усі часові мітки зберігаються у форматі `TIMESTAMP WITH TIME ZONE` за UTC; денні зрізи (`EffectiveFrom`, `Date`) зберігаються у типі `DATE` (`DateOnly`).
2. **Строгі доменні інваріанти на рівні СУБД (`CHECK` constraints):**
   - `inventory_items`: `"Quantity" >= 0`, `"Location" IN ('Fridge', 'Freezer', 'Pantry')`, `"Unit" IN ('g', 'ml', 'pcs')`.
   - `prepared_dishes`: `"TotalServings" > 0`, `"RemainingServings" >= 0 AND "RemainingServings" <= "TotalServings"`.
   - `household_members`: `"Role" IN ('Owner', 'Member', 'Guest')`.
3. **Багатоорендна ізоляція (Multi-Tenant Scoping):** Усі спільні ресурси домогосподарства (`inventory_items`, `recipes` кастомні, `planned_recipes`, `prepared_dishes`, `shopping_list_items`, `product_receipt_aliases`) ізолюються за `HouseholdId` із перевіркою членства через `HouseholdAccessValidator`. Персональні дані (`nutrition_targets`, `daily_nutrition_summaries`, `meal_logs`, `refresh_tokens`, `idempotency_records`) ізолюються за `UserId`.
4. **Оптимістичне блокування (OCC) через PostgreSQL `xmin`:** Системне поле `xmin` використовується як RowVersion concurrency token (`IsRowVersion()`) для **обох** висококонкурентних сутностей: `inventory_items` та `prepared_dishes`, і транслюється у HTTP-заголовки `ETag` / `If-Match`.
5. **Надійність мутацій та подій:** Таблиця `idempotency_records` (у зв'язці з Redis L2) захищає від повторного виконання мутацій (`Idempotency-Key` + SHA-256 тіла запиту), а `outbox_messages` забезпечує транзакційну публікацію доменних подій (*Transactional Outbox Pattern*).
6. **Ефемерність мультимодальних медіа:** Фотографії страв і чеків, передані до Google Gemini Vision API, обробляються **виключно в оперативній пам'яті** та ніколи не зберігаються в PostgreSQL або на диску; у БД зберігаються лише структуровані результати (`meal_logs`, `meal_log_items`, `inventory_items`, `product_receipt_aliases`), а в Redis — лише короткоживучий кеш JSON-відповіді за SHA-256 контенту.

---

## 2. Повна ER-діаграма системи (усі 18 сутностей)

Нижче наведено повну схему зв'язків між **усіма 18 таблицями** реальної бази даних PostgreSQL 17 (`EdiensDbContext` + `EntityConfigurations.cs`).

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

## 3. Повний каталог усіх 18 сутностей домену та інфраструктури

| # | Таблиця (Сутність EF Core) | Доменна група | Призначення | Ключові обмеження та індекси | Контроль конкурентності / Ізоляція |
| :-: | :--- | :--- | :--- | :--- | :--- |
| **1** | `users` (`User`) | Identity & Auth | Облікові записи, хеші паролів Argon2id, лічильник невдалих входів, `SecurityStamp` для глобального відкликання сесій. | `PK (Id)`, `UK uq_users_email (Email)` | `UserId` scope; lockout при `FailedLoginAttempts >= 10`. |
| **2** | `refresh_tokens` (`RefreshToken`) | Identity & Auth | Персистентний реєстр Refresh-токенів (лише SHA-256 хеш) із підтримкою Refresh Token Rotation (`FamilyId`, `ReplacedByTokenHash`). | `PK (Id)`, `UK uq_refresh_tokens_token_hash`, `idx_refresh_tokens_user_family`, `idx_refresh_tokens_expires` | `ON DELETE CASCADE` від `users`; виявлення reuse інвалідує всю `FamilyId`. |
| **3** | `households` (`Household`) | Multi-Tenancy | Одиниця спільного володіння запасами, рецептами, стравами та списками покупок. | `PK (Id)`, `UK uq_households_invite_code (InviteCode)` | Tenant root; 8-символьний криптографічний `InviteCode`. |
| **4** | `household_members` (`HouseholdMember`) | Multi-Tenancy & RBAC | Зв'язок Many-to-Many між користувачами та домогосподарствами з ролями RBAC. | `PK (HouseholdId, UserId)`, `CHECK Role IN ('Owner','Member','Guest')`, `idx_household_members_user` | Каскадне видалення з обох сторін; перевірка через `HouseholdAccessValidator`. |
| **5** | `products` (`Product`) | Product Catalog | Еталонний довідник продуктів із КБЖВ на 100 г та опціональним штрих-кодом EAN-8/EAN-13. | `PK (Id)`, partial `UK idx_products_barcode WHERE Barcode IS NOT NULL` | Глобальний довідник; `ON DELETE RESTRICT` для активного інвентарю та рецептів. |
| **6** | `product_receipt_aliases` (`ProductReceiptAlias`) | AI OCR & Catalog | Персоналізований словник відповідностей між скороченими назвами у чеках супермаркетів і продуктами каталогу. | `PK (Id)`, `UK uq_product_receipt_aliases_household_text (HouseholdId, NormalizedReceiptText)`, `idx_product_receipt_aliases_product` | Tenant-ізольовано по `HouseholdId`; прискорює та підвищує точність Gemini Receipt OCR. |
| **7** | `inventory_items` (`InventoryItem`) | Inventory & FEFO | Партійний облік запасів у зонах (`Fridge`, `Freezer`, `Pantry`), з датою спливу FEFO, датою відкриття (`OpenedAt`) та прапорцем приблизної кількості (`IsQuantityApproximate`). | `PK (Id)`, `CHECK Quantity >= 0`, `CHECK Location/Unit`, partial `idx_inventory_fefo (HouseholdId, ExpiresAt) WHERE Quantity > 0`, `idx_inventory_product` | **OCC через `xmin`** (`IsRowVersion()` $\rightarrow$ `ETag` / `If-Match`); Tenant `HouseholdId`. |
| **8** | `nutrition_targets` (`NutritionTarget`) | Nutrition & Macros | Історичний журнал персональних добових цілей КБЖВ із датою початку дії (`EffectiveFrom`). | `PK (Id)`, `idx_nutrition_targets_user (UserId, EffectiveFrom)` | Персональна ізоляція (`UserId`); `ON DELETE CASCADE`. |
| **9** | `daily_nutrition_summaries` (`DailyNutritionSummary`) | Nutrition & Analytics | Денормалізований добовий зріз фактичних та цільових КБЖВ і кількості прийомів їжі (`MealsCount`) для швидкого дашборду й історії. | `PK (Id)`, `UK uq_daily_nutrition_summaries_user_date (UserId, Date)` | Персональна ізоляція (`UserId`); синхронізується в транзакції з `meal_logs`. |
| **10** | `meal_logs` (`MealLog`) | Nutrition & Meals | Персональний щоденник споживання їжі (`Breakfast`, `Lunch`, `Dinner`, `Snack`) з прив'язкою до джерела (`PreparedDish`, `Recipe`, `DirectProduct`, `Manual`, `PhotoAi`). | `PK (Id)`, partial `UK uq_meal_logs_idempotency (UserId, IdempotencyKey)`, `idx_meal_logs_user_date`, `idx_meal_logs_household` | Ідемпотентність per user; `ON DELETE SET NULL` для `HouseholdId`. |
| **11** | `meal_log_items` (`MealLogItem`) | Nutrition & Meals | Позиційна деталізація продуктів або AI-розпізнаних компонентів страви (`CustomProductName` коли `ProductId IS NULL`). | `PK (Id)`, `idx_meal_log_items_parent (MealLogId)` | Каскадне видалення з `meal_logs`; `ON DELETE SET NULL` для `ProductId`. |
| **12** | `recipes` (`Recipe`) | Recipes & Cooking | Каталог глобальних (`HouseholdId IS NULL`) та кастомних рецептів домогосподарства з інструкціями та сумарними КБЖВ. | `PK (Id)`, `idx_recipes_household (HouseholdId)` | Глобальні — read-only для звичайних користувачів; кастомні — Tenant `HouseholdId`. |
| **13** | `recipe_ingredients` (`RecipeIngredient`) | Recipes & Cooking | Компонентний склад рецепта з підтримкою неміряних інгредієнтів (`IsUnmeasured`), опціональності (`IsOptional`) та груп альтернатив (`OptionGroupKey`, `GroupLabel`, `SortOrder`). | `PK (Id)`, `idx_recipe_ingredients_recipe`, `idx_recipe_ingredients_product`, `idx_recipe_ingredients_recipe_group` | Каскадне видалення з `recipes`; `ON DELETE RESTRICT` на `products`. |
| **14** | `planned_recipes` (`PlannedRecipe`) | Meal Planning | Заплановані до приготування рецепти домогосподарства із кількістю порцій, датою, нотатками та JSONB-вибором альтернативних інгредієнтів (`ChosenIngredientsJson`). | `PK (Id)`, `idx_planned_recipes_household_recipe (HouseholdId, RecipeId)` | Tenant `HouseholdId`; джерело для автоматичної синхронізації списку покупок (`/sync-from-planned`). |
| **15** | `prepared_dishes` (`PreparedDish`) | Batch Cooking & Fridge | Приготовані багатопорційні страви у холодильнику з обліком залишку порцій (`RemainingServings`), КБЖВ на порцію та терміном придатності. | `PK (Id)`, `CHECK TotalServings > 0`, `CHECK RemainingServings BETWEEN 0 AND TotalServings`, partial `idx_prepared_dishes_household_active WHERE RemainingServings > 0` | **OCC через `xmin`** (`IsRowVersion()` $\rightarrow$ `ETag` / `If-Match`); Tenant `HouseholdId`. |
| **16** | `shopping_list_items` (`ShoppingListItem`) | Shopping & Offline Sync | Спільний список покупок із запланованою кількістю (`PlannedQuantity`), статусом покупки (`IsPurchased`), статусом імпорту в інвентар (`IsImportedToInventory`) та версією синхронізації (`Version`). | `PK (Id)`, `idx_shopping_list_household (HouseholdId, IsPurchased)` | Оптимістичне офлайн-злиття за `Version BIGINT` (LWW); Tenant `HouseholdId`. |
| **17** | `outbox_messages` (`OutboxMessage`) | Reliability / Messaging | Таблиця патерну Transactional Outbox для гарантованої доставки доменних подій (`PENDING`, `PROCESSED`, `FAILED`). | `PK (Id)`, partial `idx_outbox_pending (CreatedAt) WHERE Status = 'PENDING'` | Конкурентне опитування через `FOR UPDATE SKIP LOCKED`. |
| **18** | `idempotency_records` (`IdempotencyRecord`) | Reliability / API Guard | Реєстр виконаних ідемпотентних мутацій (ключ = SHA-256 від `UserId:Method:Path:Key`) із кешованим статусом і JSONB-відповіддю. | `PK (IdempotencyKey VARCHAR(64))`, `idx_idempotency_expiry (ExpiresAt)` | `UserId` scope + SHA-256 request body hash validation; TTL 24h. |

---

## 4. Детальний SQL DDL (PostgreSQL 17, синхронізовано з EF Core Migrations)

```sql
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- 1. users
CREATE TABLE users (
    "Id" UUID PRIMARY KEY,
    "Email" VARCHAR(255) NOT NULL,
    "PasswordHash" TEXT NOT NULL,
    "DisplayName" VARCHAR(100) NULL,
    "SecurityStamp" VARCHAR(64) NOT NULL,
    "FailedLoginAttempts" INTEGER NOT NULL DEFAULT 0,
    "LockoutEndUtc" TIMESTAMPTZ NULL,
    "LastLoginAt" TIMESTAMPTZ NULL,
    "CreatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "UpdatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX uq_users_email ON users("Email");

-- 2. refresh_tokens
CREATE TABLE refresh_tokens (
    "Id" UUID PRIMARY KEY,
    "UserId" UUID NOT NULL REFERENCES users("Id") ON DELETE CASCADE,
    "FamilyId" UUID NOT NULL,
    "TokenHash" VARCHAR(64) NOT NULL,
    "ExpiresAt" TIMESTAMPTZ NOT NULL,
    "CreatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "CreatedByIp" VARCHAR(45) NULL,
    "UserAgent" VARCHAR(512) NULL,
    "RevokedAt" TIMESTAMPTZ NULL,
    "RevokedReason" VARCHAR(64) NULL,
    "ReplacedByTokenHash" VARCHAR(64) NULL
);
CREATE UNIQUE INDEX uq_refresh_tokens_token_hash ON refresh_tokens("TokenHash");
CREATE INDEX idx_refresh_tokens_user_family ON refresh_tokens("UserId", "FamilyId");
CREATE INDEX idx_refresh_tokens_expires ON refresh_tokens("ExpiresAt");

-- 3. households
CREATE TABLE households (
    "Id" UUID PRIMARY KEY,
    "Name" VARCHAR(150) NOT NULL,
    "InviteCode" VARCHAR(16) NOT NULL,
    "CreatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "UpdatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX uq_households_invite_code ON households("InviteCode");

-- 4. household_members
CREATE TABLE household_members (
    "HouseholdId" UUID NOT NULL REFERENCES households("Id") ON DELETE CASCADE,
    "UserId" UUID NOT NULL REFERENCES users("Id") ON DELETE CASCADE,
    "Role" VARCHAR(20) NOT NULL,
    "JoinedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("HouseholdId", "UserId"),
    CONSTRAINT chk_household_members_role CHECK ("Role" IN ('Owner', 'Member', 'Guest'))
);
CREATE INDEX idx_household_members_user ON household_members("UserId");

-- 5. products
CREATE TABLE products (
    "Id" UUID PRIMARY KEY,
    "Name" VARCHAR(255) NOT NULL,
    "Barcode" VARCHAR(13) NULL,
    "Brand" VARCHAR(150) NULL,
    "CaloriesPer100g" NUMERIC(7, 2) NOT NULL,
    "ProteinPer100g" NUMERIC(6, 2) NOT NULL,
    "FatPer100g" NUMERIC(6, 2) NOT NULL,
    "CarbsPer100g" NUMERIC(6, 2) NOT NULL,
    "CreatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "UpdatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX idx_products_barcode ON products("Barcode") WHERE "Barcode" IS NOT NULL;

-- 6. product_receipt_aliases
CREATE TABLE product_receipt_aliases (
    "Id" UUID PRIMARY KEY,
    "HouseholdId" UUID NOT NULL REFERENCES households("Id") ON DELETE CASCADE,
    "NormalizedReceiptText" VARCHAR(255) NOT NULL,
    "RawReceiptText" VARCHAR(255) NOT NULL,
    "ProductId" UUID NOT NULL REFERENCES products("Id") ON DELETE CASCADE,
    "CreatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "LastUsedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX uq_product_receipt_aliases_household_text
    ON product_receipt_aliases("HouseholdId", "NormalizedReceiptText");
CREATE INDEX idx_product_receipt_aliases_product ON product_receipt_aliases("ProductId");

-- 7. inventory_items (uses PostgreSQL system column xmin as RowVersion)
CREATE TABLE inventory_items (
    "Id" UUID PRIMARY KEY,
    "HouseholdId" UUID NOT NULL REFERENCES households("Id") ON DELETE CASCADE,
    "ProductId" UUID NOT NULL REFERENCES products("Id") ON DELETE RESTRICT,
    "Location" VARCHAR(20) NOT NULL,
    "Quantity" NUMERIC(10, 2) NOT NULL,
    "Unit" VARCHAR(10) NOT NULL,
    "ExpiresAt" TIMESTAMPTZ NOT NULL,
    "OpenedAt" TIMESTAMPTZ NULL,
    "IsQuantityApproximate" BOOLEAN NOT NULL DEFAULT FALSE,
    "CreatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "UpdatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_inventory_items_quantity CHECK ("Quantity" >= 0),
    CONSTRAINT chk_inventory_items_location CHECK ("Location" IN ('Fridge', 'Freezer', 'Pantry')),
    CONSTRAINT chk_inventory_items_unit CHECK ("Unit" IN ('g', 'ml', 'pcs'))
);
CREATE INDEX idx_inventory_fefo ON inventory_items("HouseholdId", "ExpiresAt") WHERE "Quantity" > 0;
CREATE INDEX idx_inventory_product ON inventory_items("ProductId");

-- 8. nutrition_targets
CREATE TABLE nutrition_targets (
    "Id" UUID PRIMARY KEY,
    "UserId" UUID NOT NULL REFERENCES users("Id") ON DELETE CASCADE,
    "TargetCalories" NUMERIC(7, 2) NOT NULL,
    "TargetProtein" NUMERIC(6, 2) NOT NULL,
    "TargetFat" NUMERIC(6, 2) NOT NULL,
    "TargetCarbs" NUMERIC(6, 2) NOT NULL,
    "EffectiveFrom" DATE NOT NULL,
    "CreatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_nutrition_targets_user ON nutrition_targets("UserId", "EffectiveFrom");

-- 9. daily_nutrition_summaries
CREATE TABLE daily_nutrition_summaries (
    "Id" UUID PRIMARY KEY,
    "UserId" UUID NOT NULL REFERENCES users("Id") ON DELETE CASCADE,
    "Date" DATE NOT NULL,
    "TotalCalories" NUMERIC(8, 2) NOT NULL,
    "TotalProtein" NUMERIC(7, 2) NOT NULL,
    "TotalFat" NUMERIC(7, 2) NOT NULL,
    "TotalCarbs" NUMERIC(7, 2) NOT NULL,
    "MealsCount" INTEGER NOT NULL,
    "TargetCalories" NUMERIC(8, 2) NOT NULL,
    "TargetProtein" NUMERIC(7, 2) NOT NULL,
    "TargetFat" NUMERIC(7, 2) NOT NULL,
    "TargetCarbs" NUMERIC(7, 2) NOT NULL,
    "UpdatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX uq_daily_nutrition_summaries_user_date ON daily_nutrition_summaries("UserId", "Date");

-- 10. meal_logs
CREATE TABLE meal_logs (
    "Id" UUID PRIMARY KEY,
    "UserId" UUID NOT NULL REFERENCES users("Id") ON DELETE CASCADE,
    "HouseholdId" UUID NULL REFERENCES households("Id") ON DELETE SET NULL,
    "LoggedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "MealType" VARCHAR(20) NOT NULL,
    "Calories" NUMERIC(7, 2) NOT NULL,
    "Protein" NUMERIC(6, 2) NOT NULL,
    "Fat" NUMERIC(6, 2) NOT NULL,
    "Carbs" NUMERIC(6, 2) NOT NULL,
    "SourceType" VARCHAR(32) NULL,
    "SourceId" UUID NULL,
    "Servings" NUMERIC(8, 2) NULL,
    "IdempotencyKey" UUID NULL,
    "CreatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX uq_meal_logs_idempotency ON meal_logs("UserId", "IdempotencyKey") WHERE "IdempotencyKey" IS NOT NULL;
CREATE INDEX idx_meal_logs_user_date ON meal_logs("UserId", "LoggedAt");
CREATE INDEX idx_meal_logs_household ON meal_logs("HouseholdId");

-- 11. meal_log_items
CREATE TABLE meal_log_items (
    "Id" UUID PRIMARY KEY,
    "MealLogId" UUID NOT NULL REFERENCES meal_logs("Id") ON DELETE CASCADE,
    "ProductId" UUID NULL REFERENCES products("Id") ON DELETE SET NULL,
    "CustomProductName" VARCHAR(255) NULL,
    "Quantity" NUMERIC(10, 2) NOT NULL,
    "Unit" VARCHAR(10) NOT NULL,
    "Calories" NUMERIC(7, 2) NOT NULL,
    "Protein" NUMERIC(6, 2) NOT NULL,
    "Fat" NUMERIC(6, 2) NOT NULL,
    "Carbs" NUMERIC(6, 2) NOT NULL
);
CREATE INDEX idx_meal_log_items_parent ON meal_log_items("MealLogId");

-- 12. recipes
CREATE TABLE recipes (
    "Id" UUID PRIMARY KEY,
    "HouseholdId" UUID NULL REFERENCES households("Id") ON DELETE CASCADE,
    "Title" VARCHAR(255) NOT NULL,
    "Instructions" TEXT NOT NULL,
    "TotalCalories" NUMERIC(7, 2) NOT NULL,
    "TotalProtein" NUMERIC(6, 2) NOT NULL,
    "TotalFat" NUMERIC(6, 2) NOT NULL,
    "TotalCarbs" NUMERIC(6, 2) NOT NULL,
    "PrepTimeMinutes" INTEGER NOT NULL DEFAULT 15,
    "CreatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "UpdatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_recipes_household ON recipes("HouseholdId");

-- 13. recipe_ingredients
CREATE TABLE recipe_ingredients (
    "Id" UUID PRIMARY KEY,
    "RecipeId" UUID NOT NULL REFERENCES recipes("Id") ON DELETE CASCADE,
    "ProductId" UUID NOT NULL REFERENCES products("Id") ON DELETE RESTRICT,
    "Quantity" NUMERIC(10, 2) NULL,
    "Unit" VARCHAR(10) NOT NULL,
    "IsUnmeasured" BOOLEAN NOT NULL DEFAULT FALSE,
    "IsOptional" BOOLEAN NOT NULL DEFAULT FALSE,
    "OptionGroupKey" VARCHAR(64) NULL,
    "GroupLabel" VARCHAR(100) NULL,
    "SortOrder" INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_recipe_ingredients_recipe ON recipe_ingredients("RecipeId");
CREATE INDEX idx_recipe_ingredients_product ON recipe_ingredients("ProductId");
CREATE INDEX idx_recipe_ingredients_recipe_group ON recipe_ingredients("RecipeId", "OptionGroupKey");

-- 14. planned_recipes
CREATE TABLE planned_recipes (
    "Id" UUID PRIMARY KEY,
    "HouseholdId" UUID NOT NULL REFERENCES households("Id") ON DELETE CASCADE,
    "RecipeId" UUID NOT NULL REFERENCES recipes("Id") ON DELETE CASCADE,
    "Servings" INTEGER NOT NULL DEFAULT 1,
    "PlannedDate" TIMESTAMPTZ NULL,
    "Notes" VARCHAR(500) NULL,
    "ChosenIngredientsJson" JSONB NULL,
    "CreatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "UpdatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_planned_recipes_household_recipe ON planned_recipes("HouseholdId", "RecipeId");

-- 15. prepared_dishes (uses PostgreSQL system column xmin as RowVersion)
CREATE TABLE prepared_dishes (
    "Id" UUID PRIMARY KEY,
    "HouseholdId" UUID NOT NULL REFERENCES households("Id") ON DELETE CASCADE,
    "RecipeId" UUID NULL REFERENCES recipes("Id") ON DELETE SET NULL,
    "Name" VARCHAR(255) NOT NULL,
    "TotalServings" INTEGER NOT NULL,
    "RemainingServings" INTEGER NOT NULL,
    "CaloriesPerServing" NUMERIC(7, 2) NOT NULL,
    "ProteinPerServing" NUMERIC(6, 2) NOT NULL,
    "FatPerServing" NUMERIC(6, 2) NOT NULL,
    "CarbsPerServing" NUMERIC(6, 2) NOT NULL,
    "ChosenIngredientsJson" JSONB NOT NULL,
    "PreparedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ExpiresAt" TIMESTAMPTZ NOT NULL,
    "PreparedByUserId" UUID NULL REFERENCES users("Id") ON DELETE SET NULL,
    "CreatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "UpdatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_prepared_dishes_total_servings CHECK ("TotalServings" > 0),
    CONSTRAINT chk_prepared_dishes_remaining_servings CHECK ("RemainingServings" >= 0 AND "RemainingServings" <= "TotalServings")
);
CREATE INDEX idx_prepared_dishes_household_active ON prepared_dishes("HouseholdId", "RemainingServings") WHERE "RemainingServings" > 0;

-- 16. shopping_list_items
CREATE TABLE shopping_list_items (
    "Id" UUID PRIMARY KEY,
    "HouseholdId" UUID NOT NULL REFERENCES households("Id") ON DELETE CASCADE,
    "ProductName" VARCHAR(255) NOT NULL,
    "Quantity" NUMERIC(10, 2) NOT NULL,
    "PlannedQuantity" NUMERIC(10, 2) NOT NULL DEFAULT 0,
    "Unit" VARCHAR(10) NOT NULL,
    "IsPurchased" BOOLEAN NOT NULL DEFAULT FALSE,
    "IsImportedToInventory" BOOLEAN NOT NULL DEFAULT FALSE,
    "AddedByUserId" UUID NULL REFERENCES users("Id") ON DELETE SET NULL,
    "ProductId" UUID NULL REFERENCES products("Id") ON DELETE SET NULL,
    "Version" BIGINT NOT NULL DEFAULT 1,
    "CreatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "UpdatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_shopping_list_household ON shopping_list_items("HouseholdId", "IsPurchased");

-- 17. outbox_messages
CREATE TABLE outbox_messages (
    "Id" UUID PRIMARY KEY,
    "EventType" VARCHAR(100) NOT NULL,
    "Payload" JSONB NOT NULL,
    "Status" VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    "RetryCount" INTEGER NOT NULL DEFAULT 0,
    "ErrorMessage" TEXT NULL,
    "CreatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ProcessedAt" TIMESTAMPTZ NULL
);
CREATE INDEX idx_outbox_pending ON outbox_messages("CreatedAt") WHERE "Status" = 'PENDING';

-- 18. idempotency_records
CREATE TABLE idempotency_records (
    "IdempotencyKey" VARCHAR(64) PRIMARY KEY,
    "UserId" UUID NOT NULL REFERENCES users("Id") ON DELETE CASCADE,
    "RequestPath" VARCHAR(255) NOT NULL,
    "StatusCode" INTEGER NOT NULL,
    "ResponseBody" JSONB NOT NULL,
    "CreatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ExpiresAt" TIMESTAMPTZ NOT NULL
);
CREATE INDEX idx_idempotency_expiry ON idempotency_records("ExpiresAt");
```

---

## 5. Класифікація даних за Data Retention Policy (усі 18 таблиць + кеші та телеметрія)

У таблиці нижче класифіковано **кожен** набір даних у системі **ēdiens** за рівнем чутливості, життєвим циклом зберігання (Hot / Warm / Cold), механізмом видалення та правовою основою GDPR (EU 2016/679).

| Клас даних | Таблиці / Сховища | Чутливість (Classification) | Hot Storage (PostgreSQL / Redis) | Warm / Cold Archive | Механізм видалення (Purge / Anonymization) | Нормативне обґрунтування (GDPR / Security) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **1. Identity & Credentials** | `users` | **Restricted PII** | Доки акаунт активний (PostgreSQL). | Зашифровані `pg_dump` бекапи: **30 діб**. | Hard-delete при `DELETE /api/v1/users/me` з каскадом `ON DELETE CASCADE`; при зміні пароля — ротація `SecurityStamp`. | Art. 6.1b, Art. 17 GDPR (Right to Erasure). |
| **2. Session & Token Metadata** | `refresh_tokens`, Redis `jwt:revoked_family:*`, `jwt:revoked_user:*` | **Restricted Security / PII** (`CreatedByIp`, `UserAgent`) | PostgreSQL: активні до **30 діб** (`RefreshTokenDays`); відкликані: **7 діб** для детекції RTR reuse. Redis revocation keys: TTL **15 хв** (= Access Token TTL). | Не архівується в Cold Tier (окрім короткострокових бекапів БД). | Щоденний purge job: `DELETE FROM refresh_tokens WHERE "ExpiresAt" < NOW() - INTERVAL '7 days' OR "RevokedAt" < NOW() - INTERVAL '7 days'`. | Art. 5.1e GDPR (Storage Limitation), OWASP ASVS V3. |
| **3. Multi-Tenant Membership** | `households`, `household_members` | **Confidential Household Data** | Доки домогосподарство має хоча б одного учасника. | Бекапи БД: **30 діб**. | Каскадне видалення при видаленні домогосподарства або виході останнього учасника. | Art. 6.1b GDPR. |
| **4. Active & Depleted Inventory** | `inventory_items` | **Confidential Household Data** | Активні (`Quantity > 0`): безстроково до споживання. Нульові (`Quantity = 0`): **30 діб** у Hot Tier. | Warm/Cold: попередній експорт знеособлених агрегатів споживання/FEFO перед очищенням (12 міс / 3 роки). | Нічний ETL-експорт агрегатів + purge: `DELETE FROM inventory_items WHERE "Quantity" = 0 AND "UpdatedAt" < NOW() - INTERVAL '30 days'`. | Art. 5.1c GDPR (Data Minimization). |
| **5. Batch-Cooked Dishes** | `prepared_dishes` | **Confidential Household Data** | Активні (`RemainingServings > 0`): до споживання/спливу. Завершені (`RemainingServings = 0`): **30 діб**. | Бекапи БД: **30 діб**. | Автоочищення завершених страв старше 30 діб; каскадне видалення при видаленні `households`. | Art. 5.1c GDPR. |
| **6. Meal Planning** | `planned_recipes` | **Confidential Household Data** | До моменту приготування/видалення; прострочені плани (`PlannedDate < NOW() - 30d`): **30 діб**. | Не архівується окремо. | Видалення після `POST /planned-recipes/{id}/consume` або cron-очищення старих планів (> 30 діб). | Art. 5.1e GDPR. |
| **7. Health & Nutrition History** | `meal_logs`, `meal_log_items`, `nutrition_targets`, `daily_nutrition_summaries` | **Restricted Health PII** (Special Category) | Сирі `meal_logs` / `meal_log_items`: **365 діб** Hot Tier. `nutrition_targets` та `daily_nutrition_summaries`: **2 роки** Hot Tier. | Cold: анонімізовані денні агрегати (`daily_nutrition_summaries`) до **5 років** (за згодою). | Каскадне видалення при запиті видалення акаунта; для сирих `meal_logs` > 365 діб — пакетний `DELETE` (пачками по 1000 рядків; при масштабуванні > 50M рядків — міграція на `PARTITION BY RANGE ("LoggedAt")` із композитним `PK ("Id", "LoggedAt")`). | Art. 9 GDPR (Health Data — explicit consent), Art. 17. |
| **8. Shopping & Offline Sync** | `shopping_list_items` | **Confidential Household Data** | Активні (`IsPurchased = false`): безстроково. Куплені/імпортовані (`IsPurchased = true`): **30 діб**. | Не архівується окремо. | Ручне очищення `DELETE /shopping-list/purchased` + автоматичний purge куплених позицій старше 30 діб. | Art. 5.1c GDPR. |
| **9. Learned Receipt Aliases** | `product_receipt_aliases` | **Confidential Household Data** | Доки активне домогосподарство; невикористані > **180 діб** (`LastUsedAt`) підлягають очищенню. | Бекапи БД: **30 діб**. | Каскадне видалення при видаленні домогосподарства або продукту; очищення stale aliases > 180 діб. | Art. 5.1c, 5.1e GDPR. |
| **10. Global & Custom Catalog** | `products`, `recipes`, `recipe_ingredients` | **Public Catalog** (`HouseholdId IS NULL`) / **Confidential** (`HouseholdId IS NOT NULL`) | Постійно в PostgreSQL; кеш штрих-кодів у Redis `product:barcode:*` — TTL **24 год** (позитивний) / **1 год** (негативний). | Щоденні `pg_dump` бекапи: **30 діб**. | Глобальні довідники не видаляються; кастомні рецепти домогосподарства видаляються каскадно з `households`. | Неперсональні довідникові дані (для глобальних). |
| **11. Transactional Outbox** | `outbox_messages` | **Internal Operational Telemetry** | `PENDING` / `FAILED`: до обробки або розбору інциденту. `PROCESSED`: **7 діб**. | Не архівується в Cold Tier. | Щоденний cron: `DELETE FROM outbox_messages WHERE "Status" = 'PROCESSED' AND "ProcessedAt" < NOW() - INTERVAL '7 days'`. | Мінімізація розміру БД та WAL. |
| **12. Idempotency Store** | `idempotency_records` + Redis `Ediens:idempotency:*` | **Internal Operational State** | **24 години** в Redis та PostgreSQL (`ExpiresAt`). | Не архівується. | Redis: автоматичний TTL 24h; PostgreSQL: щоденний `DELETE FROM idempotency_records WHERE "ExpiresAt" < CURRENT_TIMESTAMP`. | Захист від double-spend, мінімізація зберігання payload. |
| **13. Ephemeral AI Vision Payloads** | Вхідні фото страв та чеків (`multipart/form-data`) + Redis `ai:meal-photo:*`, `ai:receipt:*` | **Sensitive User Media (Ephemeral)** | Сирі байти зображень: **0 секунд на диску** (лише RAM на час запиту до Gemini). Кеш JSON-результату в Redis: TTL **10 хв** (за SHA-256). | **Заборонено архівувати** сирі фото користувачів. | Автоматичне звільнення RAM (GC) після HTTP-відповіді; автоматичний Redis TTL 10 хв. | Art. 5.1c GDPR (Privacy by Design — zero raw photo retention). |
| **14. Observability & Access Logs** | Prometheus TSDB (`promdata`), Nginx access/error logs, API structured logs | **Internal Telemetry (Sanitized)** | Prometheus TSDB: **30 діб**. Контейнерні логи: **14 діб** (ротація Docker json-file). | Довгострокові агреговані SLA-звіти: **12 місяців** (без PII). | Prometheus `--storage.tsdb.retention.time=30d`; лог-ротація `max-size: 50m, max-file: 5`; заборона логування паролів/токенів/фото. | ISO/IEC 27001, NFR-05. |

---

## 6. Consensus, Batching, Streaming та Consistency

У розподіленій архітектурі **ēdiens** кожна з чотирьох парадигм застосовується строго там, де вона архітектурно виправдана, без надлишкової складності:

### 6.1 Consensus (Узгодження та запобігання Split-Brain)
- **Single-Primary ACID Consensus (PostgreSQL 17) `[Implemented]`:** Джерелом істини виступає єдиний Primary-вузол PostgreSQL. Усі критичні операції (списання залишків, списання порцій `prepared_dishes`, реєстрація унікальних `Email` / `TokenHash` / `IdempotencyKey`) спираються на транзакційну серіалізацію, унікальні індекси та `xmin` OCC.
- **Distributed Coordination (Redis 7 + Advisory Locks):**
  - `[Implemented]` Для координації між репліками `ediens-api` (ідемпотентність in-flight, revocation blacklists `jwt:revoked_family:*` / `jwt:revoked_user:*`) використовується `IDistributedCache` на базі Redis 7.
  - `[Target / Planned]` Для розподіленого блокування багатокрокового готування (`lock:cook:{household_id}` через `SET ... NX PX` + Lua-звільнення) та singleton фонових завдань (очищення `idempotency_records`, ротація `refresh_tokens`, FEFO-сканування) передбачені транзакційні консультативні блокування PostgreSQL `pg_try_advisory_xact_lock(hashtext('job_name'))`.
  - `[Target / Cloud]` При горизонтальному масштабуванні в AWS Multi-AZ консенсус рівня інфраструктури забезпечується **Amazon RDS Multi-AZ** та **Amazon ElastiCache (Redis Replication Group)**.

### 6.2 Batching (Пакетна обробка)
| Механізм / Ендпоінт | Розмір пачки / Тригер | Транзакційна семантика | Архітектурний ефект |
| :--- | :--- | :--- | :--- |
| **Offline Shopping List Sync** (`POST /api/v1/households/{id}/shopping-list/sync`) | До 100 мутацій за один HTTP-запит | Єдина ACID-транзакція PostgreSQL із версійним LWW-злиттям (`Version BIGINT`) | Усуває десятки round-trips при виході з офлайну в супермаркеті. |
| **Receipt Commit** (`POST /api/v1/households/{id}/shopping-list/receipt/commit`) | Усі підтверджені позиції чека (1–80 позицій) | Єдина транзакція: створення нових `products` + `inventory_items` + оновлення `shopping_list_items` + upsert `product_receipt_aliases` | Атомарне оприбуткування всього чека за 1 запит. |
| **Transfer Purchased to Inventory** (`POST /api/v1/households/{id}/shopping-list/transfer-to-inventory`) | Усі куплені позиції списку покупок | Єдина транзакція: batch insert в `inventory_items` + позначення `IsImportedToInventory = true` | Закриває цикл "список покупок $\rightarrow$ холодильник" без часткових станів. |
| **Sync from Planned Recipes** (`POST /api/v1/households/{id}/shopping-list/sync-from-planned`) | Усі активні `planned_recipes` домогосподарства | Розрахунок дефіциту в пам'яті + batch upsert у `shopping_list_items` | Миттєве формування списку покупок на тиждень. |
| **Transactional Outbox Polling** (`outbox_messages`) | Пачки по 50 подій (`LIMIT 50 FOR UPDATE SKIP LOCKED`) | Пакетне оновлення статусів через EF Core `ExecuteUpdateAsync` | Мінімізує навантаження на IOPS і блокування таблиці подій. |

### 6.3 Streaming (Потокова та реактивна обробка)
- **Мультимодальний вхідний потік (`multipart/form-data`):** Завантаження фото страв та кількох фото чеків (`POST /api/v1/ai/meals/analyze-photo`, `POST /api/v1/households/{id}/shopping-list/receipt/analyze`) потоково читається через `IFormFile.OpenReadStream()` з жорстким лімітом розміру (`MaxImageBytes`, Nginx `client_max_body_size 10m`), без буферизації тимчасових файлів на диск.
- **Потокова синхронізація стану домогосподарства (`[Implemented]` TanStack Query + `ETag`; `[Target / Planned]` Outbox-to-SSE):** Доменні події записуються у `outbox_messages` (`[Implemented]`), а на поточному етапі клієнт React 19 виконує реактивну інвалідацію кешу через TanStack Query + `ETag`. Цільовий етап передбачає трансляцію подій через SSE / SignalR Hub (`/hubs/household`).
- **Телеметричний потік (Metrics & Logs Streaming):** Метрики `/metrics` безперервно скрейпляться Prometheus (кожні 5с для `ediens-api`, 10с глобально), а структуровані логи контейнера транслюються через `stdout/stderr` до Docker log driver.

### 6.4 Consistency (Матриця меж узгодженості)

| Підсистема | Модель узгодженості | Механізм забезпечення | Обґрунтування |
| :--- | :--- | :--- | :--- |
| **Інвентар (`inventory_items`) та Готові страви (`prepared_dishes`)** | **Strong Consistency (ACID + OCC)** | PostgreSQL `READ COMMITTED`, `CHECK` constraints, `xmin` (`If-Match` / `ETag`), `409 Conflict` | Недопустимі від'ємні залишки та втрата оновлень (Lost Update) між членами сім'ї. |
| **Приготування (`POST /recipes/{id}/cook`) та Логування їжі (`meal_logs` + `daily_nutrition_summaries`)** | **Strong Consistency (ACID + Idempotency)** | Єдина транзакція (списання FEFO + створення `MealLog` + оновлення `DailyNutritionSummary` + `OutboxMessage`), `Idempotency-Key` + SHA-256 | Гарантує нульове розходження між списаними продуктами й підрахунком КБЖВ; захищає від double-spend. |
| **Автентифікація та Відкликання сесій (`users`, `refresh_tokens`)** | **Strong Consistency (DB) + Bounded Staleness (Redis)** | RTR у PostgreSQL (атомарне оновлення `RevokedAt` + `SecurityStamp`); миттєва перевірка `jwt:revoked_family:*` і `jwt:revoked_user:*` у `OnTokenValidated` (fail-open при падінні Redis, max staleness = 15 хв TTL Access Token) | Баланс між миттєвим відкликанням при компрометації та високою доступністю при деградації кешу. |
| **Список покупок (`shopping_list_items`)** | **Eventual (Offline) $\rightarrow$ Strong (Server Merge)** | Векторна версія `Version BIGINT` + транзакційне LWW-злиття на `/sync` | Плавний UX у супермаркеті без зв'язку + детермінована конвергенція на сервері. |
| **Рекомендації рецептів, Штрих-коди та AI Vision Cache** | **Eventual Consistency (TTL-bounded)** | Redis кеш (`product:barcode:*` 24h, `ai:meal-photo:*` 10m, `ai:receipt:*` 10m) з контент-хешуванням SHA-256 | Метадані продуктів і результати розпізнавання фото є ідемпотентними в межах короткого вікна. |

---

## 7. Регламент права на забуття (GDPR Right-to-Erasure Runbook — `[Target Endpoint]`)

При надходженні запиту на видалення облікового запису користувача (`DELETE /api/v1/users/me` — цільовий ендпоінт, що спирається на вже налаштовані `ON DELETE CASCADE` / `SET NULL` у `EntityConfigurations.cs`):
1. **Негайне відкликання сесій:** У Redis записується оновлений `SecurityStamp` (`jwt:revoked_user:{userId}`), а всі записи в `refresh_tokens` видаляються каскадно.
2. **Атомарний каскадний `DELETE`:** Видалення рядка з `users` автоматично очищає `household_members`, `nutrition_targets`, `daily_nutrition_summaries`, `meal_logs` (+ `meal_log_items`), `idempotency_records`, `refresh_tokens`.
3. **Доля домогосподарства:** Якщо видалений користувач був останнім учасником `households`, домогосподарство та всі його `inventory_items`, `prepared_dishes`, `planned_recipes`, `shopping_list_items`, `product_receipt_aliases` видаляються каскадно. Якщо залишилися інші учасники — роль `Owner` передається найдавнішому учаснику за `JoinedAt`, а авторство у `shopping_list_items` (`AddedByUserId`) та `prepared_dishes` (`PreparedByUserId`) обнуляється (`ON DELETE SET NULL`).
