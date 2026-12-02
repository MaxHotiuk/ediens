import { useState } from 'react';
import { Check, Plus } from 'lucide-react';
import { ScaledIngredient } from '../../lib/recipeScaling';
import { InsufficientInventoryExtensions } from '../../types/api';
import { CompactItemRow } from '../../components/viz';
import { cn } from '../../lib/utils';

export interface RecipeIngredientsSectionProps {
  ingredients: ScaledIngredient[];
  servings: number;
  missingCount: number;
  onAddMissingItem: (
    items: InsufficientInventoryExtensions['missingIngredients']
  ) => Promise<void> | void;
}

/**
 * Scaled ingredient rows using CompactItemRow with semantic stock dots,
 * optional pill, and single-tap shortfall quick-add pills.
 */
export function RecipeIngredientsSection({
  ingredients,
  servings,
  missingCount,
  onAddMissingItem,
}: RecipeIngredientsSectionProps) {
  const [addedKeys, setAddedKeys] = useState<Record<string, boolean>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const handleQuickAdd = async (ing: ScaledIngredient, key: string) => {
    if (busyKey === key) return;
    setBusyKey(key);
    try {
      await onAddMissingItem([
        {
          productId: ing.productId,
          productName: ing.productName,
          requiredQuantity: ing.requiredQuantity,
          availableQuantity: ing.availableQuantity,
          unit: ing.unit,
          shortfall: ing.shortfall,
        },
      ]);
      setAddedKeys((prev) => ({ ...prev, [key]: true }));
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-2">
          <h2 className="text-base font-semibold tracking-tight text-[#F3F6F4]">
            Інгредієнти
          </h2>
          <span className="rounded-full border border-white/[0.06] bg-[#141916] px-2.5 py-0.5 text-[11px] font-medium text-[#7E8B84] tabular-nums">
            {servings}x
          </span>
        </div>

        {missingCount > 0 && (
          <span className="text-xs font-medium text-[#E85D5D] tabular-nums">
            Бракує: {missingCount}
          </span>
        )}
      </div>

      {ingredients.length === 0 ? (
        <div className="rounded-[24px] border border-white/[0.06] bg-[#141916] p-5 text-center text-xs text-[#7E8B84]">
          Інгредієнти не вказані.
        </div>
      ) : (
        <div className="space-y-2.5">
          {ingredients.map((ing, idx) => {
            const key = `${ing.productId || ing.productName}-${idx}`;
            const isShort = !ing.isOptional && ing.shortfall > 0;
            const dotColor = ing.hasEnough ? '#52D6A8' : '#E85D5D';
            const isAdded = Boolean(addedKeys[key]);

            return (
              <CompactItemRow
                key={key}
                title={ing.productName}
                iconContainerClassName="bg-[#181E1B]"
                icon={
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{
                      backgroundColor: dotColor,
                      boxShadow: `0 0 10px ${dotColor}66`,
                    }}
                    aria-hidden="true"
                  />
                }
                subtitle={
                  <span className="inline-flex flex-wrap items-center gap-1.5">
                    <span
                      className="inline-block h-1.5 w-1.5 rounded-full shrink-0"
                      style={{ backgroundColor: dotColor }}
                      aria-hidden="true"
                    />
                    <span className="tabular-nums">
                      Є: {ing.availableQuantity} {ing.unit}
                    </span>
                    {ing.isOptional && (
                      <span className="rounded-full border border-white/[0.08] bg-[#181E1B] px-2 py-0.5 text-[10px] font-medium text-[#A8B5AE]">
                        Опційно
                      </span>
                    )}
                  </span>
                }
                trailingValue={
                  <div className="flex flex-col items-end gap-1">
                    <span className="text-xs font-semibold text-[#F3F6F4] tabular-nums">
                      {ing.requiredQuantity} {ing.unit}
                    </span>

                    {isShort && (
                      <button
                        type="button"
                        disabled={busyKey === key}
                        onClick={() => handleQuickAdd(ing, key)}
                        className={cn(
                          'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8F560]/50',
                          isAdded
                            ? 'border-[#52D6A8]/30 bg-[#52D6A8]/10 text-[#52D6A8]'
                            : 'border-[#E85D5D]/30 bg-[#E85D5D]/12 text-[#F3A2A2] hover:border-[#E85D5D]/50 hover:bg-[#E85D5D]/20'
                        )}
                      >
                        {isAdded ? (
                          <>
                            <Check className="h-2.5 w-2.5" />
                            <span>У списку</span>
                          </>
                        ) : (
                          <>
                            <Plus className="h-2.5 w-2.5" />
                            <span>Додати бракуюче</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>
                }
              />
            );
          })}
        </div>
      )}
    </section>
  );
}
