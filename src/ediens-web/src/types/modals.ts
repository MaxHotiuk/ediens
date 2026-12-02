import { HouseholdMember, MealType, MeasurementUnit, PlannedRecipeItem } from './api';
import type { RecipeWithMeta } from '../api/recipesAndPlanning';

// ============================================================================
// IngredientSelectionModal Contracts (AND / OR / OPTIONAL blocks)
// ============================================================================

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
  /** Determines primary CTA copy: "Додати в план" vs "Приготувати заготовку" vs "Зʼїсти" */
  mode: 'plan' | 'prepare' | 'eat';
  blocks: IngredientBlock[];
  initialSelection?: Partial<IngredientSelectionResult>;
  isSubmitting?: boolean;
  onConfirm: (selection: IngredientSelectionResult) => Promise<void> | void;
}

// ============================================================================
// EatModal Contracts (PreparedDish | Recipe | DirectProduct)
// ============================================================================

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
