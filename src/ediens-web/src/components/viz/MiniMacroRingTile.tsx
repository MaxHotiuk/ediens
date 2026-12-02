import { cn } from '../../lib/utils';

export type MacroAccent = 'calories' | 'protein' | 'carbs' | 'fat';

const ACCENT_COLOR_MAP: Record<MacroAccent, string> = {
  calories: '#B8F068',
  protein: '#E85D5D',
  carbs: '#9B8AFB',
  fat: '#9FE870',
};

export interface MiniMacroRingTileProps {
  label: string;
  value: string | number;
  unit?: string;
  /** Fill percentage 0..100 for the open circular arc (defaults to 100) */
  percentage?: number;
  /** Semantic macro preset or custom CSS hex color */
  accent?: MacroAccent | string;
  className?: string;
}

function resolveAccentColor(accent: MacroAccent | string): string {
  if (accent in ACCENT_COLOR_MAP) {
    return ACCENT_COLOR_MAP[accent as MacroAccent];
  }
  return accent;
}

/**
 * Compact frosted dark glass macro ring tile designed to overlap hero media edges
 * or sit in 4-up recipe nutrition strips.
 */
export function MiniMacroRingTile({
  label,
  value,
  unit,
  percentage = 100,
  accent = 'calories',
  className,
}: MiniMacroRingTileProps) {
  const strokeColor = resolveAccentColor(accent);
  const clampedPct = Math.min(Math.max(Number.isFinite(percentage) ? percentage : 0, 0), 100);

  const size = 44;
  const strokeWidth = 4;
  const center = size / 2;
  const radius = center - strokeWidth / 2 - 2;
  const circumference = 2 * Math.PI * radius;

  const sweepFraction = 270 / 360;
  const arcLength = circumference * sweepFraction;
  const filledLength = arcLength * (clampedPct / 100);
  const startRotation = 135;

  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center rounded-[20px] border border-white/[0.08] bg-[#141916]/85 p-3 text-center backdrop-blur-xl',
        className
      )}
    >
      <div className="relative flex items-center justify-center" style={{ width: size, height: size }}>
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          aria-hidden="true"
        >
          <circle
            cx={center}
            cy={center}
            r={radius}
            fill="transparent"
            stroke="#262D29"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={`${arcLength} ${circumference}`}
            transform={`rotate(${startRotation} ${center} ${center})`}
          />

          {clampedPct > 0 && (
            <circle
              cx={center}
              cy={center}
              r={radius}
              fill="transparent"
              stroke={strokeColor}
              strokeWidth={strokeWidth}
              strokeLinecap="round"
              strokeDasharray={`${filledLength} ${circumference}`}
              transform={`rotate(${startRotation} ${center} ${center})`}
              className="transition-all duration-500 ease-out"
            />
          )}
        </svg>

        <span
          className="pointer-events-none absolute h-1.5 w-1.5 rounded-full"
          style={{ backgroundColor: strokeColor }}
        />
      </div>

      <div className="mt-1.5 text-sm font-bold leading-tight tracking-tight text-[#F3F6F4] tabular-nums sm:text-base">
        {typeof value === 'number' ? value.toLocaleString('uk-UA') : value}
        {unit ? <span className="ml-0.5 text-xs font-semibold text-[#C2CCC6]">{unit}</span> : null}
      </div>

      <span className="mt-0.5 max-w-full truncate text-[9px] font-semibold uppercase tracking-[0.14em] text-[#7E8B84] sm:text-[10px]">
        {label}
      </span>
    </div>
  );
}
