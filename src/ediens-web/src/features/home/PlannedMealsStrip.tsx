import { PlannedRecipeItem, RecipeWithMeta } from '../../api/recipesAndPlanning';
import { getRecipeMacros, scaleRecipeIngredients } from '../../lib/recipeScaling';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { CompactItemRow } from '../../components/viz/CompactItemRow';
import { MacroDotSummary } from '../../components/viz/MacroDotSummary';
import { CalendarClock, ChefHat, Minus, Plus, Trash2, UtensilsCrossed } from 'lucide-react';
import {
  IconTooltipButton,
  OptionalIngredientPills,
  SectionCollapseToggle,
} from './HomeSectionWidgets';

export interface PlannedMealsStripProps {
  plannedRecipes: PlannedRecipeItem[];
  updatingPlannedId: string | null;
  consumingPlannedId: string | null;
  preparingPlannedId: string | null;
  isCollapsed?: boolean;
  onToggleCollapse?: () => void;
  onOpenRecipe?: (recipeId: string, recipe?: RecipeWithMeta | null, isPlanned?: boolean) => void;
  onUpdateServings: (item: PlannedRecipeItem, delta: number) => void;
  onCookClick: (item: PlannedRecipeItem) => void;
  onPrepareClick: (item: PlannedRecipeItem) => void;
  onRequestRemove: (item: PlannedRecipeItem) => void;
  onRequestClearAll: () => void;
}

/**
 * Planned meals section in Dark Botanical Obsidian rhythm:
 * #141916 cards with CompactItemRow, MacroDotSummary, tactile -/+ stepper, and single primary cook CTA.
 */
export function PlannedMealsStrip({
  plannedRecipes,
  updatingPlannedId,
  consumingPlannedId,
  preparingPlannedId,
  isCollapsed = false,
  onToggleCollapse,
  onOpenRecipe,
  onUpdateServings,
  onCookClick,
  onPrepareClick,
  onRequestRemove,
  onRequestClearAll,
}: PlannedMealsStripProps) {
  return (
    <section className="space-y-2.5 sm:space-y-3.5">
      <div className="flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0">
          {onToggleCollapse && (
            <SectionCollapseToggle
              isCollapsed={isCollapsed}
              onToggle={onToggleCollapse}
              label="Заплановані страви"
            />
          )}
          <h2 className="text-lg font-semibold tracking-tight text-[#F3F6F4] truncate">
            Заплановані страви
          </h2>
          <Badge variant="secondary" className="font-mono text-[11px] tabular-nums shrink-0">
            {plannedRecipes.length}
          </Badge>
        </div>

        {!isCollapsed && plannedRecipes.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            icon={<Trash2 className="h-3.5 w-3.5 text-[#E85D5D]" />}
            onClick={onRequestClearAll}
            className="text-xs text-[#8D9B93] hover:text-[#F3A2A2] shrink-0 h-8 px-2.5"
          >
            Очистити
          </Button>
        )}
      </div>

      {!isCollapsed &&
        (plannedRecipes.length === 0 ? (
          <div className="rounded-[24px] border border-dashed border-white/[0.08] bg-[#141916]/60 p-6 text-center space-y-2">
            <div className="mx-auto h-10 w-10 rounded-2xl bg-[#181E1B] border border-white/[0.06] flex items-center justify-center text-[#7E8B84]">
              <CalendarClock className="h-5 w-5" />
            </div>
            <div className="text-sm font-medium text-[#D7DFDA]">План меню наразі порожній</div>
            <p className="text-xs text-[#7E8B84] max-w-md mx-auto leading-relaxed">
              Додайте рецепт у план нижче, щоб бачити макроси на день і синхронізувати список покупок.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {plannedRecipes.map((item) => {
              const title = item.recipeTitle || 'Запланована страва';
              const scaledIngredients = scaleRecipeIngredients(
                (item.ingredients || []).map((ing) => ({
                  ...ing,
                  quantity: ing.quantity ?? 0,
                })),
                1
              );
              const missingCount = scaledIngredients.filter((ing) => !ing.hasEnough).length;
              const macros = getRecipeMacros(item);
              const isBusy =
                updatingPlannedId === item.id ||
                consumingPlannedId === item.id ||
                preparingPlannedId === item.id;

              return (
                <div
                  key={item.id}
                  className="rounded-[24px] border border-white/[0.06] bg-[#141916] p-4 space-y-3 hover:border-white/[0.10] transition-colors"
                >
                  <CompactItemRow
                    title={title}
                    subtitle={
                      macros.calories > 0 ? (
                        <MacroDotSummary
                          calories={macros.calories}
                          protein={macros.protein}
                          carbs={macros.carbs}
                          fat={macros.fat}
                        />
                      ) : (
                        'Натисніть, щоб переглянути інгредієнти'
                      )
                    }
                    icon={<UtensilsCrossed className="h-4 w-4 text-[#52D6A8]" />}
                    iconContainerClassName="bg-[#52D6A8]/10 border-[#52D6A8]/20"
                    onClick={() => onOpenRecipe?.(item.recipeId, null, true)}
                    overflowIcon={<Trash2 className="h-4 w-4" />}
                    overflowLabel={`Видалити ${title} з плану`}
                    onOverflow={() => {
                      if (!isBusy) onRequestRemove(item);
                    }}
                    className="bg-[#151A17]"
                  />

                  <OptionalIngredientPills
                    optionalOrChosenIngredients={item.optionalOrChosenIngredients}
                    chosenIngredients={item.chosenIngredients}
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2.5 pt-0.5">
                    <div className="flex items-center gap-2">
                      {/* Tactile - / + Servings Stepper */}
                      <div className="inline-flex items-center gap-1 rounded-full bg-[#151A17] border border-white/[0.07] p-1">
                        <button
                          type="button"
                          onClick={() => onUpdateServings(item, -1)}
                          disabled={isBusy || item.servings <= 1}
                          aria-label="Зменшити порції"
                          className="h-7 w-7 rounded-full flex items-center justify-center text-[#A8B5AE] hover:text-[#F3F6F4] hover:bg-[#1F2723] disabled:opacity-30 transition-colors"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <span className="font-mono font-semibold text-xs text-[#F3F6F4] min-w-[3.75rem] text-center tabular-nums">
                          {item.servings} порц.
                        </span>
                        <button
                          type="button"
                          onClick={() => onUpdateServings(item, 1)}
                          disabled={isBusy || item.servings >= 20}
                          aria-label="Збільшити порції"
                          className="h-7 w-7 rounded-full flex items-center justify-center text-[#A8B5AE] hover:text-[#F3F6F4] hover:bg-[#1F2723] disabled:opacity-30 transition-colors"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      {missingCount > 0 && (
                        <Badge variant="fefo-warning" dot className="text-[11px]">
                          Бракує: {missingCount}
                        </Badge>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <IconTooltipButton
                        tooltip="Приготувати"
                        variant="secondary"
                        loading={preparingPlannedId === item.id}
                        disabled={isBusy}
                        icon={<ChefHat className="h-4 w-4" />}
                        onClick={() => onPrepareClick(item)}
                      />
                      <IconTooltipButton
                        tooltip="Зʼїсти"
                        variant="primary"
                        loading={consumingPlannedId === item.id}
                        disabled={isBusy}
                        icon={<UtensilsCrossed className="h-4 w-4" />}
                        onClick={() => onCookClick(item)}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ))}
    </section>
  );
}
