import React, { forwardRef } from 'react';
import { cn } from '../../lib/utils';
import { Loader2 } from 'lucide-react';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'default' | 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg' | 'pill-lg' | 'icon';
  loading?: boolean;
  icon?: React.ReactNode;
}

const PRIMARY_VARIANT_STYLE =
  'bg-gradient-to-r from-[#C8F560] to-[#52D6A8] text-[#0A0D0B] font-semibold shadow-lg shadow-[#52D6A8]/15 hover:brightness-105';

const VARIANT_STYLES: Record<NonNullable<ButtonProps['variant']>, string> = {
  default: PRIMARY_VARIANT_STYLE,
  primary: PRIMARY_VARIANT_STYLE,
  secondary:
    'bg-[#181E1B] text-[#F3F6F4] border border-white/[0.08] hover:bg-[#1F2723] hover:border-white/[0.12]',
  outline:
    'bg-white/[0.03] border border-white/[0.08] text-[#D7DFDA] hover:bg-white/[0.07] hover:text-[#F3F6F4]',
  ghost:
    'bg-transparent text-[#8D9B93] hover:text-[#F3F6F4] hover:bg-white/[0.05]',
  danger:
    'bg-[#E85D5D]/[0.12] text-[#F3A2A2] border border-[#E85D5D]/25 hover:bg-[#E85D5D]/20',
};

const SIZE_STYLES: Record<NonNullable<ButtonProps['size']>, string> = {
  sm: 'h-8 text-xs px-3.5 gap-1.5',
  md: 'h-10 text-sm px-4 gap-2',
  lg: 'h-12 px-6 text-sm font-semibold gap-2.5',
  'pill-lg': 'h-12 px-6 text-sm font-semibold gap-2.5',
  icon: 'h-9 w-9 p-0',
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant = 'default',
      size = 'md',
      loading = false,
      disabled,
      children,
      icon,
      ...props
    },
    ref
  ) => {
    const baseStyles =
      'inline-flex items-center justify-center font-medium rounded-full transition-all duration-150 select-none disabled:opacity-50 disabled:pointer-events-none active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#52D6A8]/50';

    return (
      <button
        ref={ref}
        disabled={disabled || loading}
        className={cn(baseStyles, VARIANT_STYLES[variant], SIZE_STYLES[size], className)}
        {...props}
      >
        {loading ? (
          <Loader2 className="h-4 w-4 animate-spin text-current" />
        ) : (
          icon && <span className="inline-flex shrink-0">{icon}</span>
        )}
        {children}
      </button>
    );
  }
);

Button.displayName = 'Button';
