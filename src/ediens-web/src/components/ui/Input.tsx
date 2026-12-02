import React, { forwardRef, useEffect, useMemo, useRef, useState } from 'react';
import { cn } from '../../lib/utils';
import { AlertCircle, Check, ChevronDown, Search } from 'lucide-react';

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  error?: string | boolean;
  prefixIcon?: React.ReactNode;
  suffix?: React.ReactNode;
  pill?: boolean;
}

function fieldStateClasses(hasError: boolean): string {
  return hasError
    ? 'border-[#E85D5D]/60 focus:border-[#E85D5D] focus:ring-2 focus:ring-[#E85D5D]/15'
    : 'border-white/[0.07] hover:border-white/[0.12] focus:border-[#52D6A8]/50 focus:ring-2 focus:ring-[#52D6A8]/15';
}

export const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ className, type = 'text', error, prefixIcon, suffix, pill = false, ...props }, ref) => {
    const hasError = Boolean(error);

    return (
      <div className="relative flex items-center w-full">
        {prefixIcon && (
          <div className="absolute left-3.5 text-[#7E8B84] pointer-events-none flex items-center">
            {prefixIcon}
          </div>
        )}
        <input
          ref={ref}
          type={type}
          className={cn(
            'w-full bg-[#151A17] border py-2.5 text-sm text-[#F3F6F4] placeholder:text-[#7E8B84] outline-none transition-all duration-150 disabled:opacity-50',
            pill ? 'rounded-full' : 'rounded-2xl',
            prefixIcon ? 'pl-10' : 'pl-4',
            suffix ? 'pr-12' : 'pr-4',
            fieldStateClasses(hasError),
            className
          )}
          {...props}
        />
        {suffix && (
          <div className="absolute right-3.5 text-xs text-[#7E8B84] font-mono pointer-events-none flex items-center">
            {suffix}
          </div>
        )}
      </div>
    );
  }
);
Input.displayName = 'Input';

export interface PillSearchInputProps extends Omit<InputProps, 'pill'> {}

/**
 * Full-pill search input with dark obsidian surface and subtle search icon.
 */
export const PillSearchInput = forwardRef<HTMLInputElement, PillSearchInputProps>(
  ({ className, prefixIcon, type = 'search', ...props }, ref) => (
    <Input
      ref={ref}
      type={type}
      pill
      prefixIcon={prefixIcon ?? <Search className="h-4 w-4 text-[#7E8B84]" />}
      className={cn('bg-[#151A17]', className)}
      {...props}
    />
  )
);
PillSearchInput.displayName = 'PillSearchInput';

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  error?: string | boolean;
  pill?: boolean;
}

interface ParsedSelectOption {
  value: string;
  label: React.ReactNode;
  disabled?: boolean;
}

function extractSelectOptions(children: React.ReactNode): ParsedSelectOption[] {
  const result: ParsedSelectOption[] = [];
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return;
    if (child.type === React.Fragment) {
      result.push(
        ...extractSelectOptions((child.props as { children?: React.ReactNode }).children)
      );
      return;
    }
    if (child.type === 'option') {
      const optionProps = child.props as React.OptionHTMLAttributes<HTMLOptionElement>;
      const rawValue =
        optionProps.value !== undefined
          ? String(optionProps.value)
          : typeof optionProps.children === 'string'
            ? optionProps.children
            : '';
      result.push({
        value: rawValue,
        label: optionProps.children ?? rawValue,
        disabled: optionProps.disabled,
      });
    }
  });
  return result;
}

/**
 * Dark obsidian custom popover select dropdown matching Input styling.
 */
