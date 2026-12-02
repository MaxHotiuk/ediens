# Refinement Frozen Contracts Specification

**Status:** FROZEN (Synthesized from Wave 1 Reports 1A, 1B, 1C, 1D)  
**Date:** 2026-12-02  
**Active UI Language:** Ukrainian (`<html lang="uk">`)  

---

## 1. Terminology & UI Language Mapping (Mandatory)

- **Remove "Готовність кухні" / Kitchen Readiness** completely (UI components, hooks, props, types).
- **Move "Залишок калорій" / Remaining Calories** off `HomePage` into the persistent `Sidebar` (desktop) and compact mobile shell bar (`lg:hidden`).
- **Rename consumption "Приготувати" → "Зʼїсти"** (Home planned strip, Eat modal, Recipe Detail eat CTA, toasts: `'Страву спожито!'`).
- **Separate "Make / Prepare" action**: `'Приготувати'` / `'Приготувати заготовку'` creates a `PreparedDish` in **"Готові страви"** without logging it as eaten (toast: `'Заготовку створено!'`).
- **Recipe Detail "In plan" badge**: `'У плані: {plannedServings} порц.'` displayed separately from the local Eat/Make servings stepper.
- **Recipe Menu / CTA Swap**: Remove `'Додати бракуюче в список'` from recipe card/detail menus; place `'Додати в план'` / `'У плані'` there instead.
- **Meal-Type Selector (`Сніданок | Обід | Вечеря | Перекус`)**: Lives **ONLY inside `EatModal`** (and manual `MealLogForm`), NEVER on Recipe/Product detail pages.
- **Brand subtitle fix**: `AppShell.tsx` `KITCHEN HUB` → `КУХОННИЙ ХАБ`.

---

## 2. Backend C# Entity & DB Schema Contracts

### 2.1 `RecipeIngredient` (`recipe_ingredients`)
Add columns:
- `public string? OptionGroupKey { get; set; }` (`varchar(64)`, nullable)
  - `null` + `IsOptional == false` → Required AND item
  - `null` + `IsOptional == true` → Optional standalone item
  - non-null + `IsOptional == false` → Required OR choice group (choose 1)
  - non-null + `IsOptional == true` → Optional OR choice group (choose 0 or 1)
- `public string? GroupLabel { get; set; }` (`varchar(100)`, nullable)
- `public int SortOrder { get; set; }` (`integer`, NOT NULL, default `0`)
- Index: `idx_recipe_ingredients_recipe_group` on `(RecipeId, OptionGroupKey)`.

### 2.2 `PlannedRecipe` (`planned_recipes`)
Add column:
- `public string? ChosenIngredientsJson { get; set; }` (`jsonb` on PostgreSQL, `string?` on InMemory).
- JSON element shape (`ChosenIngredientSelection`):
  ```csharp
  public record ChosenIngredientSelection(
      [property: JsonPropertyName("recipeIngredientId")] Guid RecipeIngredientId,
      [property: JsonPropertyName("productId")] Guid ProductId,
      [property: JsonPropertyName("productName")] string ProductName,
      [property: JsonPropertyName("quantity")] decimal Quantity,
      [property: JsonPropertyName("unit")] string Unit,
      [property: JsonPropertyName("optionGroupKey")] string? OptionGroupKey,
      [property: JsonPropertyName("isOptional")] bool IsOptional
  );
  ```

### 2.3 `PreparedDish` (`prepared_dishes`)
```csharp
public class PreparedDish
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid HouseholdId { get; set; }
    public Household Household { get; set; } = null!;
    public Guid? RecipeId { get; set; }
    public Recipe? Recipe { get; set; }
    public string Name { get; set; } = string.Empty; // MaxLength(255)
    public int TotalServings { get; set; }
    public int RemainingServings { get; set; }
    public decimal CaloriesPerServing { get; set; } // decimal(7,2)
    public decimal ProteinPerServing { get; set; }  // decimal(6,2)
    public decimal FatPerServing { get; set; }      // decimal(6,2)
    public decimal CarbsPerServing { get; set; }    // decimal(6,2)
    public string ChosenIngredientsJson { get; set; } = "[]"; // jsonb
    public DateTime PreparedAt { get; set; } = DateTime.UtcNow;
    public DateTime ExpiresAt { get; set; }
    public Guid? PreparedByUserId { get; set; }
    public User? PreparedByUser { get; set; }
    public uint Version { get; set; } // PostgreSQL xmin RowVersion
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}
```
- Check constraints: `"TotalServings" > 0`, `"RemainingServings" >= 0 AND "RemainingServings" <= "TotalServings"`.
- FKs: `HouseholdId` Cascade, `RecipeId` SetNull, `PreparedByUserId` SetNull.
- Index: `idx_prepared_dishes_household_active` on `(HouseholdId, RemainingServings)`.

