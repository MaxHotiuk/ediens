# Wave 1 Audit Report — Recipe Cards/Detail, Unified Eat UX & Ingredient Selection UX (Inspector 1D)

**Scope Inspected (Read-Only):**
- `src/ediens-web/src/pages/RecipeDetailPage.tsx` *(Note: `src/ediens-web/src/pages/RecipesPage.tsx` does not exist; recipe gallery is `src/ediens-web/src/features/home/RecipeCatalogSection.tsx` rendered in `HomePage.tsx`)*
- `src/ediens-web/src/features/recipes/*` (`RecipeCard.tsx`, `RecipeHero.tsx`, `RecipeIngredientsSection.tsx`, `RecipeStepsCard.tsx`, `RecipeFormModal.tsx`, `MissingIngredientsModal.tsx`, `IngredientRowEditor.tsx`)
- `src/ediens-web/src/features/home/*` (`CookPlannedModal.tsx`, `PlannedMealsStrip.tsx`, `RecipeCatalogSection.tsx`, `ExpiringSpotlightCard.tsx`, `useHomeDashboard.ts`)
- `src/ediens-web/src/features/macros/*` (`MealLogForm.tsx`, `FoodQuickSearchPanel.tsx`, `MacroTrackerView.tsx`, `macroUtils.ts`)
- `src/ediens-web/src/components/viz/FoodMediaCard.tsx`, `src/ediens-web/src/components/viz/MiniMacroRingTile.tsx`
- `src/ediens-web/src/types/api.ts`, `src/ediens-web/src/api/client.ts`, `src/ediens-web/src/api/recipesAndPlanning.ts`, `src/ediens-web/src/lib/recipeScaling.ts`

---

## 1. Picture Placeholder Removal Inventory & Layout Specifications

### 1.1 Inventory of Picture Placeholders to Remove

| File | Lines | Current Placeholder / Media Code | Action Required |
| :--- | :--- | :--- | :--- |
| `src/ediens-web/src/components/viz/FoodMediaCard.tsx` | 22–180, 206–236 | `BotanicalTheme`, `BOTANICAL_THEMES`, `hashTitle()`, `BotanicalCoverArt` SVG, and `aspect-[4/3]` media container (`<img>` + SVG fallback + bottom gradient vignette). | **Do not use `FoodMediaCard` for recipes.** Keep `FoodMediaCard` only if still needed by `FoodQuickSearchPanel.tsx` (lines 313, 375), or add a text-first variant. Replace `RecipeCard.tsx` internals completely so no image/SVG cover renders on recipe cards. |
| `src/ediens-web/src/features/recipes/RecipeCard.tsx` | 98–116 | `const imageUrl = (recipe as { imageUrl?: string | null }).imageUrl ?? null;` and `<FoodMediaCard ... imageUrl={imageUrl} aspectRatio={...} />`. | **Remove `FoodMediaCard` and `imageUrl` completely.** Render a media-free Dark Botanical `#141916` card (see §1.2). |
| `src/ediens-web/src/features/recipes/RecipeHero.tsx` | 13–165, 202–219 | `HeroBotanicalTheme`, `HERO_THEMES`, `hashTitle()`, `HeroBotanicalBackdrop` SVG, and full-bleed `h-60 sm:h-72` hero image/SVG container + vignette. | **Remove entire hero image/SVG canvas.** Replace `RecipeHero` with a compact top navigation & action bar (Back button on left; Plan toggle, Edit, Delete on right; optional urgent expiring pill below). |
| `src/ediens-web/src/pages/RecipeDetailPage.tsx` | 429, 436, 448 | `const heroImageUrl = ...`, `imageUrl={heroImageUrl}`, and `-mt-10` negative top margin on the 4 `MiniMacroRingTile` cards (which overlapped the removed hero image). | **Remove `heroImageUrl` prop** and **remove `-mt-10`** from the KBZhV ring tiles grid so they sit cleanly in normal document flow below the recipe header. |

### 1.2 Recipe Card Layout Spec (Media-Free, Missing-First Top-3 Ingredients + KBZhV)

