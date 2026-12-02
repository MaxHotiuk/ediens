import { ArrowUpRight, Clock, ChefHat } from 'lucide-react';
import { InventoryItem } from '../../types/api';
import { RecipeWithMeta } from '../../api/recipesAndPlanning';
import { CompactItemRow } from '../../components/viz/CompactItemRow';

export interface ExpiringSpotlightCardProps {
  expiringItems: InventoryItem[];
  topExpiringRecipe: RecipeWithMeta | null;
  onOpenInventory?: () => void;
  onOpenRecipe?: (recipeId: string, recipe?: RecipeWithMeta | null, isPlanned?: boolean) => void;
}

const LOCATION_LABELS: Record<string, string> = {
  Fridge: 'Холодильник',
  Freezer: 'Морозилка',
  Pantry: 'Комора',
};

function formatDaysLabel(days: number): string {
  if (days < 0) return 'Прострочено';
  if (days === 0) return 'Спливає сьогодні';
  if (days === 1) return 'Залишився 1 день';
  return `Залишилось ${days} дн.`;
}

/**
 * Calm contextual #141916 insight card surfacing soon-to-expire inventory items
 * (<= 2 days) and the top matching expiring recipe for 1-tap cooking.
 */
export function ExpiringSpotlightCard({
  expiringItems,
  topExpiringRecipe,
  onOpenInventory,
  onOpenRecipe,
}: ExpiringSpotlightCardProps) {
  if (expiringItems.length === 0 && !topExpiringRecipe) {
    return null;
  }

  const visibleItems = expiringItems.slice(0, 2);

  return (
    <section
      aria-label="Скоро спливає"
      className="rounded-[24px] border border-white/[0.06] bg-[#141916] p-5 space-y-3.5"
    >
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#7E8B84]">
            ПОТРЕБУЄ УВАГИ · FEFO
          </p>
          <h2 className="mt-1 text-base font-semibold tracking-tight text-[#F3F6F4]">
            Використати найближчим часом
          </h2>
        </div>

        {onOpenInventory && (
          <button
            type="button"
            onClick={onOpenInventory}
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#C8F560] hover:text-[#52D6A8] transition-colors shrink-0"
          >
            <span>Запаси</span>
            <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      <div className="space-y-2">
        {visibleItems.map((item) => {
          const isCritical = item.daysUntilExpiration <= 0;
          const locationText = LOCATION_LABELS[item.location] || item.location;
          return (
            <CompactItemRow
              key={item.id}
              title={item.productName}
              subtitle={`${formatDaysLabel(item.daysUntilExpiration)} · ${locationText}`}
              icon={
                <Clock
                  className={`h-4 w-4 ${
                    isCritical ? 'text-[#E85D5D]' : 'text-[#EAB34B]'
                  }`}
                />
              }
              iconContainerClassName={
                isCritical
                  ? 'bg-[#E85D5D]/10 border-[#E85D5D]/20'
                  : 'bg-[#EAB34B]/10 border-[#EAB34B]/20'
              }
              trailingValue={`${item.quantity} ${item.unit}`}
              onClick={onOpenInventory}
            />
          );
        })}

        {topExpiringRecipe && (
          <CompactItemRow
            title={topExpiringRecipe.title}
            subtitle={`Рецепт із продуктами, що спливають (${topExpiringRecipe.expiringIngredientsCount ?? 1})`}
            icon={<ChefHat className="h-4 w-4 text-[#C8F560]" />}
            iconContainerClassName="bg-[#C8F560]/10 border-[#C8F560]/25"
            actionIcon={<ArrowUpRight className="h-4 w-4" />}
            actionLabel={`Відкрити рецепт ${topExpiringRecipe.title}`}
            onClick={() => onOpenRecipe?.(topExpiringRecipe.id, topExpiringRecipe)}
            onAction={() => onOpenRecipe?.(topExpiringRecipe.id, topExpiringRecipe)}
          />
        )}
      </div>
    </section>
  );
}
