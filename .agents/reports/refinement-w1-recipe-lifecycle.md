# Refinement Wave 1 Report: Recipe Logic (AND/OR/Optional) & Culinary Lifecycle

**Inspector:** 1A — Recipe Logic & Culinary Lifecycle Architect  
**Date:** 2026-12-02  
**Scope:** Read-only inspection of `Entities/`, `Data/`, `Features/Recipes/`, `Features/ShoppingList/`, `Data/Migrations/`, and `Features/Common/DatabaseSeeder.cs`.

---

## 1. Current On-Disk State

### 1.1 Entities (`src/Ediens.Api/Entities/`)
- **`Recipe.cs`**:
  - `Id` (`Guid`), `HouseholdId` (`Guid?`, `null` = global read-only seeded recipe), `Title` (`string`), `Instructions` (`string`), `TotalCalories` (`decimal`), `TotalProtein` (`decimal`), `TotalFat` (`decimal`), `TotalCarbs` (`decimal`), `PrepTimeMinutes` (`int`, default `15`), `CreatedAt`, `UpdatedAt`.
  - Navigation: `ICollection<RecipeIngredient> Ingredients`.
  - Note: Macros (`TotalCalories`, etc.) represent **1 serving**. There is no `BaseServings` column; scaling is always `Total* * servings`.
- **`RecipeIngredient.cs`**:
  - `Id` (`Guid`), `RecipeId` (`Guid`), `ProductId` (`Guid`), `Quantity` (`decimal`), `Unit` (`string`, default `"g"`), `IsOptional` (`bool`).
  - Currently flat: no `OptionGroupKey`, no `GroupLabel`, no `SortOrder`. Cannot express OR choice blocks.
- **`PlannedRecipe.cs`**:
  - `Id` (`Guid`), `HouseholdId` (`Guid`), `RecipeId` (`Guid`), `Servings` (`int`, default `1`), `PlannedDate` (`DateTime?`), `Notes` (`string?`), `CreatedAt`, `UpdatedAt`.
  - Currently has no column to store chosen OR-group alternatives or opted-in optional ingredients.
- **`InventoryItem.cs`**:
  - FEFO batch entity with `Quantity` (`decimal(10,2)`), `Unit` (`'g'`, `'ml'`, `'pcs'`), `Location` (`'Fridge'`, `'Freezer'`, `'Pantry'`), `ExpiresAt`, `OpenedAt`, and `uint Version` mapped as PostgreSQL `xmin` (`IsRowVersion()`).
- **`MealLog.cs` & `MealLogItem.cs`**:
  - `MealLog`: `UserId`, `LoggedAt`, `MealType` (`Breakfast`, `Lunch`, `Dinner`, `Snack`), `Calories`, `Protein`, `Fat`, `Carbs`, `IdempotencyKey` (`Guid?`).
  - `MealLogItem`: `MealLogId`, `ProductId`, `Quantity`, `Unit`, `Calories`, `Protein`, `Fat`, `Carbs`.
- **`ShoppingListItem.cs`**:
  - `Id`, `HouseholdId`, `ProductName`, `Quantity`, `PlannedQuantity` (`decimal(10,2)`), `Unit`, `IsPurchased`, `AddedByUserId`, `ProductId` (`Guid?`), `Version` (`long`), `CreatedAt`, `UpdatedAt`.

### 1.2 DbContext, EntityConfigurations & Migrations (`src/Ediens.Api/Data/`)
- **`EdiensDbContext.cs`**: Exposes 15 `DbSet<T>` properties (`Users`, `RefreshTokens`, `Households`, `HouseholdMembers`, `Products`, `InventoryItems`, `NutritionTargets`, `MealLogs`, `MealLogItems`, `Recipes`, `RecipeIngredients`, `PlannedRecipes`, `ShoppingListItems`, `OutboxMessages`, `IdempotencyRecords`) and applies configurations via `ApplyConfigurationsFromAssembly`.
- **`Configurations/EntityConfigurations.cs`**:
  - Uses snake_case PostgreSQL table names (`recipes`, `recipe_ingredients`, `planned_recipes`, `shopping_list_items`, etc.).
  - `jsonb` columns are already used in `OutboxMessageConfiguration` (`Payload`) and `IdempotencyRecordConfiguration` (`ResponseBody`) via `.HasColumnType("jsonb")`.
  - `InventoryItemConfiguration` uses `.IsRowVersion()` on `uint Version` (PostgreSQL `xmin`). Non-relational (InMemory) test code manually increments `Version += 1` when `!db.Database.IsRelational()`.
