# 11. Модель функціональної аналітики продукту (Functional Metrics & Funnels)

> **Статус:** Актуальна специфікація, синхронізована з усіма 10 вертикальними слайсами `Ediens.Api`  
> **Версія:** 3.0.0  
> **Модуль SRS:** Розділ 11 (Повний каталог 20 функціональних метрик `FM-01..FM-20` + 4 наскрізні продуктові воронки)  
> **Зв'язок із вимогами:** FR-01..FR-12, Planned Recipes, Prepared Dishes, Gemini Vision AI (Receipt OCR & Meal Photo), NFR-05  
> **Стандарти:** ISO/IEC 15939, AARRR (Pirate Metrics), Google HEART Framework  
> **Пов'язані розділи:** [07. Data Model](./07-data-model.md) · [08. Resiliency (CID & RMA)](./08-resiliency-model.md) · [09. Security & Threat Model](./09-security-model.md) · [10. Deployment & Infra](./10-deployment-model.md) · [12. Monitoring & Alerting](./12-monitoring-alerting-model.md)

---

## 1. Архітектура збору продуктової аналітики

Продуктові метрики **ēdiens** вимірюють усі чотири ключові ціннісні цикли платформи: **Zero-Food-Waste (FEFO)**, **Precision Nutrition (КБЖВ + AI Photo)**, **Closed-Loop Restocking (Список покупок + AI Receipt OCR)** та **Batch Meal Prep (`PlannedRecipe` $\to$ `PreparedDish`)**.

Збір відбувається без блокування OLTP-запитів:
- Доменні події фіксуються транзакційно у `outbox_messages` та денній вітрині `daily_nutrition_summaries` (таблиця вже реалізована в `EdiensDbContext`).
- Усі аналітичні виміри агрегуються за знеособленими ідентифікаторами та візуалізуються у Grafana / клієнтському дашборді (`GET /api/v1/nutrition/progress`, `GET /api/v1/nutrition/history`).

---

## 2. Повний каталог функціональних метрик продукту (усі 20 метрик `FM-01` .. `FM-20`)

