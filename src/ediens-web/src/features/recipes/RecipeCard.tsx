import { useState } from 'react';
import { CalendarCheck, CalendarPlus, Loader2 } from 'lucide-react';
import { Recipe } from '../../types/api';
import {
  getRecipeMacros,
  scaleRecipeIngredients,
  ScalableIngredient,
} from '../../lib/recipeScaling';
import { FoodMediaCard } from '../../components/viz';

export interface RecipeCardProps {
  recipe: Recipe & {
    expiringIngredientsCount?: number;
    householdId?: string | null;
  };
  variant?: 'default' | 'compact';
  onAddToPlan?: (recipe: Recipe, servings: number) => Promise<void> | void;
  onClick?: (recipe: Recipe) => void;
  isUrgent?: boolean;
  isPlanned?: boolean;
}

type AvailabilityStatus = 'ready' | 'partial' | 'missing' | null;

function resolveAvailability(
  recipe: RecipeCardProps['recipe'],
  ingredients: ScalableIngredient[]
): { status: AvailabilityStatus; label?: string } {
  if (ingredients.length === 0) {
    if (recipe.canCookImmediately === true) {
      return { status: 'ready', label: 'Всі інгредієнти є' };
    }
    return { status: null };
  }

  const scaled = scaleRecipeIngredients(ingredients, 1);
  const missingCount = scaled.filter((ing) => !ing.hasEnough).length;

  if (missingCount === 0) {
    return { status: 'ready', label: 'Всі інгредієнти є' };
  }

  const hasSomeStock = scaled.some(
    (ing) => !ing.isOptional && (ing.hasEnough || ing.availableQuantity > 0)
  );

  return {
    status: hasSomeStock ? 'partial' : 'missing',
    label: `Бракує: ${missingCount}`,
  };
}

export function RecipeCard({
  recipe,
  variant = 'default',
  onAddToPlan,
  onClick,
  isUrgent = false,
  isPlanned = false,
}: RecipeCardProps) {
  const [isAddingToPlan, setIsAddingToPlan] = useState(false);

  const macros = getRecipeMacros(recipe);
  const safeIngredients: ScalableIngredient[] = Array.isArray(recipe.ingredients)
    ? recipe.ingredients
    : [];
  const { status: availabilityStatus, label: availabilityLabel } = resolveAvailability(
    recipe,
    safeIngredients
  );

  const showUrgentHighlight =
    (isUrgent || (recipe.expiringIngredientsCount ?? 0) > 0) && !isPlanned;

  const metadata =
    recipe.prepTimeMinutes > 0
      ? `${macros.calories} ккал • ${recipe.prepTimeMinutes} хв`
      : `${macros.calories} ккал`;

  const handlePlanAction = async () => {
    if (!onAddToPlan || isAddingToPlan) return;
    setIsAddingToPlan(true);
    try {
      await onAddToPlan(recipe, 1);
    } finally {
      setIsAddingToPlan(false);
    }
  };

  const actionIcon = isAddingToPlan ? (
    <Loader2 className="h-4 w-4 animate-spin" />
  ) : isPlanned ? (
    <CalendarCheck className="h-4 w-4" />
  ) : (
    <CalendarPlus className="h-4 w-4" />
  );

  const imageUrl = (recipe as { imageUrl?: string | null }).imageUrl ?? null;

  return (
    <FoodMediaCard
      title={recipe.title}
      metadata={metadata}
      imageUrl={imageUrl}
      aspectRatio={variant === 'compact' ? '4/3' : '4/3'}
      availabilityStatus={availabilityStatus}
      availabilityLabel={availabilityLabel}
      actionIcon={actionIcon}
      actionLabel={isPlanned ? 'У плані' : 'Додати в план'}
      actionActive={isPlanned}
      onAction={onAddToPlan ? handlePlanAction : undefined}
      onClick={onClick ? () => onClick(recipe) : undefined}
      className={
        showUrgentHighlight ? 'border-[#C8F560]/35 ring-1 ring-[#C8F560]/15' : undefined
      }
    />
  );
}
