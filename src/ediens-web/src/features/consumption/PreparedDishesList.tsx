import { Apple, ChefHat, Trash2, UtensilsCrossed } from 'lucide-react';
import { PreparedDishDto } from '../../types/api';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { MacroDotSummary } from '../../components/viz/MacroDotSummary';
import {
  IconTooltipButton,
  OptionalIngredientPills,
  SectionCollapseToggle,
} from '../home/HomeSectionWidgets';

export interface PreparedDishesListProps {
  dishes: PreparedDishDto[];
  discardingDishId?: string | null;
  isCollapsed?: boolean;
  onToggleCollapse?: () => void;
  onOpenDish?: (dish: PreparedDishDto) => void;
  onEatDish: (dish: PreparedDishDto) => void;
  onDiscardDish: (dish: PreparedDishDto) => void;
  onOpenDirectProductPicker: () => void;
}

function getDaysUntil(isoDate: string): number {
  const target = new Date(isoDate);
  if (Number.isNaN(target.getTime())) return 999;
  const now = new Date();
  const diffMs = target.getTime() - now.getTime();
  return Math.ceil(diffMs / (1000 * 60 * 60 * 24));
}

function renderExpiryBadge(expiresAt: string) {
  const days = getDaysUntil(expiresAt);
  if (days < 0) {
    return (
      <Badge variant="fefo-expired" dot className="text-[11px]">
        Прострочено
      </Badge>
    );
  }
  if (days === 0) {
    return (
      <Badge variant="fefo-critical" dot className="text-[11px]">
        Спливає сьогодні
      </Badge>
    );
  }
  if (days <= 2) {
    return (
      <Badge variant="fefo-warning" dot className="text-[11px]">
        {days === 1 ? '1 дн.' : `${days} дн.`}
      </Badge>
    );
  }
  return (
    <Badge variant="fefo-fresh" dot className="text-[11px]">
      {days} дн.
    </Badge>
  );
}

/**
 * Displays active prepared dishes ("Готові страви") with per-serving macros,
 * remaining servings, expiry badge, Eat ("Зʼїсти") CTA, discard action,
 * and a quick "Зʼїсти продукт" button.
 */
export function PreparedDishesList({
  dishes,
  discardingDishId,
  isCollapsed = false,
  onToggleCollapse,
  onOpenDish,
  onEatDish,
  onDiscardDish,
  onOpenDirectProductPicker,
}: PreparedDishesListProps) {
  const activeDishes = dishes
    .filter((d) => d.remainingServings > 0)
    .sort((a, b) => new Date(a.expiresAt).getTime() - new Date(b.expiresAt).getTime());

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#7E8B84]">
            ПРИГОТОВАНО ЗАЗДАЛЕГІДЬ
          </p>
          <div className="mt-1 flex items-center gap-2">
            {onToggleCollapse && (
              <SectionCollapseToggle
                isCollapsed={isCollapsed}
                onToggle={onToggleCollapse}
                label="Готові страви"
              />
            )}
            <h2 className="text-lg font-semibold tracking-tight text-[#F3F6F4]">
              Готові страви
            </h2>
            <Badge variant="secondary" className="font-mono text-[11px] tabular-nums">
              {activeDishes.length}
            </Badge>
          </div>
        </div>

        <Button
          variant="secondary"
          size="sm"
          icon={<Apple className="h-3.5 w-3.5 text-[#52D6A8]" />}
          onClick={onOpenDirectProductPicker}
          className="text-xs"
        >
          Зʼїсти продукт
        </Button>
      </div>

      {!isCollapsed &&
        (activeDishes.length === 0 ? (
          <div className="rounded-[24px] border border-dashed border-white/[0.08] bg-[#141916]/60 p-5 flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="flex items-center gap-3 text-center sm:text-left">
              <div className="h-10 w-10 rounded-2xl bg-[#181E1B] border border-white/[0.06] flex items-center justify-center text-[#7E8B84] shrink-0 mx-auto sm:mx-0">
                <ChefHat className="h-5 w-5" />
              </div>
              <div>
                <div className="text-sm font-medium text-[#D7DFDA]">
                  Немає готових страв
                </div>
                <p className="text-xs text-[#7E8B84]">
                  Натисніть «Приготувати заготовку» на сторінці рецепта, щоб зберігати порції тут.
                </p>
              </div>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {activeDishes.map((dish) => {
              const isDiscarding = discardingDishId === dish.id;
              return (
                <div
                  key={dish.id}
                  role={onOpenDish ? 'button' : undefined}
                  tabIndex={onOpenDish ? 0 : undefined}
                  onClick={() => onOpenDish?.(dish)}
                  onKeyDown={(e) => {
                    if (onOpenDish && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault();
                      onOpenDish(dish);
                    }
                  }}
                  className={`rounded-[24px] border border-white/[0.06] bg-[#141916] p-4 space-y-3 hover:border-white/[0.12] transition-colors ${
                    onOpenDish ? 'cursor-pointer' : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1.5">
                      <h3 className="text-sm font-semibold text-[#F3F6F4] truncate">
                        {dish.name}
                      </h3>
                      <MacroDotSummary
                        calories={dish.caloriesPerServing}
                        protein={dish.proteinPerServing}
                        carbs={dish.carbsPerServing}
                        fat={dish.fatPerServing}
                        size="sm"
                      />
                      <OptionalIngredientPills
                        optionalOrChosenIngredients={dish.optionalOrChosenIngredients}
                        chosenIngredients={dish.chosenIngredients}
                      />
                    </div>

                    <button
                      type="button"
                      disabled={isDiscarding}
                      onClick={(e) => {
                        e.stopPropagation();
                        onDiscardDish(dish);
                      }}
                      aria-label={`Списати ${dish.name}`}
                      title="Видалити готову страву"
                      className="h-8 w-8 rounded-full flex items-center justify-center text-[#7E8B84] hover:text-[#F3A2A2] hover:bg-[#E85D5D]/10 disabled:opacity-40 transition-colors shrink-0"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2.5 pt-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="default" className="font-mono text-[11px] tabular-nums">
                        {dish.remainingServings} / {dish.totalServings} порц.
                      </Badge>
                      {renderExpiryBadge(dish.expiresAt)}
                    </div>

                    <IconTooltipButton
                      tooltip="Зʼїсти"
                      variant="primary"
                      disabled={isDiscarding}
                      icon={<UtensilsCrossed className="h-4 w-4" />}
                      onClick={(e) => {
                        e.stopPropagation();
                        onEatDish(dish);
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        ))}
    </section>
  );
}