- **`Migrations/`**:
  - `20261031100009_InitialCreate.cs`
  - `20261128161800_RemoveRecipeDescription.cs`
  - `20261202000000_AddPlannedRecipesAndAuth.cs` (added `PlannedQuantity` to `shopping_list_items`, `planned_recipes` table, `refresh_tokens` table, check constraints).

### 1.3 `RecipeEndpoints.cs` & `RecipeModels.cs` (`src/Ediens.Api/Features/Recipes/`)
- **Endpoints**:
  - `GET /api/v1/recipes/recommendations`: Evaluates all global + household recipes using `InventoryReservationTracker` (reserving existing `PlannedRecipes` first), computes `ExpiringStockMatch` (0.45), `MacroBudgetFit` (0.35), and `MissingIngredientsCount` (0.20).
  - `POST /api/v1/recipes/{id}/cook`: Calls `TryCookRecipeAsync` inside `ExecuteInTransactionAsync`. Currently cooks directly to a `MealLog` (immediate consumption) and deducts all `Recipe.Ingredients` (optional ingredients are deducted if in stock, skipped if missing). Does not support cooking into a multi-serving `PreparedDish` / fridge leftovers, nor selecting OR-alternatives.
  - `GET /api/v1/recipes` & `GET /api/v1/recipes/{id}`: Returns `RecipeSummaryDto` with `Ingredients` in DB order (not sorted missing-first).
  - `POST /api/v1/recipes` & `PUT /api/v1/recipes/{id}`: Uses `BuildIngredientsAndMacrosAsync` to resolve/create `Product`s and sum `TotalCalories/Protein/Fat/Carbs` across all ingredients.
  - `GET/POST/PATCH/DELETE /api/v1/households/{id}/planned-recipes` & `POST .../consume`: Manages `PlannedRecipe` rows and triggers `ShoppingListEndpoints.SyncFromPlannedInternalAsync`. `POST /planned-recipes` merges by `(HouseholdId, RecipeId)` by incrementing `Servings`.
- **`InventoryReservationTracker`**:
  - `ReservePlannedRecipes` currently iterates over **every** `ing in planned.Recipe.Ingredients`, meaning optional ingredients and all OR-group alternatives would be over-reserved!

### 1.4 `ShoppingListEndpoints.cs` & `ShoppingListModels.cs` (`src/Ediens.Api/Features/ShoppingList/`)
- **`BuildPlannedNeedsAsync`**: Loads all `PlannedRecipes` for the household and aggregates `ing.Quantity * servings` for **every** `ing in planned.Recipe.Ingredients` without checking `IsOptional` or OR-group selections.
- **`SyncFromPlannedInternalAsync`**: Reconciles `PlannedQuantity` vs manual `Quantity` on `ShoppingListItems` (preserving manual additions and removing/reducing items when `PlannedQuantity` drops).

### 1.5 `DatabaseSeeder.cs` (`src/Ediens.Api/Features/Common/DatabaseSeeder.cs`)
- Seeds 7 global recipes (`HouseholdId = null`), all with flat `IsOptional = false` `RecipeIngredient` rows.

---

## 2. Exact DB Schema & Migration Plan