### 2.4 `MealLog` (`meal_logs`)
Add columns:
- `public Guid? HouseholdId { get; set; }` (FK → `households`, `DeleteBehavior.SetNull`)
- `public string? SourceType { get; set; }` (`varchar(32)`, nullable: `"PreparedDish" | "Recipe" | "DirectProduct" | "Manual"`)
- `public Guid? SourceId { get; set; }` (nullable)
- `public decimal? Servings { get; set; }` (`decimal(8,2)`, nullable)

### 2.5 `DailyNutritionSummary` (`daily_nutrition_summaries`)
```csharp
public class DailyNutritionSummary
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid UserId { get; set; }
    public User User { get; set; } = null!;
    public DateOnly Date { get; set; }
    public decimal TotalCalories { get; set; } // decimal(8,2)
    public decimal TotalProtein { get; set; }  // decimal(7,2)
    public decimal TotalFat { get; set; }      // decimal(7,2)
    public decimal TotalCarbs { get; set; }    // decimal(7,2)
    public int MealsCount { get; set; }
    public decimal TargetCalories { get; set; } // decimal(8,2)
    public decimal TargetProtein { get; set; }  // decimal(7,2)
    public decimal TargetFat { get; set; }      // decimal(7,2)
    public decimal TargetCarbs { get; set; }    // decimal(7,2)
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}
```
- Unique index on `(UserId, Date)` (`uq_daily_nutrition_summaries_user_date`).

---

## 3. Backend API Routes & DTO Contracts

### 3.1 Recipes & Planned Recipes (`/api/v1/recipes`, `/api/v1/households/{id}/planned-recipes`)
- `RecipeIngredientDto` adds:
  - `OptionGroupKey` (`string?`), `GroupLabel` (`string?`), `SortOrder` (`int`)
  - `AvailableQuantity` (`decimal`), `IsAvailable` (`bool`)
- `RecipeIngredientRequest` adds:
  - `OptionGroupKey` (`string?`), `GroupLabel` (`string?`), `SortOrder` (`int = 0`)
- `RecipeSummaryDto` returns `Ingredients` sorted **missing-first** by logical block:
  - Tier 0: Required Missing (`!blockIsAvailable && !blockIsOptional`)
  - Tier 1: Required In-Stock (`blockIsAvailable && !blockIsOptional`)
  - Tier 2: Optional Missing (`!blockIsAvailable && blockIsOptional`)
  - Tier 3: Optional In-Stock (`blockIsAvailable && blockIsOptional`)
  - Within OR-group: in-stock first, then coverage ratio descending, then `SortOrder`, `ProductName`, `ProductId`.
  - An OR-group is in stock iff `>= 1` alternative has sufficient stock.
- `CreatePlannedRecipeRequest` & `UpdatePlannedRecipeRequest`:
  - Add `List<ChosenIngredientSelection>? ChosenIngredients = null`.
- `PlannedRecipeDto`:
  - Add `List<ChosenIngredientSelection>? ChosenIngredients`.

### 3.2 Prepared Dishes (`/api/v1/households/{id:guid}/prepared-dishes`)
- `GET /api/v1/households/{id:guid}/prepared-dishes` → `PreparedDishListResponse(Guid HouseholdId, List<PreparedDishDto> Items)`
- `POST /api/v1/households/{id:guid}/prepared-dishes`
  - Request `PrepareRecipeRequest(Guid RecipeId, int Servings = 1, Guid? PlannedRecipeId = null, List<ChosenIngredientSelection>? ChosenIngredients = null, DateTime? ExpiresAt = null)`
  - Deducts ingredients via FEFO, creates `PreparedDish` (does NOT create `MealLog`), optionally decrements/removes `PlannedRecipeId`, syncs shopping list.
  - Returns `201 Created` `PreparedDishDto`.
