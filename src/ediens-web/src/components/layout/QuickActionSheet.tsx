import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { ChefHat, PackagePlus, ShoppingCart, Utensils, X } from 'lucide-react';

export type QuickActionType =
  | 'log-meal'
  | 'add-inventory'
  | 'create-recipe'
  | 'add-shopping';

export interface QuickActionSheetProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectAction: (action: QuickActionType) => void;
}

interface QuickActionItem {
  id: QuickActionType;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
  accentClass: string;
}

const QUICK_ACTIONS: QuickActionItem[] = [
  {
    id: 'log-meal',
    label: 'Записати прийом їжі',
    description: 'Додати страву або продукт у щоденник макросів',
    icon: Utensils,
    accentClass: 'bg-macro-calories/15 text-macro-calories border-macro-calories/25',
  },
  {
    id: 'add-inventory',
    label: 'Додати в запаси',
    description: 'Внести продукт у холодильник чи комору',
    icon: PackagePlus,
    accentClass: 'bg-botanical-mint/15 text-botanical-mint border-botanical-mint/25',
  },
  {
    id: 'create-recipe',
    label: 'Створити рецепт',
    description: 'Зберегти новий рецепт для вашої кухні',
    icon: ChefHat,
    accentClass: 'bg-macro-carbs/15 text-macro-carbs border-macro-carbs/25',
  },
  {
    id: 'add-shopping',
    label: 'До списку покупок',
    description: 'Швидко занести потрібну позицію до кошика',
    icon: ShoppingCart,
    accentClass: 'bg-fefo-warning/15 text-fefo-warning border-fefo-warning/25',
  },
];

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

export function QuickActionSheet({
  isOpen,
  onClose,
  onSelectAction,
}: QuickActionSheetProps) {
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };

    acquireBodyScrollLock();
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      releaseBodyScrollLock();
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen || typeof document === 'undefined') return null;

  const handleActionClick = (action: QuickActionType) => {
    onClose();
    onSelectAction(action);
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-action-sheet-title"
    >
      {/* Backdrop */}
      <button
        type="button"
        aria-label="Закрити меню швидких дій"
        onClick={onClose}
        className="fixed inset-0 bg-black/70 backdrop-blur-sm animate-fade-in cursor-default"
      />

      {/* Sheet / Dialog Surface */}
      <div className="relative z-10 w-full sm:max-w-lg max-h-[90dvh] overflow-y-auto overscroll-contain rounded-t-[28px] sm:rounded-card obsidian-glass bg-obsidian-card/95 shadow-[0_-12px_48px_rgba(0,0,0,0.75)] sm:shadow-[0_24px_64px_rgba(0,0,0,0.75)] px-5 pt-3 pb-[max(1.75rem,env(safe-area-inset-bottom))] sm:p-6 animate-slide-up sm:animate-fade-in">
        {/* Mobile drag pill */}
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-white/15 sm:hidden" />

        {/* Header */}
        <div className="flex items-start justify-between gap-4 mb-5">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-widest text-botanical-sage mb-1">
              ШВИДКА ДІЯ
            </p>
            <h2
              id="quick-action-sheet-title"
              className="text-lg font-semibold tracking-tight text-botanical-mist"
            >
              Що хочете додати?
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Закрити"
            className="h-9 w-9 rounded-full bg-obsidian-elevated border border-white/[0.06] text-botanical-sage hover:text-botanical-mist hover:bg-obsidian-track transition-colors flex items-center justify-center shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Action Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {QUICK_ACTIONS.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleActionClick(item.id)}
                className="group flex items-center sm:items-start sm:flex-col gap-3.5 sm:gap-3 p-3.5 rounded-2xl bg-obsidian-elevated/80 hover:bg-obsidian-track/80 border border-white/[0.06] hover:border-white/[0.12] text-left transition-all active:scale-[0.98]"
              >
                <div
                  className={`h-10 w-10 rounded-xl border flex items-center justify-center shrink-0 transition-transform group-hover:scale-105 ${item.accentClass}`}
                >
                  <Icon className="h-[18px] w-[18px]" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-botanical-mist leading-snug">
                    {item.label}
                  </div>
                  <p className="text-xs text-botanical-sage mt-0.5 leading-relaxed line-clamp-2">
                    {item.description}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>,
    document.body
  );
}
