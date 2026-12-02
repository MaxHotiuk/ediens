import { useEffect, useMemo, useRef } from 'react';
import { DailyNutritionHistoryDto, MealLogDetailDto } from '../../types/api';
import { Card, CardHeader, CardTitle, CardContent } from '../../components/ui/Card';
import { Badge } from '../../components/ui/Badge';
import { CompactItemRow } from '../../components/viz/CompactItemRow';
import { MacroDotSummary } from '../../components/viz/MacroDotSummary';
import {
  Calendar,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Trash2,
} from 'lucide-react';
import {
  formatMacroNumber,
  getMealTypeMeta,
  getTodayUtcDate,
} from './macroUtils';
import { cn } from '../../lib/utils';

export type HistoryRangeDays = 7 | 14 | 30;

export interface MacroHistoryPanelProps {
  days: DailyNutritionHistoryDto[];
  selectedDate: string;
  rangeDays: HistoryRangeDays;
  isLoading?: boolean;
  error?: string | null;
  onSelectDate: (date: string) => void;
  onChangeRangeDays: (days: HistoryRangeDays) => void;
  onDeleteMeal?: (mealId: string) => void;
  onRepeatLoggedMeal?: (meal: MealLogDetailDto) => void;
}

const RANGE_OPTIONS: readonly { value: HistoryRangeDays; label: string }[] = [
  { value: 7, label: '7 дн.' },
  { value: 14, label: '14 дн.' },
  { value: 30, label: '30 дн.' },
];

const SOURCE_TYPE_LABELS: Record<string, string> = {
  PreparedDish: 'Готова страва',
  Recipe: 'Рецепт',
  DirectProduct: 'Продукт',
  Manual: 'Вручну',
};

function shiftUtcDate(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().split('T')[0];
}

function formatShortDayLabel(dateStr: string): { dayNum: string; weekday: string } {
  const dt = new Date(`${dateStr}T00:00:00Z`);
  return {
    dayNum: dt.toLocaleDateString('uk-UA', { day: 'numeric', timeZone: 'UTC' }),
    weekday: dt.toLocaleDateString('uk-UA', { weekday: 'short', timeZone: 'UTC' }),
  };
}

