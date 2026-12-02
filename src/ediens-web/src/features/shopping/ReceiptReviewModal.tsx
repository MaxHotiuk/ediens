import React, { useState, useEffect } from 'react';
import {
  MeasurementUnit,
  ProductCatalogItem,
  ReceiptAnalyzeResponse,
  ReceiptCommitItemRequest,
  StorageLocation,
} from '../../types/api';
import { ediensApi } from '../../api/client';
import { toEndOfDayUtcIso } from '../../lib/storageHeuristics';
import { Modal } from '../../components/ui/Modal';
import { Button } from '../../components/ui/Button';
import { FilterChip } from '../../components/ui/Badge';
import { Input, Select } from '../../components/ui/Input';
import { cn } from '../../lib/utils';
import {
  Receipt,
  PackageCheck,
  Snowflake,
  Refrigerator,
  Archive,
  Calendar,
  Check,
  Search,
  Link2,
  PlusCircle,
  X,
  ChevronDown,
  ChevronUp,
  ListChecks,
  Loader2,
} from 'lucide-react';

interface EditableReceiptRow {
  clientKey: string;
  included: boolean;
  rawReceiptText: string;
  matchStatus: 'MatchedExisting' | 'NewProduct';
  matchSource: string;
  matchedProductId: string | null;
  matchedProductName: string | null;
  productName: string;
  brand: string | null;
  barcode: string | null;
  caloriesPer100g: string;
  proteinPer100g: string;
  fatPer100g: string;
  carbsPer100g: string;
  quantity: string;
  unit: MeasurementUnit;
  location: StorageLocation;
  expiresAt: string;
  shelfLifeDays: number;
  matchedShoppingListItemId: string | null;
  matchedShoppingListItemName: string | null;
  matchedShoppingListQuantity: number | null;
  matchedShoppingListUnit: string | null;
  showMacrosEditor: boolean;
}

function addDaysStr(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function formatUnit(unit?: string | null): string {
  switch ((unit || '').trim().toLowerCase()) {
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
      return unit || '';
  }
}

function formatMatchSourceLabel(source: string): string {
  switch (source) {
    case 'Alias':
      return 'Збережений аліас';
    case 'Barcode':
      return 'Штрих-код';
    case 'ExactName':
      return 'Точний збіг';
    case 'AiCatalog':
      return 'Каталог (AI)';
    case 'Manual':
      return 'Обрано вручну';
    default:
      return 'Каталог';
  }
}

export interface ReceiptReviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  analysis: ReceiptAnalyzeResponse | null;
  onConfirm: (items: ReceiptCommitItemRequest[]) => Promise<void>;
  isSubmitting?: boolean;
}

