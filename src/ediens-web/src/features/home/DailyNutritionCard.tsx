import { useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { MacroProgress } from '../../types/api';
import { SegmentedNutritionArc } from '../../components/viz/SegmentedNutritionArc';
import { MacroDotSummary } from '../../components/viz/MacroDotSummary';

export interface DailyNutritionCardProps {
  macroProgress: MacroProgress | null;
  onOpenMacros?: () => void;
}

/**
 * Daily calorie & macro balance card powered by SegmentedNutritionArc
 * and a compact MacroDotSummary footer.
 */
export function DailyNutritionCard({ macroProgress, onOpenMacros }: DailyNutritionCardProps) {
  const [arcMode, setArcMode] = useState<'remaining' | 'consumed'>('remaining');

  const caloriesCurrent = macroProgress?.calories?.current ?? 0;
  const caloriesTarget = macroProgress?.calories?.target ?? 0;
  const proteinCurrent = macroProgress?.protein?.current ?? 0;
  const carbsCurrent = macroProgress?.carbs?.current ?? 0;
  const fatCurrent = macroProgress?.fat?.current ?? 0;

  return (
    <section aria-label="Денний баланс харчування" className="h-full">
      <SegmentedNutritionArc
        current={caloriesCurrent}
        target={caloriesTarget}
        mode={arcMode}
        subtitle={
          caloriesTarget > 0
            ? `з ${Math.round(caloriesTarget).toLocaleString('uk-UA')} ккал`
            : 'Ціль калорій не задана'
        }
        className="h-full flex flex-col justify-between"
      >
        <div className="space-y-4">
          <div className="flex justify-center">
            <MacroDotSummary
              protein={proteinCurrent}
              carbs={carbsCurrent}
              fat={fatCurrent}
              size="md"
            />
          </div>

          <div className="flex items-center justify-between gap-2 pt-3 border-t border-white/[0.06]">
            <div className="inline-flex items-center rounded-full bg-[#0D110F] border border-white/[0.06] p-0.5">
              <button
                type="button"
                onClick={() => setArcMode('remaining')}
                className={`px-3 py-1 rounded-full text-[11px] font-medium transition-colors ${
                  arcMode === 'remaining'
                    ? 'bg-[#181E1B] text-[#F3F6F4] border border-white/[0.08]'
                    : 'text-[#7E8B84] hover:text-[#F3F6F4]'
                }`}
              >
                Залишок
              </button>
              <button
                type="button"
                onClick={() => setArcMode('consumed')}
                className={`px-3 py-1 rounded-full text-[11px] font-medium transition-colors ${
                  arcMode === 'consumed'
                    ? 'bg-[#181E1B] text-[#F3F6F4] border border-white/[0.08]'
                    : 'text-[#7E8B84] hover:text-[#F3F6F4]'
                }`}
              >
                Спожито
              </button>
            </div>

            {onOpenMacros && (
              <button
                type="button"
                onClick={onOpenMacros}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#C8F560] hover:text-[#52D6A8] transition-colors"
              >
                <span>Щоденник</span>
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </SegmentedNutritionArc>
    </section>
  );
}