function formatFullDateLabel(dateStr: string, todayStr: string): string {
  if (dateStr === todayStr) return 'Сьогодні';
  if (dateStr === shiftUtcDate(todayStr, -1)) return 'Вчора';
  const dt = new Date(`${dateStr}T00:00:00Z`);
  return dt.toLocaleDateString('uk-UA', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

function formatHistoryMealTitle(meal: MealLogDetailDto): string {
  if (meal.items && meal.items.length > 0) {
    return meal.items
      .map((item) => `${item.productName} (${item.quantity}${item.unit})`)
      .join(', ');
  }
  if (meal.sourceType && SOURCE_TYPE_LABELS[meal.sourceType]) {
    return SOURCE_TYPE_LABELS[meal.sourceType];
  }
  return 'Прийом їжі';
}

export function MacroHistoryPanel({
  days,
  selectedDate,
  rangeDays,
  isLoading = false,
  error = null,
  onSelectDate,
  onChangeRangeDays,
  onDeleteMeal,
  onRepeatLoggedMeal,
}: MacroHistoryPanelProps) {
  const todayStr = getTodayUtcDate();

  const sortedDaysAsc = useMemo(
    () => [...days].sort((a, b) => a.date.localeCompare(b.date)),
    [days]
  );

  const sortedDaysDesc = useMemo(
    () => [...sortedDaysAsc].reverse(),
    [sortedDaysAsc]
  );

  const selectedDay = useMemo(() => {
    return (
      sortedDaysAsc.find((d) => d.date === selectedDate) ??
      sortedDaysDesc[0] ??
      null
    );
  }, [sortedDaysAsc, sortedDaysDesc, selectedDate]);

  const maxChartCalories = useMemo(() => {
    let maxVal = 1000;
    for (const d of sortedDaysAsc) {
      maxVal = Math.max(maxVal, d.totals.calories, d.targets.calories);
    }
    return maxVal;
  }, [sortedDaysAsc]);

  const chartScrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = chartScrollRef.current;
    if (!el) return;
    el.scrollLeft = el.scrollWidth - el.clientWidth;
  }, [sortedDaysAsc.length, rangeDays, isLoading]);

  const canGoNext = selectedDate < todayStr;

  const selectedMacros = useMemo(() => {
    if (!selectedDay) return [];
    return [
      {
        key: 'calories',
        label: 'Калорії',
        unit: 'ккал',
        current: selectedDay.totals.calories,
        target: selectedDay.targets.calories,
        pct: selectedDay.percentages?.calories ?? 0,
        color: '#B8F068',
      },
      {
        key: 'protein',
        label: 'Білки',
        unit: 'г',
        current: selectedDay.totals.protein,
        target: selectedDay.targets.protein,
        pct: selectedDay.percentages?.protein ?? 0,
        color: '#E85D5D',
      },
      {
        key: 'carbs',
        label: 'Вуглеводи',
        unit: 'г',
        current: selectedDay.totals.carbs,
        target: selectedDay.targets.carbs,
        pct: selectedDay.percentages?.carbs ?? 0,
        color: '#9B8AFB',
      },
      {
        key: 'fat',
        label: 'Жири',
        unit: 'г',
        current: selectedDay.totals.fat,
        target: selectedDay.targets.fat,
        pct: selectedDay.percentages?.fat ?? 0,
        color: '#9FE870',
      },
    ];
  }, [selectedDay]);

  return (
    <Card>
      <CardHeader className="pb-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#9B8AFB]/25 bg-[#9B8AFB]/10 text-[#9B8AFB]">
              <CalendarDays className="h-4 w-4" />
            </span>
            <div>
              <CardTitle className="text-base font-semibold">
                Історія КБЖВ та харчування
              </CardTitle>
              <p className="text-[11px] text-[#7E8B84]">
                Ваші особисті підсумки та спожиті страви за обраний період
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Range selector */}
            <div className="inline-flex rounded-full border border-white/[0.07] bg-[#0D110F] p-0.5">
              {RANGE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onChangeRangeDays(opt.value)}
                  className={cn(
                    'rounded-full px-2.5 py-1 text-xs font-medium transition-colors',
                    rangeDays === opt.value
                      ? 'bg-[#1F2723] text-[#C8F560]'
                      : 'text-[#7E8B84] hover:text-[#F3F6F4]'
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {/* Day navigation + date picker */}
            <div className="flex items-center gap-1 rounded-full border border-white/[0.07] bg-[#0D110F] px-1.5 py-1">
              <button
                type="button"
                onClick={() => onSelectDate(shiftUtcDate(selectedDate, -1))}
                aria-label="Попередній день"
                className="flex h-6 w-6 items-center justify-center rounded-full text-[#8D9B93] transition-colors hover:bg-white/[0.06] hover:text-[#F3F6F4]"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>

              <input
                type="date"
                value={selectedDate}
                max={todayStr}
                aria-label="Обрати дату в історії"
                onChange={(e) => {
                  if (e.target.value) {
                    onSelectDate(e.target.value > todayStr ? todayStr : e.target.value);
                  }
                }}
                className="bg-transparent px-1 text-xs font-medium text-[#DDE4E0] outline-none [color-scheme:dark]"
              />

              <button
                type="button"
                disabled={!canGoNext}
                onClick={() => onSelectDate(shiftUtcDate(selectedDate, 1))}
                aria-label="Наступний день"
                className="flex h-6 w-6 items-center justify-center rounded-full text-[#8D9B93] transition-colors hover:bg-white/[0.06] hover:text-[#F3F6F4] disabled:opacity-35 disabled:pointer-events-none"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {selectedDate !== todayStr && (
              <button
                type="button"
                onClick={() => onSelectDate(todayStr)}
                className="rounded-full border border-[#C8F560]/30 bg-[#C8F560]/10 px-3 py-1.5 text-xs font-medium text-[#C8F560] transition-colors hover:bg-[#C8F560]/20"
              >
                Сьогодні
              </button>
            )}
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-6">
        {error ? (
          <div className="rounded-2xl border border-[#E85D5D]/25 bg-[#E85D5D]/10 px-4 py-3 text-xs text-[#F3A2A2]">
            {error}
          </div>
        ) : isLoading && sortedDaysAsc.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-10 text-xs text-[#7E8B84]">
            <Loader2 className="h-4 w-4 animate-spin text-[#52D6A8]" />
            <span>Завантаження історії КБЖВ...</span>
          </div>
        ) : sortedDaysAsc.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/[0.08] bg-[#151A17]/50 p-8 text-center space-y-2">
            <Calendar className="mx-auto h-7 w-7 text-[#7E8B84]" />
            <p className="text-xs font-medium text-[#D7DFDA]">
              Історія харчування за обраний період порожня.
            </p>
          </div>
        ) : (
          <>
            {/* Multi-day Bar Comparison Chart */}
            <div className="rounded-2xl border border-white/[0.06] bg-[#111613] p-4">
              <div className="mb-3 flex items-center justify-between text-[11px] text-[#7E8B84]">
                <span>Калорійність по днях відносно цілі</span>
                <span className="inline-flex items-center gap-3">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-[#52D6A8]" />
                    <span>У нормі</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-[#E85D5D]" />
                    <span>Понад ціль</span>
                  </span>
                </span>
              </div>

              <div
                ref={chartScrollRef}
                className="overflow-x-auto pb-1"
              >
                <div
                  className="grid items-end gap-1.5 ml-auto"
                  style={{
                    minWidth: `${Math.max(420, sortedDaysAsc.length * 46)}px`,
                    gridTemplateColumns: `repeat(${sortedDaysAsc.length}, minmax(0, 1fr))`,
                  }}
                >
                  {sortedDaysAsc.map((day) => {
                    const isSelected = day.date === selectedDate;
                    const { dayNum, weekday } = formatShortDayLabel(day.date);
                    const hasData = day.totals.calories > 0;
                    const isOver =
                      day.targets.calories > 0 &&
                      day.totals.calories > day.targets.calories;
                    const barHeightPct = hasData
                      ? Math.max(8, Math.min(100, (day.totals.calories / maxChartCalories) * 100))
                      : 4;
                    const targetLinePct = Math.min(
                      100,
                      Math.max(0, (day.targets.calories / maxChartCalories) * 100)
                    );

                    return (
                      <button
                        key={day.date}
                        type="button"
                        onClick={() => onSelectDate(day.date)}
                        aria-pressed={isSelected}
                        title={`${day.date}: ${Math.round(day.totals.calories)} / ${Math.round(day.targets.calories)} ккал`}
                        className={cn(
                          'group flex flex-col items-center gap-1.5 rounded-xl px-1 py-1.5 transition-colors',
                          isSelected
                            ? 'bg-[#1D2520] ring-1 ring-[#C8F560]/45'
                            : 'hover:bg-white/[0.03]'
                        )}
                      >
                        <div className="relative flex h-24 w-full items-end justify-center">
                          {/* Target reference tick */}
                          <div
                            className="pointer-events-none absolute inset-x-1 border-t border-dashed border-white/[0.14]"
                            style={{ bottom: `${targetLinePct}%` }}
                          />
                          <div
                            className={cn(
                              'w-full max-w-[18px] rounded-t-md transition-all duration-300',
                              !hasData
                                ? 'bg-white/[0.06]'
                                : isOver
                                  ? 'bg-[#E85D5D]'
                                  : isSelected
                                    ? 'bg-[#C8F560]'
                                    : 'bg-[#52D6A8]/80 group-hover:bg-[#52D6A8]'
                            )}
                            style={{ height: `${barHeightPct}%` }}
                          />
                        </div>

                        <div className="text-center leading-tight">
                          <div
                            className={cn(
                              'text-[11px] font-semibold tabular-nums',
                              isSelected ? 'text-[#C8F560]' : 'text-[#D7DFDA]'
                            )}
                          >
                            {dayNum}
                          </div>
                          <div className="text-[10px] text-[#7E8B84] capitalize">
                            {weekday}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Two-column split: Multi-day list + Selected Day Inspector */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Multi-day summary list */}
              <div className="lg:col-span-5 space-y-2 max-h-[380px] overflow-y-auto pr-1">
                {sortedDaysDesc.map((day) => {
                  const isSelected = day.date === selectedDate;
                  const pct = Math.round(day.percentages?.calories ?? 0);
                  const isOver = day.totals.calories > day.targets.calories;

                  return (
                    <button
                      key={day.date}
                      type="button"
                      onClick={() => onSelectDate(day.date)}
                      className={cn(
                        'w-full rounded-2xl border p-3 text-left transition-all',
                        isSelected
                          ? 'border-[#C8F560]/45 bg-[#19201C]'
                          : 'border-white/[0.05] bg-[#141916] hover:border-white/[0.12] hover:bg-[#171D1A]'
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#F3F6F4] capitalize">
                          {formatFullDateLabel(day.date, todayStr)}
                        </span>
                        <div className="flex items-center gap-2 tabular-nums">
                          <span className="text-xs font-semibold text-[#DDE4E0]">
                            {Math.round(day.totals.calories).toLocaleString('uk-UA')} /{' '}
                            {Math.round(day.targets.calories).toLocaleString('uk-UA')} ккал
                          </span>
                          <Badge
                            variant="secondary"
                            className={cn(
                              'text-[10px] px-2 py-0',
                              isOver
                                ? 'border-[#E85D5D]/30 bg-[#E85D5D]/10 text-[#E85D5D]'
                                : day.totals.calories > 0
                                  ? 'border-[#52D6A8]/25 bg-[#52D6A8]/10 text-[#52D6A8]'
                                  : ''
                            )}
                          >
                            {pct}%
                          </Badge>
                        </div>
                      </div>

                      <div className="mt-1.5 flex items-center justify-between gap-2">
                        <MacroDotSummary
                          protein={day.totals.protein}
                          carbs={day.totals.carbs}
                          fat={day.totals.fat}
                          size="sm"
                        />
                        <span className="text-[11px] text-[#7E8B84] tabular-nums">
                          {day.mealsCount} прийом.
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Selected Day Inspector */}
              <div className="lg:col-span-7 rounded-2xl border border-white/[0.06] bg-[#121714] p-4 space-y-4">
                {selectedDay && (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-3">
                      <div>
                        <h3 className="text-sm font-semibold text-[#F3F6F4] capitalize">
                          {formatFullDateLabel(selectedDay.date, todayStr)} · {selectedDay.date}
                        </h3>
                        <p className="text-[11px] text-[#7E8B84]">
                          Деталізація КБЖВ та спожитих продуктів
                        </p>
                      </div>
                      <Badge variant="secondary" className="tabular-nums">
                        {selectedDay.mealsCount} прийом.
                      </Badge>
                    </div>

                    {/* Macro vs target bars for selected day */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      {selectedMacros.map((macro) => {
                        const isOver = macro.current > macro.target && macro.target > 0;
                        const fillWidth = Math.min(100, Math.max(0, macro.pct));
                        return (
                          <div
                            key={macro.key}
                            className="rounded-xl border border-white/[0.05] bg-[#151A17] p-2.5"
                          >
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="inline-flex items-center gap-1.5 text-[#A8B5AE]">
                                <span
                                  className="h-1.5 w-1.5 rounded-full"
                                  style={{ backgroundColor: macro.color }}
                                />
                                {macro.label}
                              </span>
                              <span className="tabular-nums text-[#7E8B84]">
                                {Math.round(macro.pct)}%
                              </span>
                            </div>
                            <div className="mt-1 text-xs font-semibold text-[#F3F6F4] tabular-nums">
                              {formatMacroNumber(macro.current)}{' '}
                              <span className="font-normal text-[#7E8B84]">
                                / {formatMacroNumber(macro.target)} {macro.unit}
                              </span>
                            </div>
                            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#262D29]">
                              <div
                                className="h-full rounded-full transition-all duration-300"
                                style={{
                                  width: `${fillWidth}%`,
                                  backgroundColor: isOver ? '#E85D5D' : macro.color,
                                }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Meals for selected day */}
                    {selectedDay.meals.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-white/[0.07] py-6 text-center text-xs text-[#7E8B84]">
                        За цей день ще немає залогованих прийомів їжі.
                      </div>
                    ) : (
                      <div className="space-y-2 max-h-72 overflow-y-auto pr-0.5">
                        {selectedDay.meals.map((meal) => {
                          const meta = getMealTypeMeta(meal.mealType);
                          const MealIcon = meta.icon;
                          const timeStr = new Date(meal.loggedAt).toLocaleTimeString('uk-UA', {
                            hour: '2-digit',
                            minute: '2-digit',
                          });
                          const sourceLabel = meal.sourceType
                            ? SOURCE_TYPE_LABELS[meal.sourceType] ?? meal.sourceType
                            : null;

                          return (
                            <CompactItemRow
                              key={meal.id}
                              title={formatHistoryMealTitle(meal)}
                              icon={<MealIcon className="h-4 w-4" />}
                              iconContainerClassName={cn('border', meta.iconBgClass)}
                              subtitle={
                                <span className="inline-flex flex-wrap items-center gap-1.5">
                                  {sourceLabel && (
                                    <span className="text-[11px] font-medium text-[#A8B5AE]">
                                      {sourceLabel}
                                      {meal.servings ? ` · ${meal.servings} порц.` : ''} ·
                                    </span>
                                  )}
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
                                  <span className="text-[11px] text-[#7E8B84] tabular-nums">
                                    {timeStr}
                                  </span>
                                  <Badge className={cn('text-[10px] px-2 py-0.5', meta.badgeClass)}>
                                    {meta.label}
                                  </Badge>
                                </div>
                              }
                              actionIcon={
                                onDeleteMeal ? (
                                  <Trash2 className="h-3.5 w-3.5 text-[#E85D5D]" />
                                ) : undefined
                              }
                              actionLabel={onDeleteMeal ? 'Видалити запис' : undefined}
                              onAction={
                                onDeleteMeal ? () => onDeleteMeal(meal.id) : undefined
                              }
                              onClick={
                                onRepeatLoggedMeal
                                  ? () => onRepeatLoggedMeal(meal)
                                  : undefined
                              }
                            />
                          );
                        })}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
