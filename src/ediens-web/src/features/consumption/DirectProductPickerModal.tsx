import { useEffect, useMemo, useState } from 'react';
import { Apple, Loader2, Package } from 'lucide-react';
import { InventoryItem } from '../../types/api';
import { DirectProductTarget } from '../../types/modals';
import { ediensApi } from '../../api/client';
import { Modal } from '../../components/ui/Modal';
import { Button } from '../../components/ui/Button';
import { PillSearchInput } from '../../components/ui/Input';
import { FreshnessBadge } from '../../components/ui/Badge';

export interface DirectProductPickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  inventoryItems: InventoryItem[];
  onSelectProduct: (target: DirectProductTarget) => void;
}

export function DirectProductPickerModal({
  isOpen,
  onClose,
  inventoryItems,
  onSelectProduct,
}: DirectProductPickerModalProps) {
  const [query, setQuery] = useState('');
  const [loadingItemId, setLoadingItemId] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setLoadingItemId(null);
    }
  }, [isOpen]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    const sorted = [...inventoryItems]
      .filter((item) => item.quantity > 0)
      .sort((a, b) => a.daysUntilExpiration - b.daysUntilExpiration);

    if (!q) return sorted;
    return sorted.filter((item) => item.productName.toLowerCase().includes(q));
  }, [inventoryItems, query]);

  const handlePickInventoryItem = async (item: InventoryItem) => {
    setLoadingItemId(item.id);
    try {
      const results = await ediensApi.products.search(item.productName, 5);
      const matched =
        (item.productId && results.find((p) => p.id === item.productId)) ||
        results.find((p) => p.name.toLowerCase() === item.productName.toLowerCase()) ||
        results[0];

      onSelectProduct({
        kind: 'direct-product',
        productId: matched?.id ?? item.productId ?? null,
        inventoryItemId: item.id,
        productName: item.productName,
        availableQuantity: item.quantity,
        unit: item.unit,
        caloriesPer100g: matched?.caloriesPer100g ?? 0,
        proteinPer100g: matched?.proteinPer100g ?? 0,
        fatPer100g: matched?.fatPer100g ?? 0,
        carbsPer100g: matched?.carbsPer100g ?? 0,
      });
    } catch {
      onSelectProduct({
        kind: 'direct-product',
        productId: item.productId ?? null,
        inventoryItemId: item.id,
        productName: item.productName,
        availableQuantity: item.quantity,
        unit: item.unit,
        caloriesPer100g: 0,
        proteinPer100g: 0,
        fatPer100g: 0,
        carbsPer100g: 0,
      });
    } finally {
      setLoadingItemId(null);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="md"
      title="Зʼїсти продукт із запасів"
      description="Оберіть продукт, щоб списати порцію та додати макроси до щоденника"
      footer={
        <Button variant="ghost" size="sm" onClick={onClose}>
          Скасувати
        </Button>
      }
    >
      <div className="space-y-3.5">
        <PillSearchInput
          placeholder="Пошук продукту в запасах..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Пошук продукту в запасах"
        />

        {filteredItems.length === 0 ? (
          <div className="rounded-[20px] border border-dashed border-white/[0.08] bg-[#151A17]/60 p-6 text-center space-y-2">
            <div className="mx-auto h-10 w-10 rounded-2xl bg-[#181E1B] border border-white/[0.06] flex items-center justify-center text-[#7E8B84]">
              <Package className="h-5 w-5" />
            </div>
            <div className="text-sm font-medium text-[#D7DFDA]">
              {query.trim() ? 'Продуктів не знайдено' : 'Запаси порожні'}
            </div>
            <p className="text-xs text-[#7E8B84]">
              Додайте продукти до інвентаря, щоб швидко списувати їх як перекус або прийом їжі.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {filteredItems.map((item) => {
              const isPicking = loadingItemId === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={Boolean(loadingItemId)}
                  onClick={() => handlePickInventoryItem(item)}
                  className="w-full flex items-center justify-between gap-3 rounded-[18px] border border-white/[0.06] bg-[#151A17] px-3.5 py-2.5 text-left hover:border-[#52D6A8]/35 hover:bg-[#181E1B] disabled:opacity-60 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="h-9 w-9 rounded-xl bg-[#52D6A8]/10 border border-[#52D6A8]/20 flex items-center justify-center text-[#52D6A8] shrink-0">
                      {isPicking ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Apple className="h-4 w-4" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-[#F3F6F4] truncate">
                        {item.productName}
                      </div>
                      <div className="text-xs font-mono text-[#8D9B93] tabular-nums">
                        {item.quantity} {item.unit}
                      </div>
                    </div>
                  </div>

                  <FreshnessBadge
                    status={item.freshnessStatus}
                    days={item.daysUntilExpiration}
                    className="shrink-0"
                  />
                </button>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}
