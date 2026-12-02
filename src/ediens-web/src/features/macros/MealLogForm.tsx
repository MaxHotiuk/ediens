import React, { useState, useEffect, useRef, useCallback } from 'react';
import { MealType, MeasurementUnit, ProductCatalogItem, ShoppingMeasurementUnit } from '../../types/api';
import { Button } from '../../components/ui/Button';
import { Badge, FilterChip } from '../../components/ui/Badge';
import { Input, Select, FormField, FormLabel, FormError } from '../../components/ui/Input';
import { QuantityStepper } from '../../components/ui/QuantityStepper';
import { Card, CardHeader, CardTitle, CardContent } from '../../components/ui/Card';
import { Utensils, Plus, Search, Loader2 } from 'lucide-react';
import { ediensApi, generateUuid, EdiensApiError } from '../../api/client';
import {
  ALL_UNIT_OPTIONS,
  calculateMacrosForAmount,
  inferDefaultUnit,
  toCanonicalMeasurement,
} from '../../lib/storageHeuristics';
import { MEAL_TYPE_LIST } from './macroUtils';
import { cn } from '../../lib/utils';

export interface MealLogPayload {
  mealType: MealType;
  productName: string;
  quantity: number;
  unit: MeasurementUnit;
  calories: number;
  protein: number;
  fat: number;
  carbs: number;
  idempotencyKey: string;
  loggedAt: string;
}

export interface SelectedProductNutrition {
  name: string;
  caloriesPer100g: number;
  proteinPer100g: number;
  fatPer100g: number;
  carbsPer100g: number;
}

export interface MealLogPrefillRequest {
  version: number;
  productName?: string;
  quantity?: number;
  unit?: MeasurementUnit;
  mealType?: MealType;
  per100g?: Omit<SelectedProductNutrition, 'name'> | null;
  directMacros?: {
    calories: number;
    protein: number;
    fat: number;
    carbs: number;
  } | null;
  focusInput?: boolean;
  scrollIntoView?: boolean;
}

export interface MealLogFormProps {
  onLogMeal: (meal: MealLogPayload) => Promise<void>;
  prefill?: MealLogPrefillRequest | null;
}

const MACRO_INPUT_FIELDS = [
  { key: 'calories', label: 'Калорії', unit: 'ккал', dot: '#B8F068' },
  { key: 'protein', label: 'Білки', unit: 'г', dot: '#E85D5D' },
  { key: 'fat', label: 'Жири', unit: 'г', dot: '#9FE870' },
  { key: 'carbs', label: 'Вуглеводи', unit: 'г', dot: '#9B8AFB' },
] as const;

