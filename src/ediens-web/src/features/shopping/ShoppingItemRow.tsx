import { ShoppingListItem } from '../../types/api';
import { cn } from '../../lib/utils';
import { Trash2, Check, User } from 'lucide-react';

export interface ShoppingItemRowProps {
  item: ShoppingListItem;
  onToggle: (id: string) => void;
  onDelete: (id: string) => void;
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

export function ShoppingItemRow({ item, onToggle, onDelete }: ShoppingItemRowProps) {
  const addedByName = item.addedByName?.trim();

  return (
    <div
      className={cn(
        'group flex items-center gap-3.5 rounded-[20px] border px-3.5 py-3 transition-colors',
        item.isPurchased
          ? 'border-white/[0.04] bg-[#121614] opacity-70 hover:opacity-90'
          : 'border-white/[0.06] bg-[#151A17] hover:border-white/[0.11]'
      )}
    >
      {/* Left: Circular Check Button (Lime-Mint Filled When Purchased) */}
      <button
        type="button"
        onClick={() => onToggle(item.id)}
        aria-pressed={item.isPurchased}
        aria-label={item.isPurchased ? 'Позначити як не куплене' : 'Позначити як куплене'}
        className={cn(
          'flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition-all duration-150 active:scale-[0.95] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#52D6A8]/50',
          item.isPurchased
            ? 'border-transparent bg-gradient-to-br from-[#C8F560] to-[#52D6A8] text-[#0A0D0B] shadow-sm shadow-[#52D6A8]/20'
            : 'border-white/[0.16] bg-[#181E1B] text-transparent hover:border-[#C8F560]/60'
        )}
      >
        <Check className="h-4 w-4 stroke-[2.75]" />
      </button>

      {/* Middle: Crisp Item Title + Quantity/Unit + Optional AddedBy Metadata */}
      <button
        type="button"
        onClick={() => onToggle(item.id)}
        className="min-w-0 flex-1 text-left focus:outline-none"
      >
        <div className="flex items-center gap-2 min-w-0">
          <div
            className={cn(
              'truncate text-sm font-semibold transition-colors',
              item.isPurchased ? 'line-through text-[#7E8B84]' : 'text-[#F3F6F4]'
            )}
          >
            {item.productName}
          </div>
          {item.isPurchased && item.isImportedToInventory && (
            <span className="shrink-0 rounded-full border border-[#52D6A8]/30 bg-[#52D6A8]/12 px-2 py-0.5 text-[10px] font-semibold text-[#52D6A8]">
              У запасах
            </span>
          )}
        </div>
        <div className="mt-0.5 flex items-center gap-1.5 text-xs text-[#8D9B93] tabular-nums-clean truncate">
          <span>
            {item.quantity} {formatUnit(item.unit)}
          </span>
          {addedByName && (
            <>
              <span aria-hidden="true">•</span>
              <span className="inline-flex items-center gap-1 text-[#7E8B84] truncate">
                <User className="h-3 w-3 shrink-0" />
                <span className="truncate">{addedByName}</span>
              </span>
            </>
          )}
        </div>
      </button>

      {/* Right: Clean Delete Icon */}
      <button
        type="button"
        onClick={() => onDelete(item.id)}
        aria-label={`Видалити ${item.productName}`}
        title="Видалити зі списку покупок"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#7E8B84] transition-colors hover:bg-[#E85D5D]/10 hover:text-[#E85D5D] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E85D5D]/50"
      >
        <Trash2 className="h-4 w-4" />
      </button>
    </div>
  );
}
