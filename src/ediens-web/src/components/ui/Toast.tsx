import { useEffect } from 'react';
import { cn } from '../../lib/utils';
import { AlertCircle, CheckCircle, Info, X, XCircle } from 'lucide-react';

export type ToastVariant = 'info' | 'success' | 'warning' | 'error';

export interface ToastMessage {
  id: string;
  title: string;
  description?: string;
  variant?: ToastVariant;
  durationMs?: number;
  traceId?: string;
}

const VARIANT_ICONS: Record<ToastVariant, React.ReactNode> = {
  info: <Info className="h-4 w-4 text-[#7DD3FC] shrink-0" />,
  success: <CheckCircle className="h-4 w-4 text-[#52D6A8] shrink-0" />,
  warning: <AlertCircle className="h-4 w-4 text-[#EAB34B] shrink-0" />,
  error: <XCircle className="h-4 w-4 text-[#E85D5D] shrink-0" />,
};

const VARIANT_BORDERS: Record<ToastVariant, string> = {
  info: 'border-white/[0.08]',
  success: 'border-[#52D6A8]/25',
  warning: 'border-[#EAB34B]/25',
  error: 'border-[#E85D5D]/30',
};

export function Toast({
  toast,
  onDismiss,
}: {
  toast: ToastMessage;
  onDismiss: (id: string) => void;
}) {
  useEffect(() => {
    const timer = setTimeout(() => {
      onDismiss(toast.id);
    }, toast.durationMs || 5000);

    return () => clearTimeout(timer);
  }, [toast, onDismiss]);

  const variant = toast.variant || 'info';

  return (
    <div
      role="status"
      className={cn(
        'pointer-events-auto flex items-start gap-3 p-4 rounded-2xl border bg-[#161C18]/[0.92] backdrop-blur-xl shadow-[0_16px_48px_-12px_rgba(0,0,0,0.75)] max-w-sm w-full transition-all duration-200 animate-slide-down',
        VARIANT_BORDERS[variant]
      )}
    >
      <div className="pt-0.5">{VARIANT_ICONS[variant]}</div>

      <div className="flex-1 min-w-0 space-y-1">
        <div className="text-xs font-semibold text-[#F3F6F4]">{toast.title}</div>
        {toast.description && (
          <div className="text-xs text-[#8D9B93] leading-relaxed">
            {toast.description}
          </div>
        )}
      </div>

      <button
        type="button"
        onClick={() => onDismiss(toast.id)}
        className="h-6 w-6 rounded-full flex items-center justify-center text-[#7E8B84] hover:text-[#F3F6F4] hover:bg-white/[0.06] transition-colors shrink-0"
        aria-label="Закрити сповіщення"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

export function ToastContainer({
  toasts,
  onDismiss,
}: {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}) {
  if (toasts.length === 0) return null;

  return (
    <div className="fixed bottom-24 lg:bottom-6 right-4 left-4 sm:left-auto z-50 flex flex-col items-end gap-2.5 pointer-events-none">
      {toasts.map((toast) => (
        <Toast key={toast.id} toast={toast} onDismiss={onDismiss} />
      ))}
    </div>
  );
}
