import React, { useState, useEffect } from 'react';
import { Modal } from '../../components/ui/Modal';
import { Button } from '../../components/ui/Button';
import { FilterChip } from '../../components/ui/Badge';
import { Input, FormField, FormLabel, FormError } from '../../components/ui/Input';
import { QuantityStepper } from '../../components/ui/QuantityStepper';
import { InventoryItem, StorageLocation } from '../../types/api';
import { ediensApi, EdiensApiError } from '../../api/client';
import { toEndOfDayUtcIso } from '../../lib/storageHeuristics';
import { Refrigerator, Archive, Snowflake, Calendar, Check, AlertCircle, PackageOpen, PackageCheck } from 'lucide-react';

export interface EditInventoryModalProps {
  isOpen: boolean;
  item: InventoryItem | null;
  onClose: () => void;
  onSave: (updatedItem: InventoryItem) => void;
  onShowToast: (title: string, desc: string, variant?: 'info' | 'success' | 'warning' | 'error') => void;
  onConflict?: (
    item: InventoryItem,
    serverQuantity: number,
    currentETag: string,
    attemptedQuantity: number,
    modifiedBy?: string
  ) => void;
}

function toDateInputValue(isoOrDate: string): string {
  if (!isoOrDate) return '';
  if (isoOrDate.includes('T')) {
    return isoOrDate.split('T')[0];
  }
  const d = new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return '';
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function EditInventoryModal({
  isOpen,
  item,
  onClose,
  onSave,
  onShowToast,
  onConflict,
}: EditInventoryModalProps) {
  const [location, setLocation] = useState<StorageLocation>('Fridge');
  const [quantity, setQuantity] = useState<string>('0');
  const [expiresAt, setExpiresAt] = useState<string>('');
  const [isOpened, setIsOpened] = useState<boolean>(false);
  const [errorQuantity, setErrorQuantity] = useState<string | null>(null);
  const [errorExpiresAt, setErrorExpiresAt] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (item) {
      setLocation(item.location);
      setQuantity(item.quantity.toString());
      setExpiresAt(item.expiresAt ? toDateInputValue(item.expiresAt) : '');
      setIsOpened(Boolean(item.openedAt));
      setErrorQuantity(null);
      setErrorExpiresAt(null);
      setSubmitError(null);
    }
  }, [item]);

  if (!item) return null;

  const handleAddDays = (days: number) => {
    const base = expiresAt ? new Date(`${expiresAt}T12:00:00`) : new Date();
    base.setDate(base.getDate() + days);
    const yyyy = base.getFullYear();
    const mm = String(base.getMonth() + 1).padStart(2, '0');
    const dd = String(base.getDate()).padStart(2, '0');
    setExpiresAt(`${yyyy}-${mm}-${dd}`);
    if (errorExpiresAt) setErrorExpiresAt(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorQuantity(null);
    setErrorExpiresAt(null);
    setSubmitError(null);

    const qtyNum = parseFloat(quantity);
    if (isNaN(qtyNum) || qtyNum < 0) {
      setErrorQuantity("Кількість не може бути від'ємною");
      return;
    }

    if (!expiresAt) {
      setErrorExpiresAt('Вкажіть термін придатності');
      return;
    }

    setIsSubmitting(true);
    try {
      const expirationDateIso = toEndOfDayUtcIso(expiresAt);
      const updated = await ediensApi.inventory.updateItem(
        item.id,
        {
          location,
          quantity: qtyNum,
          expiresAt: expirationDateIso,
          markOpened: isOpened,
        },
        item.etag
      );

      const locLabel = location === 'Freezer' ? 'Морозилка' : location === 'Pantry' ? 'Комора' : 'Холодильник';
      onShowToast(
        'Партію оновлено',
        `«${item.productName}» оновлено (${qtyNum} ${item.unit}, ${locLabel}).`,
        'success'
      );
      onSave(updated);
      onClose();
    } catch (err: unknown) {
      if (err instanceof EdiensApiError && err.status === 409) {
        const ext = err.problem?.extensions as Record<string, unknown> | undefined;
        const serverQty = typeof ext?.currentQuantity === 'number' ? ext.currentQuantity : item.quantity;
        const currentETag = typeof ext?.currentETag === 'string' ? ext.currentETag : item.etag;
        const rawModifiedBy = typeof ext?.lastModifiedBy === 'string' ? ext.lastModifiedBy : undefined;
        const modifiedBy =
          rawModifiedBy && rawModifiedBy !== 'HouseholdMember' ? rawModifiedBy : 'іншим учасником';

        onClose();
        if (onConflict) {
          onConflict(item, serverQty, currentETag, qtyNum, modifiedBy);
        } else {
          onShowToast('Дані продукту змінились', 'Партію було оновлено іншим учасником. Оновіть список.', 'warning');
        }
      } else {
        const msg = err instanceof EdiensApiError ? err.problem?.detail || err.message : 'Помилка оновлення партії';
        setSubmitError(msg);
        onShowToast('Помилка', msg, 'error');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={<span>Редагувати продукт</span>}
      description={`Оновіть кількість, зону зберігання або термін придатності для «${item.productName}».`}
      maxWidth="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4 pt-1">
        {/* Product Name Summary Pill */}
        <div className="px-4 py-3 rounded-2xl bg-[#111613] border border-white/[0.06] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[11px] font-medium text-[#7E8B84] uppercase tracking-[0.08em]">
              Продукт
            </div>
            <div className="text-sm font-semibold text-[#F3F6F4] mt-0.5 truncate">
              {item.productName}
            </div>
          </div>
          <span className="shrink-0 rounded-full bg-[#181E1B] border border-white/[0.08] px-3 py-1 text-xs font-mono font-semibold text-[#52D6A8]">
            {item.unit}
          </span>
        </div>

        {/* Location Selector */}
        <FormField>
          <FormLabel>Локація зберігання</FormLabel>
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            {(
              [
                { id: 'Fridge', label: 'Холодильник', icon: <Refrigerator className="h-3.5 w-3.5" /> },
                { id: 'Freezer', label: 'Морозилка', icon: <Snowflake className="h-3.5 w-3.5" /> },
                { id: 'Pantry', label: 'Комора', icon: <Archive className="h-3.5 w-3.5" /> },
              ] as const
            ).map((loc) => (
              <FilterChip
                key={loc.id}
                active={location === loc.id}
                icon={loc.icon}
                onClick={() => setLocation(loc.id)}
              >
                {loc.label}
              </FilterChip>
            ))}
          </div>
        </FormField>

        {/* Opened Status Toggle */}
        <FormField>
          <FormLabel>Стан упаковки</FormLabel>
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <FilterChip
              active={!isOpened}
              icon={<PackageCheck className="h-3.5 w-3.5" />}
              onClick={() => setIsOpened(false)}
            >
              Не початий
            </FilterChip>
            <FilterChip
              active={isOpened}
              icon={<PackageOpen className="h-3.5 w-3.5" />}
              onClick={() => setIsOpened(true)}
            >
              Початий
            </FilterChip>
          </div>
        </FormField>

        {/* Quantity */}
        <FormField>
          <FormLabel htmlFor="edit-quantity" required>
            Точна кількість ({item.unit})
          </FormLabel>
          <QuantityStepper
            id="edit-quantity"
            unit={item.unit}
            min={0}
            value={quantity}
            error={errorQuantity || undefined}
            onChange={(val) => {
              setQuantity(val);
              if (errorQuantity) setErrorQuantity(null);
              if (submitError) setSubmitError(null);
            }}
            placeholder="0"
            suffix={item.unit}
          />
          {parseFloat(quantity) === 0 && (
            <p className="text-[11px] text-[#EAB34B] pt-0.5">
              При кількості 0 партія буде автоматично списана та видалена зі складу.
            </p>
          )}
          <FormError message={errorQuantity} />
        </FormField>

        {/* Expiration Date */}
        <FormField>
          <FormLabel htmlFor="edit-expires-at" required>
            Термін придатності
          </FormLabel>
          <Input
            id="edit-expires-at"
            pill
            type="date"
            value={expiresAt}
            error={errorExpiresAt || undefined}
            onChange={(e) => {
              setExpiresAt(e.target.value);
              if (errorExpiresAt) setErrorExpiresAt(null);
              if (submitError) setSubmitError(null);
            }}
            prefixIcon={<Calendar className="h-4 w-4 text-[#7E8B84]" />}
            className="font-mono text-sm [color-scheme:dark]"
          />
          <div className="flex flex-wrap items-center gap-2 pt-1.5">
            <span className="text-[11px] text-[#7E8B84]">Зсунути:</span>
            {[
              { label: '+1 д', days: 1 },
              { label: '+3 д', days: 3 },
              { label: '+7 д', days: 7 },
              { label: '+30 д', days: 30 },
            ].map((preset) => (
              <FilterChip
                key={preset.label}
                onClick={() => handleAddDays(preset.days)}
                className="h-8 px-3 text-xs font-mono"
              >
                {preset.label}
              </FilterChip>
            ))}
          </div>
          <FormError message={errorExpiresAt} />
        </FormField>

        {submitError && (
          <div
            role="alert"
            className="text-xs px-3.5 py-2.5 rounded-2xl border bg-[#E85D5D]/[0.10] border-[#E85D5D]/25 text-[#F3A2A2] flex items-center gap-2"
          >
            <AlertCircle className="h-4 w-4 text-[#E85D5D] shrink-0" />
            <span>{submitError}</span>
          </div>
        )}

        {/* Single Full-Width Lime-Mint Primary CTA */}
        <div className="pt-2">
          <Button
            variant="primary"
            size="pill-lg"
            type="submit"
            loading={isSubmitting}
            icon={<Check className="h-4 w-4" />}
            className="w-full"
          >
            {isSubmitting ? 'Збереження...' : 'Зберегти зміни'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
