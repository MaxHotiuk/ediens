import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  InventoryItem,
  StorageLocation,
  CreateInventoryItemRequest,
} from '../../types/api';
import { ediensApi, getActiveHouseholdId, EdiensApiError } from '../../api/client';
import { InventoryItemCard } from './InventoryItemCard';
import { AddInventoryModal } from './AddInventoryModal';
import { EditInventoryModal } from './EditInventoryModal';
import { ConflictResolutionModal } from '../../components/ui/ConflictResolutionModal';
import { Button } from '../../components/ui/Button';
import { FilterChip } from '../../components/ui/Badge';
import { PillSearchInput, Select } from '../../components/ui/Input';
import { Card, CardContent } from '../../components/ui/Card';
import { cn } from '../../lib/utils';
import {
  Plus,
  Refrigerator,
  Archive,
  Snowflake,
  RefreshCw,
} from 'lucide-react';

export interface InventoryDashboardProps {
  householdId?: string;
  onShowToast: (title: string, desc: string, variant?: 'info' | 'success' | 'warning' | 'error') => void;
}

type FreshnessFilter = 'ALL' | 'CRITICAL' | 'EXPIRING_SOON' | 'FRESH' | 'EXPIRED';

const INVENTORY_EVENT_SOURCE = 'inventory-dashboard';

