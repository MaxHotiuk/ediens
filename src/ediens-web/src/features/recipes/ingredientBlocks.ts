import {
  ChosenIngredientSelection,
  IngredientAvailabilityStatus,
  RecipeIngredient,
} from '../../types/api';
import {
  IngredientBlock,
  IngredientSelectionResult,
  SelectableIngredientOption,
} from '../../types/modals';
import { ScaledIngredient, scaleRecipeIngredients } from '../../lib/recipeScaling';

export interface ScaledRecipeIngredient extends ScaledIngredient {
  id?: string;
  isUnmeasured: boolean;
  availabilityStatus?: IngredientAvailabilityStatus;
  optionGroupKey?: string | null;
  groupLabel?: string | null;
  sortOrder?: number;
}

export interface GroupedRecipeIngredients {
  requiredAnd: ScaledRecipeIngredient[];
  orGroups: Array<{
    groupKey: string;
    label: string;
    isOptional: boolean;
    hasEnough: boolean;
    options: ScaledRecipeIngredient[];
  }>;
  optionalStandalone: ScaledRecipeIngredient[];
  missingRequiredCount: number;
}

function normalizeGroupKey(key?: string | null): string | null {
  const trimmed = key?.trim();
  return trimmed ? trimmed : null;
}

function isIngredientAvailable(ing: ScaledRecipeIngredient): boolean {
  if (ing.availableQuantity > 0 || ing.requiredQuantity > 0) {
    return ing.availableQuantity >= ing.requiredQuantity;
  }
  return Boolean(ing.isAvailable);
}

function computeCoverageRatio(ing: ScaledRecipeIngredient): number {
  if (ing.requiredQuantity <= 0) return ing.isAvailable ? 1 : 0;
  return ing.availableQuantity / ing.requiredQuantity;
}

function sortOrOptions(options: ScaledRecipeIngredient[]): ScaledRecipeIngredient[] {
  return [...options].sort((a, b) => {
    const aAvail = isIngredientAvailable(a) ? 1 : 0;
    const bAvail = isIngredientAvailable(b) ? 1 : 0;
    if (aAvail !== bAvail) return bAvail - aAvail;

    const ratioDiff = computeCoverageRatio(b) - computeCoverageRatio(a);
    if (Math.abs(ratioDiff) > 0.0001) return ratioDiff;

    const orderDiff = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
    if (orderDiff !== 0) return orderDiff;

    return a.productName.localeCompare(b.productName, 'uk');
  });
}

export function scaleIngredientsWithMeta(
  ingredients: RecipeIngredient[],
  servings: number
): ScaledRecipeIngredient[] {
  const safeServings = Math.max(1, servings);
  const baseScaled = scaleRecipeIngredients(
    ingredients.map((ing) => ({ ...ing, quantity: ing.quantity ?? 0 })),
    safeServings
  );
  return baseScaled.map((scaled, idx) => {
    const raw = ingredients[idx];
    const isUnmeasured = Boolean(raw?.isUnmeasured);
    const availableQuantity = raw?.availableQuantity ?? scaled.availableQuantity ?? 0;
    const hasEnough =
      raw?.availabilityStatus !== undefined
        ? raw.availabilityStatus !== 'Missing'
        : isUnmeasured && raw?.isAvailable !== undefined
        ? Boolean(raw.isAvailable)
        : raw?.isAvailable !== undefined && raw?.availableQuantity === undefined
        ? Boolean(raw.isAvailable)
        : availableQuantity >= scaled.requiredQuantity;

    return {
      ...scaled,
      id: raw?.id,
      isUnmeasured,
      availabilityStatus: raw?.availabilityStatus,
      optionGroupKey: normalizeGroupKey(raw?.optionGroupKey),
      groupLabel: raw?.groupLabel?.trim() || null,
      sortOrder: raw?.sortOrder ?? idx,
      availableQuantity,
      hasEnough,
    };
  });
}

/**
 * Groups recipe ingredients into AND (required), OR (choice groups), and Optional blocks,
 * computing missing counts accurately (OR group is satisfied if >=1 option has enough stock;
 * Optional items never count as missing).
 */
export function groupRecipeIngredients(
  ingredients: RecipeIngredient[],
  servings: number
): GroupedRecipeIngredients {
  const scaled = scaleIngredientsWithMeta(ingredients, servings);

  const requiredAnd: ScaledRecipeIngredient[] = [];
  const optionalStandalone: ScaledRecipeIngredient[] = [];
  const orMap = new Map<string, ScaledRecipeIngredient[]>();

  for (const ing of scaled) {
    const groupKey = normalizeGroupKey(ing.optionGroupKey);
    if (groupKey) {
      const existing = orMap.get(groupKey) ?? [];
      existing.push(ing);
      orMap.set(groupKey, existing);
    } else if (ing.isOptional) {
      optionalStandalone.push(ing);
    } else {
      requiredAnd.push(ing);
    }
  }

  // Sort required AND missing-first
  requiredAnd.sort((a, b) => {
    if (a.hasEnough !== b.hasEnough) return a.hasEnough ? 1 : -1;
    const orderDiff = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
    if (orderDiff !== 0) return orderDiff;
    return a.productName.localeCompare(b.productName, 'uk');
  });

  // Sort optional standalone (in-stock first or missing-first; keep consistent sortOrder then name)
  optionalStandalone.sort((a, b) => {
    if (a.hasEnough !== b.hasEnough) return a.hasEnough ? 1 : -1;
    const orderDiff = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
    if (orderDiff !== 0) return orderDiff;
    return a.productName.localeCompare(b.productName, 'uk');
  });

  const orGroups = Array.from(orMap.entries()).map(([groupKey, rawOptions]) => {
    const options = sortOrOptions(rawOptions);
    const label =
      options.find((o) => o.groupLabel)?.groupLabel || groupKey;
    const isOptional = options.every((o) => Boolean(o.isOptional));
    const hasEnough = options.some((o) => o.hasEnough);
    return {
      groupKey,
      label,
      isOptional,
      hasEnough,
      options,
    };
  });

  // Sort OR groups missing-first, required before optional
  orGroups.sort((a, b) => {
    if (a.isOptional !== b.isOptional) return a.isOptional ? 1 : -1;
    if (a.hasEnough !== b.hasEnough) return a.hasEnough ? 1 : -1;
    return a.label.localeCompare(b.label, 'uk');
  });

  const missingAnd = requiredAnd.filter((i) => !i.hasEnough).length;
  const missingOr = orGroups.filter((g) => !g.isOptional && !g.hasEnough).length;

  return {
    requiredAnd,
    orGroups,
    optionalStandalone,
    missingRequiredCount: missingAnd + missingOr,
  };
}