Target component: `src/ediens-web/src/features/recipes/RecipeCard.tsx`
- **Container:** `rounded-[24px] border border-white/[0.06] bg-[#141916] p-4 flex flex-col justify-between gap-3 hover:border-white/[0.12] transition-colors` (keep urgent expiring ring `border-[#C8F560]/35 ring-1 ring-[#C8F560]/15` when `showUrgentHighlight`).
- **Header Row:**
  - Left: Availability status dot (`#C8F560` ready / `#9FE870` partial / `#E85D5D` missing) + **Title** (`line-clamp-2 text-sm sm:text-[15px] font-semibold text-[#F3F6F4]`) + **Prep time** (`{prepTimeMinutes} хв` if `> 0`).
  - Right: Single floating/inline **Plan action button** (`CalendarCheck` if `isPlanned` / `CalendarPlus` otherwise, `aria-label={isPlanned ? 'У плані' : 'Додати в план'}`).
- **Ingredients Preview (Missing-First Top 3 + Overflow):**
  - Sort `scaleRecipeIngredients(safeIngredients, 1)` **missing-first**:
    1. Required & missing (`!ing.isOptional && !ing.hasEnough`)
    2. Required & available (`!ing.isOptional && ing.hasEnough`)
    3. Optional (`ing.isOptional`)
  - Slice `top3 = sorted.slice(0, 3)` and compute `overflowCount = Math.max(0, sorted.length - 3)`.
  - Render compact pill/chip list:
    - Missing item: `border-[#E85D5D]/30 bg-[#E85D5D]/10 text-[#F3A2A2]` with red dot.
    - Available item: `border-white/[0.07] bg-[#181E1B] text-[#C2CCC6]` with `#52D6A8` dot.
    - Optional item: `border-white/[0.06] bg-[#151A17] text-[#7E8B84]` (subtle muted).
    - If `overflowCount > 0`: render trailing pill `+{overflowCount} більше` (`text-[11px] font-medium text-[#7E8B84]`).
- **Footer KBZhV Strip:**
  - Compact 4-value row (`tabular-nums text-[11px]`): `{calories} ккал` · `Б {protein}г` · `Ж {fat}г` · `В {carbs}г` (or `MacroDotSummary`).

### 1.3 Recipe Detail Layout Spec (KBZhV Cards + AND / OR / Optional Blocks)

Target component: `src/ediens-web/src/pages/RecipeDetailPage.tsx` & `RecipeIngredientsSection.tsx`
1. **Compact Header (replaces `RecipeHero`):**
   - Top bar: `ArrowLeft` ("Назад до рецептів") on left; Plan toggle (`Додати в план` / `У плані`), `Edit` (`Pencil`), `Delete` (`Trash2`) on right.
   - Title `<h1>` + metadata pills row:
     - Prep time (`{prepTimeMinutes} хв`)
     - Availability status (`Всі інгредієнти є` or `Бракує: N`)
     - **Separate "In plan" count pill** (see §2.4): `У плані: {plannedServings} порц.` when `plannedServings > 0`
     - Expiring ingredients pill (`Продукти скоро псуються ({count})`) when applicable.
2. **4 KBZhV Cards (`MiniMacroRingTile`):**
   - `grid grid-cols-4 gap-2.5 sm:gap-3` (no `-mt-10` overlap), showing scaled `Ккал`, `Білки`, `Вуглеводи`, `Жири` for the current `servings` stepper value.
3. **AND / OR / Optional Ingredient Blocks (`RecipeIngredientsSection.tsx`):**
   - **Mandatory (`AND`) block:** All required ingredients; sorted missing-first so shortfalls are immediately visible at the top. Each row shows product name, stock dot (`#52D6A8` / `#E85D5D`), `Є: {available} {unit}` vs `Потрібно: {required} {unit}`.
   - **Alternative (`OR` / choice group) blocks:** Rendered inside a grouped container (`rounded-[20px] border border-white/[0.08] bg-[#141916] p-3.5`) with header `"Оберіть 1 із ({groupLabel})"` and status badge (`Готово` in `#52D6A8` if ≥1 option has enough stock, else `Бракує` in `#E85D5D`). Each option row displays its own availability dot and quantities.
   - **Optional (`Optional`) block:** Collapsible or clearly separated subsection `"Додатково (опційно)"` with `Опційно` badge; never increments `missingCount` or blocks `Зʼїсти` / `Приготувати заготовку`.

