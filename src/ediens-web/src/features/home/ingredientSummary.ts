import { ChosenIngredientSelection } from '../../types/api';

/**
 * Resolves compact ingredient pill labels from optionalOrChosenIngredients
 * with fallback to chosenIngredients product names.
 */
export function getOptionalOrChosenLabels(
  optionalOrChosenIngredients?: string[] | null,
  chosenIngredients?: ChosenIngredientSelection[] | null
): string[] {
  if (Array.isArray(optionalOrChosenIngredients) && optionalOrChosenIngredients.length > 0) {
    return Array.from(
      new Set(optionalOrChosenIngredients.map((item) => item.trim()).filter(Boolean))
    );
  }
  if (Array.isArray(chosenIngredients) && chosenIngredients.length > 0) {
    return Array.from(
      new Set(chosenIngredients.map((c) => c.productName?.trim()).filter(Boolean) as string[])
    );
  }
  return [];
}