| ID | Назва функціональної метрики | Формула / Правило агрегації | Виміри (Dimensions / Labels) | Джерело (API / Таблиця) | Зв'язок із FR | Цільовий KPI | Бізнес-призначення |
| :-: | :--- | :--- | :--- | :--- | :---: | :---: | :--- |
| **FM-01** | **Inventory Batch Addition Rate** | $\text{Count}(\text{InventoryItemCreated})$ / сім'ю / тиждень | `location` (`Fridge`, `Freezer`, `Pantry`), `input_method` (`manual`, `barcode`, `receipt_ai`, `shopping_transfer`) | `POST /api/v1/inventory/items` (`inventory_items`) | **FR-01** | $\ge 12$ партій / тиждень | Регулярність ведення домашнього обліку запасів. |
| **FM-02** | **Barcode Scan Hit Ratio** | $\frac{\text{FoundInLocalOrOFF}}{\text{TotalBarcodeLookups}} \times 100\%$ | `data_source` (`LocalDatabase`, `OpenFoodFacts`, `Stub482`), `is_cached` | `GET /api/v1/products/barcode/{code}` (`products`) | **FR-03** | $\ge 88\%$ | Зниження тертя при додаванні упакованих товарів. |
| **FM-03** | **Pre-Expiry Consumption Rate (FEFO)** | $\frac{\sum Qty_{\text{consumed before ExpiresAt}}}{\sum Qty_{\text{total depleted}}} \times 100\%$ | `location`, `shelf_life_bucket` (<3d, 3-7d, >7d), `household_id` | `inventory_items`, `POST /recipes/{id}/cook`, `PATCH /inventory/items/{id}` | **FR-02**, **FR-08** | $\ge 92\%$ | Головна метрика ефективності FEFO-пріоритизації. |
| **FM-04** | **Food Spoilage / Waste Ratio** | $\frac{\sum \text{NormGrams}_{\text{expired/discarded}}}{\sum \text{NormGrams}_{\text{added}}} \times 100\%$ *(нормалізація: `1 ml ≈ 1 g`, `'pcs'` за довідником ваги шт. або розріз за `unit`)* | `location`, `unit`, `product_category`, `is_opened` | `DELETE /api/v1/inventory/items/{id}` (expired), `prepared_dishes` | **FR-02**, **FR-11** | $\le 8\%$ | Кількісне скорочення харчових відходів. |
| **FM-05** | **Opened & Approximate Stock Tracking Rate** | $\frac{\text{Count}(\text{OpenedAt IS NOT NULL} \lor \text{IsQuantityApproximate})}{\text{TotalActiveInventoryItems}} \times 100\%$ | `location`, `unit` (`g`, `ml`, `pcs`) | `inventory_items` (`OpenedAt`, `IsQuantityApproximate`) | **FR-01**, **FR-02** | $\ge 35\%$ відкритих / базових товарів | Точніший контроль відкритих упаковок і неміряних продуктів («на око»). |
| **FM-06** | **Daily Macro Logging Adherence** | $\frac{\text{DaysWithMealsCount} \ge 1}{7} \times 100\%$ | `user_id` (hashed), `meal_type` (`Breakfast`, `Lunch`, `Dinner`, `Snack`) | `POST /api/v1/meals/log`, `daily_nutrition_summaries` | **FR-05** | $\ge 78\%$ ($\ge 5.5$ днів/тиж) | Стійкість звички щоденного трекінгу харчування. |
| **FM-07** | **Caloric & Protein Target Accuracy** | $\Delta_M = \frac{|M_{\text{actual}} - M_{\text{target}}|}{M_{\text{target}}} \times 100\%$ | `macro_type` (`calories`, `protein`, `fat`, `carbs`), `day_of_week` | `daily_nutrition_summaries`, `nutrition_targets` | **FR-04**, **FR-06** | $\Delta_{\text{cal}} \le 7\%$, $\Delta_{\text{P}} \le 10\%$ | Реальна точність дотримання персональних цілей КБЖВ. |
| **FM-08** | **AI Meal Photo Estimation Conversion** | $\frac{\text{Count}(\text{MealLog SourceType = 'PhotoAi'})}{\text{Count}(\text{AnalyzeMealPhotoCalls})} \times 100\%$ | `confidence` (`high`, `medium`, `low`), `is_cached`, `suggested_meal_type` | `POST /api/v1/ai/meals/analyze-photo` $\to$ `POST /api/v1/meals/log` | **FR-05**, AI Vision | $\ge 65\%$ збережених оцінок | Корисність та швидкість фото-логування через Gemini Vision. |
| **FM-09** | **Macro Budget Overrun Frequency** | $\frac{\text{Days}(\text{TotalCalories} > 1.1 \cdot \text{TargetCalories})}{\text{TotalLoggedDays}} \times 100\%$ | `macro_type`, `meal_type` | `daily_nutrition_summaries` | **FR-04**, **FR-06** | $\le 15\%$ днів | Виявлення системних перевищень калорійності. |
| **FM-10** | **Smart Recipe Match Score** | $\text{Avg}\left(\frac{\text{AvailableIngredients}}{\text{RequiredIngredients}}\right)$ | `prep_time_bucket` (<15m, 15-30m, >30m), `has_expiring_boost` | `GET /api/v1/recipes/recommendations` | **FR-07** | $\ge 82\%$ | Релевантність алгоритму рекомендацій до вмісту холодильника. |
| **FM-11** | **Recommendation-to-Cook Conversion** | $\frac{\text{Count}(\text{RecipeCooked})}{\text{Count}(\text{RecommendationsViewed})} \times 100\%$ | `missing_ingredients_count` (0, 1, 2+), `expiring_priority` | `POST /api/v1/recipes/{id}/cook` | **FR-07**, **FR-08** | $\ge 35\%$ | Конверсія порад системи у реальне приготування. |
| **FM-12** | **Expiring Ingredient Rescue Mass** | $\sum \text{NormGrams}_{\text{items with } T \le 48\text{h used in cook}}$ *(нормалізація `ml`/`pcs` $\to$ `g`)* | `days_to_expiry_bucket` (0-24h, 24-48h), `unit`, `location` | `POST /api/v1/recipes/{id}/cook`, `inventory_items` | **FR-02**, **FR-08** | $\ge 1.8\text{ кг}$ / сім'ю / тиждень | Прямий вимірюваний екологічний та фінансовий ефект. |
| **FM-13** | **Planned Recipe Execution Rate** | $\frac{\text{Count}(\text{PlannedRecipeConsumed})}{\text{Count}(\text{PlannedRecipeCreated})} \times 100\%$ | `servings_bucket` (1, 2-3, 4+), `has_chosen_alternatives` | `/api/v1/households/{id}/planned-recipes/*` (`planned_recipes`) | **FR-07**, **FR-08** | $\ge 70\%$ | Ефективність тижневого планування меню. |
| **FM-14** | **Prepared Dish Portion Utilization** | $\frac{\sum (\text{TotalServings} - \text{RemainingServings}_{\text{at expiry}})}{\sum \text{TotalServings}} \times 100\%$ | `total_servings`, `expired_flag`, `household_size` | `/api/v1/households/{id}/prepared-dishes/*`, `POST .../meals/eat` | **FR-05**, **FR-08** | $\ge 90\%$ спожитих порцій | Мінімізація псування вже приготованих страв (meal prep). |
| **FM-15** | **Planned-to-Shopping Auto-Sync Adoption** | $\frac{\text{Count}(\text{SyncFromPlannedCalls})}{\text{ActivePlanningHouseholds/Week}}$ | `auto_added_items_count`, `household_id` | `POST /api/v1/households/{id}/shopping-list/sync-from-planned`, `GET .../smart` | **FR-10** | $\ge 60\%$ активних сімей | Зв'язка планування рецептів з автоматичним кошиком покупок. |
| **FM-16** | **Shopping-to-Inventory Transfer Rate** | $\frac{\text{Count}(\text{IsImportedToInventory = true})}{\text{Count}(\text{IsPurchased = true})} \times 100\%$ | `sync_mode` (`online`, `offline_batch`), `items_per_trip` | `POST .../shopping-list/sync`, `POST .../transfer-to-inventory` | **FR-10**, **FR-12** | $\ge 85\%$ | Повнота замкненого циклу «список покупок $\to$ холодильник». |
| **FM-17** | **AI Receipt OCR Commit Conversion** | $\frac{\text{Count}(\text{ReceiptCommitCalls})}{\text{Count}(\text{ReceiptAnalyzeCalls})} \times 100\%$ | `photos_count` (1, 2+), `items_extracted_bucket`, `is_cached` | `POST .../receipt/analyze` $\to$ `POST .../receipt/commit` | **FR-01**, AI Vision | $\ge 75\%$ підтверджених чеків | Якість та зручність автоматичного оприбуткування чеків. |
| **FM-18** | **Receipt Alias Auto-Match Learning Rate** | $\frac{\text{Count}(\text{MatchedByProductReceiptAlias})}{\text{Count}(\text{TotalFoodReceiptLines})} \times 100\%$ | `household_tenure_weeks`, `match_confidence` | `product_receipt_aliases`, `POST .../receipt/analyze` | AI Vision, Catalog | $\ge 55\%$ після 4-го чека | Ефект самонавчання словника аліасів чеків домогосподарства. |
| **FM-19** | **Multi-User Collaboration & Conflict Resolution** | $\text{Avg}(\text{ActiveMembersPerHousehold/Wk})$ та $\frac{\text{Resolved409}}{\text{Total409}}$ | `household_size`, `role` (`Owner`, `Member`, `Guest`), `entity_type` (`inventory_items`, `prepared_dishes`) | `household_members`, `PATCH /inventory/items/{id}`, `PATCH .../prepared-dishes/{id}` | **FR-09**, **FR-01** | $\ge 1.8$ учасників/сім'ю; $\ge 95\%$ успішних 409-повторів | Підтвердження реальної сімейної колаборації та плавності OCC. |
| **FM-20** | **Time-to-First-Value (Activation)** | $T_{\text{FirstCookOrMealLog}} - T_{\text{UserRegistered}}$ (хв) | `first_action_type` (`barcode`, `receipt_ai`, `meal_photo`, `cook`) | `users.CreatedAt`, `meal_logs.CreatedAt`, `prepared_dishes.CreatedAt` | **FR-01**, **FR-05**, **FR-08** | $\le 30$ хв для $\ge 60\%$ нових користувачів | Швидкість досягнення першої цінності при онбордингу. |

