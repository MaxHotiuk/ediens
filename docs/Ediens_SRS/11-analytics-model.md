# 11. Модель функціональної аналітики продукту (Functional Metrics & Funnels)

> **Статус:** Фактична специфікація за кодом (`Ediens.Api` Features & `EdiensDbContext`) — без вигаданих числових бенчмарків  
> **Версія:** 4.0.0  
> **Модуль SRS:** Розділ 11 (Повний каталог 20 функціональних метрик `FM-01..FM-20` + 4 наскрізні продуктові воронки на реальних ендпоінтах і таблицях)  
> **Пов'язані розділи:** [07. Data Model](./07-data-model.md) · [08. Resiliency (CID & RMA)](./08-resiliency-model.md) · [09. Security & Threat Model](./09-security-model.md) · [10. Deployment & Infra](./10-deployment-model.md) · [12. Monitoring & Alerting](./12-monitoring-alerting-model.md)

---

## 1. Джерела даних для функціональної аналітики

Усі функціональні метрики обчислюються на основі **реальних таблиць PostgreSQL 17** (`EdiensDbContext`), транзакційної вітрини `daily_nutrition_summaries`, записів `outbox_messages` (`InventoryBatchCreated`, `InventoryItemSpoiled`) та HTTP-ендпоінтів **10 вертикальних слайсів** `Ediens.Api` (`Auth`, `Households`, `Products`, `Inventory`, `Recipes` [включно з `PlannedRecipes`], `PreparedDishes`, `Meals`, `Nutrition`, `ShoppingList`, `Ai`).

---

## 2. Повний каталог функціональних метрик продукту (`FM-01` .. `FM-20`)

