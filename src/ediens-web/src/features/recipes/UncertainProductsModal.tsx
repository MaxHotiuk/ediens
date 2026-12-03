import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, Loader2, ShoppingCart } from 'lucide-react';
import { Modal } from '../../components/ui/Modal';
import { Button } from '../../components/ui/Button';
import { EdiensApiError, ediensApi, generateUuid } from '../../api/client';
import { IngredientAvailabilityStatus } from '../../types/api';
import { cn } from '../../lib/utils';

export interface UncertainIngredientItem {
  productId?: string | null;
  productName: string;
  availabilityStatus?: IngredientAvailabilityStatus;
}

export function extractUncertainIngredients(
  ingredients: UncertainIngredientItem[]
): UncertainIngredientItem[] {
  const seen = new Set<string>();
  const result: UncertainIngredientItem[] = [];

  for (const ing of ingredients) {
    if (ing.availabilityStatus !== 'AvailableUncertain') continue;
    const key = (ing.productId || ing.productName).trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push({
      productId: ing.productId ?? null,
      productName: ing.productName,
      availabilityStatus: ing.availabilityStatus,
    });
  }

  return result;
}

export interface UncertainProductsModalProps {
  isOpen: boolean;
  onClose: () => void;
  householdId: string;
  uncertainIngredients: UncertainIngredientItem[];
  onShowToast: (
    title: string,
    desc: string,
    variant?: 'info' | 'success' | 'warning' | 'error'
  ) => void;
}

export function UncertainProductsModal({
  isOpen,
  onClose,
  householdId,
  uncertainIngredients,
  onShowToast,
}: UncertainProductsModalProps) {
  const [isLoadingList, setIsLoadingList] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [inListKeys, setInListKeys] = useState<Set<string>>(new Set());
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());

  const itemsWithKey = useMemo(
    () =>
      uncertainIngredients.map((ing) => ({
        ...ing,
        key: (ing.productId || ing.productName).trim().toLowerCase(),
        normalizedName: ing.productName.trim().toLowerCase(),
      })),
    [uncertainIngredients]
  );

  useEffect(() => {
    if (!isOpen || itemsWithKey.length === 0) return;
    let cancelled = false;

    const loadShoppingList = async () => {
      setIsLoadingList(true);
      try {
        const list = await ediensApi.shoppingList.getItems(householdId);
        if (cancelled) return;
        const activeNames = new Set(
          list
            .filter((item) => !item.isPurchased)
            .map((item) => item.productName.trim().toLowerCase())
        );
        const alreadyInList = new Set<string>();
        const initialSelected = new Set<string>();

        for (const item of itemsWithKey) {
          if (activeNames.has(item.normalizedName)) {
            alreadyInList.add(item.key);
          } else {
            initialSelected.add(item.key);
          }
        }

        setInListKeys(alreadyInList);
        setSelectedKeys(initialSelected);
      } catch {
        if (cancelled) return;
        setInListKeys(new Set());
        setSelectedKeys(new Set(itemsWithKey.map((i) => i.key)));
      } finally {
        if (!cancelled) {
          setIsLoadingList(false);
        }
      }
    };

    void loadShoppingList();
    return () => {
      cancelled = true;
    };
  }, [isOpen, householdId, itemsWithKey]);

  const toggleItem = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const handleAddSelected = async () => {
    const chosen = itemsWithKey.filter((item) => selectedKeys.has(item.key));
    if (chosen.length === 0) {
      onClose();
      return;
    }

    setIsSubmitting(true);
    try {
      const now = new Date().toISOString();
      await ediensApi.shoppingList.sync(householdId, {
        clientChanges: chosen.map((item) => ({
          id: generateUuid(),
          productName: item.productName,
          quantity: 1,
          unit: 'pcs',
          isPurchased: false,
          clientUpdatedAt: now,
        })),
      });

      onShowToast(
        'Додано до списку покупок',
        `${chosen.length} продукт(ів) додано до списку покупок.`,
        'success'
      );
      window.dispatchEvent(new CustomEvent('ediens:refresh-data'));
      onClose();
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError
          ? err.problem?.detail || err.message
          : 'Не вдалося додати продукти до списку покупок';
      onShowToast('Помилка', msg, 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="md"
      title={
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-amber-400/25 bg-amber-400/12 text-amber-300">
            <AlertTriangle className="h-4 w-4" />
          </span>
          <span className="text-[#F3F6F4]">
            Ці продукти можуть бути потрібні? Додати їх у список покупок?
          </span>
        </div>
      }
      description="Деякі інгредієнти вже початі або мають приблизний залишок."
      footer={
        <div className="flex w-full items-center justify-end gap-2.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onClose}
            disabled={isSubmitting}
          >
            Пропустити
          </Button>
          <Button
            type="button"
            variant="primary"
            size="md"
            loading={isSubmitting}
            disabled={isLoadingList || selectedKeys.size === 0}
            icon={<ShoppingCart className="h-4 w-4" />}
            onClick={handleAddSelected}
          >
            Додати вибрані
          </Button>
        </div>
      }
    >
      {isLoadingList ? (
        <div className="flex items-center justify-center gap-2 py-6 text-xs text-[#7E8B84]">
          <Loader2 className="h-4 w-4 animate-spin text-[#C8F560]" />
          <span>Перевірка списку покупок...</span>
        </div>
      ) : (
        <div className="space-y-2">
          {itemsWithKey.map((item) => {
            const isChecked = selectedKeys.has(item.key);
            const alreadyInList = inListKeys.has(item.key);

            return (
              <div
                key={item.key}
                className={cn(
                  'flex items-center justify-between gap-3 rounded-[18px] border px-3.5 py-2.5 transition-colors',
                  isChecked
                    ? 'border-[#C8F560]/35 bg-[#181E1B]'
                    : 'border-white/[0.06] bg-[#151A17]'
                )}
              >
                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={isChecked}
                    onChange={() => toggleItem(item.key)}
                    className="sr-only"
                  />
                  <span
                    className={cn(
                      'flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors',
                      isChecked
                        ? 'border-[#C8F560] bg-[#C8F560] text-[#0D100E]'
                        : 'border-white/25 bg-[#111513]'
                    )}
                    aria-hidden="true"
                  >
                    {isChecked && <Check className="h-3 w-3 stroke-[3]" />}
                  </span>
                  <span className="truncate text-sm font-medium text-[#F3F6F4]">
                    {item.productName}
                  </span>
                </label>

                <div className="flex shrink-0 items-center gap-2">
                  {alreadyInList ? (
                    <>
                      <span className="rounded-full border border-white/[0.08] bg-[#181E1B] px-2 py-0.5 text-[10px] font-medium text-[#A8B5AE]">
                        Вже у списку
                      </span>
                      <button
                        type="button"
                        onClick={() => toggleItem(item.key)}
                        className={cn(
                          'text-[11px] font-medium underline-offset-2 transition-colors hover:underline',
                          isChecked ? 'text-[#C8F560]' : 'text-[#A8B5AE] hover:text-[#F3F6F4]'
                        )}
                      >
                        {isChecked ? 'Вибрано (1 шт.)' : 'Все одно додати'}
                      </button>
                    </>
                  ) : (
                    <span className="text-xs text-[#7E8B84] tabular-nums">1 шт.</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Modal>
  );
}
