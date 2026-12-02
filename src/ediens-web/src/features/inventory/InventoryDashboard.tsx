import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  InventoryItem,
  StorageLocation,
  CreateInventoryItemRequest,
  HouseholdMember,
} from '../../types/api';
import type { DirectProductTarget, EatConfirmPayload } from '../../types/modals';
import { ediensApi, getActiveHouseholdId, EdiensApiError } from '../../api/client';
import { useAuth } from '../auth/AuthContext';
import { isHouseholdGuest } from '../household/householdRoles';
import { InventoryItemCard } from './InventoryItemCard';
import { AddInventoryModal } from './AddInventoryModal';
import { EditInventoryModal } from './EditInventoryModal';
import { EatModal } from '../consumption/EatModal';
import { ConflictResolutionModal } from '../../components/ui/ConflictResolutionModal';
import { Button } from '../../components/ui/Button';
import { PillSearchInput } from '../../components/ui/Input';
import { Card, CardContent } from '../../components/ui/Card';
import { cn } from '../../lib/utils';
import {
  Plus,
  LayoutGrid,
  Refrigerator,
  Archive,
  Snowflake,
  ArrowUpDown,
  Check,
} from 'lucide-react';

export interface InventoryDashboardProps {
  householdId?: string;
  onShowToast: (title: string, desc: string, variant?: 'info' | 'success' | 'warning' | 'error') => void;
}

type FreshnessFilter = 'ALL' | 'CRITICAL' | 'EXPIRING_SOON' | 'FRESH' | 'EXPIRED';
type InventorySortBy = 'EXPIRY' | 'NAME' | 'QUANTITY';

const SORT_LABELS: Record<InventorySortBy, string> = {
  EXPIRY: 'Спочатку спливаючі',
  NAME: 'За назвою (А–Я)',
  QUANTITY: 'За кількістю',
};

const SORT_ORDER: InventorySortBy[] = ['EXPIRY', 'NAME', 'QUANTITY'];

const INVENTORY_EVENT_SOURCE = 'inventory-dashboard';

type InventoryItemWithNutrition = InventoryItem & {
  caloriesPer100g?: number;
  proteinPer100g?: number;
  fatPer100g?: number;
  carbsPer100g?: number;
};