---

## 2. Exact Button & Control Audit

| Location / File | Current Control & Label | Required Change |
| :--- | :--- | :--- |
| `RecipeDetailPage.tsx` (lines 81, 406–427, 582–598) | Primary sticky CTA: `'Приготувати страву'` (when `isAllAvailable`) OR `'Додати бракуюче в список'` (when `!isAllAvailable`). | **Remove `'Додати бракуюче в список'`** from the primary CTA / recipe menu. Replace with two clear actions: **Primary `'Зʼїсти'`** (opens `EatModal`, or `IngredientSelectionModal` → `EatModal` if OR/Optional blocks exist) and **Secondary `'Приготувати'`** (Make/Prepare — creates a `PreparedDish` without eating). |
| `RecipeHero.tsx` (lines 233–253) & `RecipeCard.tsx` (lines 80–111) | Plan toggle button (`Додати в план` / `У плані`). | **Keep `'Додати в план'` / `'У плані'`** in the recipe action menu / header and card top-right action. Ensure no "Add missing to list" exists in any recipe menu. |
| `RecipeIngredientsSection.tsx` (lines 119–143) | Per-row `'Додати бракуюче'` quick-add pill button. | Remove recipe-level "Add missing to list" menu action; keep `MissingIngredientsModal` only as a 422 race-condition fallback if backend rejects consumption/preparation due to concurrent stock depletion. |
| `PlannedMealsStrip.tsx` (line 156) | Button `'Приготувати'` (`onCookClick(item)`). | **Rename to `'Зʼїсти'`** (opens `EatModal` with `target.kind === 'planned-recipe'`). |
| `CookPlannedModal.tsx` (lines 74, 93) | Modal title `'Приготувати заплановану страву'` and CTA `'Приготувати (${servings} порц.)'`. | **Supersede/replace `CookPlannedModal` with unified `EatModal`** using `'Зʼїсти'` copy (`'Зʼїсти страву'`, `'Зʼїсти (${servings} порц.)'`). |
| `RecipeDetailPage.tsx` (line 241) & `useHomeDashboard.ts` (line 230) | Toast title `'Страву приготовано!'`. | **Rename to `'Страву спожито!'`** for Eat flows; reserve `'Страву приготовано!'` (or `'Заготовку створено!'`) exclusively for the new **Make / Prepare** (`PreparedDish`) action. |
| `RecipeDetailPage.tsx` (lines 40–45, 75, 546–556) | `MEAL_TYPE_OPTIONS` (`Сніданок`, `Обід`, `Вечеря`, `Перекус`), `mealType` state, and `FilterChip` selector bar on the detail page. | **Remove meal-type selector completely from `RecipeDetailPage.tsx`** (and ensure no Product detail page/modal renders one). `MealType` selection happens **only inside `EatModal`** (plus `MealLogForm.tsx` for standalone manual macro entry). |
| `RecipeDetailPage.tsx` (lines 110–112, 139–160, 507–512) | `isRecipePlanned` pill shows only `'У плані'` without count; `loadRecipe` overwrites local `servings` with `match.servings`, and `handleChangeServings` mutates `updatePlannedRecipe`. | **Show `"У плані: {plannedServings} порц."` separately** as a dedicated badge/pill on Recipe Detail. Decouple the local `servings` stepper (used for Eat / Make) from mutating the planned item count directly. |
| New action on `RecipeDetailPage.tsx` | *(Not yet implemented)* | **Add `"Приготувати заготовку"` (Make / Prepare)** button next to `"Зʼїсти"` in the detail action bar. Calls the Prepare endpoint (via `IngredientSelectionModal` if recipe has OR/Optional blocks) to deduct ingredients and create a `PreparedDish` without creating a `MealLog`. |

---