| ID | Назва метрики | Формула обчислення (за реальними полями) | Виміри (Dimensions) | Джерело (Реальний API / Таблиця) | Зв'язок із FR | Бізнес-призначення |
| :-: | :--- | :--- | :--- | :--- | :---: | :--- |
| **FM-01** | **Inventory Addition Rate** | `Count(inventory_items)` створених за період | `Location` (`Fridge`, `Freezer`, `Pantry`), `Unit` (`g`, `ml`, `pcs`), `HouseholdId` | `POST /api/v1/inventory/items` (`inventory_items`, `outbox_messages`) | **FR-01** | Активність ведення домашнього обліку запасів. |
| **FM-02** | **Barcode Scan Hit Ratio** | `Count(HTTP 200 on /barcode/{code}) / Count(All /barcode/{code} calls) × 100%` | `DataSource` (`LocalDatabase`, OpenFoodFacts, `Stub482`), `IsCached` | `GET /api/v1/products/barcode/{code}` (`products`) | **FR-03** | Покриття каталогу штрих-кодів і ефективність кешу. |
| **FM-03** | **Pre-Expiry Consumption Rate (FEFO)** | `Count(inventory_items WHERE Quantity = 0 AND UpdatedAt <= ExpiresAt) / Count(inventory_items WHERE Quantity = 0) × 100%` *(обмеження: будь-який `PATCH` оновлює `UpdatedAt`, а `DELETE` видаляє рядок)* | `Location`, `Unit`, `HouseholdId` | `inventory_items`, `POST /api/v1/recipes/{id}/cook`, `PATCH /api/v1/inventory/items/{id}` | **FR-02**, **FR-08** | Частка продуктів, списаних до завершення терміну придатності. |
| **FM-04** | **Expired Stock Discard Ratio** | `Count(outbox_messages WHERE EventType = 'InventoryItemSpoiled') / Count(total inventory_items added) × 100%` *(видалення без `deleteReason=SPOILED` не лишає запису)* | `Location`, `Unit`, `IsQuantityApproximate` | `DELETE /api/v1/inventory/items/{id}` (`outbox_messages` із `spoiledAt` у `Payload`) | **FR-02**, **FR-11** | Частка списаних через псування партій. |
| **FM-05** | **Opened & Approximate Stock Share** | `Count(OpenedAt IS NOT NULL OR IsQuantityApproximate) / Count(Quantity > 0) × 100%` | `Location`, `Unit` | `inventory_items` (`OpenedAt`, `IsQuantityApproximate`) | **FR-01**, **FR-02** | Частка відкритих упаковок та запасів із приблизною оцінкою. |
| **FM-06** | **Daily Meal Logging Consistency** | `Count(distinct Date WHERE MealsCount >= 1) / 7 × 100%` | `UserId`, `MealType` (`Breakfast`, `Lunch`, `Dinner`, `Snack`) | `daily_nutrition_summaries`, `POST /api/v1/meals/log` | **FR-05** | Регулярність ведення щоденника харчування. |
| **FM-07** | **Macro Target Deviation** | `abs(Total_M - Target_M) / Target_M × 100%` | `M` (`Calories`, `Protein`, `Fat`, `Carbs`), `Date` | `daily_nutrition_summaries`, `GET /api/v1/nutrition/progress` | **FR-04**, **FR-06** | Точність дотримання персональних цілей КБЖВ. |
| **FM-08** | **AI Meal Photo Conversion** | `Count(meal_logs WHERE SourceType = 'PhotoAi') / Count(POST /ai/meals/analyze-photo 200) × 100%` | `Confidence` (`high`, `medium`, `low`), `IsCached`, `SuggestedMealType` | `POST /api/v1/ai/meals/analyze-photo` $\to$ `POST /api/v1/meals/log` | **FR-05**, AI Vision | Частка AI-розпізнавань фото страв, збережених у щоденник. |
| **FM-09** | **Macro Overrun Days Share** | `Count(TotalCalories > TargetCalories) / Count(daily_nutrition_summaries) × 100%` | `UserId`, `Date` | `daily_nutrition_summaries`, `GET /api/v1/nutrition/history` | **FR-04**, **FR-06** | Частота перевищення добового ліміту калорій. |
| **FM-10** | **Recipe Recommendation Availability** | `Avg(matched_ingredients / total_ingredients)` у відповідях рекомендацій | `PrepTimeMinutes`, `HouseholdId` | `GET /api/v1/recipes/recommendations` (`recipes`, `recipe_ingredients`, `inventory_items`) | **FR-07** | Наскільки каталог рецептів відповідає наявним запасам. |
| **FM-11** | **Recipe-to-Cook Conversion** | `Count(POST /recipes/{id}/cook 200) / Count(GET /recipes/recommendations 200) × 100%` | `RecipeId`, `HouseholdId` | `GET /api/v1/recipes/recommendations` $\to$ `POST /api/v1/recipes/{id}/cook` | **FR-07**, **FR-08** | Конверсія перегляду рекомендацій у фактичне приготування. |
| **FM-12** | **Meal Source Distribution** | Розподіл `meal_logs` за `SourceType` | `SourceType` (`PreparedDish`, `Recipe`, `DirectProduct`, `Manual`, `PhotoAi`), `MealType` | `meal_logs` (`POST /meals/log`, `POST .../meals/eat`) | **FR-05**, **FR-08** | Розподіл способів логування їжі серед користувачів. |
| **FM-13** | **Planned Recipe Execution Rate** | `Count(POST .../planned-recipes/{id}/consume 200) / Count(POST .../planned-recipes 201) × 100%` | `Servings`, `HouseholdId` | `/api/v1/households/{id}/planned-recipes/*` (`planned_recipes`) | **FR-07**, **FR-08** | Частка запланованих рецептів, доведених до приготування. |
| **FM-14** | **Prepared Dish Portion Utilization** | `Sum(TotalServings - RemainingServings) / Sum(TotalServings) × 100%` | `HouseholdId`, `ExpiresAt` | `prepared_dishes`, `POST /api/v1/households/{id}/meals/eat` | **FR-05**, **FR-08** | Ефективність споживання заздалегідь приготованих страв. |
| **FM-15** | **Planned-to-Shopping Sync Adoption** | `Count(POST .../shopping-list/sync-from-planned 200)` на активне домогосподарство | `HouseholdId` | `POST /api/v1/households/{id}/shopping-list/sync-from-planned`, `GET .../smart` | **FR-10** | Використання авто-формування списку покупок із плану меню. |
| **FM-16** | **Shopping-to-Inventory Transfer Rate** | `Count(IsImportedToInventory = true) / Count(IsPurchased = true) × 100%` | `Unit`, `HouseholdId` | `shopping_list_items`, `POST .../shopping-list/sync`, `POST .../transfer-to-inventory` | **FR-10**, **FR-12** | Частка куплених товарів, перенесених в інвентар. |
| **FM-17** | **AI Receipt OCR Commit Rate** | `Count(POST .../receipt/commit 200) / Count(POST .../receipt/analyze 200) × 100%` | `IsCached`, `HouseholdId` | `POST .../receipt/analyze` $\to$ `POST .../receipt/commit` | **FR-01**, AI Vision | Частка розпізнаних чеків, підтверджених і збережених в інвентар. |
| **FM-18** | **Receipt Alias Reuse Rate** | `Count(product_receipt_aliases)` та приріст `LastUsedAt > CreatedAt` | `HouseholdId`, `ProductId` | `product_receipt_aliases` | AI Vision | Частота повторного використання вивчених аліасів чеків під час розпізнавання. |
| **FM-19** | **Household Multi-User Activity & OCC Rate** | `CountDistinct(UserId)` в `household_members` та частка `HTTP 409` на `PATCH` | `Role` (`Owner`, `Member`, `Guest`), `HouseholdId` | `household_members`, `PATCH /inventory/items/{id}`, `PATCH .../prepared-dishes/{dishId}` | **FR-09**, **FR-01** | Спільне використання домогосподарства та частота конкурентних колізій. |
| **FM-20** | **Time-to-First-Value (Activation)** | `min(meal_logs.CreatedAt, inventory_items.CreatedAt) - users.CreatedAt` | `UserId` | `users`, `inventory_items`, `meal_logs` | **FR-01**, **FR-05** | Час від реєстрації до першої корисної дії користувача. |

---

## 3. Наскрізні продуктові воронки (4 реальні воронки без вигаданих %)