### 2.1 `RecipeIngredient` Boolean Grouping (AND / OR / Optional)
Add three columns to `RecipeIngredient` (`recipe_ingredients`):
- `OptionGroupKey` (`string?`, `varchar(64)`, nullable):
  - `null` → **Standalone item**:
    - `IsOptional == false` → **Required AND item** (must be present).
    - `IsOptional == true` → **Optional standalone item** (skip if missing or unselected).
  - Non-null (e.g., `"milk-base"`, `"side-grain"`, `"topping"`) → **OR choice block**:
    - All rows sharing `(RecipeId, OptionGroupKey)` (normalized lowercase/trimmed) form one OR-group.
    - `IsOptional == false` → **Required OR-group** (at least 1 alternative must be chosen/available).
    - `IsOptional == true` → **Optional OR-group** (0 or 1 alternative may be chosen).
- `GroupLabel` (`string?`, `varchar(100)`, nullable): Optional UI display title for an OR-group (e.g. `"Гарнір на вибір"`).
- `SortOrder` (`int`, `integer`, NOT NULL, default `0`): Author-defined ordering within the recipe/group.

**Validation rules on Recipe Create/Update:**
- If `OptionGroupKey` is provided, trim & normalize to lowercase (`<= 64` chars).
- All ingredients in the same `OptionGroupKey` must have the same `IsOptional` value (reject mixed `IsOptional` within one OR-group with `400 ValidationProblem`).
- `Recipe.TotalCalories/Protein/Fat/Carbs` computation in `BuildIngredientsAndMacrosAsync`: sum all required standalone items + the **first** (`OrderBy(SortOrder)`) alternative of each required OR-group (excluding optional items/groups), so recipe-level macros remain a realistic 1-serving baseline.

### 2.2 Storing Chosen Ingredient Selections on `PlannedRecipe`
Add a nullable `jsonb` column to `PlannedRecipe` (`planned_recipes`):
- `ChosenIngredientsJson` (`string?`, `.HasColumnType("jsonb")`, nullable).
- **JSON Schema** (`List<ChosenIngredientSelection>`):
  ```json
  [
    {
      "recipeIngredientId": "0192e2b8-...",
      "productId": "0192e2b1-...",
      "productName": "Гречана крупа",
      "quantity": 80.0,
      "unit": "g",
      "optionGroupKey": "side-grain",
      "isOptional": false
    }
  ]
  ```
- **Semantics**:
  - `null` (legacy or quick-plan): resolved deterministically at read/sync/cook time (all required AND items + 1 default alternative per required OR-group, no optional items).
  - Non-null: explicitly records which OR-group alternatives and which optional items the user selected for this planned meal.
- **Note on `POST /planned-recipes` merge behavior**: When adding the same `RecipeId` again, if `ChosenIngredientsJson` differs, either create a separate `PlannedRecipe` row (if `ChosenIngredientsJson` is part of identity) or replace/update `ChosenIngredientsJson` when provided. Keeping `(HouseholdId, RecipeId)` merge when `ChosenIngredientsJson` is null/equal and allowing separate rows when selections differ prevents silent overwrite of distinct meal variants.

### 2.3 New `PreparedDish` Entity (`prepared_dishes`)
Models batch-cooked food stored in the household's fridge/freezer that can be consumed portion-by-portion into `MealLog`s without re-deducting raw inventory.

```csharp
public class PreparedDish
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid HouseholdId { get; set; }
    public Household Household { get; set; } = null!;

    public Guid? RecipeId { get; set; }
    public Recipe? Recipe { get; set; }

    public string Name { get; set; } = string.Empty; // Snapshot of Recipe.Title
    public int TotalServings { get; set; }
    public int RemainingServings { get; set; }

    public decimal CaloriesPerServing { get; set; } // decimal(7,2)
    public decimal ProteinPerServing { get; set; }  // decimal(6,2)
    public decimal FatPerServing { get; set; }      // decimal(6,2)
    public decimal CarbsPerServing { get; set; }    // decimal(6,2)

    public string ChosenIngredientsJson { get; set; } = "[]"; // jsonb snapshot
    public DateTime PreparedAt { get; set; } = DateTime.UtcNow;
    public DateTime ExpiresAt { get; set; } // Default PreparedAt + 3 days
    public Guid? PreparedByUserId { get; set; }
    public User? PreparedByUser { get; set; }

    public uint Version { get; set; } // PostgreSQL xmin RowVersion
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}
```

