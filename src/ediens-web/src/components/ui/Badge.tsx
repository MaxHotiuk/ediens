import React from 'react';
import { cn } from '../../lib/utils';
import { FreshnessStatus } from '../../types/api';

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?:
    | 'default'
    | 'secondary'
    | 'outline'
    | 'fefo-fresh'
    | 'fefo-warning'
    | 'fefo-critical'
    | 'fefo-expired'
    | 'offline';
  dot?: boolean;
}

const VARIANT_STYLES: Record<NonNullable<BadgeProps['variant']>, string> = {
  default: 'bg-[#1A211D] text-[#D7DFDA] border-white/[0.08]',
  secondary: 'bg-[#151A17] text-[#8D9B93] border-white/[0.06]',
  outline: 'bg-white/[0.03] text-[#D7DFDA] border-white/[0.08]',
  'fefo-fresh':
    'bg-[#52D6A8]/[0.10] text-[#52D6A8] border-[#52D6A8]/20 font-mono text-xs',
  'fefo-warning':
    'bg-[#EAB34B]/[0.10] text-[#EAB34B] border-[#EAB34B]/20 font-mono text-xs',
  'fefo-critical':
    'bg-[#E85D5D]/[0.12] text-[#E85D5D] border-[#E85D5D]/25 font-mono text-xs',
  'fefo-expired':
    'bg-[#151A17] text-[#7E8B84] border-white/[0.06] font-mono text-xs line-through',
  offline:
    'bg-[#181E1B] text-[#8D9B93] border-dashed border-white/[0.12] font-mono text-xs',
};

const DOT_COLORS: Record<NonNullable<BadgeProps['variant']>, string> = {
  default: 'bg-[#A8B5AE]',
  secondary: 'bg-[#7E8B84]',
  outline: 'bg-[#A8B5AE]',
  'fefo-fresh': 'bg-[#52D6A8]',
  'fefo-warning': 'bg-[#EAB34B]',
  'fefo-critical': 'bg-[#E85D5D]',
  'fefo-expired': 'bg-[#7E8B84]',
  offline: 'bg-[#7E8B84]',
};

export function Badge({
  className,
  variant = 'default',
  dot = false,
  children,
  ...props
}: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border select-none transition-colors',
        VARIANT_STYLES[variant],
        className
      )}
      {...props}
    >
      {dot && (
        <span
          className={cn('h-1.5 w-1.5 rounded-full shrink-0', DOT_COLORS[variant])}
          aria-hidden="true"
        />
      )}
      {children}
    </span>
  );
}

/**
 * Convenience helper to render a FEFO badge automatically given a FreshnessStatus enum
 */
export function FreshnessBadge({
  status,
  days,
  className,
}: {
  status: FreshnessStatus;
  days?: number;
  className?: string;
}) {
  switch (status) {
    case 'FRESH':
      return (
        <Badge variant="fefo-fresh" dot className={className}>
          {days !== undefined ? `${days}д до кінця` : 'Свіжий'}
        </Badge>
      );
    case 'EXPIRING_SOON':
      return (
        <Badge variant="fefo-warning" dot className={className}>
          {days !== undefined ? `Спливає (${days}д)` : 'Спливає незабаром'}
        </Badge>
      );
    case 'CRITICAL':
      return (
        <Badge variant="fefo-critical" dot className={className}>
          {days !== undefined && days === 0 ? 'Сьогодні' : `Критично (${days}д)`}
        </Badge>
      );
    case 'EXPIRED':
      return (
        <Badge variant="fefo-expired" className={className}>
          Прострочено
        </Badge>
      );
  }
}

export interface FilterChipProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
  count?: number;
  icon?: React.ReactNode;
}

/**
 * Tactile pill filter chip for category and freshness filters.
 */
export function FilterChip({
  active = false,
  count,
  icon,
  children,
  className,
  type = 'button',
  ...props
}: FilterChipProps) {
  return (
    <button
      type={type}
      aria-pressed={active}
      className={cn(
        'inline-flex items-center gap-1.5 h-9 px-4 rounded-full text-xs border transition-all duration-150 select-none active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#52D6A8]/50 whitespace-nowrap',
        active
          ? 'bg-gradient-to-r from-[#C8F560] to-[#52D6A8] text-[#0A0D0B] border-transparent font-semibold shadow-sm shadow-[#52D6A8]/15'
          : 'bg-[#151A17] text-[#A8B5AE] border-white/[0.07] font-medium hover:bg-[#1B221E] hover:text-[#F3F6F4] hover:border-white/[0.12]',
        className
      )}
      {...props}
    >
      {icon && <span className="inline-flex shrink-0">{icon}</span>}
      <span>{children}</span>
      {count !== undefined && (
        <span
          className={cn(
            'text-[11px] font-mono tabular-nums',
            active ? 'text-[#0A0D0B]/75' : 'text-[#7E8B84]'
          )}
        >
          {count}
        </span>
      )}
    </button>
  );
}