---

## 3. Наскрізні продуктові воронки (4 ключові воронки)

> **Примітка:** Відсотки конверсії на діаграмах нижче є **цільовими бенчмарками (Target Benchmarks)** для моніторингу після запуску, а не історичною продакшн-телеметрією.

### 3.1 Воронка 1: Zero-Waste FEFO — «Від холодильника до порятунку продукту»
Об'єднує метрики: **FM-01 $\to$ FM-05 $\to$ FM-10 $\to$ FM-11 $\to$ FM-03 / FM-12**.

```mermaid
flowchart TD
    S1["1. Додавання партій у холодильник (FM-01, FM-05)<br/><i>100% партій із терміном T <= 48h</i>"]
    -->|Target 82%| S2["2. Перегляд FEFO-індикатора / Сповіщення (FR-02, FR-11)<br/><i>Критичний бейдж <= 24h або <= 48h</i>"]
    -->|Target 68%| S3["3. Відкриття Smart Recommendations (FM-10)<br/><i>Ранжування з бустом expiring stock</i>"]
    -->|Target 44%| S4["4. Запуск 1-Click Cook / Planned Consume (FM-11, FM-13)<br/><i>Атомарне FEFO-списання інгредієнтів</i>"]
    -->|Target 40%| S5["5. Продукт врятовано до псування (FM-03, FM-12)<br/><i>Food Waste Ratio <= 8% (FM-04)</i>"]
```
- **Головний drop-off & важіль:** Найбільша втрата між кроками 3 $\to$ 4 (~24%) через довгий час приготування або брак 1–2 інгредієнтів; важіль — пріоритизація швидких рецептів (< 20 хв) та альтернативних груп інгредієнтів (`OptionGroupKey`).