export function MealLogForm({ onLogMeal, prefill }: MealLogFormProps) {
  const [mealType, setMealType] = useState<MealType>('Breakfast');
  const [productName, setProductName] = useState('');
  const [quantity, setQuantity] = useState<string>('150');
  const [unit, setUnit] = useState<ShoppingMeasurementUnit>('g');
  const [calories, setCalories] = useState<string>('');
  const [protein, setProtein] = useState<string>('');
  const [fat, setFat] = useState<string>('');
  const [carbs, setCarbs] = useState<string>('');
  const [selectedProductNutrition, setSelectedProductNutrition] =
    useState<SelectedProductNutrition | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => generateUuid());
  const [isHighlighted, setIsHighlighted] = useState(false);

  const [searchResults, setSearchResults] = useState<ProductCatalogItem[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [showDropdown, setShowDropdown] = useState(false);

  const dropdownRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const qtyInputRef = useRef<HTMLInputElement>(null);

  const applyCalculatedMacros = useCallback(
    (
      nutrition: SelectedProductNutrition,
      name: string,
      qtyStr: string,
      targetUnit: ShoppingMeasurementUnit
    ) => {
      const qty = parseFloat(qtyStr);
      const calculated = calculateMacrosForAmount(
        nutrition,
        name,
        Number.isFinite(qty) && qty > 0 ? qty : 0,
        targetUnit
      );
      setCalories(String(calculated.calories));
      setProtein(String(calculated.protein));
      setFat(String(calculated.fat));
      setCarbs(String(calculated.carbs));
    },
    []
  );

  // Sync external prefill requests (quick-action, search pick, inventory pick, repeat edit)
  useEffect(() => {
    if (!prefill) return;

    if (prefill.mealType) {
      setMealType(prefill.mealType);
    }

    if (prefill.productName !== undefined) {
      const nextName = prefill.productName;
      const nextUnit = prefill.unit ?? inferDefaultUnit(nextName);
      const nextQty = prefill.quantity ?? (nextUnit === 'pcs' ? 1 : nextUnit === 'ml' ? 250 : 150);
      const nextQtyStr = String(nextQty);

      setProductName(nextName);
      setUnit(nextUnit);
      setQuantity(nextQtyStr);
      setShowDropdown(false);
      setError(null);

      if (prefill.per100g) {
        const nutrition: SelectedProductNutrition = {
          name: nextName,
          ...prefill.per100g,
        };
        setSelectedProductNutrition(nutrition);
        applyCalculatedMacros(nutrition, nextName, nextQtyStr, nextUnit);
      } else if (prefill.directMacros) {
        setSelectedProductNutrition(null);
        setCalories(String(prefill.directMacros.calories));
        setProtein(String(prefill.directMacros.protein));
        setFat(String(prefill.directMacros.fat));
        setCarbs(String(prefill.directMacros.carbs));
      } else {
        setSelectedProductNutrition(null);
      }
    }

    if (prefill.scrollIntoView) {
      cardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    setIsHighlighted(true);
    const highlightTimer = setTimeout(() => setIsHighlighted(false), 1200);

    const focusTimer = setTimeout(() => {
      if (prefill.focusInput) {
        nameInputRef.current?.focus();
      } else if (prefill.per100g || prefill.directMacros) {
        qtyInputRef.current?.focus();
      }
    }, 120);

    return () => {
      clearTimeout(highlightTimer);
      clearTimeout(focusTimer);
    };
  }, [prefill, applyCalculatedMacros]);

  // Inline product catalog autocomplete when typing directly in form input
  useEffect(() => {
    const query = productName.trim();
    if (query.length < 2 || (selectedProductNutrition && query === selectedProductNutrition.name)) {
      setSearchResults([]);
      setShowDropdown(false);
      return;
    }

    const timer = setTimeout(async () => {
      setIsSearching(true);
      try {
        const results = await ediensApi.products.search(query, 6);
        setSearchResults(results);
        setShowDropdown(results.length > 0);
      } catch {
        setSearchResults([]);
      } finally {
        setIsSearching(false);
      }
    }, 250);

    return () => clearTimeout(timer);
  }, [productName, selectedProductNutrition]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setShowDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleSelectProduct = (product: ProductCatalogItem) => {
    const nutrition: SelectedProductNutrition = {
      name: product.name,
      caloriesPer100g: product.caloriesPer100g,
      proteinPer100g: product.proteinPer100g,
      fatPer100g: product.fatPer100g,
      carbsPer100g: product.carbsPer100g,
    };

    const inferredUnit = inferDefaultUnit(product.name);
    const lowerName = product.name.toLowerCase();
    const defaultQty =
      inferredUnit === 'pcs'
        ? lowerName.includes('яйц')
          ? 2
          : 1
        : inferredUnit === 'ml'
          ? 250
          : 150;
    const defaultQtyStr = String(defaultQty);

    setProductName(product.name);
    setSelectedProductNutrition(nutrition);
    setUnit(inferredUnit);
    setQuantity(defaultQtyStr);
    setShowDropdown(false);
    setError(null);

    applyCalculatedMacros(nutrition, product.name, defaultQtyStr, inferredUnit);
  };

  const handleProductNameChange = (value: string) => {
    setProductName(value);
    if (selectedProductNutrition && value.trim() !== selectedProductNutrition.name) {
      setSelectedProductNutrition(null);
    }
  };

  const handleQuantityChange = (nextQty: string) => {
    setQuantity(nextQty);
    if (selectedProductNutrition) {
      applyCalculatedMacros(selectedProductNutrition, productName, nextQty, unit);
    }
  };

  const handleUnitChange = (nextUnit: ShoppingMeasurementUnit) => {
    setUnit(nextUnit);
    if (selectedProductNutrition) {
      applyCalculatedMacros(selectedProductNutrition, productName, quantity, nextUnit);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!productName.trim()) {
      setError('Вкажіть назву страви або продукту.');
      return;
    }

    const qty = parseFloat(quantity);
    const cal = calories.trim() === '' ? NaN : parseFloat(calories);
    const p = protein.trim() === '' ? 0 : parseFloat(protein);
    const f = fat.trim() === '' ? 0 : parseFloat(fat);
    const c = carbs.trim() === '' ? 0 : parseFloat(carbs);

    if (
      isNaN(qty) ||
      qty <= 0 ||
      isNaN(cal) ||
      cal < 0 ||
      isNaN(p) ||
      p < 0 ||
      isNaN(f) ||
      f < 0 ||
      isNaN(c) ||
      c < 0
    ) {
      setError('Перевірте кількість (більше 0) та значення калорій і макросів (не менше 0).');
      return;
    }

    setError(null);
    setIsSubmitting(true);

    try {
      const canonical = toCanonicalMeasurement(qty, unit);
      await onLogMeal({
        mealType,
        productName: productName.trim(),
        quantity: canonical.quantity,
        unit: canonical.unit,
        calories: Math.round(cal),
        protein: Math.round(p * 10) / 10,
        fat: Math.round(f * 10) / 10,
        carbs: Math.round(c * 10) / 10,
        idempotencyKey,
        loggedAt: new Date().toISOString(),
      });

      setProductName('');
      setSelectedProductNutrition(null);
      setCalories('');
      setProtein('');
      setFat('');
      setCarbs('');
      setShowDropdown(false);
      setIdempotencyKey(generateUuid());
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError
          ? err.problem?.detail || err.message
          : 'Не вдалося зберегти прийом їжі. Спробуйте ще раз.';
      setError(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const macroValues: Record<(typeof MACRO_INPUT_FIELDS)[number]['key'], string> = {
    calories,
    protein,
    fat,
    carbs,
  };

  const macroSetters: Record<(typeof MACRO_INPUT_FIELDS)[number]['key'], (v: string) => void> = {
    calories: setCalories,
    protein: setProtein,
    fat: setFat,
    carbs: setCarbs,
  };

  return (
    <Card
      ref={cardRef}
      id="meal-log-form"
      className={cn(
        'transition-all duration-300',
        isHighlighted && 'border-[#C8F560]/45 ring-2 ring-[#C8F560]/20'
      )}
    >
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-[#C8F560]/20 bg-[#C8F560]/10 text-[#C8F560]">
              <Utensils className="h-4 w-4" />
            </span>
            <span>Запис прийому їжі</span>
          </CardTitle>

          {selectedProductNutrition && (
            <Badge variant="fefo-fresh" className="font-sans text-[11px]">
              Авто-КБЖВ
            </Badge>
          )}
        </div>
      </CardHeader>

      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <FormLabel uppercase>Прийом їжі</FormLabel>
            <div className="flex flex-wrap gap-2">
              {MEAL_TYPE_LIST.map((tab) => (
                <FilterChip
                  key={tab.id}
                  active={mealType === tab.id}
                  disabled={isSubmitting}
                  onClick={() => setMealType(tab.id)}
                  className="h-8 px-3.5"
                >
                  {tab.label}
                </FilterChip>
              ))}
            </div>
          </div>

          <div className="space-y-3">
            <div className="relative" ref={dropdownRef}>
              <FormField>
                <FormLabel htmlFor="meal-name" required>
                  Назва страви або продукту
                </FormLabel>
                <div className="relative">
                  <Input
                    ref={nameInputRef}
                    id="meal-name"
                    placeholder="Наприклад, Куряче філе або Вівсянка..."
                    value={productName}
                    onChange={(e) => handleProductNameChange(e.target.value)}
                    onFocus={() => {
                      if (searchResults.length > 0) setShowDropdown(true);
                    }}
                    disabled={isSubmitting}
                    autoComplete="off"
                  />
                  {isSearching && (
                    <div className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2">
                      <Loader2 className="h-4 w-4 animate-spin text-[#52D6A8]" />
                    </div>
                  )}
                </div>
              </FormField>

              {showDropdown && searchResults.length > 0 && (
                <div className="absolute left-0 right-0 z-50 mt-1.5 max-h-60 overflow-y-auto rounded-2xl border border-white/[0.1] bg-[#181E1B] shadow-2xl">
                  <div className="flex items-center gap-1.5 border-b border-white/[0.06] bg-[#141916] px-3.5 py-2 text-[10px] font-semibold uppercase tracking-wider text-[#7E8B84]">
                    <Search className="h-3 w-3 text-[#52D6A8]" />
                    <span>Каталог продуктів</span>
                  </div>
                  {searchResults.map((product) => (
                    <button
                      key={product.id}
                      type="button"
                      onClick={() => handleSelectProduct(product)}
                      className="flex w-full items-center justify-between gap-2 border-b border-white/[0.05] px-3.5 py-2.5 text-left transition-colors last:border-b-0 hover:bg-white/[0.05]"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-xs font-medium text-[#F3F6F4]">
                          {product.name}
                        </div>
                        {product.brand && (
                          <div className="truncate text-[10px] text-[#7E8B84]">
                            {product.brand}
                          </div>
                        )}
                      </div>
                      <div className="shrink-0 text-right tabular-nums">
                        <div className="text-xs font-semibold text-[#C8F560]">
                          {product.caloriesPer100g} ккал
                        </div>
                        <div className="text-[10px] text-[#7E8B84]">
                          Б:{product.proteinPer100g} В:{product.carbsPer100g} Ж:{product.fatPer100g}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <FormField>
              <FormLabel htmlFor="meal-qty" required>
                Порція
              </FormLabel>
              <div className="grid grid-cols-[1fr_84px] gap-2">
                <QuantityStepper
                  inputRef={qtyInputRef}
                  id="meal-qty"
                  unit={unit}
                  min={0.1}
                  value={quantity}
                  disabled={isSubmitting}
                  onChange={(val) => handleQuantityChange(val)}
                />
                <Select
                  pill
                  aria-label="Одиниця виміру"
                  value={unit}
                  disabled={isSubmitting}
                  onChange={(e) => handleUnitChange(e.target.value as ShoppingMeasurementUnit)}
                >
                  {ALL_UNIT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.shortLabel}
                    </option>
                  ))}
                </Select>
              </div>
            </FormField>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <FormLabel uppercase>Нутрієнти порції</FormLabel>
              {selectedProductNutrition && (
                <span className="text-[11px] text-[#52D6A8]">
                  Перерахунок за каталогом
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              {MACRO_INPUT_FIELDS.map((field) => (
                <div
                  key={field.key}
                  className="rounded-2xl border border-white/[0.06] bg-[#151A17] p-3 transition-colors focus-within:border-white/[0.14]"
                >
                  <label
                    htmlFor={`meal-${field.key}`}
                    className="flex items-center gap-1.5 text-[11px] font-medium text-[#8D9B93]"
                  >
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: field.dot }}
                      aria-hidden="true"
                    />
                    <span>{field.label}</span>
                  </label>
                  <div className="mt-1.5 flex items-baseline gap-1.5">
                    <input
                      id={`meal-${field.key}`}
                      type="number"
                      min="0"
                      step="any"
                      placeholder="0"
                      value={macroValues[field.key]}
                      disabled={isSubmitting}
                      onChange={(e) => macroSetters[field.key](e.target.value)}
                      className="w-full bg-transparent text-base font-semibold text-[#F3F6F4] tabular-nums placeholder:text-[#5A655F] focus:outline-none"
                    />
                    <span className="shrink-0 text-xs text-[#7E8B84]">{field.unit}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {error && <FormError message={error} />}

          <div className="pt-1">
            <Button
              variant="primary"
              size="pill-lg"
              type="submit"
              loading={isSubmitting}
              disabled={isSubmitting}
              icon={<Plus className="h-4 w-4 text-[#0A0D0B]" />}
              className="w-full"
            >
              Залогувати прийом їжі
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
