import { useEffect, useRef, useState } from 'react';
import { Check, PlusCircle, Search, Trash2 } from 'lucide-react';
import { MeasurementUnit, ProductCatalogItem, ShoppingMeasurementUnit } from '../../types/api';
import { ALL_UNIT_OPTIONS } from '../../lib/storageHeuristics';
import { searchProducts } from '../../api/recipesAndPlanning';
import { Input, Select } from '../../components/ui/Input';
import { QuantityStepper } from '../../components/ui/QuantityStepper';
import { Button } from '../../components/ui/Button';
import { cn } from '../../lib/utils';

export interface IngredientRowState {
  productId?: string;
  productName: string;
  quantity: string;
  unit: MeasurementUnit | ShoppingMeasurementUnit;
  isUnmeasured?: boolean;
  isOptional?: boolean;
  optionGroupKey?: string | null;
  groupLabel?: string | null;
  sortOrder?: number;
  caloriesPer100g?: number;
  proteinPer100g?: number;
  fatPer100g?: number;
  carbsPer100g?: number;
}

export interface IngredientRowEditorProps {
  row: IngredientRowState;
  canRemove: boolean;
  onQueryChange: (name: string) => void;
  onSelectProduct: (product: ProductCatalogItem) => void;
  onFieldChange: (field: 'quantity' | 'unit', value: string) => void;
  onToggleUnmeasured: (isUnmeasured: boolean) => void;
  onToggleOptional: (isOptional: boolean) => void;
  onOptionGroupChange: (optionGroupKey: string | null, groupLabel: string | null) => void;
  onRemove: () => void;
  onRequestCreateProduct: (initialName: string) => void;
}