Кожна воронка об'єднує вибрані функціональні метрики в єдиний наскрізний сценарій і визначає точні SQL/HTTP події для вимірювання конверсії на кожному кроці:

### 3.1 Воронка 1: Zero-Waste FEFO — «Від додавання партії до приготування за рекомендацією»
Об'єднує метрики: **FM-01 $\to$ FM-05 $\to$ FM-10 $\to$ FM-11 $\to$ FM-03**.

```mermaid
flowchart TD
    S1["Крок 1: Додавання партії (FM-01, FM-05)<br/>POST /api/v1/inventory/items -> inventory_items"]
    --> S2["Крок 2: Сортування за ExpiresAt ASC (FR-02)<br/>GET /api/v1/inventory/items"]
    --> S3["Крок 3: Отримання Smart Recommendations (FM-10)<br/>GET /api/v1/recipes/recommendations"]
    --> S4["Крок 4: Приготування страви (FM-11)<br/>POST /api/v1/recipes/{id}/cook"]
    --> S5["Крок 5: Списання до ExpiresAt (FM-03) vs Прострочення (FM-04)<br/>inventory_items.UpdatedAt <= ExpiresAt"]
```
- **Як вимірюється:** Порівняння кількості домогосподарств/партій на кожному етапі (`inventory_items` $\to$ `GET /recipes/recommendations` $\to$ `POST /recipes/{id}/cook` $\to$ списання без видалення прострочених партій).

### 3.2 Воронка 2: Precision Nutrition & AI Photo — «Від фото чи штрих-коду до щоденного підсумку КБЖВ»
Об'єднує метрики: **FM-02 / FM-08 $\to$ FM-06 $\to$ FM-07 / FM-09**.

```mermaid
flowchart TD
    N1["Крок 1: Пошук штрих-коду (FM-02) або Фото страви (FM-08)<br/>GET /products/barcode/{code} | POST /ai/meals/analyze-photo"]
    --> N2["Крок 2: Отримання валідних КБЖВ<br/>HTTP 200 (LocalDatabase / OFF / Gemini JSON)"]
    --> N3["Крок 3: Збереження прийому їжі (FM-06, FM-12)<br/>POST /api/v1/meals/log -> meal_logs"]
    --> N4["Крок 4: Оновлення денного агрегату (FM-07, FM-09)<br/>daily_nutrition_summaries + GET /api/v1/nutrition/progress"]
```
- **Як вимірюється:** Відношення збережених записів `meal_logs` (`SourceType = 'PhotoAi'` або `DirectProduct`) до кількості успішних викликів `analyze-photo` / `barcode`, та подальша точність у `daily_nutrition_summaries`.

### 3.3 Воронка 3: Closed-Loop Restocking & AI Receipt OCR — «Від планування меню до поповнення холодильника»
Об'єднує метрики: **FM-13 $\to$ FM-15 $\to$ FM-16 $\to$ FM-17 / FM-18 $\to$ FM-01**.

```mermaid
flowchart TD
    R1["Крок 1: Планування рецептів (FM-13)<br/>POST /api/v1/households/{id}/planned-recipes"]
    --> R2["Крок 2: Синхронізація зі списком покупок (FM-15)<br/>POST .../shopping-list/sync-from-planned"]
    --> R3["Крок 3: Відмітка купленого / Offline Sync (FM-16)<br/>POST .../shopping-list/sync (IsPurchased = true)"]
    --> R4["Крок 4: OCR чека (FM-17, FM-18) або Transfer (FM-16)<br/>POST .../receipt/analyze -> .../receipt/commit | .../transfer-to-inventory"]
    --> R5["Крок 5: Поповнення інвентарю (FM-01)<br/>Нові записи в inventory_items"]
```
- **Як вимірюється:** Конверсія між `planned_recipes` $\to$ `shopping_list_items (IsPurchased = true)` $\to$ `shopping_list_items (IsImportedToInventory = true)` / `receipt/commit` $\to$ нові рядки `inventory_items`.

### 3.4 Воронка 4: Batch Meal Prep — «Від приготування `PreparedDish` до споживання всіх порцій»
Об'єднує метрики: **FM-13 $\to$ FM-11 $\to$ FM-14 $\to$ FM-12 / FM-06**.

```mermaid
flowchart TD
    P1["Крок 1: Запланований рецепт (FM-13)<br/>planned_recipes"]
    --> P2["Крок 2: Приготування багатопорційної страви (FM-11)<br/>POST /api/v1/households/{id}/prepared-dishes | .../consume"]
    --> P3["Крок 3: Споживання порцій (FM-14, FM-19)<br/>POST /api/v1/households/{id}/meals/eat (xmin OCC)"]
    --> P4["Крок 4: Облік у щоденнику (FM-12, FM-06)<br/>meal_logs (SourceType = 'PreparedDish') + daily_nutrition_summaries"]
```
- **Як вимірюється:** Співвідношення `TotalServings - RemainingServings` до `TotalServings` у `prepared_dishes` та кількість пов'язаних `meal_logs` зі `SourceType = 'PreparedDish'`.
