import type { ReactNode } from 'react';
import { cn } from '../../lib/utils';

export interface SegmentedNutritionArcProps {
  current: number;
  target: number;
  mode?: 'remaining' | 'consumed';
  label?: string;
  unitLabel?: string;
  subtitle?: string;
  segments?: number;
  sweepDegrees?: number;
  compact?: boolean;
  children?: ReactNode;
  className?: string;
}

const START_RGB = [200, 245, 96] as const; // #C8F560
const END_RGB = [82, 214, 168] as const; // #52D6A8
const TRACK_COLOR = '#262D29';

function interpolateLimeToMint(t: number): string {
  const clamped = Math.min(Math.max(t, 0), 1);
  const r = Math.round(START_RGB[0] + (END_RGB[0] - START_RGB[0]) * clamped);
  const g = Math.round(START_RGB[1] + (END_RGB[1] - START_RGB[1]) * clamped);
  const b = Math.round(START_RGB[2] + (END_RGB[2] - START_RGB[2]) * clamped);
  return `rgb(${r}, ${g}, ${b})`;
}

/**
 * Radial pill-segmented nutrition arc with lime-to-mint progress gradient
 * and centered tabular calorie display.
 */
export function SegmentedNutritionArc({
  current,
  target,
  mode = 'remaining',
  label,
  unitLabel = 'ккал',
  subtitle,
  segments = 26,
  sweepDegrees = 212,
  compact = false,
  children,
  className,
}: SegmentedNutritionArcProps) {
  const safeSegments = Math.max(12, Math.min(36, Math.round(segments)));
  const safeSweep = Math.max(180, Math.min(240, sweepDegrees));
  const safeTarget = Math.max(0, target);
  const safeCurrent = Math.max(0, current);

  const ratio = safeTarget > 0 ? Math.min(Math.max(safeCurrent / safeTarget, 0), 1) : 0;
  const rawActiveCount = Math.round(ratio * safeSegments);
  const activeCount =
    safeCurrent > 0 && rawActiveCount === 0 ? 1 : Math.min(safeSegments, rawActiveCount);

  const isOverTarget = safeTarget > 0 && safeCurrent > safeTarget;
  const remaining = Math.max(0, Math.round(safeTarget - safeCurrent));
  const overAmount = Math.max(0, Math.round(safeCurrent - safeTarget));

  const displayValue =
    mode === 'consumed'
      ? Math.round(safeCurrent)
      : isOverTarget
        ? overAmount
        : remaining;

  const resolvedLabel =
    label ??
    (mode === 'consumed'
      ? 'Спожито'
      : isOverTarget
        ? 'Перевищено'
        : 'Залишилось');

  const resolvedSubtitle =
    subtitle ??
    (safeTarget > 0
      ? `з ${Math.round(safeTarget).toLocaleString('uk-UA')} ${unitLabel}`
      : unitLabel);

  const cx = 140;
  const cy = 134;
  const outerRadius = 112;
  const pillLength = 21;
  const pillWidth = 6.5;
  const startAngle = -safeSweep / 2;
  const angleStep = safeSegments > 1 ? safeSweep / (safeSegments - 1) : 0;

  return (
    <div
      className={cn(
        'rounded-[24px] border border-white/[0.06] bg-[#141916]',
        compact ? 'p-3.5' : 'p-5 sm:p-6',
        className
      )}
    >
      <div
        className={cn(
          'relative mx-auto w-full select-none',
          compact ? 'max-w-[196px]' : 'max-w-[300px]'
        )}
      >
        <svg
          viewBox="0 0 280 180"
          className="block h-auto w-full overflow-visible"
          role="img"
          aria-label={`${resolvedLabel}: ${displayValue.toLocaleString('uk-UA')} ${resolvedSubtitle}`}
        >
          {Array.from({ length: safeSegments }, (_, index) => {
            const angle = startAngle + index * angleStep;
            const isActive = index < activeCount;
            const gradientProgress =
              activeCount > 1 ? index / (activeCount - 1) : 0;
            const fill = isActive
              ? interpolateLimeToMint(gradientProgress)
              : TRACK_COLOR;

            return (
              <rect
                key={index}
                x={-pillWidth / 2}
                y={-outerRadius}
                width={pillWidth}
                height={pillLength}
                rx={pillWidth / 2}
                fill={fill}
                opacity={isActive ? 1 : 0.9}
                transform={`translate(${cx}, ${cy}) rotate(${angle})`}
                className="transition-colors duration-300"
              />
            );
          })}
        </svg>

        <div
          className={cn(
            'pointer-events-none absolute inset-x-4 flex flex-col items-center justify-end text-center',
            compact ? 'bottom-1' : 'inset-x-6 bottom-2'
          )}
        >
          <span
            className={cn(
              'font-semibold uppercase tracking-[0.16em]',
              compact ? 'text-[9px]' : 'text-[10px]',
              isOverTarget && mode === 'remaining' ? 'text-[#E85D5D]' : 'text-[#7E8B84]'
            )}
          >
            {resolvedLabel}
          </span>
          <span
            className={cn(
              'font-bold leading-none tracking-tight text-[#F3F6F4] tabular-nums',
              compact ? 'mt-0.5 text-2xl' : 'mt-1 text-4xl sm:text-[42px]'
            )}
          >
            {isOverTarget && mode === 'remaining' ? '+' : ''}
            {displayValue.toLocaleString('uk-UA')}
          </span>
          <span
            className={cn(
              'font-medium text-[#7E8B84] tabular-nums',
              compact ? 'mt-1 text-[10px]' : 'mt-1.5 text-xs'
            )}
          >
            {resolvedSubtitle}
          </span>
        </div>
      </div>

      {children ? <div className={compact ? 'mt-3' : 'mt-5'}>{children}</div> : null}
    </div>
  );
}