export const Select = forwardRef<HTMLButtonElement, SelectProps>(
  (
    {
      className,
      error,
      pill = false,
      children,
      value,
      defaultValue,
      onChange,
      disabled,
      id,
      name,
      'aria-label': ariaLabel,
    },
    ref
  ) => {
    const hasError = Boolean(error);
    const options = useMemo(() => extractSelectOptions(children), [children]);
    const [uncontrolledValue, setUncontrolledValue] = useState<string>(() =>
      defaultValue !== undefined ? String(defaultValue) : options[0]?.value ?? ''
    );
    const [isOpen, setIsOpen] = useState(false);
    const containerRef = useRef<HTMLDivElement>(null);

    const currentValue = value !== undefined ? String(value) : uncontrolledValue;
    const selectedOption =
      options.find((opt) => opt.value === currentValue) ?? options[0] ?? null;

    useEffect(() => {
      if (!isOpen) return;
      const handleOutsideClick = (event: MouseEvent) => {
        if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
          setIsOpen(false);
        }
      };
      const handleEscape = (event: KeyboardEvent) => {
        if (event.key === 'Escape') setIsOpen(false);
      };
      document.addEventListener('mousedown', handleOutsideClick);
      document.addEventListener('keydown', handleEscape);
      return () => {
        document.removeEventListener('mousedown', handleOutsideClick);
        document.removeEventListener('keydown', handleEscape);
      };
    }, [isOpen]);

    const handleSelect = (nextValue: string) => {
      if (value === undefined) {
        setUncontrolledValue(nextValue);
      }
      if (onChange) {
        const syntheticEvent = {
          target: { value: nextValue, name: name ?? '' },
          currentTarget: { value: nextValue, name: name ?? '' },
        } as unknown as React.ChangeEvent<HTMLSelectElement>;
        onChange(syntheticEvent);
      }
      setIsOpen(false);
    };

    return (
      <div ref={containerRef} className="relative w-full">
        <button
          ref={ref}
          id={id}
          type="button"
          disabled={disabled}
          aria-label={ariaLabel}
          aria-haspopup="listbox"
          aria-expanded={isOpen}
          onClick={() => !disabled && setIsOpen((prev) => !prev)}
          className={cn(
            'w-full flex items-center justify-between gap-2 bg-[#151A17] border pl-4 pr-3 py-2.5 text-sm text-[#F3F6F4] outline-none transition-all duration-150 disabled:opacity-50 cursor-pointer text-left',
            pill ? 'rounded-full' : 'rounded-2xl',
            fieldStateClasses(hasError),
            isOpen && 'border-[#52D6A8]/50 ring-2 ring-[#52D6A8]/15',
            className
          )}
        >
          <span className="truncate">{selectedOption?.label ?? ''}</span>
          <ChevronDown
            className={cn(
              'h-4 w-4 text-[#7E8B84] shrink-0 transition-transform duration-150',
              isOpen && 'rotate-180 text-[#C8F560]'
            )}
            aria-hidden="true"
          />
        </button>

        {isOpen && (
          <div
            role="listbox"
            className="absolute left-0 right-0 top-full mt-1.5 z-50 min-w-[140px] max-h-60 overflow-y-auto rounded-2xl border border-white/[0.10] bg-[#181E1B]/95 backdrop-blur-xl p-1.5 shadow-[0_20px_50px_rgba(0,0,0,0.85)]"
          >
            {options.map((opt) => {
              const isSelected = opt.value === currentValue;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  disabled={opt.disabled}
                  onClick={() => !opt.disabled && handleSelect(opt.value)}
                  className={cn(
                    'w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs text-left transition-colors disabled:opacity-40',
                    isSelected
                      ? 'bg-[#C8F560]/15 text-[#C8F560] font-medium'
                      : 'text-[#DDE4E0] hover:bg-white/[0.05]'
                  )}
                >
                  <span className="truncate">{opt.label}</span>
                  {isSelected && <Check className="h-3.5 w-3.5 shrink-0" />}
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  }
);
Select.displayName = 'Select';

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  error?: string | boolean;
}

/**
 * Dark obsidian multiline textarea field.
 */
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, error, ...props }, ref) => {
    const hasError = Boolean(error);

    return (
      <textarea
        ref={ref}
        className={cn(
          'w-full rounded-2xl bg-[#151A17] border px-4 py-3 text-sm text-[#F3F6F4] placeholder:text-[#7E8B84] outline-none transition-all duration-150 disabled:opacity-50 resize-y min-h-[88px]',
          fieldStateClasses(hasError),
          className
        )}
        {...props}
      />
    );
  }
);
Textarea.displayName = 'Textarea';

export function FormField({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return <div className={cn('flex flex-col space-y-1.5 w-full', className)}>{children}</div>;
}

export function FormLabel({
  children,
  required,
  uppercase = false,
  className,
  htmlFor,
}: {
  children: React.ReactNode;
  required?: boolean;
  uppercase?: boolean;
  className?: string;
  htmlFor?: string;
}) {
  return (
    <label
      htmlFor={htmlFor}
      className={cn(
        'flex items-center gap-1 select-none',
        uppercase
          ? 'text-[11px] font-medium uppercase tracking-[0.08em] text-[#8D9B93]'
          : 'text-xs font-medium text-[#D7DFDA]',
        className
      )}
    >
      {children}
      {required && <span className="text-[#E85D5D]">*</span>}
    </label>
  );
}

export function FormError({
  message,
  className,
}: {
  message?: string | null;
  className?: string;
}) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className={cn('text-xs text-[#E85D5D] flex items-center gap-1.5 pt-0.5 animate-fade-in', className)}
    >
      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
      <span>{message}</span>
    </div>
  );
}
