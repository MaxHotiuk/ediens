import { RecipeIngredient } from '../../types/api';
import { CompactItemRow } from '../../components/viz';
import { cn } from '../../lib/utils';
import {
  ScaledRecipeIngredient,
  groupRecipeIngredients,
} from './ingredientBlocks';

export interface RecipeIngredientsSectionProps {
  ingredients: RecipeIngredient[];
  servings: number;
  missingCount?: number;
}

function IngredientRow({
  ing,
  isOptionalBadge = false,
}: {
  ing: ScaledRecipeIngredient;
  isOptionalBadge?: boolean;
}) {
  const isUncertain = ing.availabilityStatus === 'AvailableUncertain';
  const dotColor = isUncertain ? '#F59E0B' : ing.hasEnough ? '#52D6A8' : '#E85D5D';

  return (
    <CompactItemRow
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
          <span className="tabular-nums">
            Є: {ing.availableQuantity} {ing.unit}
          </span>
          {isUncertain && (
            <span className="rounded-full border border-amber-400/30 bg-amber-400/10 px-2 py-0.5 text-[10px] font-medium text-amber-300">
              Є, але початий — може не вистачити
            </span>
          )}
          {isOptionalBadge && (
            <span className="rounded-full border border-white/[0.08] bg-[#181E1B] px-2 py-0.5 text-[10px] font-medium text-[#A8B5AE]">
              Опційно
            </span>
          )}
        </span>
      }
      trailingValue={
        <span className="text-xs font-semibold text-[#F3F6F4] tabular-nums">
          {ing.isUnmeasured
            ? ing.requiredQuantity > 0
              ? `На око (~${ing.requiredQuantity} ${ing.unit})`
              : 'На око'
            : `${ing.requiredQuantity} ${ing.unit}`}
        </span>
      }
    />
  );
}

/**
 * Renders recipe ingredients grouped into AND (required), OR (choice groups),
 * and Optional blocks with live inventory availability.
 */
export function RecipeIngredientsSection({
  ingredients,
  servings,
  missingCount,
}: RecipeIngredientsSectionProps) {
  const grouped = groupRecipeIngredients(ingredients, servings);
  const effectiveMissing = missingCount ?? grouped.missingRequiredCount;
  const hasAny =
    grouped.requiredAnd.length > 0 ||
    grouped.orGroups.length > 0 ||
    grouped.optionalStandalone.length > 0;

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-2">
          <h2 className="text-base font-semibold tracking-tight text-[#F3F6F4]">
            Інгредієнти
          </h2>
          <span className="rounded-full border border-white/[0.06] bg-[#141916] px-2.5 py-0.5 text-[11px] font-medium text-[#7E8B84] tabular-nums">
            {servings}x
          </span>
        </div>

        {effectiveMissing > 0 && (
          <span className="text-xs font-medium text-[#E85D5D] tabular-nums">
            Бракує: {effectiveMissing}
          </span>
        )}
      </div>

      {!hasAny ? (
        <div className="rounded-[24px] border border-white/[0.06] bg-[#141916] p-5 text-center text-xs text-[#7E8B84]">
          Інгредієнти не вказані.
        </div>
      ) : (
        <div className="space-y-4">
          {/* AND (Required) Block */}
          {grouped.requiredAnd.length > 0 && (
            <div className="space-y-2">
              {(grouped.orGroups.length > 0 || grouped.optionalStandalone.length > 0) && (
                <div className="px-1 text-[11px] font-semibold uppercase tracking-wider text-[#7E8B84]">
                  Обовʼязкові
                </div>
              )}
              <div className="space-y-2">
                {grouped.requiredAnd.map((ing, idx) => (
                  <IngredientRow
                    key={`and-${ing.id || ing.productId || ing.productName}-${idx}`}
                    ing={ing}
                  />
                ))}
              </div>
            </div>
          )}

          {/* OR (Choice Group) Blocks */}
          {grouped.orGroups.map((group) => (
            <div
              key={`or-${group.groupKey}`}
              className="rounded-[20px] border border-white/[0.08] bg-[#141916] p-3.5 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#F3F6F4]">
                  Оберіть 1 із ({group.label})
                </span>
                <span
                  className={cn(
                    'rounded-full border px-2 py-0.5 text-[10px] font-semibold',
                    group.hasEnough
                      ? 'border-[#52D6A8]/30 bg-[#52D6A8]/10 text-[#52D6A8]'
                      : group.isOptional
                      ? 'border-white/[0.08] bg-[#181E1B] text-[#A8B5AE]'
                      : 'border-[#E85D5D]/30 bg-[#E85D5D]/10 text-[#F3A2A2]'
                  )}
                >
                  {group.hasEnough ? 'Готово' : group.isOptional ? 'Опційно' : 'Бракує'}
                </span>
              </div>

              <div className="space-y-2">
                {group.options.map((opt, idx) => {
                  const isUncertain = opt.availabilityStatus === 'AvailableUncertain';
                  const dotColor = isUncertain ? '#F59E0B' : opt.hasEnough ? '#52D6A8' : '#E85D5D';
                  return (
                    <div
                      key={`opt-${group.groupKey}-${opt.id || opt.productId || opt.productName}-${idx}`}
                      className="flex items-center justify-between gap-3 rounded-2xl border border-white/[0.06] bg-[#181E1B]/75 px-3 py-2.5"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{
                            backgroundColor: dotColor,
                            boxShadow: `0 0 8px ${dotColor}55`,
                          }}
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <div className="truncate text-xs font-medium text-[#F3F6F4]">
                            {opt.productName}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#7E8B84] tabular-nums">
                            <span>Є: {opt.availableQuantity} {opt.unit}</span>
                            {isUncertain && (
                              <span className="rounded-full border border-amber-400/30 bg-amber-400/10 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                                Є, але початий — може не вистачити
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <span className="shrink-0 text-xs font-semibold text-[#D7DFDA] tabular-nums">
                        {opt.isUnmeasured
                          ? opt.requiredQuantity > 0
                            ? `На око (~${opt.requiredQuantity} ${opt.unit})`
                            : 'На око'
                          : `${opt.requiredQuantity} ${opt.unit}`}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}

          {/* Optional Block */}
          {grouped.optionalStandalone.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center gap-2 px-1">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#7E8B84]">
                  Додатково (опційно)
                </span>
                <span className="rounded-full border border-white/[0.08] bg-[#141916] px-2 py-0.5 text-[10px] font-medium text-[#7E8B84]">
                  Опційно
                </span>
              </div>
              <div className="space-y-2">
                {grouped.optionalStandalone.map((ing, idx) => (
                  <IngredientRow
                    key={`opt-standalone-${ing.id || ing.productId || ing.productName}-${idx}`}
                    ing={ing}
                    isOptionalBadge
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
