import { useEffect, useRef, useState } from 'react';
import { FreshnessStatus, InventoryItem } from '../../types/api';
import { cn } from '../../lib/utils';
import {
  Minus,
  Refrigerator,
  Archive,
  Snowflake,
  Pencil,
  MoreHorizontal,
  Utensils,
  PackageOpen,
  PackageCheck,
  CheckCheck,
} from 'lucide-react';

type InventoryItemWithApprox = InventoryItem & {
  isQuantityApproximate?: boolean;
};

export interface InventoryItemCardProps {
  item: InventoryItem;
  onEat?: (item: InventoryItem) => void;
  onConsume?: (item: InventoryItem, delta: number) => void;
  onDelete: (item: InventoryItem, reason?: string) => void;
  onEdit?: (item: InventoryItem) => void;
  onSpoil?: (item: InventoryItem) => void;
  onToggleOpened?: (item: InventoryItem, markOpened: boolean) => void;
  onQuickFinish?: (item: InventoryItem) => void;
}

function formatUnit(unit: string): string {
  switch (unit.trim().toLowerCase()) {
    case 'g':
      return 'г';
    case 'kg':
      return 'кг';
    case 'ml':
      return 'мл';
    case 'l':
      return 'л';
    case 'pcs':
      return 'шт';
    default:
      return unit;
  }
}

interface FreshnessTone {
  iconBoxClass: string;
  dotClass: string;
}

function getFreshnessTone(status: FreshnessStatus): FreshnessTone {
  switch (status) {
    case 'FRESH':
      return {
        iconBoxClass: 'bg-[#52D6A8]/[0.10] border-[#52D6A8]/20 text-[#52D6A8]',
        dotClass: 'bg-[#52D6A8]',
      };
    case 'EXPIRING_SOON':
      return {
        iconBoxClass: 'bg-[#EAB34B]/[0.10] border-[#EAB34B]/20 text-[#EAB34B]',
        dotClass: 'bg-[#EAB34B]',
      };
    case 'CRITICAL':
      return {
        iconBoxClass: 'bg-[#E85D5D]/[0.12] border-[#E85D5D]/25 text-[#E85D5D]',
        dotClass: 'bg-[#E85D5D]',
      };
    case 'EXPIRED':
      return {
        iconBoxClass: 'bg-[#181E1B] border-white/[0.06] text-[#7E8B84]',
        dotClass: 'bg-[#7E8B84]',
      };
  }
}

function formatExpiryLabel(
  expiresAt: string,
  status: FreshnessStatus,
  daysUntilExpiration: number
): string {
  if (status === 'EXPIRED' || daysUntilExpiration < 0) {
    return 'Прострочено';
  }
  if (daysUntilExpiration === 0) {
    return 'Спливає сьогодні';
  }
  if (daysUntilExpiration === 1) {
    return 'Завтра';
  }
  if (daysUntilExpiration <= 7) {
    return `Ще ${daysUntilExpiration} дн`;
  }
  return `до ${new Date(expiresAt).toLocaleDateString('uk-UA', {
    day: 'numeric',
    month: 'short',
  })}`;
}