export function InventoryDashboard({ householdId, onShowToast }: InventoryDashboardProps) {
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [selectedLocation, setSelectedLocation] = useState<StorageLocation | 'All'>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [freshnessFilter, setFreshnessFilter] = useState<FreshnessFilter>('ALL');
  const [sortBy, setSortBy] = useState<'EXPIRY' | 'NAME' | 'QUANTITY'>('EXPIRY');
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);

  // 409 Conflict Modal State
  const [conflictItem, setConflictItem] = useState<{
    item: InventoryItem;
    serverQuantity: number;
    currentETag: string;
    attemptedQuantity: number;
    modifiedBy?: string;
  } | null>(null);

  const resolveHouseholdId = useCallback(
    () => householdId || getActiveHouseholdId(),
    [householdId]
  );

  const notifyInventoryUpdated = useCallback(() => {
    window.dispatchEvent(
      new CustomEvent('ediens:inventory-updated', {
        detail: { source: INVENTORY_EVENT_SOURCE },
      })
    );
  }, []);

  const loadItems = useCallback(async () => {
    setIsLoading(true);
    try {
      const data = await ediensApi.inventory.getItems({
        householdId: resolveHouseholdId(),
      });
      setItems(data);
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError
          ? err.problem?.detail || err.message
          : 'Не вдалося завантажити запаси із сервера';
      onShowToast('Помилка завантаження', msg, 'error');
    } finally {
      setIsLoading(false);
    }
  }, [resolveHouseholdId, onShowToast]);

  useEffect(() => {
    loadItems();
  }, [loadItems]);

  useEffect(() => {
    const handleInventoryRefresh = (event: Event) => {
      const custom = event as CustomEvent<{ source?: string }>;
      if (custom.detail?.source === INVENTORY_EVENT_SOURCE) return;
      loadItems();
    };
    const handleDataRefresh = () => {
      loadItems();
    };
    const handleQuickAction = (event: Event) => {
      const custom = event as CustomEvent<{ action?: string } | string>;
      const action = typeof custom.detail === 'string' ? custom.detail : custom.detail?.action;
      if (action === 'add-inventory') {
        setIsAddModalOpen(true);
      }
    };

    window.addEventListener('ediens:inventory-updated', handleInventoryRefresh);
    window.addEventListener('ediens:refresh-data', handleDataRefresh);
    window.addEventListener('ediens:quick-action', handleQuickAction);
    return () => {
      window.removeEventListener('ediens:inventory-updated', handleInventoryRefresh);
      window.removeEventListener('ediens:refresh-data', handleDataRefresh);
      window.removeEventListener('ediens:quick-action', handleQuickAction);
    };
  }, [loadItems]);

  // Storage counts across all items
  const locationCounts = useMemo(
    () => ({
      All: items.length,
      Fridge: items.filter((i) => i.location === 'Fridge').length,
      Freezer: items.filter((i) => i.location === 'Freezer').length,
      Pantry: items.filter((i) => i.location === 'Pantry').length,
    }),
    [items]
  );

  // Items scoped by active storage location for accurate freshness counts
  const locationScopedItems = useMemo(
    () =>
      selectedLocation === 'All'
        ? items
        : items.filter((i) => i.location === selectedLocation),
    [items, selectedLocation]
  );

  const freshnessCounts = useMemo(
    () => ({
      ALL: locationScopedItems.length,
      CRITICAL: locationScopedItems.filter((i) => i.freshnessStatus === 'CRITICAL').length,
      EXPIRING_SOON: locationScopedItems.filter((i) => i.freshnessStatus === 'EXPIRING_SOON').length,
      FRESH: locationScopedItems.filter((i) => i.freshnessStatus === 'FRESH').length,
      EXPIRED: locationScopedItems.filter((i) => i.freshnessStatus === 'EXPIRED').length,
    }),
    [locationScopedItems]
  );

  // Filtered & Sorted items
  const filteredItems = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return locationScopedItems
      .filter((item) => {
        if (freshnessFilter === 'ALL') return true;
        return item.freshnessStatus === freshnessFilter;
      })
      .filter((item) => !query || item.productName.toLowerCase().includes(query))
      .sort((a, b) => {
        if (sortBy === 'NAME') {
          return a.productName.localeCompare(b.productName, 'uk');
        }
        if (sortBy === 'QUANTITY') {
          return b.quantity - a.quantity;
        }
        return new Date(a.expiresAt).getTime() - new Date(b.expiresAt).getTime();
      });
  }, [locationScopedItems, freshnessFilter, searchQuery, sortBy]);

  const extractModifiedBy = (ext?: Record<string, unknown>): string => {
    const raw = typeof ext?.lastModifiedBy === 'string' ? ext.lastModifiedBy : undefined;
    if (!raw || raw === 'HouseholdMember') return 'іншим учасником';
    return raw;
  };

  const handleInsufficientStockError = (item: InventoryItem, err: EdiensApiError) => {
    const ext = err.problem?.extensions as Record<string, unknown> | undefined;
    const available = typeof ext?.currentQuantity === 'number' ? ext.currentQuantity : item.quantity;
    const requested = typeof ext?.requestedDeduction === 'number' ? ext.requestedDeduction : undefined;
    const unit = typeof ext?.unit === 'string' ? ext.unit : item.unit;

    const desc =
      requested !== undefined
        ? `Неможливо списати ${requested} ${unit} з «${item.productName}»: доступно лише ${available} ${unit}.`
        : `Недостатньо продукту «${item.productName}»: доступно ${available} ${unit}.`;

    onShowToast('Недостатній запас', desc, 'warning');
  };

  const handleConsume = async (item: InventoryItem, delta: number) => {
    try {
      const updated = await ediensApi.inventory.updateQuantity(
        item.id,
        { quantityDelta: delta, markOpened: false },
        item.etag
      );
      if (updated.quantity === 0) {
        setItems((prev) => prev.filter((i) => i.id !== item.id));
        onShowToast(
          'Продукт повністю спожито',
          `«${item.productName}» списано до 0 і видалено зі складу.`,
          'info'
        );
      } else {
        setItems((prev) => prev.map((i) => (i.id === item.id ? updated : i)));
        onShowToast(
          'Продукт спожито',
          `Списано ${Math.abs(delta)} ${item.unit} з «${item.productName}». Залишок: ${updated.quantity} ${updated.unit}.`,
          'success'
        );
      }
      notifyInventoryUpdated();
    } catch (err: unknown) {
      if (err instanceof EdiensApiError && err.status === 409) {
        const ext = err.problem?.extensions as Record<string, unknown> | undefined;
        const serverQty = typeof ext?.currentQuantity === 'number' ? ext.currentQuantity : item.quantity;
        const currentETag = typeof ext?.currentETag === 'string' ? ext.currentETag : item.etag;

        setConflictItem({
          item,
          serverQuantity: serverQty,
          currentETag,
          attemptedQuantity: Math.max(0, item.quantity + delta),
          modifiedBy: extractModifiedBy(ext),
        });
        onShowToast(
          'Дані продукту змінились',
          'Продукт було оновлено іншим учасником. Оберіть дію у вікні узгодження.',
          'warning'
        );
      } else if (
        err instanceof EdiensApiError &&
        (err.status === 422 || err.errorCode === 'INSUFFICIENT_INVENTORY')
      ) {
        handleInsufficientStockError(item, err);
      } else {
        const msg =
          err instanceof EdiensApiError ? err.problem?.detail || err.message : 'Помилка оновлення кількості';
        onShowToast('Помилка списання', msg, 'error');
      }
    }
  };

  const handleDelete = async (item: InventoryItem, reason = 'MANUAL') => {
    try {
      await ediensApi.inventory.deleteItem(item.id, reason);
      setItems((prev) => prev.filter((i) => i.id !== item.id));
      onShowToast('Партію видалено', `«${item.productName}» видалено зі складу.`, 'info');
      notifyInventoryUpdated();
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError ? err.problem?.detail || err.message : 'Помилка видалення партії';
      onShowToast('Помилка', msg, 'error');
    }
  };

  const handleSpoil = async (item: InventoryItem) => {
    try {
      await ediensApi.inventory.deleteItem(item.id, 'SPOILED');
      setItems((prev) => prev.filter((i) => i.id !== item.id));
      onShowToast('Списано як зіпсоване', `«${item.productName}» позначено як зіпсоване та видалено.`, 'warning');
      notifyInventoryUpdated();
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError
          ? err.problem?.detail || err.message
          : 'Помилка списання зіпсованого продукту';
      onShowToast('Помилка', msg, 'error');
    }
  };

  const handleAddItem = async (data: CreateInventoryItemRequest) => {
    const newItem = await ediensApi.inventory.addItem({
      ...data,
      householdId: data.householdId || resolveHouseholdId(),
    });
    setItems((prev) => [...prev, newItem]);
    const locLabel =
      data.location === 'Freezer' ? 'Морозилка' : data.location === 'Pantry' ? 'Комора' : 'Холодильник';
    onShowToast('Продукт додано', `«${data.productName}» додано в локацію «${locLabel}».`, 'success');
    notifyInventoryUpdated();
    await loadItems();
  };

  return (
    <div className="space-y-5 animate-fade-in">
      {/* Header & Primary Action */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#F3F6F4]">Запаси</h1>
          <p className="text-xs text-[#8D9B93] mt-0.5">
            Холодильник, морозилка та комора з контролем свіжості.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="icon"
            onClick={() => loadItems()}
            disabled={isLoading}
            aria-label="Оновити запаси"
            title="Оновити"
            className="h-10 w-10"
          >
            <RefreshCw className={cn('h-4 w-4 text-[#A8B5AE]', isLoading && 'animate-spin')} />
          </Button>

          <Button
            variant="primary"
            size="md"
            icon={<Plus className="h-4 w-4 stroke-[2.5]" />}
            onClick={() => setIsAddModalOpen(true)}
          >
            Додати продукт
          </Button>
        </div>
      </div>

      {/* Full-Width Pill Search */}
      <PillSearchInput
        placeholder="Пошук у запасах..."
        value={searchQuery}
        onChange={(e) => setSearchQuery(e.target.value)}
        aria-label="Пошук у запасах"
      />

      {/* Storage Location Pills & Freshness Filter Pills */}
      <div className="space-y-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
          <div className="flex items-center gap-2 overflow-x-auto pb-1 sm:pb-0 no-scrollbar">
            {(
              [
                { id: 'All', label: 'Всі', icon: null, count: locationCounts.All },
                {
                  id: 'Fridge',
                  label: 'Холодильник',
                  icon: <Refrigerator className="h-3.5 w-3.5" />,
                  count: locationCounts.Fridge,
                },
                {
                  id: 'Freezer',
                  label: 'Морозилка',
                  icon: <Snowflake className="h-3.5 w-3.5" />,
                  count: locationCounts.Freezer,
                },
                {
                  id: 'Pantry',
                  label: 'Комора',
                  icon: <Archive className="h-3.5 w-3.5" />,
                  count: locationCounts.Pantry,
                },
              ] as const
            ).map((tab) => (
              <FilterChip
                key={tab.id}
                active={selectedLocation === tab.id}
                icon={tab.icon}
                count={tab.count}
                onClick={() => setSelectedLocation(tab.id)}
              >
                {tab.label}
              </FilterChip>
            ))}
          </div>

          <div className="w-full sm:w-48 shrink-0">
            <Select
              pill
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'EXPIRY' | 'NAME' | 'QUANTITY')}
              aria-label="Сортування продуктів"
              className="h-9 py-1.5 text-xs"
            >
              <option value="EXPIRY">Спочатку спливаючі</option>
              <option value="NAME">За назвою (А–Я)</option>
              <option value="QUANTITY">За кількістю</option>
            </Select>
          </div>
        </div>

        {/* Freshness Status Filter Strip */}
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'ALL', label: 'Всі', count: freshnessCounts.ALL, dotColor: null },
              {
                id: 'CRITICAL',
                label: 'Критичні',
                count: freshnessCounts.CRITICAL,
                dotColor: 'bg-[#E85D5D]',
              },
              {
                id: 'EXPIRING_SOON',
                label: 'Спливають',
                count: freshnessCounts.EXPIRING_SOON,
                dotColor: 'bg-[#EAB34B]',
              },
              {
                id: 'FRESH',
                label: 'Свіжі',
                count: freshnessCounts.FRESH,
                dotColor: 'bg-[#52D6A8]',
              },
              {
                id: 'EXPIRED',
                label: 'Прострочені',
                count: freshnessCounts.EXPIRED,
                dotColor: 'bg-[#7E8B84]',
              },
            ] as const
          ).map((pill) => {
            const isActive = freshnessFilter === pill.id;
            return (
              <FilterChip
                key={pill.id}
                active={isActive}
                count={pill.count}
                icon={
                  pill.dotColor ? (
                    <span
                      className={cn(
                        'h-2 w-2 rounded-full',
                        pill.dotColor,
                        isActive && 'ring-1 ring-[#0A0D0B]/30'
                      )}
                      aria-hidden="true"
                    />
                  ) : undefined
                }
                onClick={() =>
                  setFreshnessFilter(pill.id !== 'ALL' && isActive ? 'ALL' : pill.id)
                }
              >
                {pill.label}
              </FilterChip>
            );
          })}
        </div>
      </div>

      {/* Content: Skeleton / Empty / Compact Rows */}
      {isLoading && items.length === 0 ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5" aria-label="Завантаження запасів">
          {[1, 2, 3, 4, 5, 6].map((idx) => (
            <div
              key={idx}
              className="flex items-center gap-3.5 rounded-[20px] border border-white/[0.06] bg-[#151A17] px-3.5 py-3 animate-pulse"
            >
              <div className="h-11 w-11 rounded-[14px] bg-[#1E2521] shrink-0" />
              <div className="flex-1 space-y-2">
                <div className="h-3.5 w-36 rounded-full bg-[#1E2521]" />
                <div className="h-3 w-24 rounded-full bg-[#181E1B]" />
              </div>
              <div className="h-9 w-20 rounded-full bg-[#1E2521] shrink-0" />
            </div>
          ))}
        </div>
      ) : filteredItems.length === 0 ? (
        <Card className="text-center border-dashed border-white/[0.10] bg-[#121714]">
          <CardContent className="p-8 space-y-3">
            <div className="h-12 w-12 rounded-2xl bg-[#181E1B] border border-white/[0.06] flex items-center justify-center mx-auto text-[#7E8B84]">
              <Refrigerator className="h-6 w-6" />
            </div>
            <div className="text-sm font-semibold text-[#F3F6F4]">
              Немає продуктів за обраними критеріями
            </div>
            <p className="text-xs text-[#8D9B93] max-w-sm mx-auto leading-relaxed">
              Спробуйте скинути фільтри або додайте новий продукт у холодильник, морозилку чи комору.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
              {(freshnessFilter !== 'ALL' || selectedLocation !== 'All' || searchQuery.trim()) && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setFreshnessFilter('ALL');
                    setSelectedLocation('All');
                    setSearchQuery('');
                  }}
                >
                  Скинути фільтри
                </Button>
              )}
              <Button
                variant="primary"
                size="sm"
                icon={<Plus className="h-4 w-4" />}
                onClick={() => setIsAddModalOpen(true)}
              >
                Додати продукт
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
          {filteredItems.map((item) => (
            <InventoryItemCard
              key={item.id}
              item={item}
              onConsume={handleConsume}
              onDelete={handleDelete}
              onEdit={(it) => setEditingItem(it)}
              onSpoil={handleSpoil}
            />
          ))}
        </div>
      )}

      {/* Add Modal */}
      <AddInventoryModal
        isOpen={isAddModalOpen}
        householdId={resolveHouseholdId()}
        onClose={() => setIsAddModalOpen(false)}
        onAdd={handleAddItem}
      />

      {/* Edit Modal */}
      <EditInventoryModal
        isOpen={Boolean(editingItem)}
        item={editingItem}
        onClose={() => setEditingItem(null)}
        onSave={(updated) => {
          if (updated.quantity === 0) {
            setItems((prev) => prev.filter((i) => i.id !== updated.id));
          } else {
            setItems((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
          }
          notifyInventoryUpdated();
        }}
        onShowToast={onShowToast}
        onConflict={(item, serverQuantity, currentETag, attemptedQuantity, modifiedBy) => {
          setConflictItem({
            item,
            serverQuantity,
            currentETag,
            attemptedQuantity,
            modifiedBy,
          });
        }}
      />

      {/* Conflict Resolution Modal */}
      {conflictItem && (
        <ConflictResolutionModal
          isOpen={Boolean(conflictItem)}
          onClose={() => setConflictItem(null)}
          itemName={conflictItem.item.productName}
          attemptedQuantity={conflictItem.attemptedQuantity}
          currentServerQuantity={conflictItem.serverQuantity}
          unit={conflictItem.item.unit}
          currentETag={conflictItem.currentETag}
          modifiedBy={conflictItem.modifiedBy || 'іншим учасником'}
          onAcceptServer={() => {
            if (conflictItem.serverQuantity === 0) {
              setItems((prev) => prev.filter((i) => i.id !== conflictItem.item.id));
            } else {
              setItems((prev) =>
                prev.map((i) =>
                  i.id === conflictItem.item.id
                    ? { ...i, quantity: conflictItem.serverQuantity, etag: conflictItem.currentETag }
                    : i
                )
              );
            }
            onShowToast(
              'Залишок синхронізовано',
              `Прийнято актуальний залишок: ${conflictItem.serverQuantity} ${conflictItem.item.unit}.`,
              'success'
            );
            setConflictItem(null);
            notifyInventoryUpdated();
          }}
          onReapplyWithServerQuantity={async (adjustedQty, newETag) => {
            try {
              const delta = adjustedQty - conflictItem.serverQuantity;
              const updated = await ediensApi.inventory.updateQuantity(
                conflictItem.item.id,
                { quantityDelta: delta, markOpened: false },
                newETag
              );
              if (adjustedQty === 0 || updated.quantity === 0) {
                setItems((prev) => prev.filter((i) => i.id !== conflictItem.item.id));
              } else {
                setItems((prev) =>
                  prev.map((i) => (i.id === conflictItem.item.id ? updated : i))
                )
              }
              onShowToast(
                'Зміни збережено',
                `Актуальний залишок оновлено (${adjustedQty} ${conflictItem.item.unit}).`,
                'success'
              );
              setConflictItem(null);
              notifyInventoryUpdated();
            } catch (err: unknown) {
              if (
                err instanceof EdiensApiError &&
                (err.status === 422 || err.errorCode === 'INSUFFICIENT_INVENTORY')
              ) {
                handleInsufficientStockError(conflictItem.item, err);
              } else {
                const msg =
                  err instanceof EdiensApiError
                    ? err.problem?.detail || err.message
                    : 'Помилка повторного збереження';
                onShowToast('Помилка', msg, 'error');
              }
            }
          }}
        />
      )}
    </div>
  );
}
