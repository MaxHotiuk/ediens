import { Flame } from 'lucide-react';
import { cn } from '../../lib/utils';

export interface MacroItemValue {
  current: number;
  target: number;
  unit?: string;
}

export interface MacroRingProps {
  calories: MacroItemValue;
  protein: MacroItemValue;
  fat: MacroItemValue;
  carbs: MacroItemValue;
  size?: number;
  strokeWidth?: number;
  className?: string;
  showLegend?: boolean;
}

const MACRO_COLORS = {
  calories: '#B8F068',
  protein: '#E85D5D',
  fat: '#9FE870',
  carbs: '#9B8AFB',
  track: '#262D29',
} as const;

interface RingMetrics {
  key: 'calories' | 'protein' | 'fat' | 'carbs';
  label: string;
  color: string;
  radius: number;
  value: MacroItemValue;
  unitSuffix: string;
}

function calculateCircleDash(radius: number, current: number, target: number) {
  const safeRadius = Math.max(4, radius);
  const circumference = 2 * Math.PI * safeRadius;
  const progress = target > 0 ? Math.min(Math.max(current / target, 0), 1) : 0;
  const strokeDashoffset = circumference * (1 - progress);
  return { safeRadius, circumference, strokeDashoffset };
}

/** Concentric multi-ring macro & calorie balance gauge in Dark Botanical Obsidian styling. */
export function MacroRing({
  calories,
  protein,
  fat,
  carbs,
  size = 180,
  strokeWidth = 10,
  className,
  showLegend = true,
}: MacroRingProps) {
  const center = size / 2;
  const gap = 3;

  const rCalories = center - strokeWidth / 2 - 4;
  const rProtein = rCalories - strokeWidth - gap;
  const rFat = rProtein - strokeWidth - gap;
  const rCarbs = rFat - strokeWidth - gap;

  const rings: RingMetrics[] = [
    {
      key: 'calories',
      label: 'Калорії',
      color: MACRO_COLORS.calories,
      radius: rCalories,
      value: calories,
      unitSuffix: '',
    },
    {
      key: 'protein',
      label: 'Білки',
      color: MACRO_COLORS.protein,
      radius: rProtein,
      value: protein,
      unitSuffix: 'г',
    },
    {
      key: 'fat',
      label: 'Жири',
      color: MACRO_COLORS.fat,
      radius: rFat,
      value: fat,
      unitSuffix: 'г',
    },
    {
      key: 'carbs',
      label: 'Вуглеводи',
      color: MACRO_COLORS.carbs,
      radius: rCarbs,
      value: carbs,
      unitSuffix: 'г',
    },
  ];

  const remainingCalories = Math.max(0, Math.round(calories.target - calories.current));

  return (
    <div className={cn('flex flex-col items-center select-none', className)}>
      <div
        className="relative flex items-center justify-center"
        style={{ width: size, height: size }}
      >
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          className="-rotate-90"
          aria-hidden="true"
        >
          {rings.map((ring) => {
            const { safeRadius, circumference, strokeDashoffset } = calculateCircleDash(
              ring.radius,
              ring.value.current,
              ring.value.target
            );

            return (
              <g key={ring.key}>
                <circle
                  cx={center}
                  cy={center}
                  r={safeRadius}
                  fill="transparent"
                  stroke={MACRO_COLORS.track}
                  strokeWidth={strokeWidth}
                />
                <circle
                  cx={center}
                  cy={center}
                  r={safeRadius}
                  fill="transparent"
                  stroke={ring.color}
                  strokeWidth={strokeWidth}
                  strokeDasharray={circumference}
                  strokeDashoffset={strokeDashoffset}
                  strokeLinecap="round"
                  className="transition-all duration-700 ease-out"
                />
              </g>
            );
          })}
        </svg>

        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <Flame className="mb-0.5 h-4 w-4 text-[#B8F068]" />
          <span className="text-xl font-bold tracking-tight text-[#F3F6F4] tabular-nums">
            {remainingCalories.toLocaleString('uk-UA')}
          </span>
          <span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#7E8B84]">
            ккал залиш.
          </span>
        </div>
      </div>

      {showLegend && (
        <div className="mt-4 grid w-full max-w-xs grid-cols-2 gap-2.5 text-xs">
          {rings.map((ring) => (
            <div
              key={ring.key}
              className="flex items-center justify-between rounded-[14px] border border-white/[0.06] bg-[#141916] px-2.5 py-2"
            >
              <div className="flex items-center gap-1.5">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: ring.color }}
                />
                <span className="text-xs text-[#7E8B84]">{ring.label}</span>
              </div>
              <span className="font-semibold text-[#F3F6F4] tabular-nums">
                {Math.round(ring.value.current)}
                {ring.unitSuffix} / {Math.round(ring.value.target)}
                {ring.unitSuffix}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