### 3.2 Воронка 2: Precision Nutrition & AI Photo — «Від фото/штрих-коду до цілі КБЖВ»
Об'єднує метрики: **FM-02 / FM-08 $\to$ FM-06 $\to$ FM-09 $\to$ FM-07**.

```mermaid
flowchart TD
    N1["1. Вхід у логування: Штрих-код (FM-02) або AI Фото страви (FM-08)<br/><i>100% спроб швидкого запису їжі</i>"]
    -->|Target 89%| N2["2. Авто-розпізнавання КБЖВ та компонентів<br/><i>Local/OFF каталог або Gemini Vision JSON</i>"]
    -->|Target 76%| N3["3. Підтвердження порції та запис у meal_logs (FM-06)<br/><i>Синхронне оновлення daily_nutrition_summaries</i>"]
    -->|Target 71%| N4["4. Контроль залишку макро-бюджету (FM-09)<br/><i>Перевірка відсутності системного переліміту</i>"]
    -->|Target 66%| N5["5. Досягнення добової цілі КБЖВ +/- 7% (FM-07)<br/><i>Стабільна дисципліна >= 5.5 днів/тиждень</i>"]
```
- **Головний drop-off & важіль:** Втрата на кроках 2 $\to$ 3 (~13%) через сумніви в оцінці ваги або низьку `confidence` AI; важіль — швидке редагування ваги компонентів перед збереженням та кешування повторів.

### 3.3 Воронка 3: Closed-Loop Restocking & AI Receipt OCR — «Від плану меню до поповнення холодильника»
Об'єднує метрики: **FM-13 $\to$ FM-15 $\to$ FM-16 $\to$ FM-17 / FM-18 $\to$ FM-01**.

```mermaid
flowchart TD
    R1["1. Планування рецептів на тиждень (FM-13)<br/><i>POST /planned-recipes</i>"]
    -->|Target 72%| R2["2. Авто-генерація списку покупок (FM-15)<br/><i>POST /shopping-list/sync-from-planned</i>"]
    -->|Target 65%| R3["3. Покупки в магазині + Offline Sync (FM-16)<br/><i>POST /shopping-list/sync (LWW Version)</i>"]
    -->|Target 58%| R4["4. Сканування чека Gemini AI + Alias Match (FM-17, FM-18)<br/><i>POST /receipt/analyze -> product_receipt_aliases</i>"]
    -->|Target 54%| R5["5. Атомарний імпорт у холодильник (FM-01, FM-16)<br/><i>POST /receipt/commit або /transfer-to-inventory</i>"]
```
- **Головний drop-off & важіль:** Втрата на кроках 3 $\to$ 4 (~7%) через нечіткі довгі чеки або скорочення в назвах товарів; важіль — мульти-фото завантаження чека та самонавчання `product_receipt_aliases` (`FM-18`).

### 3.4 Воронка 4: Batch Meal Prep — «Від приготування на кілька днів до 100% утилізації порцій»
Об'єднує метрики: **FM-13 $\to$ FM-11 $\to$ FM-14 $\to$ FM-06 $\to$ FM-04**.

```mermaid
flowchart TD
    P1["1. Вибір рецепта на N >= 3 порцій (FM-13)<br/><i>Планування заготовки їжі</i>"]
    -->|Target 78%| P2["2. Приготування та створення PreparedDish (FM-11)<br/><i>POST /prepared-dishes (TotalServings, ExpiresAt)</i>"]
    -->|Target 74%| P3["3. Списання порцій протягом 2–4 днів (FM-14, FM-19)<br/><i>POST /households/{id}/meals/eat (xmin OCC)</i>"]
    -->|Target 70%| P4["4. Авто-облік КБЖВ у щоденнику (FM-06)<br/><i>MealLog SourceType = PreparedDish</i>"]
    -->|Target 67%| P5["5. Повна утилізація порцій без псування (FM-14 >= 90%, FM-04 <= 8%)"]
```
- **Головний drop-off & важіль:** Втрата на кроках 3 $\to$ 5 (~7%) через забуті залишки порцій на 4–5-й день; важіль — відображення `PreparedDish` у FEFO-стрічці на головному екрані з бейджем `ExpiresAt`.
