import { useEffect, useRef, useState } from 'react';
import { FreshnessStatus, InventoryItem } from '../../types/api';
import { Button } from '../../components/ui/Button';
import { cn } from '../../lib/utils';
import {
  Minus,
  Trash2,
  Check,
  Refrigerator,
  Archive,
  Snowflake,
  Pencil,
  AlertOctagon,
  MoreHorizontal,
  X,
  Utensils,
} from 'lucide-react';

export interface InventoryItemCardProps {
  item: InventoryItem;
  onEat?: (item: InventoryItem) => void;
  onConsume: (item: InventoryItem, delta: number) => void;
  onDelete: (item: InventoryItem, reason?: string) => void;
  onEdit?: (item: InventoryItem) => void;
  onSpoil?: (item: InventoryItem) => void;
}

function isFractionalUnit(unit: string, quantity: number): boolean {
  const normalized = unit.trim().toLowerCase();
  return normalized === 'kg' || normalized === 'l' || !Number.isInteger(quantity);
}

function getDefaultConsumeStep(unit: string, quantity: number): number {
  const normalized = unit.trim().toLowerCase();
  if (normalized === 'pcs') return Math.min(1, quantity);
  if (normalized === 'kg' || normalized === 'l') return Math.min(0.5, quantity);
  if (normalized === 'ml') return Math.min(200, quantity);
  return Math.min(100, quantity);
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
  onConsume,
  onDelete,
  onEdit,
  onSpoil,
}: InventoryItemCardProps) {
  const [isConsuming, setIsConsuming] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [consumeInput, setConsumeInput] = useState<string>(() =>
    String(getDefaultConsumeStep(item.unit, item.quantity))
  );
  const menuRef = useRef<HTMLDivElement>(null);

  const allowFractional = isFractionalUnit(item.unit, item.quantity);
  const unitLabel = formatUnit(item.unit);
  const tone = getFreshnessTone(item.freshnessStatus);
  const expiryLabel = formatExpiryLabel(
    item.expiresAt,
    item.freshnessStatus,
    item.daysUntilExpiration
  );

  useEffect(() => {
    setConsumeInput(String(getDefaultConsumeStep(item.unit, item.quantity)));
  }, [item.unit, item.quantity]);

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

  const parsedConsumeAmount = parseFloat(consumeInput);
  const isValidConsumeAmount =
    Number.isFinite(parsedConsumeAmount) &&
    parsedConsumeAmount > 0 &&
    parsedConsumeAmount <= item.quantity;

  const handleQuickDeduct = () => {
    if (!isValidConsumeAmount) return;
    onConsume(item, -parsedConsumeAmount);
    setIsConsuming(false);
  };

  const handleSpoilClick = () => {
    setIsMenuOpen(false);
    if (onSpoil) {
      onSpoil(item);
    } else {
      onDelete(item, 'SPOILED');
    }
  };

  const handleManualDeleteClick = () => {
    setIsMenuOpen(false);
    onDelete(item, 'MANUAL');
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
          <div
            className={cn(
              'truncate text-sm font-semibold',
              item.freshnessStatus === 'EXPIRED' ? 'text-[#8D9B93]' : 'text-[#F3F6F4]'
            )}
          >
            {item.productName}
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 text-xs text-[#8D9B93] tabular-nums-clean">
            <span className={cn('h-1.5 w-1.5 rounded-full shrink-0', tone.dotClass)} aria-hidden="true" />
            <span className="truncate">
              {item.quantity} {unitLabel} • {expiryLabel}
            </span>
          </div>
        </div>

        {/* Right: Eat Action + Quick-Deduct Trigger + Overflow Menu */}
        <div className="flex shrink-0 items-center gap-1.5">
          {onEat && (
            <button
              type="button"
              onClick={() => onEat(item)}
              disabled={item.quantity <= 0}
              aria-label={`Зʼїсти ${item.productName}`}
              title={`Зʼїсти ${item.productName}`}
              className="inline-flex h-11 sm:h-9 items-center justify-center gap-1.5 rounded-full border border-[#C8F560]/30 bg-[#C8F560]/10 px-3 text-xs font-medium text-[#C8F560] transition-colors hover:bg-[#C8F560]/20 hover:border-[#C8F560]/50 active:scale-[0.98] disabled:opacity-40 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#52D6A8]/50"
            >
              <Utensils className="h-3.5 w-3.5 shrink-0" />
              <span>Зʼїсти</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setIsConsuming((prev) => !prev)}
            aria-expanded={isConsuming}
            aria-label={`Швидко списати ${item.productName}`}
            title="Швидко списати"
            className={cn(
              'inline-flex h-11 w-11 sm:h-9 sm:w-9 items-center justify-center rounded-full border text-xs font-medium transition-colors active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#52D6A8]/50',
              isConsuming
                ? 'border-[#C8F560]/45 bg-[#C8F560]/15 text-[#C8F560]'
                : 'border-white/[0.08] bg-[#181E1B] text-[#D7DFDA] hover:border-[#C8F560]/40 hover:text-[#C8F560]'
            )}
          >
            <Minus className="h-3.5 w-3.5 shrink-0" />
          </button>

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
              <div className="absolute right-0 top-full mt-1.5 z-30 w-44 rounded-2xl border border-white/[0.08] bg-[#181E1B]/95 backdrop-blur-xl p-1.5 shadow-[0_16px_40px_rgba(0,0,0,0.75)] animate-fade-in">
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
                  <AlertOctagon className="h-3.5 w-3.5 text-[#EAB34B]" />
                  <span>Зіпсовано</span>
                </button>

                <button
                  type="button"
                  onClick={handleManualDeleteClick}
                  className="w-full flex items-center gap-2.5 px-3 min-h-[44px] sm:min-h-[36px] rounded-xl text-xs font-medium text-[#E85D5D] hover:bg-[#E85D5D]/10 transition-colors text-left"
                >
                  <Trash2 className="h-3.5 w-3.5 text-[#E85D5D]" />
                  <span>Видалити</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Inline Touch-Friendly Quick-Deduct Drawer */}
      {isConsuming && (
        <div className="mt-3 pt-3 border-t border-white/[0.06] flex flex-wrap items-center gap-2 animate-fade-in">
          <label className="sr-only" htmlFor={`consume-${item.id}`}>
            Списати кількість
          </label>
          <div className="relative flex-1 min-w-[120px] flex items-center">
            <input
              id={`consume-${item.id}`}
              type="number"
              min={allowFractional ? '0.01' : '1'}
              max={item.quantity}
              step={allowFractional ? 'any' : '1'}
              value={consumeInput}
              onChange={(e) => setConsumeInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleQuickDeduct();
                } else if (e.key === 'Escape') {
                  setIsConsuming(false);
                }
              }}
              className="w-full h-11 sm:h-9 rounded-full bg-[#111613] border border-white/[0.08] pl-4 pr-11 text-sm font-mono text-[#F3F6F4] outline-none focus:border-[#52D6A8]/50 focus:ring-2 focus:ring-[#52D6A8]/15"
            />
            <span className="absolute right-3.5 text-xs font-mono text-[#7E8B84] pointer-events-none">
              {unitLabel}
            </span>
          </div>

          <Button
            variant="primary"
            size="sm"
            icon={<Check className="h-3.5 w-3.5" />}
            className="h-11 sm:h-9 px-4"
            onClick={handleQuickDeduct}
            disabled={!isValidConsumeAmount}
          >
            Списати
          </Button>

          <button
            type="button"
            onClick={() => setIsConsuming(false)}
            aria-label="Скасувати"
            className="flex h-11 w-11 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-full border border-white/[0.08] bg-[#181E1B] text-[#8D9B93] hover:text-[#F3F6F4] hover:border-white/[0.14] transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
}
