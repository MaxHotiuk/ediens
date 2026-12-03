import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  ShoppingListItem,
  ShoppingMeasurementUnit,
  StorageLocation,
  ProductCatalogItem,
  ReceiptAnalyzeResponse,
  ReceiptCommitItemRequest,
} from '../../types/api';
import {
  ediensApi,
  getActiveHouseholdId,
  EdiensApiError,
  generateUuid,
} from '../../api/client';
import { syncFromPlanned } from '../../api/recipesAndPlanning';
import { inferDefaultUnit } from '../../lib/storageHeuristics';
import { prepareImageForUpload } from '../../lib/imagePrep';
import { ShoppingItemRow } from './ShoppingItemRow';
import { TransferReviewModal } from './TransferReviewModal';
import { ReceiptReviewModal } from './ReceiptReviewModal';
import { Button } from '../../components/ui/Button';
import { FilterChip } from '../../components/ui/Badge';
import { PillSearchInput } from '../../components/ui/Input';
import { Card, CardContent } from '../../components/ui/Card';
import { cn } from '../../lib/utils';
import {
  Plus,
  Minus,
  Trash2,
  CheckCheck,
  PackageCheck,
  Search,
  Loader2,
  CalendarCheck,
  Receipt,
  ChevronDown,
  Check,
} from 'lucide-react';

const SHOPPING_UNIT_OPTIONS: readonly {
  value: ShoppingMeasurementUnit;
  label: string;
  fullLabel: string;
}[] = [
  { value: 'pcs', label: 'шт', fullLabel: 'Штуки (шт)' },
  { value: 'g', label: 'г', fullLabel: 'Грами (г)' },
  { value: 'kg', label: 'кг', fullLabel: 'Кілограми (кг)' },
  { value: 'ml', label: 'мл', fullLabel: 'Мілілітри (мл)' },
  { value: 'l', label: 'л', fullLabel: 'Літри (л)' },
];

const SHOPPING_EVENT_SOURCE = 'shopping-list';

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

export interface ShoppingListViewProps {
  householdId?: string;
  onShowToast: (title: string, desc: string, variant?: 'info' | 'success' | 'warning' | 'error') => void;
}