/**
 * Sorts flat ingredients missing-first for compact RecipeCard preview:
 * Tier 0: Required Missing
 * Tier 1: Required In-Stock
 * Tier 2: Optional Missing
 * Tier 3: Optional In-Stock
 */
export function sortIngredientsMissingFirst(
  ingredients: RecipeIngredient[],
  servings = 1
): ScaledRecipeIngredient[] {
  const scaled = scaleIngredientsWithMeta(ingredients, servings);
  return [...scaled].sort((a, b) => {
    const tierA = (a.isOptional ? 2 : 0) + (a.hasEnough ? 1 : 0);
    const tierB = (b.isOptional ? 2 : 0) + (b.hasEnough ? 1 : 0);
    if (tierA !== tierB) return tierA - tierB;
    const orderDiff = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
    if (orderDiff !== 0) return orderDiff;
    return a.productName.localeCompare(b.productName, 'uk');
  });
}

export function hasConfigurableIngredientBlocks(ingredients: RecipeIngredient[]): boolean {
  return ingredients.some(
    (ing) => Boolean(normalizeGroupKey(ing.optionGroupKey)) || Boolean(ing.isOptional)
  );
}

function toSelectableOption(ing: ScaledRecipeIngredient): SelectableIngredientOption {
  return {
    ingredientId: ing.id,
    productId: ing.productId || ing.productName,
    productName: ing.productName,
    requiredQuantity: ing.requiredQuantity,
    availableQuantity: ing.availableQuantity,
    unit: ing.unit,
    hasEnough: ing.hasEnough,
    isOptional: Boolean(ing.isOptional),
  };
}

export function buildIngredientBlocks(
  ingredients: RecipeIngredient[],
  servings: number
): IngredientBlock[] {
  const grouped = groupRecipeIngredients(ingredients, servings);
  const blocks: IngredientBlock[] = [];

  for (const group of grouped.orGroups) {
    blocks.push({
      blockId: group.groupKey,
      kind: 'OR',
      label: group.label,
      options: group.options.map(toSelectableOption),
    });
  }

  if (grouped.optionalStandalone.length > 0) {
    blocks.push({
      blockId: 'optional-standalone',
      kind: 'OPTIONAL',
      label: 'Додатково (опційно)',
      options: grouped.optionalStandalone.map(toSelectableOption),
    });
  }

  if (grouped.requiredAnd.length > 0) {
    blocks.push({
      blockId: 'required-and',
      kind: 'AND',
      label: 'Обовʼязкові інгредієнти',
      options: grouped.requiredAnd.map(toSelectableOption),
    });
  }

  return blocks;
}

export function buildChosenIngredientsPayload(
  ingredients: RecipeIngredient[],
  selection?: IngredientSelectionResult
): ChosenIngredientSelection[] | undefined {
  if (!selection) return undefined;

  const chosen: ChosenIngredientSelection[] = [];
  const selectedOrValues = new Set(Object.entries(selection.selectedOrOptions).map(([k, v]) => `${k}::${v}`));
  const includedOptional = new Set(selection.includedOptionalProductIds);

  for (const ing of ingredients) {
    const groupKey = normalizeGroupKey(ing.optionGroupKey);
    const ingId = ing.id || ing.productId;
    if (groupKey) {
      if (selectedOrValues.has(`${groupKey}::${ing.productId}`)) {
        chosen.push({
          recipeIngredientId: ingId,
          productId: ing.productId,
          productName: ing.productName,
          quantity: ing.quantity,
          unit: ing.unit,
          isUnmeasured: Boolean(ing.isUnmeasured),
          optionGroupKey: groupKey,
          isOptional: Boolean(ing.isOptional),
          availabilityStatus: ing.availabilityStatus,
        });
      }
    } else if (ing.isOptional) {
      if (includedOptional.has(ing.productId)) {
        chosen.push({
          recipeIngredientId: ingId,
          productId: ing.productId,
          productName: ing.productName,
          quantity: ing.quantity,
          unit: ing.unit,
          isUnmeasured: Boolean(ing.isUnmeasured),
          optionGroupKey: null,
          isOptional: true,
          availabilityStatus: ing.availabilityStatus,
        });
      }
    } else {
      chosen.push({
        recipeIngredientId: ingId,
        productId: ing.productId,
        productName: ing.productName,
        quantity: ing.quantity,
        unit: ing.unit,
        isUnmeasured: Boolean(ing.isUnmeasured),
        optionGroupKey: null,
        isOptional: false,
        availabilityStatus: ing.availabilityStatus,
      });
    }
  }

  return chosen;
}
