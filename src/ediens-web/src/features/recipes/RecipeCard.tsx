import { useState } from 'react';
import { CalendarCheck, CalendarPlus, Clock, Loader2 } from 'lucide-react';
import { Recipe } from '../../types/api';
import { getRecipeMacros } from '../../lib/recipeScaling';
import { cn } from '../../lib/utils';
import {
  groupRecipeIngredients,
  sortIngredientsMissingFirst,
} from './ingredientBlocks';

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
  recipe: RecipeCardProps['recipe']
): { status: AvailabilityStatus; label?: string } {
  const ingredients = Array.isArray(recipe.ingredients) ? recipe.ingredients : [];
  if (ingredients.length === 0) {
    if (recipe.canCookImmediately === true) {
      return { status: 'ready', label: 'Всі інгредієнти є' };
    }
    return { status: null };
  }

  const grouped = groupRecipeIngredients(ingredients, 1);
  if (grouped.missingRequiredCount === 0) {
    return { status: 'ready', label: 'Всі інгредієнти є' };
  }

  const hasSomeStock =
    grouped.requiredAnd.some((ing) => ing.hasEnough || ing.availableQuantity > 0) ||
    grouped.orGroups.some(
      (g) => !g.isOptional && (g.hasEnough || g.options.some((o) => o.availableQuantity > 0))
    );

  return {
    status: hasSomeStock ? 'partial' : 'missing',
    label: `Бракує: ${grouped.missingRequiredCount}`,
  };
}

const STATUS_DOT_COLOR: Record<Exclude<AvailabilityStatus, null>, string> = {
  ready: '#C8F560',
  partial: '#9FE870',
  missing: '#E85D5D',
};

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
  const safeIngredients = Array.isArray(recipe.ingredients) ? recipe.ingredients : [];
  const { status: availabilityStatus, label: availabilityLabel } =
    resolveAvailability(recipe);

  const sortedIngredients = sortIngredientsMissingFirst(safeIngredients, 1);
  const top3 = sortedIngredients.slice(0, 3);
  const overflowCount = Math.max(0, sortedIngredients.length - 3);

  const showUrgentHighlight =
    (isUrgent || (recipe.expiringIngredientsCount ?? 0) > 0) && !isPlanned;

  const handlePlanAction = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!onAddToPlan || isAddingToPlan) return;
    setIsAddingToPlan(true);
    try {
      await onAddToPlan(recipe, 1);
    } finally {
      setIsAddingToPlan(false);
    }
  };

  return (
    <div
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onClick={onClick ? () => onClick(recipe) : undefined}
      onKeyDown={
        onClick
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onClick(recipe);
              }
            }
          : undefined
      }
      className={cn(
        'group rounded-[24px] border border-white/[0.06] bg-[#141916] p-4 flex flex-col justify-between gap-3 transition-colors hover:border-white/[0.12]',
        variant === 'compact' ? 'min-h-[152px]' : 'min-h-[168px]',
        onClick &&
          'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8F560]/50',
        showUrgentHighlight && 'border-[#C8F560]/35 ring-1 ring-[#C8F560]/15'
      )}
    >
      {/* Header Row */}
      <div className="flex items-start justify-between gap-2.5">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-start gap-2">
            {availabilityStatus && (
              <span
                title={availabilityLabel}
                aria-label={availabilityLabel}
                className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
                style={{
                  backgroundColor: STATUS_DOT_COLOR[availabilityStatus],
                  boxShadow: `0 0 8px ${STATUS_DOT_COLOR[availabilityStatus]}66`,
                }}
              />
            )}
            <h3 className="line-clamp-2 text-sm sm:text-[15px] font-semibold leading-snug text-[#F3F6F4]">
              {recipe.title}
            </h3>
          </div>

          {recipe.prepTimeMinutes > 0 && (
            <div className="inline-flex items-center gap-1 text-[11px] font-medium text-[#7E8B84] tabular-nums">
              <Clock className="h-3 w-3 text-[#52D6A8]" />
              <span>{recipe.prepTimeMinutes} хв</span>
            </div>
          )}
        </div>

        {onAddToPlan && (
          <button
            type="button"
            onClick={handlePlanAction}
            disabled={isAddingToPlan}
            aria-label={isPlanned ? 'У плані' : 'Додати в план'}
            aria-pressed={isPlanned}
            title={isPlanned ? 'У плані' : 'Додати в план'}
            className={cn(
              'flex h-8 w-8 shrink-0 items-center justify-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8F560]/60 disabled:opacity-50',
              isPlanned
                ? 'border-[#C8F560]/45 bg-[#C8F560]/15 text-[#C8F560] hover:bg-[#C8F560]/25'
                : 'border-white/[0.08] bg-[#181E1B] text-[#A8B5AE] hover:border-white/20 hover:text-[#F3F6F4]'
            )}
          >
            {isAddingToPlan ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : isPlanned ? (
              <CalendarCheck className="h-3.5 w-3.5" />
            ) : (
              <CalendarPlus className="h-3.5 w-3.5" />
            )}
          </button>
        )}
      </div>

      {/* First 3 Ingredients (Sorted Missing-First) */}
      {top3.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {top3.map((ing, idx) => {
            const isOptional = Boolean(ing.isOptional);
            const isMissing = !isOptional && !ing.hasEnough;
            return (
              <span
                key={`${ing.productId || ing.productName}-${idx}`}
                className={cn(
                  'inline-flex max-w-full items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium',
                  isMissing
                    ? 'border-[#E85D5D]/30 bg-[#E85D5D]/10 text-[#F3A2A2]'
                    : isOptional
                    ? 'border-white/[0.06] bg-[#151A17] text-[#7E8B84]'
                    : 'border-white/[0.07] bg-[#181E1B] text-[#C2CCC6]'
                )}
              >
                {!isOptional && (
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{
                      backgroundColor: isMissing ? '#E85D5D' : '#52D6A8',
                    }}
                    aria-hidden="true"
                  />
                )}
                <span className="truncate max-w-[120px]">{ing.productName}</span>
              </span>
            );
          })}

          {overflowCount > 0 && (
            <span className="rounded-full border border-white/[0.06] bg-[#151A17] px-2 py-0.5 text-[11px] font-medium text-[#7E8B84] tabular-nums">
              +{overflowCount} більше
            </span>
          )}
        </div>
      )}

      {/* Footer KBZhV Strip */}
      <div className="border-t border-white/[0.05] pt-2.5 text-[11px] font-medium text-[#8D9B93] tabular-nums">
        <span className="text-[#D7DFDA]">{macros.calories} ккал</span>
        <span> · Б {macros.protein}г</span>
        <span> · Ж {macros.fat}г</span>
        <span> · В {macros.carbs}г</span>
      </div>
    </div>
  );
}