**`PreparedDishConfiguration` constraints & indexes:**
- Table: `prepared_dishes`
- `Name`: `HasMaxLength(255).IsRequired()`
- `ChosenIngredientsJson`: `HasColumnType("jsonb").IsRequired()`
- `Version`: `IsRowVersion()` (PostgreSQL `xmin`; increment `Version += 1` manually when `!db.Database.IsRelational()` for InMemory tests).
- Check constraints:
  - `chk_prepared_dishes_total_servings`: `"TotalServings" > 0`
  - `chk_prepared_dishes_remaining_servings`: `"RemainingServings" >= 0 AND "RemainingServings" <= "TotalServings"`
- Foreign keys:
  - `HouseholdId` → `households` (`DeleteBehavior.Cascade`)
  - `RecipeId` → `recipes` (`DeleteBehavior.SetNull` — deleting a recipe preserves cooked leftovers)
  - `PreparedByUserId` → `users` (`DeleteBehavior.SetNull`)
- Index:
  - `idx_prepared_dishes_household_active` on `(HouseholdId, RemainingServings)` with filter `"RemainingServings" > 0`.

### 2.4 Migration Plan
Create one EF Core migration `AddRecipeOptionGroupsAndPreparedDishes`:
1. `AddColumn` on `recipe_ingredients`:
   - `OptionGroupKey` (`character varying(64)`, nullable)
   - `GroupLabel` (`character varying(100)`, nullable)
   - `SortOrder` (`integer`, nullable: false, defaultValue: `0`)
2. `CreateIndex` `idx_recipe_ingredients_recipe_group` on `recipe_ingredients` (`RecipeId`, `OptionGroupKey`).
3. `AddColumn` on `planned_recipes`:
   - `ChosenIngredientsJson` (`jsonb`, nullable)
4. `CreateTable` `prepared_dishes` with all columns, FKs, check constraints, and `idx_prepared_dishes_household_active`.
5. **Backwards compatibility**: Zero data loss. Existing `recipe_ingredients` default to `OptionGroupKey = NULL`, `SortOrder = 0` (standard AND/Optional). Existing `planned_recipes` default to `ChosenIngredientsJson = NULL`.

---

## 3. Exact Missing-First Ingredient Sorting Algorithm

### 3.1 Block Grouping & Availability Rules
Given a recipe's ingredients (with `AvailableQuantity` computed from `InventoryReservationTracker` for the target servings):
1. Partition ingredients into **logical blocks** by `blockKey = ing.OptionGroupKey?.Trim().ToLowerInvariant() ?? $"__single_{ing.Id}"`:
   - **Standalone block** (`OptionGroupKey == null`): 1 item.
     - `blockIsAvailable = item.IsAvailable` (`availableQty >= requiredQty`).
     - `blockIsOptional = item.IsOptional`.
   - **OR-group block** (`OptionGroupKey != null`): >= 1 alternatives.
     - `blockIsAvailable = block.Any(i => i.IsAvailable)` (an OR-group is **in stock** if **>= 1 alternative** has sufficient stock).
     - `blockIsOptional = block.All(i => i.IsOptional)`.
2. A block is **missing** iff `!blockIsAvailable && !blockIsOptional`.

### 3.2 Exact Sort Key Order & Tie-Breakers
**Block-level sort key** (determines order of blocks and keeps OR-group members contiguous):
1. **Priority Tier** (`int`, ascending):
   - `0` = **Required Missing** (`!blockIsAvailable && !blockIsOptional`)
   - `1` = **Required In-Stock** (`blockIsAvailable && !blockIsOptional`)
   - `2` = **Optional Missing** (`!blockIsAvailable && blockIsOptional`)
   - `3` = **Optional In-Stock** (`blockIsAvailable && blockIsOptional`)