export function ReceiptReviewModal({
  isOpen,
  onClose,
  analysis,
  onConfirm,
  isSubmitting = false,
}: ReceiptReviewModalProps) {
  const [rows, setRows] = useState<EditableReceiptRow[]>([]);
  const [showSkipped, setShowSkipped] = useState(false);

  // Inline catalog linker state for a single active row
  const [linkingRowKey, setLinkingRowKey] = useState<string | null>(null);
  const [linkQuery, setLinkQuery] = useState('');
  const [linkResults, setLinkResults] = useState<ProductCatalogItem[]>([]);
  const [isSearchingLink, setIsSearchingLink] = useState(false);

  useEffect(() => {
    if (!isOpen || !analysis) return;

    const mapped: EditableReceiptRow[] = analysis.items.map((item) => ({
      clientKey: item.clientKey,
      included: true,
      rawReceiptText: item.rawReceiptText,
      matchStatus: item.matchStatus,
      matchSource: item.matchSource,
      matchedProductId: item.matchedProductId ?? null,
      matchedProductName: item.matchedProductName ?? null,
      productName: item.matchedProductName || item.proposedProduct.name,
      brand: item.proposedProduct.brand ?? null,
      barcode: item.proposedProduct.barcode ?? null,
      caloriesPer100g: String(item.proposedProduct.caloriesPer100g ?? 100),
      proteinPer100g: String(item.proposedProduct.proteinPer100g ?? 5),
      fatPer100g: String(item.proposedProduct.fatPer100g ?? 3),
      carbsPer100g: String(item.proposedProduct.carbsPer100g ?? 15),
      quantity: String(item.quantity),
      unit: item.unit === 'ml' ? 'ml' : item.unit === 'pcs' ? 'pcs' : 'g',
      location: item.location,
      expiresAt: item.expiresAt,
      shelfLifeDays: item.shelfLifeDays,
      matchedShoppingListItemId: item.matchedShoppingListItemId ?? null,
      matchedShoppingListItemName: item.matchedShoppingListItemName ?? null,
      matchedShoppingListQuantity: item.matchedShoppingListQuantity ?? null,
      matchedShoppingListUnit: item.matchedShoppingListUnit ?? null,
      showMacrosEditor: false,
    }));

    setRows(mapped);
    setShowSkipped(false);
    setLinkingRowKey(null);
    setLinkQuery('');
    setLinkResults([]);
  }, [isOpen, analysis]);

  // Debounced catalog search when relinking a row
  useEffect(() => {
    if (!linkingRowKey) return;
    const q = linkQuery.trim();
    if (q.length < 2) {
      setLinkResults([]);
      return;
    }

    const timer = setTimeout(async () => {
      setIsSearchingLink(true);
      try {
        const res = await ediensApi.products.search(q, 6);
        setLinkResults(res);
      } catch {
        setLinkResults([]);
      } finally {
        setIsSearchingLink(false);
      }
    }, 220);

    return () => clearTimeout(timer);
  }, [linkingRowKey, linkQuery]);

  const updateRow = (clientKey: string, patch: Partial<EditableReceiptRow>) => {
    setRows((prev) =>
      prev.map((row) => (row.clientKey === clientKey ? { ...row, ...patch } : row))
    );
  };

  const handleLocationChange = (clientKey: string, newLocation: StorageLocation) => {
    setRows((prev) =>
      prev.map((row) => {
        if (row.clientKey !== clientKey) return row;
        let days = row.shelfLifeDays;
        if (newLocation === 'Freezer' && row.location !== 'Freezer') days = 180;
        else if (newLocation === 'Pantry' && row.location !== 'Pantry') days = 90;
        else if (newLocation === 'Fridge' && row.location !== 'Fridge') days = 5;

        return {
          ...row,
          location: newLocation,
          shelfLifeDays: days,
          expiresAt: addDaysStr(days),
        };
      })
    );
  };

  const handleOpenLinker = (row: EditableReceiptRow) => {
    if (linkingRowKey === row.clientKey) {
      setLinkingRowKey(null);
      return;
    }
    setLinkingRowKey(row.clientKey);
    setLinkQuery(row.productName);
  };

  const handleLinkCatalogProduct = (clientKey: string, product: ProductCatalogItem) => {
    updateRow(clientKey, {
      matchStatus: 'MatchedExisting',
      matchSource: 'Manual',
      matchedProductId: product.id,
      matchedProductName: product.name,
      productName: product.name,
      brand: product.brand ?? null,
      barcode: product.barcode ?? null,
      caloriesPer100g: String(product.caloriesPer100g),
      proteinPer100g: String(product.proteinPer100g),
      fatPer100g: String(product.fatPer100g),
      carbsPer100g: String(product.carbsPer100g),
    });
    setLinkingRowKey(null);
    setLinkQuery('');
    setLinkResults([]);
  };

  const handleSwitchToNewProduct = (clientKey: string) => {
    updateRow(clientKey, {
      matchStatus: 'NewProduct',
      matchSource: 'New',
      matchedProductId: null,
      matchedProductName: null,
    });
    setLinkingRowKey(null);
  };

  const includedRows = rows.filter((r) => r.included);
  const existingMatchCount = includedRows.filter((r) => r.matchStatus === 'MatchedExisting').length;
  const newProductCount = includedRows.filter((r) => r.matchStatus === 'NewProduct').length;
  const shoppingCrossOutCount = includedRows.filter((r) => r.matchedShoppingListItemId).length;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload: ReceiptCommitItemRequest[] = includedRows
      .filter((r) => r.productName.trim().length >= 2)
      .map((r) => {
        const parsedQty = parseFloat(r.quantity);
        const qty = Number.isFinite(parsedQty) && parsedQty > 0 ? parsedQty : 1;
        return {
          rawReceiptText: r.rawReceiptText,
          matchedProductId: r.matchStatus === 'MatchedExisting' ? r.matchedProductId : null,
          productName: r.productName.trim(),
          brand: r.brand,
          barcode: r.barcode,
          caloriesPer100g: parseFloat(r.caloriesPer100g) || 0,
          proteinPer100g: parseFloat(r.proteinPer100g) || 0,
          fatPer100g: parseFloat(r.fatPer100g) || 0,
          carbsPer100g: parseFloat(r.carbsPer100g) || 0,
          quantity: qty,
          unit: r.unit,
          location: r.location,
          expiresAt: toEndOfDayUtcIso(r.expiresAt),
          matchedShoppingListItemId: r.matchedShoppingListItemId,
        };
      });

    if (payload.length === 0) return;
    await onConfirm(payload);
  };

  const skippedCount = analysis?.skippedNonFoodItems?.length ?? 0;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="2xl"
      title={
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#C8F560]/30 bg-[#C8F560]/15">
            <Receipt className="h-4 w-4 text-[#C8F560]" />
          </span>
          <div className="min-w-0">
            <span className="block truncate">Імпорт із чеку</span>
            {analysis?.storeName && (
              <span className="block text-[11px] font-normal text-[#8D9B93]">
                {analysis.storeName}
              </span>
            )}
          </div>
        </div>
      }
      description="Перевірте зіставлення з каталогом, зони зберігання та позиції, які будуть викреслені зі списку покупок."
      footer={
        <Button
          variant="primary"
          size="pill-lg"
          type="submit"
          form="receipt-review-form"
          loading={isSubmitting}
          icon={<PackageCheck className="h-4 w-4" />}
          disabled={includedRows.length === 0 || isSubmitting}
          className="w-full"
        >
          Імпортувати в запаси ({includedRows.length})
        </Button>
      }
    >
      <form id="receipt-review-form" onSubmit={handleSubmit} className="space-y-3.5">
        {/* Compact Summary Bar */}
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-white/[0.06] bg-[#141916] px-3.5 py-2.5 text-xs">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#52D6A8]/15 px-2.5 py-1 font-medium text-[#52D6A8]">
            <Link2 className="h-3 w-3" />
            Існуючих: {existingMatchCount}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-400/15 px-2.5 py-1 font-medium text-amber-300">
            <PlusCircle className="h-3 w-3" />
            Нових: {newProductCount}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#C8F560]/15 px-2.5 py-1 font-medium text-[#C8F560]">
            <ListChecks className="h-3 w-3" />
            Викреслить зі списку: {shoppingCrossOutCount}
          </span>
        </div>

        {rows.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/[0.1] bg-[#141916] p-6 text-center text-xs text-[#8D9B93]">
            На чеку не знайдено харчових продуктів. Спробуйте зробити чіткіше фото чеку.
          </div>
        ) : (
          <div className="space-y-3">
            {rows.map((row) => (
              <div
                key={row.clientKey}
                className={cn(
                  'rounded-[20px] border p-3.5 transition-all space-y-3',
                  row.included
                    ? 'border-white/[0.07] bg-[#151A17]'
                    : 'border-white/[0.04] bg-[#111513] opacity-55'
                )}
              >
                {/* Row Top: Checkbox + Name + Match Badge + Link Button */}
                <div className="flex items-start gap-3">
                  <button
                    type="button"
                    onClick={() => updateRow(row.clientKey, { included: !row.included })}
                    aria-pressed={row.included}
                    aria-label={row.included ? 'Виключити позицію' : 'Включити позицію'}
                    className={cn(
                      'mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-colors',
                      row.included
                        ? 'border-transparent bg-[#C8F560] text-[#0A0D0B]'
                        : 'border-white/[0.18] bg-[#181E1B] text-transparent'
                    )}
                  >
                    <Check className="h-3.5 w-3.5 stroke-[2.75]" />
                  </button>

                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {row.matchStatus === 'MatchedExisting' ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#52D6A8]/15 px-2 py-0.5 text-[10px] font-semibold text-[#52D6A8]">
                            <Link2 className="h-3 w-3" />
                            {formatMatchSourceLabel(row.matchSource)}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                            <PlusCircle className="h-3 w-3" />
                            Новий продукт
                          </span>
                        )}

                        <button
                          type="button"
                          onClick={() => handleOpenLinker(row)}
                          className="text-[11px] font-medium text-[#8D9B93] underline-offset-2 hover:text-[#F3F6F4] hover:underline"
                        >
                          {row.matchStatus === 'MatchedExisting' ? 'Змінити продукт' : 'Привʼязати до каталогу'}
                        </button>
                      </div>

                      {row.matchStatus === 'NewProduct' && (
                        <button
                          type="button"
                          onClick={() =>
                            updateRow(row.clientKey, { showMacrosEditor: !row.showMacrosEditor })
                          }
                          className="text-[11px] text-[#C8F560] hover:underline"
                        >
                          КБЖВ: {Math.round(parseFloat(row.caloriesPer100g) || 0)} ккал/100г
                        </button>
                      )}
                    </div>

                    {row.matchStatus === 'MatchedExisting' ? (
                      <div className="text-sm font-semibold text-[#F3F6F4]">{row.productName}</div>
                    ) : (
                      <Input
                        value={row.productName}
                        onChange={(e) => updateRow(row.clientKey, { productName: e.target.value })}
                        placeholder="Назва нового продукту"
                        className="h-9 text-sm"
                        disabled={!row.included}
                      />
                    )}

                    <div className="truncate font-mono text-[11px] text-[#7E8B84]">
                      Чек: {row.rawReceiptText}
                    </div>
                  </div>
                </div>

                {/* Inline Catalog Search / Relink Drawer */}
                {linkingRowKey === row.clientKey && (
                  <div className="rounded-2xl border border-white/[0.1] bg-[#101512] p-2.5 space-y-2">
                    <div className="flex items-center gap-2">
                      <div className="relative flex-1">
                        <Input
                          value={linkQuery}
                          onChange={(e) => setLinkQuery(e.target.value)}
                          placeholder="Пошук у каталозі продуктів..."
                          prefixIcon={<Search className="h-3.5 w-3.5 text-[#52D6A8]" />}
                          className="h-8 text-xs"
                        />
                        {isSearchingLink && (
                          <Loader2 className="absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-[#52D6A8]" />
                        )}
                      </div>
                      {row.matchStatus === 'MatchedExisting' && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => handleSwitchToNewProduct(row.clientKey)}
                          className="h-8 shrink-0 px-2.5 text-[11px]"
                        >
                          Створити новий
                        </Button>
                      )}
                    </div>

                    {linkResults.length > 0 && (
                      <div className="max-h-36 overflow-y-auto divide-y divide-white/[0.05] rounded-xl border border-white/[0.06] bg-[#151A17]">
                        {linkResults.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => handleLinkCatalogProduct(row.clientKey, p)}
                            className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-white/[0.05]"
                          >
                            <span className="truncate font-medium text-[#F3F6F4]">{p.name}</span>
                            <span className="shrink-0 font-mono text-[11px] text-[#C8F560]">
                              {p.caloriesPer100g} ккал
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Optional Macros Editor for New Products */}
                {row.matchStatus === 'NewProduct' && row.showMacrosEditor && row.included && (
                  <div className="grid grid-cols-4 gap-2 rounded-2xl border border-white/[0.06] bg-[#111613] p-2.5">
                    {(
                      [
                        { field: 'caloriesPer100g', label: 'Ккал' },
                        { field: 'proteinPer100g', label: 'Білки' },
                        { field: 'fatPer100g', label: 'Жири' },
                        { field: 'carbsPer100g', label: 'Вугл.' },
                      ] as const
                    ).map((m) => (
                      <div key={m.field} className="space-y-1">
                        <label className="block text-[10px] text-[#8D9B93]">{m.label}/100г</label>
                        <Input
                          type="number"
                          min="0"
                          step="any"
                          value={row[m.field]}
                          onChange={(e) => updateRow(row.clientKey, { [m.field]: e.target.value })}
                          className="h-8 px-2 text-xs font-mono"
                        />
                      </div>
                    ))}
                  </div>
                )}

                {/* Shopping List Cross-out Badge */}
                {row.matchedShoppingListItemId && row.matchedShoppingListItemName && (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-[#C8F560]/20 bg-[#C8F560]/[0.07] px-3 py-1.5 text-xs">
                    <div className="flex items-center gap-1.5 min-w-0 text-[#D8F98B]">
                      <ListChecks className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">
                        Викреслить зі списку: <strong>{row.matchedShoppingListItemName}</strong>
                        {row.matchedShoppingListQuantity
                          ? ` (${row.matchedShoppingListQuantity} ${formatUnit(row.matchedShoppingListUnit)})`
                          : ''}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        updateRow(row.clientKey, {
                          matchedShoppingListItemId: null,
                          matchedShoppingListItemName: null,
                        })
                      }
                      title="Не викреслювати цю позицію зі списку"
                      className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[#8D9B93] hover:bg-white/[0.08] hover:text-[#F3F6F4]"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                )}

                {/* Quantity, Unit, Zone, and Expiry */}
                {row.included && (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-[1fr_86px_1fr] gap-2">
                      <Input
                        type="number"
                        min="0.01"
                        step="any"
                        value={row.quantity}
                        onChange={(e) => updateRow(row.clientKey, { quantity: e.target.value })}
                        aria-label={`Кількість для ${row.productName}`}
                        className="h-9 text-xs font-mono"
                      />
                      <Select
                        value={row.unit}
                        onChange={(e) =>
                          updateRow(row.clientKey, { unit: e.target.value as MeasurementUnit })
                        }
                        aria-label={`Одиниця для ${row.productName}`}
                        className="h-9 text-xs"
                      >
                        <option value="g">г</option>
                        <option value="ml">мл</option>
                        <option value="pcs">шт</option>
                      </Select>
                      <Input
                        type="date"
                        value={row.expiresAt}
                        onChange={(e) => updateRow(row.clientKey, { expiresAt: e.target.value })}
                        prefixIcon={<Calendar className="h-3.5 w-3.5 text-[#7E8B84]" />}
                        aria-label={`Термін придатності для ${row.productName}`}
                        className="h-9 py-1.5 text-xs font-mono [color-scheme:dark]"
                      />
                    </div>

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
                          active={row.location === zone.id}
                          icon={zone.icon}
                          onClick={() => handleLocationChange(row.clientKey, zone.id)}
                          className="h-7 px-2.5 text-[11px]"
                        >
                          {zone.label}
                        </FilterChip>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Collapsible Non-Food Skipped Items */}
        {skippedCount > 0 && (
          <div className="rounded-2xl border border-white/[0.06] bg-[#121614] px-3.5 py-2.5">
            <button
              type="button"
              onClick={() => setShowSkipped((prev) => !prev)}
              className="flex w-full items-center justify-between text-xs text-[#8D9B93] hover:text-[#F3F6F4]"
            >
              <span>Пропущено нехарчових позицій: {skippedCount}</span>
              {showSkipped ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
            {showSkipped && (
              <ul className="mt-2 space-y-1 border-t border-white/[0.05] pt-2 text-[11px] text-[#7E8B84]">
                {analysis!.skippedNonFoodItems.map((skip, idx) => (
                  <li key={`${skip.rawReceiptText}-${idx}`} className="truncate font-mono">
                    • {skip.rawReceiptText}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </form>
    </Modal>
  );
}
