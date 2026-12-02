import React, { forwardRef } from 'react';
import { cn } from '../../lib/utils';
import { AlertCircle, ChevronDown, Search } from 'lucide-react';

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

/**
 * Dark obsidian select dropdown matching Input styling.
 */
export const Select = forwardRef<HTMLSelectElement, SelectProps>(
  ({ className, error, pill = false, children, ...props }, ref) => {
    const hasError = Boolean(error);

    return (
      <div className="relative flex items-center w-full">
        <select
          ref={ref}
          className={cn(
            'w-full appearance-none bg-[#151A17] border pl-4 pr-10 py-2.5 text-sm text-[#F3F6F4] outline-none transition-all duration-150 disabled:opacity-50 cursor-pointer',
            pill ? 'rounded-full' : 'rounded-2xl',
            fieldStateClasses(hasError),
            className
          )}
          {...props}
        >
          {children}
        </select>
        <ChevronDown
          className="h-4 w-4 text-[#7E8B84] pointer-events-none absolute right-3.5"
          aria-hidden="true"
        />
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