2. **Block Minimum `SortOrder`** (`block.Min(i => i.SortOrder)`, ascending).
3. **Block Display Name** (`block.First().GroupLabel ?? block.First().ProductName`, `StringComparer.OrdinalIgnoreCase`, ascending).
4. **Block Key** (`blockKey`, `StringComparer.Ordinal`, ascending).

**Within-block sort key** (for OR-group alternatives):
1. **Availability** (`i.IsAvailable ? 0 : 1`, ascending — cookable alternatives appear first).
2. **Stock Coverage Ratio** (`i.Quantity > 0 ? Math.Min(1m, i.AvailableQuantity / i.Quantity) : 0m`, **descending** — closest-to-ready alternative first when all are missing).
3. **`SortOrder`** (`i.SortOrder`, ascending).
4. **`ProductName`** (`StringComparer.OrdinalIgnoreCase`, ascending).
5. **`ProductId`** (ascending — deterministic final tie-breaker).

**Recipe Recommendation Impact (`missingCount`)**:
- In `GET /api/v1/recipes/recommendations`, `missingCount` MUST count **missing blocks** (not individual OR alternatives): a required OR-group with 3 alternatives where 1 is in stock contributes `0` to `missingCount`; if 0 are in stock, it contributes `1` to `missingCount` (not `3`).

---

## 4. Exact Shopping-List Sync Update for Planned Recipes

Currently, `ShoppingListEndpoints.BuildPlannedNeedsAsync` and `RecipeEndpoints.InventoryReservationTracker.ReservePlannedRecipes` iterate over all `planned.Recipe.Ingredients` indiscriminately. Both MUST be replaced by a single shared helper `ResolvePlannedIngredients(PlannedRecipe planned, InventoryReservationTracker? tracker)`:

### 4.1 Resolution Rules per Block
For each logical block in `planned.Recipe.Ingredients`:
1. **Standalone Required** (`OptionGroupKey == null && !IsOptional`):
   - Always include.
2. **Standalone Optional** (`OptionGroupKey == null && IsOptional`):
   - Include **only if** `ChosenIngredientsJson` contains a selection matching `ing.Id`.
3. **Required OR-Group** (`OptionGroupKey != null && !blockIsOptional`):
   - If `ChosenIngredientsJson` contains a selection matching an `ing.Id` in this group, include **only that selected ingredient** (with any quantity/unit override if present, otherwise `ing.Quantity * servings`).
   - Else (`ChosenIngredientsJson == null` or group not specified): pick **1 deterministic default**:
     - Prefer the first alternative in `SortOrder` that is in stock (if `tracker` is available), otherwise `OrderBy(i => i.SortOrder).ThenBy(i => i.ProductId).First()`.
4. **Optional OR-Group** (`OptionGroupKey != null && blockIsOptional`):
   - Include **only if** `ChosenIngredientsJson` explicitly selects an `ing.Id` from this group.

### 4.2 Sync Behavior (`BuildPlannedNeedsAsync` & `SyncFromPlannedInternalAsync`)
- `BuildPlannedNeedsAsync` aggregates **only** the resolved ingredients across all `PlannedRecipes` (multiplied by `planned.Servings`, normalized to base units).
- Unselected OR alternatives and unselected optional ingredients are **never** added to `PlannedRequiredQuantity` or `ShoppingListItems`.
- When a user updates `ChosenIngredientsJson` on a `PlannedRecipe` (e.g. via `PATCH /api/v1/households/{id}/planned-recipes/{plannedId}`), `SyncFromPlannedInternalAsync` runs immediately:
  - Newly selected alternatives with shortfall are added/incremented in `ShoppingListItems` (`PlannedQuantity`).
  - Previously selected alternatives that are no longer needed have their `PlannedQuantity` decremented or removed (preserving any manual `Quantity - PlannedQuantity`).
- `InventoryReservationTracker.ReservePlannedRecipes` uses the exact same `ResolvePlannedIngredients` logic so recommendations and planned-recipe availability checks do not double-reserve unselected OR alternatives or unselected optional items.
