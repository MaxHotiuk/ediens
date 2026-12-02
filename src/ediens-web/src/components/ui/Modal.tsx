import React, { useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../../lib/utils';
import { X } from 'lucide-react';

export interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  description?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  maxWidth?: 'sm' | 'md' | 'lg' | 'xl' | '2xl';
  className?: string;
  closeOnBackdropClick?: boolean;
}

const MAX_WIDTH_STYLES: Record<NonNullable<ModalProps['maxWidth']>, string> = {
  sm: 'sm:max-w-sm',
  md: 'sm:max-w-md',
  lg: 'sm:max-w-lg',
  xl: 'sm:max-w-xl',
  '2xl': 'sm:max-w-2xl',
};

function acquireBodyScrollLock() {
  const prevCount = Number(document.body.dataset.modalCount || '0');
  if (prevCount === 0) {
    document.body.dataset.prevOverflow = document.body.style.overflow || '';
    document.body.style.overflow = 'hidden';
  }
  document.body.dataset.modalCount = String(prevCount + 1);
}

function releaseBodyScrollLock() {
  const currentCount = Number(document.body.dataset.modalCount || '1');
  const nextCount = Math.max(0, currentCount - 1);
  if (nextCount === 0) {
    document.body.style.overflow = document.body.dataset.prevOverflow ?? '';
    delete document.body.dataset.modalCount;
    delete document.body.dataset.prevOverflow;
  } else {
    document.body.dataset.modalCount = String(nextCount);
  }
}

export function Modal({
  isOpen,
  onClose,
  title,
  description,
  children,
  footer,
  maxWidth = 'md',
  className,
  closeOnBackdropClick = true,
}: ModalProps) {
  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    },
    [onClose]
  );

  useEffect(() => {
    if (!isOpen) return;

    acquireBodyScrollLock();
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      releaseBodyScrollLock();
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, handleKeyDown]);

  if (!isOpen || typeof document === 'undefined') return null;

  const hasHeader = Boolean(title || description);

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center p-0 sm:p-4">
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-[#060807]/75 backdrop-blur-md transition-opacity animate-fade-in"
        onClick={closeOnBackdropClick ? onClose : undefined}
        aria-hidden="true"
      />

      {/* Modal Dialog Card */}
      <div
        role="dialog"
        aria-modal="true"
        className={cn(
          'relative z-10 flex w-full flex-col max-h-[90dvh] overflow-hidden rounded-t-[28px] sm:rounded-[28px] border border-white/[0.08] bg-[#141916]/95 backdrop-blur-2xl shadow-[0_24px_80px_-16px_rgba(0,0,0,0.85)] transition-all animate-fade-in',
          MAX_WIDTH_STYLES[maxWidth],
          className
        )}
      >
        {/* Pinned Close Button */}
        <button
          type="button"
          onClick={onClose}
          className="absolute right-5 top-5 z-20 h-8 w-8 rounded-full flex items-center justify-center bg-white/[0.06] text-[#A8B5AE] hover:text-[#F3F6F4] hover:bg-white/[0.12] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#52D6A8]/50"
          aria-label="Закрити"
        >
          <X className="h-4 w-4" />
        </button>

        {/* Sticky/Pinned Header */}
        {hasHeader && (
          <div className="shrink-0 px-6 pt-6 pb-4 sm:px-7 sm:pt-7 pr-14 border-b border-white/[0.06]">
            {title && (
              <h2 className="text-lg font-semibold text-[#F3F6F4] tracking-tight">
                {title}
              </h2>
            )}
            {description && (
              <p className="mt-1.5 text-xs text-[#8D9B93] leading-relaxed">
                {description}
              </p>
            )}
          </div>
        )}

        {/* Scrollable Body */}
        <div
          className={cn(
            'flex-1 min-h-0 overflow-y-auto overscroll-contain px-6 sm:px-7 text-sm text-[#D7DFDA]',
            hasHeader ? 'py-4' : 'pt-6 pb-4 pr-14',
            !footer && 'pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:pb-7'
          )}
        >
          {children}
        </div>

        {/* Sticky/Pinned Footer */}
        {footer && (
          <div className="shrink-0 px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-4 sm:px-7 sm:pb-7 border-t border-white/[0.06] flex items-center justify-end gap-2.5">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