- `PATCH /api/v1/households/{id:guid}/prepared-dishes/{dishId:guid}`
  - Request `UpdatePreparedDishRequest(int RemainingServings)`
- `DELETE /api/v1/households/{id:guid}/prepared-dishes/{dishId:guid}` → `204 No Content`
- `PreparedDishDto`:
  ```csharp
  public record PreparedDishDto(
      Guid Id, Guid HouseholdId, Guid? RecipeId, string Name,
      int TotalServings, int RemainingServings,
      decimal CaloriesPerServing, decimal ProteinPerServing, decimal FatPerServing, decimal CarbsPerServing,
      List<ChosenIngredientSelection> ChosenIngredients,
      DateTime PreparedAt, DateTime ExpiresAt, Guid? PreparedByUserId
  );
  ```

### 3.3 Unified Consumption (`/api/v1/households/{id:guid}/meals/eat`)
- `POST /api/v1/households/{id:guid}/meals/eat`
- Request `EatMealRequest`:
  - `SourceType`: `"PreparedDish" | "Recipe" | "DirectProduct"`
  - `MealType`: `"Breakfast" | "Lunch" | "Dinner" | "Snack"` (default `"Dinner"`)
  - `LoggedAt`: `DateTime?`
  - `PreparedDishId`: `Guid?`
  - `RecipeId`: `Guid?`, `DeductInventory`: `bool = true`, `ChosenIngredients`: `List<ChosenIngredientSelection>? = null`
  - `InventoryItemId`: `Guid?`, `ProductId`: `Guid?`, `Unit`: `string?`, `DeductFromStock`: `bool = true`, `Calories/Protein/Fat/Carbs`: `decimal?`
  - `Quantity`: `decimal?` (default when `Consumers` omitted)
  - `Consumers`: `List<MealConsumerInput>?` where `MealConsumerInput(Guid UserId, decimal Amount)`
- **Strict Household Member Validation**:
  - Every `UserId` in `Consumers` MUST be a member of household `id` with `Role` in `("Owner", "Member")`. Reject `Guest` or non-members with `403 Forbidden` (`HOUSEHOLD_ACCESS_DENIED`). Reject duplicate `UserId` or `Amount <= 0` with `400 Bad Request`.
- Response `EatMealResponse`:
  - `SourceType`, `SourceId`, `HouseholdId`, `MealType`, `LoggedAt`, `RemainingServings` (`int?`), `DeductedBatches` (`List<CookedBatchDeduction>`), `CreatedLogs` (`List<MealLogResponse>`).

### 3.4 Macro History (`/api/v1/nutrition/history`)
- `GET /api/v1/nutrition/history?from=YYYY-MM-DD&to=YYYY-MM-DD&householdId={optionalGuid}`
- Defaults: `to = today (UTC)`, `from = to.AddDays(-6)`. Max range 90 days.
- Response `NutritionHistoryResponse(string From, string To, List<DailyNutritionHistoryDto> Days)` where each day has `Date`, `Totals`, `Targets`, `Percentages`, `MealsCount`, `Meals` (`List<MealLogDetailDto>`).

---

## 4. Frontend Modal & TypeScript Contracts (`src/ediens-web/src/types/modals.ts`)

### 4.1 `EatModalProps`
- Supports `PreparedDishTarget | RecipeEatTarget | DirectProductTarget`.
- `householdMembers: HouseholdMember[]` (filtered to `Owner` | `Member` real members; no free-text guest input).
- `currentUserId?: string`.
- `onConfirm: (payload: EatConfirmPayload) => Promise<void>`.

### 4.2 `IngredientSelectionModalProps`
- Supports `AND` / `OR` / `OPTIONAL` blocks.
- `mode: 'plan' | 'prepare' | 'eat'`.
- `onConfirm: (selection: IngredientSelectionResult) => Promise<void> | void`.