export function InventoryItemCard({
  item,
  onEat,
  onDelete,
  onEdit,
  onSpoil,
  onToggleOpened,
  onQuickFinish,
}: InventoryItemCardProps) {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const typedItem = item as InventoryItemWithApprox;
  const isOpened = Boolean(item.openedAt);
  const isApproximate = typedItem.isQuantityApproximate === true;
  const unitLabel = formatUnit(item.unit);
  const quantityLabel = `${isApproximate ? '~' : ''}${item.quantity} ${unitLabel}`;
  const tone = getFreshnessTone(item.freshnessStatus);
  const expiryLabel = formatExpiryLabel(
    item.expiresAt,
    item.freshnessStatus,
    item.daysUntilExpiration
  );

  useEffect(() => {
    if (!isMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setIsMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [isMenuOpen]);

  const renderLocationIcon = () => {
    switch (item.location) {
      case 'Fridge':
        return <Refrigerator className="h-5 w-5" />;
      case 'Freezer':
        return <Snowflake className="h-5 w-5" />;
      case 'Pantry':
        return <Archive className="h-5 w-5" />;
    }
  };

  const handleSpoilClick = () => {
    setIsMenuOpen(false);
    if (onSpoil) {
      onSpoil(item);
    } else {
      onDelete(item, 'SPOILED');
    }
  };

  return (
    <div className="relative rounded-[20px] border border-white/[0.06] bg-[#151A17] px-3.5 py-3 transition-colors hover:border-white/[0.11]">
      <div className="flex items-center gap-3.5">
        {/* Left: Square Rounded Storage Icon Tinted by Freshness */}
        <div
          className={cn(
            'flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] border',
            tone.iconBoxClass
          )}
          title={
            item.location === 'Freezer'
              ? 'Морозилка'
              : item.location === 'Pantry'
                ? 'Комора'
                : 'Холодильник'
          }
        >
          {renderLocationIcon()}
        </div>

        {/* Middle: Crisp Product Name + Single-Line Metadata */}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 min-w-0">
            <div
              className={cn(
                'truncate text-sm font-semibold',
                item.freshnessStatus === 'EXPIRED' ? 'text-[#8D9B93]' : 'text-[#F3F6F4]'
              )}
            >
              {item.productName}
            </div>
            {(isOpened || isApproximate) && (
              <span className="shrink-0 inline-flex items-center rounded-full border border-[#52D6A8]/20 bg-[#52D6A8]/[0.10] px-1.5 py-0.5 text-[10px] font-medium leading-none text-[#52D6A8]">
                Початий
              </span>
            )}
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 text-xs text-[#8D9B93] tabular-nums-clean">
            <span className={cn('h-1.5 w-1.5 rounded-full shrink-0', tone.dotClass)} aria-hidden="true" />
            <span className="truncate">
              {quantityLabel} • {expiryLabel}
            </span>
          </div>
        </div>

        {/* Right: Quick Finish (when opened), Eat Action & Overflow Menu */}
        <div className="flex shrink-0 items-center gap-1.5">
          {isOpened && onQuickFinish && (
            <button
              type="button"
              onClick={() => onQuickFinish(item)}
              aria-label={`Закінчився ${item.productName}`}
              title="Закінчився"
              className="inline-flex h-9 sm:h-8 items-center gap-1 rounded-full border border-white/[0.10] bg-[#181E1B] px-2.5 text-[11px] font-medium text-[#D7DFDA] transition-colors hover:border-[#52D6A8]/40 hover:bg-[#52D6A8]/10 hover:text-[#52D6A8] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#52D6A8]/50"
            >
              <CheckCheck className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden sm:inline">Закінчився</span>
            </button>
          )}

          {onEat && (
            <button
              type="button"
              onClick={() => onEat(item)}
              disabled={item.quantity <= 0}
              aria-label={`Зʼїсти ${item.productName}`}
              title="Зʼїсти"
              className="inline-flex h-11 w-11 sm:h-9 sm:w-9 items-center justify-center rounded-full border border-[#C8F560]/30 bg-[#C8F560]/10 text-[#C8F560] transition-colors hover:bg-[#C8F560]/20 hover:border-[#C8F560]/50 active:scale-[0.98] disabled:opacity-40 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#52D6A8]/50"
            >
              <Utensils className="h-3.5 w-3.5 shrink-0" />
            </button>
          )}

          <div className="relative" ref={menuRef}>
            <button
              type="button"
              onClick={() => setIsMenuOpen((prev) => !prev)}
              aria-label="Додаткові дії"
              aria-expanded={isMenuOpen}
              className="flex h-11 w-11 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-full border border-transparent text-[#7E8B84] transition-colors hover:border-white/[0.08] hover:bg-[#181E1B] hover:text-[#F3F6F4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#52D6A8]/50"
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>

            {isMenuOpen && (
              <div className="absolute right-0 top-full mt-1.5 z-30 w-48 rounded-2xl border border-white/[0.08] bg-[#181E1B]/95 backdrop-blur-xl p-1.5 shadow-[0_16px_40px_rgba(0,0,0,0.75)] animate-fade-in">
                {onToggleOpened && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsMenuOpen(false);
                      onToggleOpened(item, !isOpened);
                    }}
                    className="w-full flex items-center gap-2.5 px-3 min-h-[44px] sm:min-h-[36px] rounded-xl text-xs font-medium text-[#D7DFDA] hover:bg-white/[0.06] hover:text-[#F3F6F4] transition-colors text-left"
                  >
                    {isOpened ? (
                      <>
                        <PackageCheck className="h-3.5 w-3.5 text-[#8D9B93]" />
                        <span>Не початий</span>
                      </>
                    ) : (
                      <>
                        <PackageOpen className="h-3.5 w-3.5 text-[#52D6A8]" />
                        <span>Початий</span>
                      </>
                    )}
                  </button>
                )}

                {onEdit && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsMenuOpen(false);
                      onEdit(item);
                    }}
                    className="w-full flex items-center gap-2.5 px-3 min-h-[44px] sm:min-h-[36px] rounded-xl text-xs font-medium text-[#D7DFDA] hover:bg-white/[0.06] hover:text-[#F3F6F4] transition-colors text-left"
                  >
                    <Pencil className="h-3.5 w-3.5 text-[#8D9B93]" />
                    <span>Редагувати</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleSpoilClick}
                  className="w-full flex items-center gap-2.5 px-3 min-h-[44px] sm:min-h-[36px] rounded-xl text-xs font-medium text-[#EAB34B] hover:bg-[#EAB34B]/10 transition-colors text-left"
                >
                  <Minus className="h-3.5 w-3.5 text-[#EAB34B]" />
                  <span>Списати</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