export function ShoppingListView({ householdId, onShowToast }: ShoppingListViewProps) {
  const [items, setItems] = useState<ShoppingListItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSyncingPlanned, setIsSyncingPlanned] = useState(false);
  const [lastServerTimestamp, setLastServerTimestamp] = useState<string>(() =>
    new Date(0).toISOString()
  );
  const lastServerTimestampRef = useRef(lastServerTimestamp);
  lastServerTimestampRef.current = lastServerTimestamp;

  const [newName, setNewName] = useState('');
  const [selectedCatalogName, setSelectedCatalogName] = useState<string | null>(null);
  const [newQuantity, setNewQuantity] = useState('1');
  const [newUnit, setNewUnit] = useState<ShoppingMeasurementUnit>('pcs');
  const [isUnitDropdownOpen, setIsUnitDropdownOpen] = useState(false);
  const unitDropdownRef = useRef<HTMLDivElement>(null);
  const [filterMode, setFilterMode] = useState<'all' | 'pending' | 'purchased'>('all');

  useEffect(() => {
    if (!isUnitDropdownOpen) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (unitDropdownRef.current && !unitDropdownRef.current.contains(event.target as Node)) {
        setIsUnitDropdownOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsUnitDropdownOpen(false);
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [isUnitDropdownOpen]);

  const quantityStep = newUnit === 'g' || newUnit === 'ml' ? 100 : 1;

  const handleStepQuantity = (direction: -1 | 1) => {
    const current = Number.parseFloat(newQuantity);
    const safeCurrent = Number.isFinite(current) && current > 0 ? current : 0;
    const minValue = quantityStep === 100 ? 100 : 1;
    const next =
      direction > 0
        ? safeCurrent + quantityStep
        : Math.max(minValue, safeCurrent - quantityStep);
    setNewQuantity(String(Number(next.toFixed(2))));
  };

  const handleSelectUnit = (unit: ShoppingMeasurementUnit) => {
    const wasLargeStep = newUnit === 'g' || newUnit === 'ml';
    const isLargeStep = unit === 'g' || unit === 'ml';
    if (!wasLargeStep && isLargeStep && newQuantity === '1') {
      setNewQuantity('100');
    } else if (wasLargeStep && !isLargeStep && newQuantity === '100') {
      setNewQuantity('1');
    }
    setNewUnit(unit);
    setIsUnitDropdownOpen(false);
  };

  // Product catalog autocomplete state for quick-add
  const [catalogResults, setCatalogResults] = useState<ProductCatalogItem[]>([]);
  const [isSearchingCatalog, setIsSearchingCatalog] = useState(false);
  const [showCatalogDropdown, setShowCatalogDropdown] = useState(false);
  const autocompleteRef = useRef<HTMLDivElement>(null);
  const quickAddInputRef = useRef<HTMLInputElement>(null);

  const [isReviewModalOpen, setIsReviewModalOpen] = useState(false);
  const [isTransferringBatch, setIsTransferringBatch] = useState(false);

  // Gemini Vision Receipt Import state
  const receiptFileInputRef = useRef<HTMLInputElement>(null);
  const [isAnalyzingReceipt, setIsAnalyzingReceipt] = useState(false);
  const [receiptAnalysis, setReceiptAnalysis] = useState<ReceiptAnalyzeResponse | null>(null);
  const [isReceiptModalOpen, setIsReceiptModalOpen] = useState(false);
  const [isCommittingReceipt, setIsCommittingReceipt] = useState(false);
  const [receiptCommitIdempotencyKey, setReceiptCommitIdempotencyKey] = useState<string>(() =>
    generateUuid()
  );

  const resolveHouseholdId = useCallback(
    () => householdId || getActiveHouseholdId(),
    [householdId]
  );

  const applySyncResult = useCallback(
    (res: ShoppingListItem[] | { items: ShoppingListItem[]; serverTimestamp?: string }) => {
      if (Array.isArray(res)) {
        setItems(res);
        const maybeTs = (res as unknown as { serverTimestamp?: string }).serverTimestamp;
        if (maybeTs) {
          setLastServerTimestamp(maybeTs);
        }
      } else if (res && Array.isArray(res.items)) {
        setItems(res.items);
        if (res.serverTimestamp) {
          setLastServerTimestamp(res.serverTimestamp);
        }
      }
    },
    []
  );

  const loadItems = useCallback(async () => {
    setIsLoading(true);
    const hid = resolveHouseholdId();
    try {
      const serverItems = await ediensApi.shoppingList.getItems(hid);
      setItems(serverItems);
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError
          ? err.problem?.detail || err.message
          : 'Не вдалося завантажити список покупок із сервера';
      onShowToast('Помилка завантаження', msg, 'error');
    } finally {
      setIsLoading(false);
    }
  }, [resolveHouseholdId, onShowToast]);

  const syncAndLoad = useCallback(async () => {
    const hid = resolveHouseholdId();
    try {
      const plannedRes = await syncFromPlanned(hid);
      const maybeTs = (plannedRes as unknown as { serverTimestamp?: string } | null)?.serverTimestamp;
      if (maybeTs) {
        setLastServerTimestamp(maybeTs);
      }
    } catch {
      // Ignore syncFromPlanned failure here; loadItems reports actual fetch errors
    }
    await loadItems();
  }, [resolveHouseholdId, loadItems]);

  const handleSyncPlannedClick = async () => {
    setIsSyncingPlanned(true);
    const hid = resolveHouseholdId();
    try {
      const res = await syncFromPlanned(hid);
      if (res?.serverTimestamp) {
        setLastServerTimestamp(res.serverTimestamp);
      }
      await loadItems();
      onShowToast(
        'Синхронізовано',
        'Список покупок оновлено з урахуванням запланованих страв.',
        'success'
      );
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError
          ? err.problem?.detail || err.message
          : 'Не вдалося синхронізувати із запланованими стравами';
      onShowToast('Помилка синхронізації', msg, 'error');
    } finally {
      setIsSyncingPlanned(false);
    }
  };

  useEffect(() => {
    syncAndLoad();

    const handleAutoRefresh = (event: Event) => {
      const custom = event as CustomEvent<{ source?: string }>;
      if (custom.detail?.source === SHOPPING_EVENT_SOURCE) return;
      syncAndLoad();
    };

    const handleQuickAction = (event: Event) => {
      const custom = event as CustomEvent<{ action?: string } | string>;
      const action = typeof custom.detail === 'string' ? custom.detail : custom.detail?.action;
      if (action === 'add-shopping') {
        setTimeout(() => {
          quickAddInputRef.current?.focus();
          quickAddInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 50);
      }
    };

    window.addEventListener('ediens:refresh-data', handleAutoRefresh);
    window.addEventListener('ediens:planned-updated', handleAutoRefresh);
    window.addEventListener('ediens:inventory-updated', handleAutoRefresh);
    window.addEventListener('ediens:quick-action', handleQuickAction);
    window.addEventListener('focus', handleAutoRefresh);
    return () => {
      window.removeEventListener('ediens:refresh-data', handleAutoRefresh);
      window.removeEventListener('ediens:planned-updated', handleAutoRefresh);
      window.removeEventListener('ediens:inventory-updated', handleAutoRefresh);
      window.removeEventListener('ediens:quick-action', handleQuickAction);
      window.removeEventListener('focus', handleAutoRefresh);
    };
  }, [syncAndLoad]);

  // Debounced product catalog search for quick-add
  useEffect(() => {
    const query = newName.trim();
    if (query.length < 2 || selectedCatalogName === query) {
      setCatalogResults([]);
      setShowCatalogDropdown(false);
      return;
    }

    const timer = setTimeout(async () => {
      setIsSearchingCatalog(true);
      try {
        const results = await ediensApi.products.search(query, 6);
        setCatalogResults(results);
        setShowCatalogDropdown(results.length > 0);
      } catch {
        setCatalogResults([]);
      } finally {
        setIsSearchingCatalog(false);
      }
    }, 250);

    return () => clearTimeout(timer);
  }, [newName, selectedCatalogName]);

  // Close autocomplete dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (autocompleteRef.current && !autocompleteRef.current.contains(e.target as Node)) {
        setShowCatalogDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleSelectCatalogProduct = (product: ProductCatalogItem) => {
    setNewName(product.name);
    setSelectedCatalogName(product.name);
    setShowCatalogDropdown(false);
    const inferred = inferDefaultUnit(product.name);
    setNewUnit(inferred);
    if (inferred === 'pcs') {
      setNewQuantity('1');
    } else if (inferred === 'ml' || inferred === 'g') {
      setNewQuantity('500');
    }
  };

  const notifyInventoryAndRefresh = () => {
    window.dispatchEvent(
      new CustomEvent('ediens:inventory-updated', { detail: { source: SHOPPING_EVENT_SOURCE } })
    );
    window.dispatchEvent(
      new CustomEvent('ediens:refresh-data', { detail: { source: SHOPPING_EVENT_SOURCE } })
    );
  };

  const handleAddItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;

    const trimmedName = newName.trim();
    const parsedQty = parseFloat(newQuantity);
    const qty = Number.isFinite(parsedQty) && parsedQty > 0 ? parsedQty : 1;
    const nowIso = new Date().toISOString();

    const existingMatch = items.find(
      (i) =>
        !i.isPurchased &&
        i.productName.trim().toLowerCase() === trimmedName.toLowerCase() &&
        i.unit.toLowerCase() === newUnit.toLowerCase()
    );

    const change = {
      id: existingMatch ? existingMatch.id : generateUuid(),
      productName: existingMatch ? existingMatch.productName : trimmedName,
      quantity: existingMatch ? Number((existingMatch.quantity + qty).toFixed(2)) : qty,
      unit: newUnit,
      isPurchased: false,
      clientUpdatedAt: nowIso,
    };

    setNewName('');
    setSelectedCatalogName(null);
    setShowCatalogDropdown(false);
    setNewQuantity('1');

    try {
      const hid = resolveHouseholdId();
      const res = await ediensApi.shoppingList.syncWithMeta(hid, {
        lastSyncTimestamp: lastServerTimestampRef.current,
        clientChanges: [change],
      });
      applySyncResult(res);
      onShowToast(
        existingMatch ? 'Кількість обʼєднано' : 'Товар додано',
        `«${change.productName}» (${change.quantity} ${formatUnit(newUnit)}) додано до списку.`,
        'success'
      );
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError ? err.problem?.detail || err.message : 'Помилка збереження товару';
      onShowToast('Помилка додавання', msg, 'error');
      await loadItems();
    }
  };

  const handleToggle = async (id: string) => {
    const target = items.find((i) => i.id === id);
    if (!target) return;

    const nowIso = new Date().toISOString();
    const updatedStatus = !target.isPurchased;

    try {
      const hid = resolveHouseholdId();
      const res = await ediensApi.shoppingList.syncWithMeta(hid, {
        lastSyncTimestamp: lastServerTimestampRef.current,
        clientChanges: [
          {
            id: target.id,
            productName: target.productName,
            quantity: target.quantity,
            unit: target.unit,
            isPurchased: updatedStatus,
            clientUpdatedAt: nowIso,
          },
        ],
      });
      applySyncResult(res);
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError
          ? err.problem?.detail || err.message
          : 'Помилка оновлення статусу товару';
      onShowToast('Помилка', msg, 'error');
      await loadItems();
    }
  };

  const handleConfirmBatchTransfer = async (
    itemsToTransfer: Array<{
      itemId: string;
      location: StorageLocation;
      expiresAt: string;
      quantity: number;
      unit: string;
    }>
  ) => {
    setIsTransferringBatch(true);
    try {
      const res = await ediensApi.shoppingList.transferToInventory(resolveHouseholdId(), {
        items: itemsToTransfer.map((i) => ({
          itemId: i.itemId,
          location: i.location,
          expiresAt: i.expiresAt,
          quantity: i.quantity,
          unit: i.unit,
        })),
      });
      setIsReviewModalOpen(false);
      await loadItems();
      notifyInventoryAndRefresh();
      onShowToast(
        'Успішно перенесено',
        `Перенесено ${res.transferredCount} товарів у запаси.`,
        'success'
      );
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError ? err.problem?.detail || err.message : 'Помилка перенесення товарів';
      onShowToast('Помилка', msg, 'error');
    } finally {
      setIsTransferringBatch(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      const hid = resolveHouseholdId();
      await ediensApi.shoppingList.deleteItem(hid, id);
      setItems((prev) => prev.filter((i) => i.id !== id));
      onShowToast('Товар видалено', 'Позицію видалено зі списку покупок.', 'info');
    } catch (err: unknown) {
      const msg = err instanceof EdiensApiError ? err.problem?.detail || err.message : 'Помилка видалення';
      onShowToast('Помилка', msg, 'error');
      await loadItems();
    }
  };

  const handleClearPurchased = async () => {
    try {
      const hid = resolveHouseholdId();
      await ediensApi.shoppingList.clearPurchased(hid);
      setItems((prev) => prev.filter((i) => !i.isPurchased));
      onShowToast('Очищено', 'Усі придбані товари прибрано зі списку.', 'info');
    } catch (err: unknown) {
      const msg = err instanceof EdiensApiError ? err.problem?.detail || err.message : 'Помилка очищення';
      onShowToast('Помилка', msg, 'error');
      await loadItems();
    }
  };

  const handleReceiptFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;

    const selectedFiles = Array.from(fileList).slice(0, 4);
    e.target.value = '';

    setIsAnalyzingReceipt(true);
    try {
      const prepared = await Promise.all(
        selectedFiles.map((file) =>
          prepareImageForUpload(file, {
            maxDimension: 1280,
            quality: 0.8,
          })
        )
      );
      prepared.forEach((p) => URL.revokeObjectURL(p.previewUrl));

      const hid = resolveHouseholdId();
      const result = await ediensApi.shoppingList.analyzeReceipt(
        hid,
        prepared.map((p) => p.file)
      );
      setReceiptAnalysis(result);
      setReceiptCommitIdempotencyKey(generateUuid());
      setIsReceiptModalOpen(true);
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError
          ? err.problem?.detail || err.message
          : 'Не вдалося розпізнати чек. Перевірте якість фото та спробуйте ще раз.';
      onShowToast('Помилка аналізу чеку', msg, 'error');
    } finally {
      setIsAnalyzingReceipt(false);
    }
  };

  const handleConfirmReceiptImport = async (itemsToCommit: ReceiptCommitItemRequest[]) => {
    setIsCommittingReceipt(true);
    try {
      const hid = resolveHouseholdId();
      const res = await ediensApi.shoppingList.commitReceipt(
        hid,
        { items: itemsToCommit },
        receiptCommitIdempotencyKey
      );
      setIsReceiptModalOpen(false);
      setReceiptAnalysis(null);
      await loadItems();
      notifyInventoryAndRefresh();
      onShowToast('Чек імпортовано', res.message, 'success');
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError
          ? err.problem?.detail || err.message
          : 'Не вдалося імпортувати товари з чеку.';
      onShowToast('Помилка імпорту', msg, 'error');
    } finally {
      setIsCommittingReceipt(false);
    }
  };

  const filteredItems = items.filter((item) => {
    if (filterMode === 'pending') return !item.isPurchased;
    if (filterMode === 'purchased') return item.isPurchased;
    return true;
  });

  const pendingCount = items.filter((i) => !i.isPurchased).length;
  const purchasedCount = items.filter((i) => i.isPurchased).length;
  const transferablePurchasedItems = items.filter((i) => i.isPurchased && !i.isImportedToInventory);

  return (
    <div className="space-y-3.5 sm:space-y-5 animate-fade-in">
      {/* Header & Compact Planned-Sync Pill */}
      <div className="flex items-center justify-between gap-2.5">
        <h1 className="text-2xl font-bold tracking-tight text-[#F3F6F4] truncate">
          Список покупок
        </h1>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <input
            ref={receiptFileInputRef}
            type="file"
            accept="image/*"
            multiple
            onChange={handleReceiptFilesSelected}
            className="hidden"
            aria-label="Завантажити фото чеку"
          />
          <Button
            variant="primary"
            size="icon"
            loading={isAnalyzingReceipt}
            icon={<Receipt className="h-4 w-4 text-[#0A0D0B]" />}
            onClick={() => receiptFileInputRef.current?.click()}
            aria-label="Сканувати чек"
            title={isAnalyzingReceipt ? 'Аналіз чеку...' : 'Сканувати чек'}
            className="shrink-0 h-8 w-8 sm:h-9 sm:w-9"
          />

          <Button
            variant="secondary"
            size="sm"
            loading={isSyncingPlanned}
            icon={<CalendarCheck className="h-3.5 w-3.5 text-[#52D6A8]" />}
            onClick={handleSyncPlannedClick}
            className="shrink-0 h-8 sm:h-9 px-2.5 sm:px-3 text-xs"
          >
            З запланованих
          </Button>
        </div>
      </div>

      {/* Compact Quick-Add Bar with Catalog Autocomplete */}
      <form onSubmit={handleAddItem} className="space-y-2">
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="w-full sm:flex-1 relative" ref={autocompleteRef}>
            <PillSearchInput
              ref={quickAddInputRef}
              type="text"
              prefixIcon={<Plus className="h-4 w-4 text-[#C8F560]" />}
              placeholder="Що купити? (наприклад: Вівсяне молоко, Яйця...)"
              value={newName}
              onChange={(e) => {
                const val = e.target.value;
                setNewName(val);
                if (selectedCatalogName && val.trim() !== selectedCatalogName) {
                  setSelectedCatalogName(null);
                }
              }}
              onFocus={() => {
                if (catalogResults.length > 0 && selectedCatalogName !== newName.trim()) {
                  setShowCatalogDropdown(true);
                }
              }}
              autoComplete="off"
              aria-label="Додати товар до списку покупок"
              className="h-9 sm:h-10 text-xs sm:text-sm"
            />
            {isSearchingCatalog && (
              <div className="absolute right-3.5 top-1/2 -translate-y-1/2">
                <Loader2 className="h-4 w-4 animate-spin text-[#7E8B84]" />
              </div>
            )}

            {showCatalogDropdown && catalogResults.length > 0 && (
              <div className="absolute z-40 left-0 right-0 mt-1.5 bg-[#181E1B]/95 backdrop-blur-xl border border-white/[0.10] rounded-2xl shadow-[0_20px_50px_rgba(0,0,0,0.8)] overflow-hidden max-h-60 overflow-y-auto">
                <div className="px-3.5 py-2 text-[10px] uppercase tracking-wider font-semibold text-[#8D9B93] bg-[#141916] border-b border-white/[0.06] flex items-center gap-1.5">
                  <Search className="h-3 w-3 text-[#52D6A8]" />
                  <span>З каталогу продуктів</span>
                </div>
                {catalogResults.map((product) => (
                  <button
                    key={product.id}
                    type="button"
                    onClick={() => handleSelectCatalogProduct(product)}
                    className="w-full text-left px-3.5 py-2.5 hover:bg-white/[0.05] border-b border-white/[0.04] last:border-b-0 transition-colors flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[#F3F6F4] truncate">{product.name}</div>
                      {product.brand && (
                        <div className="text-[11px] text-[#7E8B84] truncate">{product.brand}</div>
                      )}
                    </div>
                    <span className="shrink-0 text-[11px] font-mono font-semibold text-[#C8F560]">
                      {product.caloriesPer100g} ккал
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Quantity Stepper (- / input / +) */}
            <div className="flex-1 sm:w-32 sm:flex-initial h-9 rounded-full border border-white/[0.08] bg-[#141916] px-1 flex items-center justify-between gap-0.5 focus-within:border-[#C8F560]/40 transition-colors">
              <button
                type="button"
                onClick={() => handleStepQuantity(-1)}
                aria-label={`Зменшити кількість на ${quantityStep}`}
                title={`-${quantityStep}`}
                className="h-7 w-7 rounded-full flex items-center justify-center text-[#8D9B93] hover:text-[#F3F6F4] hover:bg-white/[0.06] active:scale-95 transition-all shrink-0"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>

              <input
                type="number"
                min="0.01"
                step="any"
                value={newQuantity}
                onChange={(e) => setNewQuantity(e.target.value)}
                aria-label="Кількість"
                className="w-full min-w-0 bg-transparent text-center font-mono text-xs font-medium text-[#F3F6F4] focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
              />

              <button
                type="button"
                onClick={() => handleStepQuantity(1)}
                aria-label={`Збільшити кількість на ${quantityStep}`}
                title={`+${quantityStep}`}
                className="h-7 w-7 rounded-full flex items-center justify-center text-[#C8F560] hover:bg-white/[0.06] active:scale-95 transition-all shrink-0"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Custom Unit Popover Dropdown (matching Inventory style) */}
            <div ref={unitDropdownRef} className="relative shrink-0">
              <button
                type="button"
                onClick={() => setIsUnitDropdownOpen((prev) => !prev)}
                aria-label="Одиниця виміру"
                aria-expanded={isUnitDropdownOpen}
                className={cn(
                  'h-9 min-w-[68px] rounded-full border px-3 text-xs font-medium flex items-center justify-between gap-1.5 transition-colors',
                  isUnitDropdownOpen
                    ? 'bg-[#C8F560]/15 border-[#C8F560]/45 text-[#C8F560]'
                    : 'bg-[#141916] border-white/[0.08] text-[#F3F6F4] hover:border-white/[0.14]'
                )}
              >
                <span>{formatUnit(newUnit)}</span>
                <ChevronDown
                  className={cn(
                    'h-3.5 w-3.5 text-[#7E8B84] transition-transform',
                    isUnitDropdownOpen && 'rotate-180 text-[#C8F560]'
                  )}
                />
              </button>

              {isUnitDropdownOpen && (
                <div className="absolute right-0 top-11 z-40 w-44 rounded-2xl border border-white/[0.10] bg-[#181E1B]/95 backdrop-blur-xl p-1.5 shadow-[0_20px_50px_rgba(0,0,0,0.85)]">
                  {SHOPPING_UNIT_OPTIONS.map((opt) => {
                    const isActive = newUnit === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => handleSelectUnit(opt.value)}
                        className={cn(
                          'w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs transition-colors',
                          isActive
                            ? 'bg-[#C8F560]/15 text-[#C8F560] font-medium'
                            : 'text-[#DDE4E0] hover:bg-white/[0.05]'
                        )}
                      >
                        <span className="truncate">{opt.fullLabel}</span>
                        {isActive && <Check className="h-3.5 w-3.5 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <button
              type="submit"
              aria-label="Додати товар"
              title="Додати"
              className="sm:hidden h-9 w-9 rounded-full bg-[#C8F560] text-[#0A0D0B] flex items-center justify-center shrink-0 active:scale-95 transition-transform"
            >
              <Plus className="h-4 w-4 stroke-[2.5]" />
            </button>

            <Button
              variant="primary"
              size="sm"
              type="submit"
              icon={<Plus className="h-4 w-4 stroke-[2.5]" />}
              className="hidden sm:inline-flex h-9 shrink-0"
            >
              Додати
            </Button>
          </div>
        </div>
      </form>

      {/* Compact Filter Pills + Optional Clear Purchased */}
      <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
        <FilterChip
          active={filterMode === 'all'}
          count={items.length}
          onClick={() => setFilterMode('all')}
          className="px-2.5 py-1 text-[11px] sm:px-3 sm:py-1.5 sm:text-xs"
        >
          Всі
        </FilterChip>
        <FilterChip
          active={filterMode === 'pending'}
          count={pendingCount}
          onClick={() => setFilterMode('pending')}
          className="px-2.5 py-1 text-[11px] sm:px-3 sm:py-1.5 sm:text-xs"
        >
          До покупки
        </FilterChip>
        <FilterChip
          active={filterMode === 'purchased'}
          count={purchasedCount}
          onClick={() => setFilterMode('purchased')}
          className="px-2.5 py-1 text-[11px] sm:px-3 sm:py-1.5 sm:text-xs"
        >
          Куплені
        </FilterChip>

        {purchasedCount > 0 && (
          <button
            type="button"
            onClick={handleClearPurchased}
            aria-label="Очистити куплені"
            title="Очистити куплені"
            className="ml-auto inline-flex items-center gap-1 rounded-full border border-white/[0.08] bg-[#141916] px-2.5 py-1 text-[11px] font-medium text-[#8D9B93] hover:text-[#F3A2A2] hover:border-[#E85D5D]/30 transition-colors"
          >
            <Trash2 className="h-3 w-3 text-[#E85D5D]" />
            <span className="hidden sm:inline">Очистити куплені</span>
          </button>
        )}
      </div>

      {/* Shopping List Rows / Initial Skeleton */}
      {isLoading && items.length === 0 ? (
        <div className="space-y-2.5" aria-label="Завантаження списку покупок">
          {[1, 2, 3, 4].map((idx) => (
            <div
              key={idx}
              className="flex items-center gap-3.5 rounded-[20px] border border-white/[0.06] bg-[#151A17] px-3.5 py-3 animate-pulse"
            >
              <div className="h-9 w-9 rounded-full bg-[#1E2521] shrink-0" />
              <div className="flex-1 space-y-2">
                <div className="h-3.5 w-40 rounded-full bg-[#1E2521]" />
                <div className="h-3 w-20 rounded-full bg-[#181E1B]" />
              </div>
              <div className="h-9 w-9 rounded-full bg-[#181E1B] shrink-0" />
            </div>
          ))}
        </div>
      ) : filteredItems.length === 0 ? (
        <Card className="text-center border-dashed border-white/[0.10] bg-[#121714]">
          <CardContent className="p-8 space-y-2.5">
            <div className="h-12 w-12 rounded-2xl bg-[#181E1B] border border-white/[0.06] flex items-center justify-center mx-auto text-[#7E8B84]">
              <CheckCheck className="h-6 w-6" />
            </div>
            <div className="text-sm font-semibold text-[#F3F6F4]">
              {filterMode === 'pending' ? 'Всі товари успішно куплені!' : 'Список покупок порожній'}
            </div>
            <p className="text-xs text-[#8D9B93] max-w-sm mx-auto leading-relaxed">
              Додайте товар через рядок вище або синхронізуйте інгредієнти із запланованих страв.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-2.5">
          {filteredItems.map((item) => (
            <ShoppingItemRow
              key={item.id}
              item={item}
              onToggle={handleToggle}
              onDelete={handleDelete}
            />
          ))}
        </div>
      )}

      {/* Unified Sticky Bottom Transfer Tray (excludes already receipt-imported items) */}
      {transferablePurchasedItems.length > 0 && (
        <div className="sticky bottom-24 lg:bottom-6 z-20 pt-2">
          <div className="rounded-[24px] border border-white/[0.08] bg-[#141916]/90 backdrop-blur-xl p-2.5 shadow-[0_16px_48px_rgba(0,0,0,0.78)]">
            <Button
              variant="primary"
              size="pill-lg"
              icon={<PackageCheck className="h-4 w-4" />}
              onClick={() => setIsReviewModalOpen(true)}
              className="w-full"
            >
              Перенести куплені в запаси ({transferablePurchasedItems.length})
            </Button>
          </div>
        </div>
      )}

      {/* Bulk Review & Transfer Modal */}
      <TransferReviewModal
        isOpen={isReviewModalOpen}
        onClose={() => setIsReviewModalOpen(false)}
        items={transferablePurchasedItems}
        onConfirm={handleConfirmBatchTransfer}
        isSubmitting={isTransferringBatch}
      />

      {/* Gemini Vision Receipt Review & Import Modal */}
      <ReceiptReviewModal
        isOpen={isReceiptModalOpen}
        onClose={() => {
          if (!isCommittingReceipt) setIsReceiptModalOpen(false);
        }}
        analysis={receiptAnalysis}
        onConfirm={handleConfirmReceiptImport}
        isSubmitting={isCommittingReceipt}
      />
    </div>
  );
}
