import React, { useState, useEffect, useRef } from 'react';
import { Modal } from '../../components/ui/Modal';
import { Button } from '../../components/ui/Button';
import { FilterChip } from '../../components/ui/Badge';
import { Input, Select, FormField, FormLabel, FormError } from '../../components/ui/Input';
import {
  StorageLocation,
  MeasurementUnit,
  CreateInventoryItemRequest,
  ProductCatalogItem,
} from '../../types/api';
import { ediensApi, getActiveHouseholdId, EdiensApiError } from '../../api/client';
import {
  getSmartStorageDefaults,
  inferDefaultUnit,
  toEndOfDayUtcIso,
} from '../../lib/storageHeuristics';
import {
  Plus,
  Refrigerator,
  Archive,
  Snowflake,
  ScanBarcode,
  Search,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Calendar,
} from 'lucide-react';

export interface AddInventoryModalProps {
  isOpen: boolean;
  householdId?: string;
  onClose: () => void;
  onAdd: (item: CreateInventoryItemRequest) => Promise<void> | void;
}

function addDaysFromTodayStr(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function AddInventoryModal({ isOpen, householdId, onClose, onAdd }: AddInventoryModalProps) {
  const [barcode, setBarcode] = useState('');
  const [isSearchingBarcode, setIsSearchingBarcode] = useState(false);
  const [barcodeMessage, setBarcodeMessage] = useState<{ text: string; isError: boolean } | null>(null);

  const [productId, setProductId] = useState<string | null>(null);
  const [selectedProductName, setSelectedProductName] = useState<string | null>(null);
  const [productName, setProductName] = useState('');
  const [location, setLocation] = useState<StorageLocation>('Fridge');
  const [quantity, setQuantity] = useState<string>('500');
  const [unit, setUnit] = useState<MeasurementUnit>('g');
  const [expiresAtDate, setExpiresAtDate] = useState<string>(() => addDaysFromTodayStr(7));

  const [errorName, setErrorName] = useState<string | null>(null);
  const [errorQuantity, setErrorQuantity] = useState<string | null>(null);
  const [errorExpiresAt, setErrorExpiresAt] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Autocomplete state
  const [searchResults, setSearchResults] = useState<ProductCatalogItem[]>([]);
  const [isSearchingProduct, setIsSearchingProduct] = useState(false);
  const [showProductDropdown, setShowProductDropdown] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const applySmartDefaults = (name: string) => {
    const defaults = getSmartStorageDefaults(name);
    const inferredUnit = inferDefaultUnit(name);
    setLocation(defaults.location);
    setUnit(inferredUnit);
    setExpiresAtDate(defaults.expiryDateStr);
    if (inferredUnit === 'pcs') {
      setQuantity('1');
    } else if (inferredUnit === 'ml' || inferredUnit === 'g') {
      setQuantity('500');
    }
  };

  // Debounced product catalog search
  useEffect(() => {
    const query = productName.trim();
    if (query.length < 2) {
      setSearchResults([]);
      setShowProductDropdown(false);
      return;
    }

    const timer = setTimeout(async () => {
      setIsSearchingProduct(true);
      try {
        const results = await ediensApi.products.search(query, 6);
        setSearchResults(results);
        setShowProductDropdown(results.length > 0 && selectedProductName !== query);
      } catch {
        setSearchResults([]);
      } finally {
        setIsSearchingProduct(false);
      }
    }, 250);

    return () => clearTimeout(timer);
  }, [productName, selectedProductName]);

  // Click outside listener for dropdown
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setShowProductDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleSelectProduct = (product: ProductCatalogItem) => {
    setProductName(product.name);
    setSelectedProductName(product.name);
    setProductId(product.id ?? null);
    if (product.barcode) setBarcode(product.barcode);
    setShowProductDropdown(false);
    setErrorName(null);
    setSubmitError(null);

    applySmartDefaults(product.name);

    setBarcodeMessage({
      text: `Знайдено в каталозі: «${product.name}» (${product.brand || 'Локальна база'}) • ${product.caloriesPer100g} ккал/100г`,
      isError: false,
    });
  };

  const handleBarcodeLookup = async () => {
    const code = barcode.trim();
    if (!code) return;

    setIsSearchingBarcode(true);
    setBarcodeMessage(null);
    setSubmitError(null);

    try {
      const product = await ediensApi.products.getByBarcode(code);
      const resolvedId = product.id ?? null;

      setProductName(product.name);
      setSelectedProductName(product.name);
      setProductId(resolvedId);
      setBarcode(code);

      applySmartDefaults(product.name);

      setBarcodeMessage({
        text: `Знайдено в каталозі: «${product.name}» (${product.brand || 'Локальна база'}) • ${product.caloriesPer100g} ккал/100г`,
        isError: false,
      });
      setErrorName(null);
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError ? err.problem?.detail || err.message : 'Штрих-код не знайдено в каталозі';
      setBarcodeMessage({
        text: msg,
        isError: true,
      });
    } finally {
      setIsSearchingBarcode(false);
    }
  };

  const resetForm = () => {
    setBarcode('');
    setBarcodeMessage(null);
    setProductId(null);
    setSelectedProductName(null);
    setProductName('');
    setLocation('Fridge');
    setQuantity('500');
    setUnit('g');
    setExpiresAtDate(addDaysFromTodayStr(7));
    setErrorName(null);
    setErrorQuantity(null);
    setErrorExpiresAt(null);
    setSubmitError(null);
    setShowProductDropdown(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    let hasError = false;

    if (!productName.trim()) {
      setErrorName('Вкажіть назву продукту');
      hasError = true;
    } else {
      setErrorName(null);
    }

    const qty = parseFloat(quantity);
    if (isNaN(qty) || qty <= 0) {
      setErrorQuantity('Кількість має бути більшою за 0');
      hasError = true;
    } else {
      setErrorQuantity(null);
    }

    if (!expiresAtDate) {
      setErrorExpiresAt('Вкажіть дату придатності');
      hasError = true;
    } else {
      setErrorExpiresAt(null);
    }

    if (hasError) return;

    const expiresAt = toEndOfDayUtcIso(expiresAtDate);
    const activeHouseholdId = householdId || getActiveHouseholdId();

    setIsSubmitting(true);
    try {
      await onAdd({
        householdId: activeHouseholdId,
        productId: productId || null,
        productName: productName.trim(),
        location,
        quantity: qty,
        unit,
        expiresAt,
      });

      resetForm();
      onClose();
    } catch (err: unknown) {
      if (err instanceof EdiensApiError) {
        const fieldErrors =
          (err.problem?.errors as Record<string, string[]> | undefined) ||
          (err.problem?.extensions?.errors as Record<string, string[]> | undefined);

        if (fieldErrors && typeof fieldErrors === 'object' && !Array.isArray(fieldErrors)) {
          if (fieldErrors.productName?.[0]) setErrorName(fieldErrors.productName[0]);
          if (fieldErrors.quantity?.[0]) setErrorQuantity(fieldErrors.quantity[0]);
          if (fieldErrors.expiresAt?.[0]) setErrorExpiresAt(fieldErrors.expiresAt[0]);
          const otherFieldErrors = Object.entries(fieldErrors)
            .filter(([k]) => k !== 'productName' && k !== 'quantity' && k !== 'expiresAt')
            .flatMap(([, msgs]) => msgs);
          if (otherFieldErrors.length > 0) {
            setSubmitError(otherFieldErrors.join(' '));
          } else if (
            !fieldErrors.productName?.[0] &&
            !fieldErrors.quantity?.[0] &&
            !fieldErrors.expiresAt?.[0]
          ) {
            setSubmitError(err.problem?.detail || err.message);
          }
        } else {
          setSubmitError(err.problem?.detail || err.message || 'Помилка додавання партії');
        }
      } else {
        setSubmitError('Не вдалося додати продукт на склад');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="lg"
      title={
        <div className="flex items-center gap-2.5">
          <span className="h-8 w-8 rounded-full bg-[#C8F560]/15 border border-[#C8F560]/30 flex items-center justify-center shrink-0">
            <Plus className="h-4 w-4 text-[#C8F560]" />
          </span>
          <span>Додати продукт у запаси</span>
        </div>
      }
      description="Внесіть продукт із кількістю, зоною зберігання та терміном придатності."
    >
      <form onSubmit={handleSubmit} className="space-y-4 pt-1">
        {/* Barcode Search & Fast Autofill */}
        <div className="p-3.5 rounded-2xl bg-[#111613] border border-white/[0.06] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#D7DFDA] flex items-center gap-1.5">
              <ScanBarcode className="h-4 w-4 text-[#52D6A8]" />
              <span>Штрих-код</span>
            </span>
            <span className="text-[11px] font-mono text-[#7E8B84]">Автозаповнення КБЖВ</span>
          </div>

          <div className="flex items-center gap-2">
            <Input
              pill
              placeholder="8 або 13 цифр..."
              value={barcode}
              onChange={(e) => setBarcode(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleBarcodeLookup();
                }
              }}
              className="font-mono text-xs"
            />
            <Button
              type="button"
              variant="secondary"
              size="md"
              icon={
                isSearchingBarcode ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Search className="h-3.5 w-3.5" />
                )
              }
              onClick={handleBarcodeLookup}
              disabled={isSearchingBarcode || !barcode.trim()}
              className="shrink-0"
            >
              Знайти
            </Button>
          </div>

          {barcodeMessage && (
            <div
              className={`text-xs px-3 py-2 rounded-2xl border flex items-center gap-2 animate-fade-in ${
                barcodeMessage.isError
                  ? 'bg-[#E85D5D]/[0.10] border-[#E85D5D]/25 text-[#F3A2A2]'
                  : 'bg-[#52D6A8]/[0.10] border-[#52D6A8]/25 text-[#52D6A8]'
              }`}
            >
              {barcodeMessage.isError ? (
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              )}
              <span>{barcodeMessage.text}</span>
            </div>
          )}
        </div>

        {/* Product Name with Live Search Dropdown */}
        <div className="relative" ref={dropdownRef}>
          <FormField>
            <FormLabel htmlFor="product-name" required>
              Назва продукту
            </FormLabel>
            <div className="relative">
              <Input
                id="product-name"
                pill
                placeholder="Наприклад: Куряче філе або Молоко 2.5%"
                value={productName}
                onChange={(e) => {
                  const val = e.target.value;
                  setProductName(val);
                  if (selectedProductName && val.trim() !== selectedProductName) {
                    setProductId(null);
                    setSelectedProductName(null);
                  }
                  if (errorName) setErrorName(null);
                  if (submitError) setSubmitError(null);
                }}
                onFocus={() => {
                  if (searchResults.length > 0 && selectedProductName !== productName.trim()) {
                    setShowProductDropdown(true);
                  }
                }}
                autoComplete="off"
                error={Boolean(errorName)}
              />
              {isSearchingProduct && (
                <div className="absolute right-3.5 top-1/2 -translate-y-1/2">
                  <Loader2 className="h-4 w-4 animate-spin text-[#7E8B84]" />
                </div>
              )}
            </div>
            <FormError message={errorName} />
          </FormField>

          {showProductDropdown && searchResults.length > 0 && (
            <div className="absolute z-50 left-0 right-0 mt-1.5 bg-[#181E1B]/95 backdrop-blur-xl border border-white/[0.10] rounded-2xl shadow-[0_20px_50px_rgba(0,0,0,0.8)] overflow-hidden max-h-60 overflow-y-auto">
              <div className="px-3.5 py-2 text-[10px] uppercase tracking-wider font-semibold text-[#8D9B93] bg-[#141916] border-b border-white/[0.06] flex items-center gap-1.5">
                <Search className="h-3 w-3 text-[#52D6A8]" />
                <span>Знайдено в каталозі</span>
              </div>
              {searchResults.map((product) => (
                <button
                  key={product.id}
                  type="button"
                  onClick={() => handleSelectProduct(product)}
                  className="w-full text-left px-3.5 py-2.5 hover:bg-white/[0.05] border-b border-white/[0.04] last:border-b-0 transition-colors flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-[#F3F6F4] truncate">{product.name}</div>
                    {product.brand && <div className="text-[11px] text-[#7E8B84] truncate">{product.brand}</div>}
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="text-xs font-mono font-semibold text-[#C8F560]">
                      {product.caloriesPer100g} ккал
                    </div>
                    <div className="text-[10px] font-mono text-[#7E8B84]">
                      Б:{product.proteinPer100g} Ж:{product.fatPer100g} В:{product.carbsPer100g}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Storage Location Selector */}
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

        {/* Quantity & Unit */}
        <div className="grid grid-cols-2 gap-3">
          <FormField>
            <FormLabel htmlFor="quantity" required>
              Кількість
            </FormLabel>
            <Input
              id="quantity"
              pill
              type="number"
              step="any"
              min="0.01"
              value={quantity}
              onChange={(e) => {
                setQuantity(e.target.value);
                if (errorQuantity) setErrorQuantity(null);
                if (submitError) setSubmitError(null);
              }}
              error={Boolean(errorQuantity)}
              className="font-mono"
            />
            <FormError message={errorQuantity} />
          </FormField>

          <FormField>
            <FormLabel htmlFor="unit">Одиниця виміру</FormLabel>
            <Select
              id="unit"
              pill
              value={unit}
              onChange={(e) => setUnit(e.target.value as MeasurementUnit)}
            >
              <option value="g">грами (г)</option>
              <option value="ml">мілілітри (мл)</option>
              <option value="pcs">штуки (шт)</option>
            </Select>
          </FormField>
        </div>

        {/* Expiration Date Picker + Quick Presets */}
        <FormField>
          <FormLabel htmlFor="add-expires-at" required>
            Термін придатності
          </FormLabel>
          <Input
            id="add-expires-at"
            pill
            type="date"
            value={expiresAtDate}
            onChange={(e) => {
              setExpiresAtDate(e.target.value);
              if (errorExpiresAt) setErrorExpiresAt(null);
              if (submitError) setSubmitError(null);
            }}
            prefixIcon={<Calendar className="h-4 w-4 text-[#7E8B84]" />}
            error={Boolean(errorExpiresAt)}
            className="font-mono text-sm [color-scheme:dark]"
          />
          <FormError message={errorExpiresAt} />
          <div className="flex flex-wrap items-center gap-2 pt-1.5">
            {[
              { label: '+3 дн', days: 3 },
              { label: '+7 дн', days: 7 },
              { label: '+14 дн', days: 14 },
              { label: '+30 дн', days: 30 },
            ].map((p) => {
              const targetDate = addDaysFromTodayStr(p.days);
              const isActive = expiresAtDate === targetDate;
              return (
                <FilterChip
                  key={p.days}
                  active={isActive}
                  onClick={() => {
                    setExpiresAtDate(targetDate);
                    if (errorExpiresAt) setErrorExpiresAt(null);
                  }}
                  className="h-8 px-3 text-xs font-mono"
                >
                  {p.label}
                </FilterChip>
              );
            })}
          </div>
        </FormField>

        {/* Form-level submission error */}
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
            icon={<Plus className="h-4 w-4" />}
            className="w-full"
          >
            {isSubmitting ? 'Збереження...' : 'Додати в запаси'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