export function IngredientRowEditor({
  row,
  canRemove,
  onQueryChange,
  onSelectProduct,
  onFieldChange,
  onToggleUnmeasured,
  onToggleOptional,
  onOptionGroupChange,
  onRemove,
  onRequestCreateProduct,
}: IngredientRowEditorProps) {
  const [results, setResults] = useState<ProductCatalogItem[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    const query = row.productName.trim();
    if (!isDropdownOpen || query.length < 1 || row.productId) {
      if (query.length < 1) {
        setResults([]);
      }
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      setIsSearching(true);
      try {
        const items = await searchProducts(query, 8);
        if (!cancelled) {
          setResults(items);
        }
      } catch {
        if (!cancelled) {
          setResults([]);
        }
      } finally {
        if (!cancelled) {
          setIsSearching(false);
        }
      }
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [row.productName, isDropdownOpen, row.productId]);

  const trimmedQuery = row.productName.trim();
  const hasExactMatch = results.some(
    (p) => p.name.trim().toLowerCase() === trimmedQuery.toLowerCase()
  );
  const showMissingPrompt =
    !row.productId && trimmedQuery.length >= 1 && !isSearching && !hasExactMatch;

  return (
    <div className="rounded-[20px] border border-white/[0.06] bg-[#181E1B]/70 p-3 space-y-2.5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
        {/* Product Autocomplete */}
        <div ref={containerRef} className="relative flex-1">
          <Input
            placeholder="Пошук продукту (напр. Яйця C0)"
            prefixIcon={<Search className="h-3.5 w-3.5" />}
            suffix={
              row.productId ? (
                <span title="Продукт обрано з каталогу" className="text-[#52D6A8]">
                  <Check className="h-4 w-4" />
                </span>
              ) : undefined
            }
            value={row.productName}
            onFocus={() => {
              if (!row.productId && trimmedQuery.length >= 1) {
                setIsDropdownOpen(true);
              }
            }}
            onChange={(e) => {
              onQueryChange(e.target.value);
              setIsDropdownOpen(e.target.value.trim().length >= 1);
            }}
          />

          {isDropdownOpen && !row.productId && trimmedQuery.length >= 1 && (
            <div className="absolute left-0 right-0 z-30 mt-1.5 max-h-56 overflow-y-auto divide-y divide-white/[0.06] rounded-[18px] border border-white/[0.1] bg-[#141916] shadow-[0_18px_48px_rgba(0,0,0,0.8)] backdrop-blur-xl">
              {isSearching && (
                <div className="px-3.5 py-2.5 text-xs text-[#7E8B84]">
                  Пошук у каталозі продуктів...
                </div>
              )}

              {!isSearching &&
                results.map((product) => (
                  <button
                    key={product.id}
                    type="button"
                    onClick={() => {
                      onSelectProduct(product);
                      setIsDropdownOpen(false);
                    }}
                    className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors hover:bg-[#181E1B]"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-[#F3F6F4]">
                        {product.name}
                        {product.brand ? (
                          <span className="font-normal text-[#7E8B84]"> · {product.brand}</span>
                        ) : null}
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#7E8B84] tabular-nums">
                        {Math.round(product.caloriesPer100g)} ккал · Б {product.proteinPer100g}г · В{' '}
                        {product.carbsPer100g}г · Ж {product.fatPer100g}г / 100г
                      </div>
                    </div>
                  </button>
                ))}

              {showMissingPrompt && (
                <div className="flex items-center justify-between gap-2 bg-[#151A17] p-2.5">
                  <span className="truncate text-xs text-[#C2CCC6]">
                    «{trimmedQuery}» не знайдено
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    icon={<PlusCircle className="h-3.5 w-3.5 text-[#C8F560]" />}
                    onClick={() => {
                      setIsDropdownOpen(false);
                      onRequestCreateProduct(trimmedQuery);
                    }}
                    className="shrink-0 border-[#C8F560]/30 text-[11px] text-[#C8F560] hover:bg-[#C8F560]/10"
                  >
                    Створити продукт
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Quantity, Unit & Remove */}
        <div className="flex items-center gap-2">
          {row.isUnmeasured ? (
            <div className="w-48 sm:w-52 shrink-0">
              <Input
                type="number"
                min="0"
                step="any"
                placeholder="орієнтовна вага для КБЖВ (необов'язково)"
                title="орієнтовна вага для КБЖВ (необов'язково)"
                aria-label="орієнтовна вага для КБЖВ (необов'язково)"
                value={row.quantity}
                onChange={(e) => onFieldChange('quantity', e.target.value)}
                className="h-9 text-xs"
              />
            </div>
          ) : (
            <div className="w-32 shrink-0">
              <QuantityStepper
                size="sm"
                unit={row.unit}
                min={0.1}
                value={row.quantity}
                onChange={(val) => onFieldChange('quantity', val)}
                aria-label="Кількість інгредієнта"
              />
            </div>
          )}
          <div className="w-20 shrink-0">
            <Select
              pill
              value={row.unit}
              onChange={(e) => onFieldChange('unit', e.target.value)}
              aria-label="Одиниця виміру"
              className="h-9 py-1.5 pl-3 pr-2.5 text-xs"
            >
              {ALL_UNIT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.shortLabel}
                </option>
              ))}
            </Select>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={!canRemove}
            onClick={onRemove}
            className="shrink-0 text-[#7E8B84] hover:text-[#E85D5D]"
            aria-label="Видалити інгредієнт"
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {/* Unmeasured, Optional & OR Choice Group Controls */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => onToggleUnmeasured(!row.isUnmeasured)}
          aria-pressed={Boolean(row.isUnmeasured)}
          className={cn(
            'inline-flex items-center gap-2 rounded-full border px-3 py-1 text-[11px] font-medium transition-colors',
            row.isUnmeasured
              ? 'border-amber-400/45 bg-amber-400/12 text-amber-300'
              : 'border-white/[0.06] bg-[#151A17] text-[#7E8B84] hover:text-[#D7DFDA]'
          )}
        >
          <span
            className={cn(
              'h-1.5 w-1.5 rounded-full',
              row.isUnmeasured ? 'bg-amber-400' : 'bg-[#7E8B84]/50'
            )}
            aria-hidden="true"
          />
          <span>На око</span>
        </button>

        <button
          type="button"
          onClick={() => onToggleOptional(!row.isOptional)}
          aria-pressed={Boolean(row.isOptional)}
          className={cn(
            'inline-flex items-center gap-2 rounded-full border px-3 py-1 text-[11px] font-medium transition-colors',
            row.isOptional
              ? 'border-[#52D6A8]/40 bg-[#52D6A8]/12 text-[#52D6A8]'
              : 'border-white/[0.06] bg-[#151A17] text-[#7E8B84] hover:text-[#D7DFDA]'
          )}
        >
          <span
            className={cn(
              'h-1.5 w-1.5 rounded-full',
              row.isOptional ? 'bg-[#52D6A8]' : 'bg-[#7E8B84]/50'
            )}
            aria-hidden="true"
          />
          <span>Опційно (спеції або зелень)</span>
        </button>

        <button
          type="button"
          onClick={() => {
            const isOrActive = row.optionGroupKey !== null && row.optionGroupKey !== undefined;
            if (isOrActive) {
              onOptionGroupChange(null, null);
            } else {
              onOptionGroupChange('base', 'Оберіть основу');
            }
          }}
          aria-pressed={row.optionGroupKey !== null && row.optionGroupKey !== undefined}
          className={cn(
            'inline-flex items-center gap-2 rounded-full border px-3 py-1 text-[11px] font-medium transition-colors',
            row.optionGroupKey !== null && row.optionGroupKey !== undefined
              ? 'border-[#C8F560]/45 bg-[#C8F560]/12 text-[#C8F560]'
              : 'border-white/[0.06] bg-[#151A17] text-[#7E8B84] hover:text-[#D7DFDA]'
          )}
        >
          <span
            className={cn(
              'h-1.5 w-1.5 rounded-full',
              row.optionGroupKey !== null && row.optionGroupKey !== undefined
                ? 'bg-[#C8F560]'
                : 'bg-[#7E8B84]/50'
            )}
            aria-hidden="true"
          />
          <span>Група вибору (OR)</span>
        </button>
      </div>

      {row.optionGroupKey !== null && row.optionGroupKey !== undefined && (
        <div className="grid grid-cols-1 gap-2 pt-0.5 sm:grid-cols-2">
          <Input
            placeholder="Ключ групи (напр. base)"
            value={row.optionGroupKey}
            onChange={(e) => onOptionGroupChange(e.target.value, row.groupLabel ?? null)}
            aria-label="Ключ групи вибору"
            className="text-xs"
          />
          <Input
            placeholder="Назва групи (напр. Оберіть основу)"
            value={row.groupLabel ?? ''}
            onChange={(e) => onOptionGroupChange(row.optionGroupKey ?? 'base', e.target.value)}
            aria-label="Назва групи вибору"
            className="text-xs"
          />
        </div>
      )}
    </div>
  );
}
