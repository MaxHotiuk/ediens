export interface ScalableIngredient {
  productId?: string;
  productName: string;
  quantity: number;
  unit: string;
  isAvailable?: boolean;
  availableQuantity?: number;
  isOptional?: boolean;
}

export interface ScaledIngredient extends ScalableIngredient {
  requiredQuantity: number;
  availableQuantity: number;
  shortfall: number;
  hasEnough: boolean;
}

export function scaleRecipeIngredients(
  ingredients: ScalableIngredient[],
  servings: number
): ScaledIngredient[] {
  const safeServings = Math.max(1, servings);
  return ingredients.map((ing) => {
    const requiredQuantity = Math.round(ing.quantity * safeServings * 100) / 100;
    const availableQuantity = ing.availableQuantity ?? 0;
    const shortfall = Math.max(0, Math.round((requiredQuantity - availableQuantity) * 100) / 100);
    const hasEnough = Boolean(ing.isOptional) || availableQuantity >= requiredQuantity;
    return {
      ...ing,
      requiredQuantity,
      availableQuantity,
      shortfall,
      hasEnough,
    };
  });
}

export function getRecipeMacros(recipe: {
  calories?: number;
  totalCalories?: number;
  protein?: number;
  totalProtein?: number;
  fat?: number;
  totalFat?: number;
  carbs?: number;
  totalCarbs?: number;
}) {
  return {
    calories: Math.round(recipe.calories ?? recipe.totalCalories ?? 0),
    protein: Math.round((recipe.protein ?? recipe.totalProtein ?? 0) * 10) / 10,
    fat: Math.round((recipe.fat ?? recipe.totalFat ?? 0) * 10) / 10,
    carbs: Math.round((recipe.carbs ?? recipe.totalCarbs ?? 0) * 10) / 10,
  };
}