## 3. Shared TypeScript Interfaces for Wave 4 Integration

Wave 4 agents can place these interfaces in `src/ediens-web/src/types/eat.ts` (or export from the respective modal files) and integrate in parallel without collisions.

### 3.1 `EatModalProps`

```typescript
import { HouseholdMember, MealType, MeasurementUnit } from './api';
import { PlannedRecipeItem, RecipeWithMeta } from '../api/recipesAndPlanning';

export interface PreparedDishTarget {
  kind: 'prepared-dish';
  preparedDishId: string;
  title: string;
  availableServings: number;
  caloriesPerServing: number;
  proteinPerServing: number;
  fatPerServing: number;
  carbsPerServing: number;
}

export interface RecipeEatTarget {
  kind: 'recipe';
  recipe: RecipeWithMeta;
  /** Present when consuming from an existing planned recipe entry */
  plannedItem?: PlannedRecipeItem | null;
  /** Pre-selected servings from RecipeDetailPage stepper (defaults to 1) */
  initialServings?: number;
  /** Selected ingredient productIds from IngredientSelectionModal (for OR / Optional blocks) */
  selectedIngredients?: IngredientSelectionResult;
}

export interface DirectProductTarget {
  kind: 'direct-product';
  productId?: string | null;
  inventoryItemId?: string | null;
  productName: string;
  availableQuantity?: number;
  unit: MeasurementUnit | string;
  caloriesPer100g: number;
  proteinPer100g: number;
  fatPer100g: number;
  carbsPer100g: number;
}

export type EatTarget = PreparedDishTarget | RecipeEatTarget | DirectProductTarget;

export interface EatMemberPortion {
  userId: string;
  /** Number of servings (for PreparedDish/Recipe) or quantity in target unit (for DirectProduct) */
  amount: number;
}

export interface EatConfirmPayload {
  target: EatTarget;
  mealType: MealType;
  /** Real household members selected to eat; must contain at least 1 member */
  memberPortions: EatMemberPortion[];
  /** Sum of memberPortions[].amount */
  totalAmount: number;
}

export interface EatModalProps {
  isOpen: boolean;
  onClose: () => void;
  target: EatTarget | null;
  /** Real household members fetched from GET /households/:id/members (never a synthetic count) */
  householdMembers: HouseholdMember[];
  /** Active authenticated user ID for default selection */
  currentUserId?: string;
  /** Optional override; defaults to time-of-day heuristic inside EatModal */
  defaultMealType?: MealType;
  isSubmitting?: boolean;
  onConfirm: (payload: EatConfirmPayload) => Promise<void>;
}
```

### 3.2 `IngredientSelectionModalProps`

```typescript
import { MeasurementUnit } from './api';

export type IngredientBlockKind = 'AND' | 'OR' | 'OPTIONAL';

export interface SelectableIngredientOption {
  ingredientId?: string;
  productId: string;
  productName: string;
  requiredQuantity: number;
  availableQuantity: number;
  unit: MeasurementUnit | string;
  hasEnough: boolean;
  isOptional?: boolean;
}

export interface IngredientBlock {
  blockId: string;
  kind: IngredientBlockKind;
  /** Human-readable group title for OR blocks, e.g. "Оберіть основу" */
  label?: string;
  options: SelectableIngredientOption[];
}

export interface IngredientSelectionResult {
  /** Map of OR blockId -> chosen productId */
  selectedOrOptions: Record<string, string>;
  /** Set/array of OPTIONAL productIds the user chose to include */
  includedOptionalProductIds: string[];
}

export interface IngredientSelectionModalProps {
  isOpen: boolean;
  onClose: () => void;
  recipeId: string;
  recipeTitle: string;
  servings: number;
  /** Determines primary CTA copy: "Зʼїсти" flow vs "Приготувати заготовку" flow */
  mode: 'eat' | 'prepare';
  blocks: IngredientBlock[];
  initialSelection?: Partial<IngredientSelectionResult>;
  isSubmitting?: boolean;
  onConfirm: (selection: IngredientSelectionResult) => Promise<void> | void;
}
```
