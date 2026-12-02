import { MealLog } from '../../types/api';
import { Card, CardHeader, CardTitle, CardContent } from '../../components/ui/Card';
import { Badge } from '../../components/ui/Badge';
import { CompactItemRow } from '../../components/viz/CompactItemRow';
import { MacroDotSummary } from '../../components/viz/MacroDotSummary';
import { Calendar, Clock, Plus, Repeat, Trash2 } from 'lucide-react';
import { FrequentMealSuggestion, getMealTypeMeta } from './macroUtils';
import { cn } from '../../lib/utils';

export interface MealHistoryListProps {
  meals: MealLog[];
  frequentMeals?: FrequentMealSuggestion[];
  onDeleteMeal: (id: string) => void;
  onQuickRepeatMeal?: (suggestion: FrequentMealSuggestion) => void;
  onRepeatLoggedMeal?: (meal: MealLog) => void;
}

function formatMealTitle(meal: MealLog): string {
  if (!meal.items || meal.items.length === 0) {
    return 'Прийом їжі';
  }
  return meal.items
    .map((item) => `${item.productName} (${item.quantity}${item.unit})`)
    .join(', ');
}

export function MealHistoryList({
  meals,
  frequentMeals = [],
  onDeleteMeal,
  onQuickRepeatMeal,
  onRepeatLoggedMeal,
}: MealHistoryListProps) {
  return (
    <div className="space-y-6">
      {/* Today's Logged Meals */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-base font-semibold">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-[#52D6A8]/20 bg-[#52D6A8]/10 text-[#52D6A8]">
                <Clock className="h-4 w-4" />
              </span>
              <span>Записи за сьогодні</span>
            </CardTitle>
            <Badge variant="secondary" className="tabular-nums">
              {meals.length}
            </Badge>
          </div>
        </CardHeader>

        <CardContent>
          {meals.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/[0.08] bg-[#151A17]/50 p-7 text-center space-y-2">
              <Calendar className="mx-auto h-7 w-7 text-[#7E8B84]" />
              <p className="text-xs font-medium text-[#D7DFDA]">
                Сьогодні ще не залоговано жодного прийому їжі.
              </p>
              <p className="text-[11px] text-[#7E8B84]">
                Скористайтесь пошуком угорі, виберіть продукт із запасів або заповніть форму.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {meals.map((meal) => {
                const meta = getMealTypeMeta(meal.mealType);
                const MealIcon = meta.icon;
                const timeStr = new Date(meal.loggedAt).toLocaleTimeString('uk-UA', {
                  hour: '2-digit',
                  minute: '2-digit',
                });

                return (
                  <CompactItemRow
                    key={meal.id}
                    title={formatMealTitle(meal)}
                    icon={<MealIcon className="h-4 w-4" />}
                    iconContainerClassName={cn('border', meta.iconBgClass)}
                    subtitle={
                      <span className="inline-flex items-center gap-1.5">
                        <span className="sm:hidden font-medium text-[#A8B5AE]">
                          {meta.label} ·
                        </span>
                        <MacroDotSummary
                          calories={meal.calories}
                          protein={meal.protein}
                          carbs={meal.carbs}
                          fat={meal.fat}
                        />
                      </span>
                    }
                    trailingValue={
                      <div className="hidden sm:flex items-center gap-2">
                        <span className="text-[11px] font-normal text-[#7E8B84] tabular-nums">
                          {timeStr}
                        </span>
                        <Badge className={cn('text-[10px] px-2 py-0.5', meta.badgeClass)}>
                          {meta.label}
                        </Badge>
                      </div>
                    }
                    actionIcon={<Trash2 className="h-3.5 w-3.5 text-[#E85D5D]" />}
                    actionLabel="Видалити запис"
                    onAction={() => onDeleteMeal(meal.id)}
                    onClick={
                      onRepeatLoggedMeal ? () => onRepeatLoggedMeal(meal) : undefined
                    }
                  />
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Quick-Repeat Suggestions from Recent History */}
      {frequentMeals.length > 0 && onQuickRepeatMeal && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-[#C8F560]/20 bg-[#C8F560]/10 text-[#C8F560]">
                  <Repeat className="h-4 w-4" />
                </span>
                <span>Швидкий повтор</span>
              </CardTitle>
              <span className="text-[11px] text-[#7E8B84]">З недавніх прийомів</span>
            </div>
          </CardHeader>

          <CardContent>
            <div className="space-y-2.5">
              {frequentMeals.map((suggestion) => {
                const meta = getMealTypeMeta(suggestion.mealType);
                const MealIcon = meta.icon;

                return (
                  <CompactItemRow
                    key={suggestion.key}
                    title={`${suggestion.title} (${suggestion.quantity}${suggestion.unit})`}
                    icon={<MealIcon className="h-4 w-4" />}
                    iconContainerClassName={cn('border', meta.iconBgClass)}
                    subtitle={
                      <MacroDotSummary
                        calories={suggestion.calories}
                        protein={suggestion.protein}
                        carbs={suggestion.carbs}
                        fat={suggestion.fat}
                      />
                    }
                    trailingValue={
                      <Badge
                        className={cn('hidden sm:inline-flex text-[10px] px-2 py-0.5', meta.badgeClass)}
                      >
                        {meta.label}
                      </Badge>
                    }
                    actionIcon={<Plus className="h-4 w-4" />}
                    actionLabel={`Повторити ${suggestion.title}`}
                    onAction={() => onQuickRepeatMeal(suggestion)}
                  />
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
