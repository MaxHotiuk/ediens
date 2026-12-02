import { useId, type ReactNode } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { cn } from '../../lib/utils';

export interface ScoreRingCardProps {
  microLabel: string;
  primaryMetric: string | number;
  subtitle?: string;
  statusText?: string;
  /** Score percentage from 0 to 100 */
  score: number;
  /** Formatted center label inside the ring (defaults to `${Math.round(score)}%`) */
  scoreDisplay?: string;
  scoreSublabel?: string;
  actionLabel?: string;
  onAction?: () => void;
  actionSlot?: ReactNode;
  size?: number;
  className?: string;
}

/**
 * Asymmetric 2-column hero card pairing a crisp metric summary with an open
 * lime-to-mint circular progress arc.
 */
export function ScoreRingCard({
  microLabel,
  primaryMetric,
  subtitle,
  statusText,
  score,
  scoreDisplay,
  scoreSublabel,
  actionLabel,
  onAction,
  actionSlot,
  size = 112,
  className,
}: ScoreRingCardProps) {
  const rawId = useId();
  const gradientId = `score-ring-grad-${rawId.replace(/:/g, '')}`;

  const clampedScore = Math.min(Math.max(Number.isFinite(score) ? score : 0, 0), 100);
  const ratio = clampedScore / 100;
  const strokeWidth = 10;
  const center = size / 2;
  const radius = Math.max(12, center - strokeWidth / 2 - 4);
  const circumference = 2 * Math.PI * radius;

  const sweepFraction = 280 / 360;
  const arcLength = circumference * sweepFraction;
  const filledLength = arcLength * ratio;
  const startRotation = 130;

  const formattedScore = scoreDisplay ?? `${Math.round(clampedScore)}%`;

  return (
    <div
      className={cn(
        'flex items-center justify-between gap-4 rounded-[24px] border border-white/[0.06] bg-[#141916] p-5 sm:p-6',
        className
      )}
    >
      <div className="min-w-0 flex-1">
        <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#7E8B84]">
          {microLabel}
        </p>

        <div className="mt-2 text-2xl font-bold tracking-tight text-[#F3F6F4] tabular-nums sm:text-3xl">
          {primaryMetric}
        </div>

        {subtitle ? (
          <p className="mt-1 text-xs text-[#7E8B84] tabular-nums sm:text-sm">
            {subtitle}
          </p>
        ) : null}

        {statusText ? (
          <p className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-[#52D6A8]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#C8F560]" />
            <span>{statusText}</span>
          </p>
        ) : null}

        {actionSlot ? (
          <div className="mt-3">{actionSlot}</div>
        ) : actionLabel && onAction ? (
          <button
            type="button"
            onClick={onAction}
            className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-[#C8F560] transition-colors hover:text-[#52D6A8]"
          >
            <span>{actionLabel}</span>
            <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        ) : null}
      </div>

      <div
        className="relative shrink-0 select-none"
        style={{ width: size, height: size }}
      >
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          aria-hidden="true"
        >
          <defs>
            <linearGradient id={gradientId} x1="0%" y1="100%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#C8F560" />
              <stop offset="100%" stopColor="#52D6A8" />
            </linearGradient>
          </defs>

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

          {ratio > 0 && (
            <circle
              cx={center}
              cy={center}
              r={radius}
              fill="transparent"
              stroke={`url(#${gradientId})`}
              strokeWidth={strokeWidth}
              strokeLinecap="round"
              strokeDasharray={`${filledLength} ${circumference}`}
              transform={`rotate(${startRotation} ${center} ${center})`}
              className="transition-all duration-700 ease-out"
            />
          )}
        </svg>

        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="text-xl font-bold leading-none tracking-tight text-[#F3F6F4] tabular-nums sm:text-2xl">
            {formattedScore}
          </span>
          {scoreSublabel ? (
            <span className="mt-1 text-[9px] font-semibold uppercase tracking-[0.14em] text-[#7E8B84]">
              {scoreSublabel}
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}