export function InventoryDashboard({ householdId, onShowToast }: InventoryDashboardProps) {
  const { user } = useAuth();
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [selectedLocation, setSelectedLocation] = useState<StorageLocation | 'All'>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [freshnessFilter, setFreshnessFilter] = useState<FreshnessFilter>('ALL');
  const [sortBy, setSortBy] = useState<InventorySortBy>('EXPIRY');
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const [eatTarget, setEatTarget] = useState<DirectProductTarget | null>(null);
  const [isEatSubmitting, setIsEatSubmitting] = useState(false);
  const [householdMembers, setHouseholdMembers] = useState<HouseholdMember[]>([]);
  const [currentUserId, setCurrentUserId] = useState<string | undefined>(user?.id);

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
    let cancelled = false;
    const hhId = resolveHouseholdId();

    const loadContext = async () => {
      if (user?.id) {
        setCurrentUserId(user.id);
      } else {
        try {
          const me = await ediensApi.auth.me();
          if (!cancelled) setCurrentUserId(me.user.id);
        } catch {
          // Ignore; AuthContext handles session state
        }
      }

      if (!hhId) return;
      try {
        const members = await ediensApi.households.getMembers(hhId);
        if (!cancelled) {
          setHouseholdMembers(members.filter((m) => !isHouseholdGuest(m.role)));
        }
      } catch {
        // Non-fatal; EatModal handles empty members fallback
      }
    };

    loadContext();
    return () => {
      cancelled = true;
    };
  }, [resolveHouseholdId, user?.id]);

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

  const handleOpenEatModal = useCallback(async (item: InventoryItem) => {
    const enriched = item as InventoryItemWithNutrition;
    const initialTarget: DirectProductTarget = {
      kind: 'direct-product',
      inventoryItemId: item.id,
      productId: item.productId ?? null,
      productName: item.productName,
      availableQuantity: item.quantity,
      unit: item.unit,
      caloriesPer100g: enriched.caloriesPer100g ?? 0,
      proteinPer100g: enriched.proteinPer100g ?? 0,
      fatPer100g: enriched.fatPer100g ?? 0,
      carbsPer100g: enriched.carbsPer100g ?? 0,
    };
    setEatTarget(initialTarget);

    if (enriched.caloriesPer100g === undefined) {
      try {
        const results = await ediensApi.products.search(item.productName, 5);
        const match =
          results.find((p) => item.productId && p.id === item.productId) ||
          results.find(
            (p) => p.name.trim().toLowerCase() === item.productName.trim().toLowerCase()
          );
        if (match) {
          setEatTarget((prev) => {
            if (!prev || prev.inventoryItemId !== item.id) return prev;
            return {
              ...prev,
              productId: prev.productId ?? match.id,
              caloriesPer100g: match.caloriesPer100g,
              proteinPer100g: match.proteinPer100g,
              fatPer100g: match.fatPer100g,
              carbsPer100g: match.carbsPer100g,
            };
          });
        }
      } catch {
        // Best-effort nutrition lookup; keep defaults
      }
    }
  }, []);

  const handleConfirmEat = useCallback(
    async (payload: EatConfirmPayload) => {
      if (payload.target.kind !== 'direct-product') return;
      const target = payload.target;
      const hhId = resolveHouseholdId();
      setIsEatSubmitting(true);
      try {
        await ediensApi.meals.eat(hhId, {
          sourceType: 'DirectProduct',
          mealType: payload.mealType,
          inventoryItemId: target.inventoryItemId ?? null,
          productId: target.productId ?? null,
          unit: target.unit,
          deductFromStock: true,
          quantity: payload.totalAmount,
          consumers: payload.memberPortions.map((p) => ({
            userId: p.userId,
            amount: p.amount,
          })),
        });
        setEatTarget(null);
        onShowToast(
          'Продукт спожито!',
          `«${target.productName}» записано у щоденник та списано зі складу.`,
          'success'
        );
        notifyInventoryUpdated();
        window.dispatchEvent(new CustomEvent('ediens:macros-updated'));
        await loadItems();
      } catch (err: unknown) {
        const msg =
          err instanceof EdiensApiError
            ? err.problem?.detail || err.message
            : 'Не вдалося записати споживання продукту';
        onShowToast('Помилка', msg, 'error');
      } finally {
        setIsEatSubmitting(false);
      }
    },
    [resolveHouseholdId, onShowToast, notifyInventoryUpdated, loadItems]
  );

  const [openPopover, setOpenPopover] = useState<'location' | 'freshness' | 'sort' | null>(null);
  const popoverContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openPopover) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (
        popoverContainerRef.current &&
        !popoverContainerRef.current.contains(event.target as Node)
      ) {
        setOpenPopover(null);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpenPopover(null);
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [openPopover]);

  const cycleSortBy = () => {
    const idx = SORT_ORDER.indexOf(sortBy);
    setSortBy(SORT_ORDER[(idx + 1) % SORT_ORDER.length]);
  };

  const locationOptions = [
    {
      id: 'All' as const,
      label: 'Усі локації',
      icon: <LayoutGrid className="h-4 w-4" />,
      count: locationCounts.All,
    },
    {
      id: 'Fridge' as const,
      label: 'Холодильник',
      icon: <Refrigerator className="h-4 w-4" />,
      count: locationCounts.Fridge,
    },
    {
      id: 'Freezer' as const,
      label: 'Морозилка',
      icon: <Snowflake className="h-4 w-4" />,
      count: locationCounts.Freezer,
    },
    {
      id: 'Pantry' as const,
      label: 'Комора',
      icon: <Archive className="h-4 w-4" />,
      count: locationCounts.Pantry,
    },
  ];

  const freshnessOptions = [
    {
      id: 'ALL' as const,
      label: 'Усі статуси',
      count: items.length,
      dotColor: 'bg-[#8D9B93]',
    },
    {
      id: 'CRITICAL' as const,
      label: 'Критичні',
      count: freshnessCounts.CRITICAL,
      dotColor: 'bg-[#E85D5D]',
    },
    {
      id: 'EXPIRING_SOON' as const,
      label: 'Спливають',
      count: freshnessCounts.EXPIRING_SOON,
      dotColor: 'bg-[#EAB34B]',
    },
    {
      id: 'FRESH' as const,
      label: 'Свіжі',
      count: freshnessCounts.FRESH,
      dotColor: 'bg-[#52D6A8]',
    },
    {
      id: 'EXPIRED' as const,
      label: 'Прострочені',
      count: freshnessCounts.EXPIRED,
      dotColor: 'bg-[#7E8B84]',
    },
  ];

  const activeLocationOption =
    locationOptions.find((opt) => opt.id === selectedLocation) ?? locationOptions[0];
  const activeFreshnessOption =
    freshnessOptions.find((opt) => opt.id === freshnessFilter) ?? freshnessOptions[0];

  return (
    <div className="space-y-3.5 sm:space-y-5 animate-fade-in">
      {/* Header & Primary Action */}
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight text-[#F3F6F4]">Запаси</h1>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setIsAddModalOpen(true)}
            aria-label="Додати продукт"
            title="Додати продукт"
            className="sm:hidden h-9 w-9 rounded-full bg-[#C8F560] text-[#0A0D0B] flex items-center justify-center shadow-[0_6px_20px_rgba(200,245,96,0.22)] active:scale-95 transition-transform"
          >
            <Plus className="h-4 w-4 stroke-[2.5]" />
          </button>

          <Button
            variant="primary"
            size="md"
            icon={<Plus className="h-4 w-4 stroke-[2.5]" />}
            onClick={() => setIsAddModalOpen(true)}
            className="hidden sm:inline-flex"
          >
            Додати продукт
          </Button>
        </div>
      </div>

      {/* Single-Row Compact Toolbar: Search (Left) + 3 Popover Circles (< lg) / Inline Filters (lg+) */}
      <div className="flex items-center gap-2 min-w-0">
        <div className="flex-1 min-w-0">
          <PillSearchInput
            placeholder="Пошук у запасах..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label="Пошук у запасах"
            className="h-9 sm:h-10 text-xs sm:text-sm"
          />
        </div>

        {/* Mobile / Tablet (< lg): 3 Circular Popover Triggers */}
        <div ref={popoverContainerRef} className="relative flex lg:hidden items-center gap-1.5 shrink-0">
          {/* 1. Storage Location Filter Circle */}
          <button
            type="button"
            onClick={() => setOpenPopover((prev) => (prev === 'location' ? null : 'location'))}
            aria-label={`Локація: ${activeLocationOption.label}`}
            aria-expanded={openPopover === 'location'}
            title={`Локація: ${activeLocationOption.label}`}
            className={cn(
              'relative h-9 w-9 rounded-full flex items-center justify-center border transition-colors shrink-0',
              selectedLocation !== 'All' || openPopover === 'location'
                ? 'bg-[#C8F560]/15 border-[#C8F560]/45 text-[#C8F560]'
                : 'bg-[#141916] border-white/[0.08] text-[#8D9B93] hover:text-[#F3F6F4]'
            )}
          >
            {activeLocationOption.icon}
            {selectedLocation !== 'All' && (
              <span
                className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-[#C8F560] ring-2 ring-[#0A0D0B]"
                aria-hidden="true"
              />
            )}
          </button>

          {/* 2. Freshness Status Filter Circle */}
          <button
            type="button"
            onClick={() => setOpenPopover((prev) => (prev === 'freshness' ? null : 'freshness'))}
            aria-label={`Свіжість: ${activeFreshnessOption.label}`}
            aria-expanded={openPopover === 'freshness'}
            title={`Свіжість: ${activeFreshnessOption.label}`}
            className={cn(
              'relative h-9 w-9 rounded-full flex items-center justify-center border transition-colors shrink-0',
              freshnessFilter !== 'ALL' || openPopover === 'freshness'
                ? 'bg-[#C8F560]/15 border-[#C8F560]/45'
                : 'bg-[#141916] border-white/[0.08]'
            )}
          >
            <span
              className={cn('h-3 w-3 rounded-full', activeFreshnessOption.dotColor)}
              aria-hidden="true"
            />
            {freshnessFilter !== 'ALL' && (
              <span
                className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-[#C8F560] ring-2 ring-[#0A0D0B]"
                aria-hidden="true"
              />
            )}
          </button>

          {/* 3. Sort Circle */}
          <button
            type="button"
            onClick={() => setOpenPopover((prev) => (prev === 'sort' ? null : 'sort'))}
            aria-label={`Сортування: ${SORT_LABELS[sortBy]}`}
            aria-expanded={openPopover === 'sort'}
            title={`Сортування: ${SORT_LABELS[sortBy]}`}
            className={cn(
              'relative h-9 w-9 rounded-full flex items-center justify-center border transition-colors shrink-0',
              sortBy !== 'EXPIRY' || openPopover === 'sort'
                ? 'bg-[#C8F560]/15 border-[#C8F560]/45 text-[#C8F560]'
                : 'bg-[#141916] border-white/[0.08] text-[#8D9B93] hover:text-[#F3F6F4]'
            )}
          >
            <ArrowUpDown className="h-4 w-4" />
            {sortBy !== 'EXPIRY' && (
              <span
                className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-[#C8F560] ring-2 ring-[#0A0D0B]"
                aria-hidden="true"
              />
            )}
          </button>

          {/* Popover Menu */}
          {openPopover && (
            <div className="absolute right-0 top-11 z-40 w-52 rounded-2xl border border-white/[0.10] bg-[#181E1B]/95 backdrop-blur-xl p-1.5 shadow-[0_20px_50px_rgba(0,0,0,0.85)]">
              {openPopover === 'location' &&
                locationOptions.map((loc) => {
                  const isActive = selectedLocation === loc.id;
                  return (
                    <button
                      key={loc.id}
                      type="button"
                      onClick={() => {
                        setSelectedLocation(loc.id);
                        setOpenPopover(null);
                      }}
                      className={cn(
                        'w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs transition-colors',
                        isActive
                          ? 'bg-[#C8F560]/15 text-[#C8F560] font-medium'
                          : 'text-[#DDE4E0] hover:bg-white/[0.05]'
                      )}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        {loc.icon}
                        <span className="truncate">{loc.label}</span>
                      </span>
                      <span className="text-[11px] font-mono text-[#7E8B84] shrink-0">
                        {loc.count}
                      </span>
                    </button>
                  );
                })}

              {openPopover === 'freshness' &&
                freshnessOptions.map((opt) => {
                  const isActive = freshnessFilter === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setFreshnessFilter(opt.id);
                        setOpenPopover(null);
                      }}
                      className={cn(
                        'w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs transition-colors',
                        isActive
                          ? 'bg-[#C8F560]/15 text-[#C8F560] font-medium'
                          : 'text-[#DDE4E0] hover:bg-white/[0.05]'
                      )}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span className={cn('h-2.5 w-2.5 rounded-full shrink-0', opt.dotColor)} />
                        <span className="truncate">{opt.label}</span>
                      </span>
                      <span className="text-[11px] font-mono text-[#7E8B84] shrink-0">
                        {opt.count}
                      </span>
                    </button>
                  );
                })}

              {openPopover === 'sort' &&
                SORT_ORDER.map((option) => {
                  const isActive = sortBy === option;
                  return (
                    <button
                      key={option}
                      type="button"
                      onClick={() => {
                        setSortBy(option);
                        setOpenPopover(null);
                      }}
                      className={cn(
                        'w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs transition-colors',
                        isActive
                          ? 'bg-[#C8F560]/15 text-[#C8F560] font-medium'
                          : 'text-[#DDE4E0] hover:bg-white/[0.05]'
                      )}
                    >
                      <span className="truncate">{SORT_LABELS[option]}</span>
                      {isActive && <Check className="h-3.5 w-3.5 shrink-0" />}
                    </button>
                  );
                })}
            </div>
          )}
        </div>

        {/* Desktop (lg+): Inline Filter & Sort Buttons */}
        <div className="hidden lg:flex items-center gap-1 shrink-0">
          {/* Storage Location Icon-Only Buttons */}
          {locationOptions.map((loc) => {
            const isActive = selectedLocation === loc.id;
            const labelWithCount = `${loc.label} (${loc.count})`;
            return (
              <button
                key={loc.id}
                type="button"
                onClick={() => setSelectedLocation(loc.id)}
                aria-label={labelWithCount}
                title={labelWithCount}
                aria-pressed={isActive}
                className={cn(
                  'h-9 w-9 rounded-full flex items-center justify-center border transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#52D6A8]/50',
                  isActive
                    ? 'bg-[#C8F560]/15 border-[#C8F560]/40 text-[#C8F560]'
                    : 'bg-[#141916] border-white/[0.08] text-[#8D9B93] hover:text-[#F3F6F4] hover:border-white/[0.14]'
                )}
              >
                {loc.icon}
              </button>
            );
          })}

          <span className="h-5 w-px bg-white/[0.08] mx-0.5 shrink-0" aria-hidden="true" />

          {/* Freshness Colored-Dot Icon-Only Buttons */}
          {freshnessOptions.slice(1).map((pill) => {
            const isActive = freshnessFilter === pill.id;
            const labelWithCount = `${pill.label} (${pill.count})`;
            return (
              <button
                key={pill.id}
                type="button"
                onClick={() => setFreshnessFilter(isActive ? 'ALL' : pill.id)}
                aria-label={labelWithCount}
                title={labelWithCount}
                aria-pressed={isActive}
                className={cn(
                  'h-9 w-9 rounded-full flex items-center justify-center border transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#52D6A8]/50',
                  isActive
                    ? 'bg-[#C8F560]/15 border-[#C8F560]/40'
                    : 'bg-[#141916] border-white/[0.08] hover:border-white/[0.14]'
                )}
              >
                <span
                  className={cn(
                    'h-2.5 w-2.5 rounded-full',
                    pill.dotColor,
                    isActive && 'ring-2 ring-white/30'
                  )}
                  aria-hidden="true"
                />
              </button>
            );
          })}

          <span className="h-5 w-px bg-white/[0.08] mx-0.5 shrink-0" aria-hidden="true" />

          {/* Compact Icon-Only Sort Cycle Button */}
          <button
            type="button"
            onClick={cycleSortBy}
            aria-label={`Сортування: ${SORT_LABELS[sortBy]}`}
            title={`Сортування: ${SORT_LABELS[sortBy]}`}
            className={cn(
              'h-9 w-9 rounded-full flex items-center justify-center border transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#52D6A8]/50',
              sortBy !== 'EXPIRY'
                ? 'bg-[#C8F560]/15 border-[#C8F560]/40 text-[#C8F560]'
                : 'bg-[#141916] border-white/[0.08] text-[#8D9B93] hover:text-[#F3F6F4] hover:border-white/[0.14]'
            )}
          >
            <ArrowUpDown className="h-4 w-4" />
          </button>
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
              onEat={handleOpenEatModal}
              onConsume={handleConsume}
              onDelete={handleDelete}
              onEdit={(it) => setEditingItem(it)}
              onSpoil={handleSpoil}
            />
          ))}
        </div>
      )}

      {/* Eat Direct Product Modal */}
      <EatModal
        isOpen={Boolean(eatTarget)}
        onClose={() => setEatTarget(null)}
        target={eatTarget}
        householdMembers={householdMembers}
        currentUserId={currentUserId}
        isSubmitting={isEatSubmitting}
        onConfirm={handleConfirmEat}
      />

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
