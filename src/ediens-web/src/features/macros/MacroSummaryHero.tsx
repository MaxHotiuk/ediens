import { useState } from 'react';
import { MacroProgress } from '../../types/api';
import { SegmentedNutritionArc } from '../../components/viz/SegmentedNutritionArc';
import { Button } from '../../components/ui/Button';
import { RotateCcw, SlidersHorizontal } from 'lucide-react';
import { formatMacroNumber, formatRemainingText } from './macroUtils';
import { cn } from '../../lib/utils';

export interface MacroSummaryHeroProps {
  progress: MacroProgress;
  onOpenEditTargets: () => void;
  onRefresh: () => void;
  isRefreshing?: boolean;
}

interface MacroBarConfig {
  key: 'protein' | 'carbs' | 'fat';
  label: string;
  color: string;
}

const MACRO_BARS: readonly MacroBarConfig[] = [
  { key: 'protein', label: 'Білки', color: '#E85D5D' },
  { key: 'carbs', label: 'Вуглеводи', color: '#9B8AFB' },
  { key: 'fat', label: 'Жири', color: '#9FE870' },
] as const;

export function MacroSummaryHero({
  progress,
  onOpenEditTargets,
  onRefresh,
  isRefreshing = false,
}: MacroSummaryHeroProps) {
  const [arcMode, setArcMode] = useState<'remaining' | 'consumed'>('remaining');

  const caloriesOver = progress.calories.remaining < 0;
  const caloriesSubtitle =
    arcMode === 'consumed'
      ? `з ${Math.round(progress.calories.target).toLocaleString('uk-UA')} ккал`
      : caloriesOver
        ? `понад ціль ${Math.round(progress.calories.target).toLocaleString('uk-UA')} ккал`
        : `з ${Math.round(progress.calories.target).toLocaleString('uk-UA')} ккал`;

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-[#F3F6F4]">
            Макроси та калорії
          </h1>
          <p className="mt-0.5 text-xs text-[#7E8B84]">
            Добовий баланс КБЖВ та швидке логування страв
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={onOpenEditTargets}
            icon={<SlidersHorizontal className="h-3.5 w-3.5 text-[#C8F560]" />}
            className="border-white/[0.08] bg-[#151A17] text-[#F3F6F4] hover:border-[#C8F560]/40 hover:bg-[#181E1B]"
          >
            Налаштувати цілі
          </Button>

          <button
            type="button"
            onClick={onRefresh}
            disabled={isRefreshing}
            aria-label="Оновити дані КБЖВ"
            title="Оновити дані"
            className="flex h-8 w-8 items-center justify-center rounded-full border border-white/[0.07] bg-[#151A17] text-[#7E8B84] transition-colors hover:border-white/[0.14] hover:text-[#F3F6F4] disabled:opacity-50"
          >
            <RotateCcw className={cn('h-3.5 w-3.5', isRefreshing && 'animate-spin')} />
          </button>
        </div>
      </div>

      <SegmentedNutritionArc
        current={progress.calories.current}
        target={progress.calories.target}
        mode={arcMode}
        subtitle={caloriesSubtitle}
        className="lg:grid lg:grid-cols-[290px_1fr] lg:items-center lg:gap-8 [&>div:last-child]:lg:mt-0"
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-3">
            <div className="inline-flex rounded-full border border-white/[0.07] bg-[#0D110F] p-0.5">
              <button
                type="button"
                onClick={() => setArcMode('remaining')}
                className={cn(
                  'rounded-full px-3 py-1 text-xs font-medium transition-colors',
                  arcMode === 'remaining'
                    ? 'bg-[#1F2723] text-[#C8F560]'
                    : 'text-[#7E8B84] hover:text-[#F3F6F4]'
                )}
              >
                Залишок
              </button>
              <button
                type="button"
                onClick={() => setArcMode('consumed')}
                className={cn(
                  'rounded-full px-3 py-1 text-xs font-medium transition-colors',
                  arcMode === 'consumed'
                    ? 'bg-[#1F2723] text-[#52D6A8]'
                    : 'text-[#7E8B84] hover:text-[#F3F6F4]'
                )}
              >
                Спожито
              </button>
            </div>

            <div className="text-xs text-[#7E8B84] tabular-nums">
              {arcMode === 'remaining' ? (
                <span>
                  Спожито:{' '}
                  <span className="font-semibold text-[#DDE4E0]">
                    {Math.round(progress.calories.current).toLocaleString('uk-UA')} ккал
                  </span>
                </span>
              ) : (
                <span>
                  {caloriesOver ? 'Перевищення: ' : 'Залишилось: '}
                  <span
                    className={cn(
                      'font-semibold',
                      caloriesOver ? 'text-[#E85D5D]' : 'text-[#C8F560]'
                    )}
                  >
                    {formatRemainingText(progress.calories.remaining, 'ккал')}
                  </span>
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 lg:grid-cols-1 lg:gap-3.5">
            {MACRO_BARS.map((macro) => {
              const metric = progress[macro.key];
              const pct =
                progress.percentages?.[macro.key] ??
                Math.round((metric.current / (metric.target || 1)) * 100);
              const isOver = metric.remaining < 0;
              const fillWidth = Math.min(100, Math.max(0, pct));

              return (
                <div
                  key={macro.key}
                  className="rounded-2xl border border-white/[0.05] bg-[#151A17] px-3.5 py-2.5"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-2 font-medium text-[#DDE4E0]">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: macro.color }}
                        aria-hidden="true"
                      />
                      {macro.label}
                    </span>

                    <div className="flex items-baseline gap-1.5 tabular-nums">
                      <span className="font-semibold text-[#F3F6F4]">
                        {formatMacroNumber(metric.current)} г
                      </span>
                      <span className="text-[#7E8B84]">
                        / {formatMacroNumber(metric.target)} г
                      </span>
                    </div>
                  </div>

                  <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#262D29]">
                    <div
                      className="h-full rounded-full transition-all duration-500"
                      style={{
                        width: `${fillWidth}%`,
                        backgroundColor: isOver ? '#E85D5D' : macro.color,
                      }}
                    />
                  </div>

                  <div className="mt-1.5 flex items-center justify-between text-[11px] tabular-nums">
                    <span className="text-[#7E8B84]">{Math.round(pct)}% від цілі</span>
                    <span className={cn(isOver ? 'font-medium text-[#E85D5D]' : 'text-[#8D9B93]')}>
                      {isOver
                        ? formatRemainingText(metric.remaining, 'г')
                        : `ще ${formatMacroNumber(metric.remaining)} г`}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </SegmentedNutritionArc>
    </section>
  );
}
