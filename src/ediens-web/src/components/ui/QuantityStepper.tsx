import React from 'react';
import { Minus, Plus } from 'lucide-react';
import { cn } from '../../lib/utils';

/**
 * Returns a sensible stepper increment based on measurement unit:
 * - 100 for grams (`g`) and milliliters (`ml`)
 * - 1 for pieces (`pcs`), kilograms (`kg`), liters (`l`), servings, etc.
 */
export function getQuantityStep(unit?: string | null): number {
  const normalized = (unit ?? '').trim().toLowerCase();
  if (normalized === 'g' || normalized === 'ml') {
    return 100;
  }
  return 1;
}

export interface QuantityStepperProps {
  value: string | number;
  onChange: (value: string) => void;
  unit?: string | null;
  step?: number;
  min?: number;
  max?: number;
  error?: string | boolean;
  disabled?: boolean;
  id?: string;
  placeholder?: string;
  suffix?: string;
  size?: 'sm' | 'md';
  className?: string;
  inputRef?: React.Ref<HTMLInputElement>;
  'aria-label'?: string;
}

export function QuantityStepper({
  value,
  onChange,
  unit,
  step,
  min,
  max,
  error,
  disabled = false,
  id,
  placeholder,
  suffix,
  size = 'md',
  className,
  inputRef,
  'aria-label': ariaLabel = 'Кількість',
}: QuantityStepperProps) {
  const effectiveStep = step ?? getQuantityStep(unit);
  const defaultMin = effectiveStep >= 100 ? 100 : 1;
  const effectiveMin = min !== undefined ? min : defaultMin;
  const hasError = Boolean(error);

  const handleStep = (direction: -1 | 1) => {
    if (disabled) return;
    const parsed = typeof value === 'number' ? value : Number.parseFloat(value);
    const safeCurrent = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;

    let next =
      direction > 0
        ? safeCurrent + effectiveStep
        : Math.max(effectiveMin, safeCurrent - effectiveStep);

    if (max !== undefined) {
      next = Math.min(max, next);
    }

    onChange(String(Number(next.toFixed(2))));
  };

  return (
    <div
      className={cn(
        'w-full rounded-full border bg-[#151A17] px-1 flex items-center justify-between gap-0.5 transition-colors',
        size === 'sm' ? 'h-9' : 'h-[42px]',
        hasError
          ? 'border-[#E85D5D]/60 focus-within:border-[#E85D5D] focus-within:ring-2 focus-within:ring-[#E85D5D]/15'
          : 'border-white/[0.07] hover:border-white/[0.12] focus-within:border-[#52D6A8]/50 focus-within:ring-2 focus-within:ring-[#52D6A8]/15',
        disabled && 'opacity-50 pointer-events-none',
        className
      )}
    >
      <button
        type="button"
        onClick={() => handleStep(-1)}
        disabled={disabled}
        aria-label={`Зменшити кількість на ${effectiveStep}`}
        title={`-${effectiveStep}`}
        className={cn(
          'rounded-full flex items-center justify-center text-[#8D9B93] hover:text-[#F3F6F4] hover:bg-white/[0.06] active:scale-95 transition-all shrink-0',
          size === 'sm' ? 'h-7 w-7' : 'h-8 w-8'
        )}
      >
        <Minus className="h-3.5 w-3.5" />
      </button>

      <div className="flex-1 min-w-0 flex items-center justify-center gap-1">
        <input
          ref={inputRef}
          id={id}
          type="number"
          min={min !== undefined ? min : '0.01'}
          max={max}
          step="any"
          placeholder={placeholder}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          aria-label={ariaLabel}
          className="w-full min-w-0 bg-transparent text-center font-mono text-sm font-medium text-[#F3F6F4] placeholder:text-[#7E8B84] focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
        />
        {suffix && (
          <span className="text-xs font-mono text-[#7E8B84] pr-1 shrink-0 pointer-events-none">
            {suffix}
          </span>
        )}
      </div>

      <button
        type="button"
        onClick={() => handleStep(1)}
        disabled={disabled}
        aria-label={`Збільшити кількість на ${effectiveStep}`}
        title={`+${effectiveStep}`}
        className={cn(
          'rounded-full flex items-center justify-center text-[#C8F560] hover:bg-white/[0.06] active:scale-95 transition-all shrink-0',
          size === 'sm' ? 'h-7 w-7' : 'h-8 w-8'
        )}
      >
        <Plus className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
