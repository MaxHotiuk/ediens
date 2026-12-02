import { ReactNode } from 'react';
import { ChevronDown, Loader2 } from 'lucide-react';
import { ChosenIngredientSelection } from '../../types/api';
import { cn } from '../../lib/utils';
import { getOptionalOrChosenLabels } from './ingredientSummary';

export interface SectionCollapseToggleProps {
  isCollapsed: boolean;
  onToggle: () => void;
  label: string;
}

export function SectionCollapseToggle({
  isCollapsed,
  onToggle,
  label,
}: SectionCollapseToggleProps) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={!isCollapsed}
      aria-label={isCollapsed ? `Розгорнути «${label}»` : `Згорнути «${label}»`}
      title={isCollapsed ? 'Розгорнути' : 'Згорнути'}
      className="h-7 w-7 rounded-full flex items-center justify-center text-[#8D9B93] hover:text-[#F3F6F4] hover:bg-[#1E2521] border border-transparent hover:border-white/[0.08] transition-colors"
    >
      <ChevronDown
        className={cn(
          'h-4 w-4 transition-transform duration-200',
          isCollapsed && '-rotate-90'
        )}
      />
    </button>
  );
}

export interface OptionalIngredientPillsProps {
  optionalOrChosenIngredients?: string[] | null;
  chosenIngredients?: ChosenIngredientSelection[] | null;
  maxVisible?: number;
}

export function OptionalIngredientPills({
  optionalOrChosenIngredients,
  chosenIngredients,
  maxVisible = 3,
}: OptionalIngredientPillsProps) {
  const labels = getOptionalOrChosenLabels(optionalOrChosenIngredients, chosenIngredients);
  if (labels.length === 0) return null;

  const visible = labels.slice(0, maxVisible);
  const remaining = labels.length - visible.length;

  return (
    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
      {visible.map((name) => (
        <span
          key={name}
          className="inline-flex items-center rounded-full bg-[#19201C] border border-white/[0.06] px-2 py-0.5 text-[11px] font-medium text-[#A8B5AE] leading-tight"
        >
          {name}
        </span>
      ))}
      {remaining > 0 && (
        <span className="inline-flex items-center rounded-full bg-[#19201C] border border-white/[0.06] px-2 py-0.5 text-[11px] font-mono text-[#7E8B84] leading-tight">
          +{remaining}
        </span>
      )}
    </div>
  );
}

export interface IconTooltipButtonProps {
  tooltip: string;
  icon: ReactNode;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  disabled?: boolean;
  loading?: boolean;
  variant?: 'primary' | 'secondary';
}

export function IconTooltipButton({
  tooltip,
  icon,
  onClick,
  disabled = false,
  loading = false,
  variant = 'secondary',
}: IconTooltipButtonProps) {
  return (
    <div className="relative group inline-flex">
      <button
        type="button"
        onClick={onClick}
        disabled={disabled || loading}
        title={tooltip}
        aria-label={tooltip}
        className={cn(
          'h-9 w-9 rounded-full inline-flex items-center justify-center transition-all disabled:opacity-40 disabled:pointer-events-none cursor-pointer',
          variant === 'primary'
            ? 'bg-[#C8F560] text-[#0A0D0B] hover:bg-[#d5f880] shadow-[0_8px_20px_-6px_rgba(200,245,96,0.35)]'
            : 'bg-[#1A211D] text-[#D7DFDA] border border-white/[0.08] hover:border-[#52D6A8]/40 hover:text-[#52D6A8] hover:bg-[#1E2722]'
        )}
      >
        {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : icon}
      </button>
      <span
        role="tooltip"
        className="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 whitespace-nowrap rounded-lg bg-[#0D110F] border border-white/[0.12] px-2 py-1 text-[11px] font-medium text-[#F3F6F4] shadow-lg opacity-0 translate-y-0.5 group-hover:opacity-100 group-hover:translate-y-0 group-focus-within:opacity-100 group-focus-within:translate-y-0 transition-all z-20"
      >
        {tooltip}
      </span>
    </div>
  );
}
