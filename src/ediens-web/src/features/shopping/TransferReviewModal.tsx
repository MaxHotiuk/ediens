import React, { useState, useEffect } from 'react';
import { ShoppingListItem, StorageLocation } from '../../types/api';
import { getSmartStorageDefaults, toEndOfDayUtcIso } from '../../lib/storageHeuristics';
import { Modal } from '../../components/ui/Modal';
import { Button } from '../../components/ui/Button';
import { FilterChip } from '../../components/ui/Badge';
import { Input } from '../../components/ui/Input';
import { PackageCheck, Snowflake, Refrigerator, Archive, Calendar } from 'lucide-react';

export interface TransferItemConfig {
  itemId: string;
  productName: string;
  quantity: number;
  unit: string;
  location: StorageLocation;
  expiresAt: string;
  shelfLifeDays: number;
  zoneLabel: string;
}

function formatLocationLabel(location: StorageLocation): string {
  switch (location) {
    case 'Freezer':
      return 'Морозилка';
    case 'Pantry':
      return 'Комора';
    default:
      return 'Холодильник';
  }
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

function addDaysStr(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export interface TransferReviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  items: ShoppingListItem[];
  onConfirm: (
    itemsToTransfer: Array<{
      itemId: string;
      location: StorageLocation;
      expiresAt: string;
      quantity: number;
      unit: string;
    }>
  ) => Promise<void>;
  isSubmitting?: boolean;
}

export function TransferReviewModal({
  isOpen,
  onClose,
  items,
  onConfirm,
  isSubmitting = false,
}: TransferReviewModalProps) {
  const [configs, setConfigs] = useState<TransferItemConfig[]>([]);

  useEffect(() => {
    if (isOpen) {
      const initialConfigs: TransferItemConfig[] = items.map((item) => {
        const smart = getSmartStorageDefaults(item.productName);
        return {
          itemId: item.id,
          productName: item.productName,
          quantity: item.quantity,
          unit: item.unit,
          location: smart.location,
          expiresAt: smart.expiryDateStr,
          shelfLifeDays: smart.shelfLifeDays,
          zoneLabel: `${formatLocationLabel(smart.location)} (+${smart.shelfLifeDays} дн)`,
        };
      });
      setConfigs(initialConfigs);
    }
  }, [isOpen, items]);

  const handleLocationChange = (itemId: string, newLocation: StorageLocation) => {
    setConfigs((prev) =>
      prev.map((cfg) => {
        if (cfg.itemId !== itemId) return cfg;
        let days = cfg.shelfLifeDays;
        if (newLocation === 'Freezer' && cfg.location !== 'Freezer') days = 180;
        else if (newLocation === 'Pantry' && cfg.location !== 'Pantry') days = 90;
        else if (newLocation === 'Fridge' && cfg.location !== 'Fridge') days = 4;

        return {
          ...cfg,
          location: newLocation,
          shelfLifeDays: days,
          expiresAt: addDaysStr(days),
          zoneLabel: `${formatLocationLabel(newLocation)} (+${days} дн)`,
        };
      })
    );
  };

  const handleExpiryChange = (itemId: string, newExpiry: string) => {
    setConfigs((prev) =>
      prev.map((cfg) => (cfg.itemId === itemId ? { ...cfg, expiresAt: newExpiry } : cfg))
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload = configs.map((c) => ({
      itemId: c.itemId,
      location: c.location,
      expiresAt: toEndOfDayUtcIso(c.expiresAt),
      quantity: c.quantity,
      unit: c.unit,
    }));
    await onConfirm(payload);
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="2xl"
      title={
        <div className="flex items-center gap-2.5">
          <span className="h-8 w-8 rounded-full bg-[#52D6A8]/15 border border-[#52D6A8]/30 flex items-center justify-center shrink-0">
            <PackageCheck className="h-4 w-4 text-[#52D6A8]" />
          </span>
          <span>Перенести куплене в запаси</span>
        </div>
      }
      description="Перевірте зону зберігання та термін придатності перед додаванням на склад."
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-3 max-h-[55vh] overflow-y-auto pr-1">
          {configs.map((cfg) => (
            <div
              key={cfg.itemId}
              className="p-4 rounded-[20px] border border-white/[0.06] bg-[#151A17] space-y-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-semibold text-[#F3F6F4] text-sm truncate">
                    {cfg.productName}
                  </div>
                  <div className="text-xs text-[#8D9B93] mt-0.5 tabular-nums-clean">
                    {cfg.quantity} {formatUnit(cfg.unit)} • {cfg.zoneLabel}
                  </div>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                {/* Clean Zone FilterChips */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: 'Fridge', label: 'Холодильник', icon: <Refrigerator className="h-3.5 w-3.5" /> },
                      { id: 'Freezer', label: 'Морозилка', icon: <Snowflake className="h-3.5 w-3.5" /> },
                      { id: 'Pantry', label: 'Комора', icon: <Archive className="h-3.5 w-3.5" /> },
                    ] as const
                  ).map((zone) => (
                    <FilterChip
                      key={zone.id}
                      active={cfg.location === zone.id}
                      icon={zone.icon}
                      onClick={() => handleLocationChange(cfg.itemId, zone.id)}
                      className="h-8 px-3 text-xs"
                    >
                      {zone.label}
                    </FilterChip>
                  ))}
                </div>

                {/* Expiry Date Input */}
                <div className="w-full sm:w-44 shrink-0">
                  <Input
                    pill
                    type="date"
                    value={cfg.expiresAt}
                    onChange={(e) => handleExpiryChange(cfg.itemId, e.target.value)}
                    prefixIcon={<Calendar className="h-3.5 w-3.5 text-[#7E8B84]" />}
                    aria-label={`Термін придатності для ${cfg.productName}`}
                    className="h-9 py-1.5 text-xs font-mono [color-scheme:dark]"
                  />
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Single Full-Width Lime-Mint Primary CTA */}
        <div className="pt-2">
          <Button
            variant="primary"
            size="pill-lg"
            type="submit"
            loading={isSubmitting}
            icon={<PackageCheck className="h-4 w-4" />}
            disabled={configs.length === 0 || isSubmitting}
            className="w-full"
          >
            Підтвердити перенесення ({configs.length})
          </Button>
        </div>
      </form>
    </Modal>
  );
}
