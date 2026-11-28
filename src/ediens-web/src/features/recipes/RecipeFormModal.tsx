import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Modal } from '../../components/ui/Modal';
import { Button } from '../../components/ui/Button';
import { Input, FormField, FormLabel, FormError } from '../../components/ui/Input';
import { MeasurementUnit, ProductCatalogItem } from '../../types/api';
import {
  createRecipe,
  updateRecipe,
  searchProducts,
  createProduct,
  RecipeWithMeta,
  RecipeIngredientInput,
  CreateOrUpdateRecipePayload,
} from '../../api/recipesAndPlanning';
import { getActiveHouseholdId, EdiensApiError } from '../../api/client';
import { Plus, Trash2, UtensilsCrossed, Search, Check, Sparkles } from 'lucide-react';

export interface RecipeFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialRecipe?: RecipeWithMeta | null;
  onSaved: (recipe: RecipeWithMeta, isEdit: boolean) => void;
  onShowToast: (title: string, desc: string, variant?: 'info' | 'success' | 'warning' | 'error') => void;
}

interface IngredientRowState {
  productId?: string;
  productName: string;
  quantity: string;
  unit: MeasurementUnit;
  caloriesPer100g?: number;
  proteinPer100g?: number;
  fatPer100g?: number;
  carbsPer100g?: number;
}

const EMPTY_INGREDIENT: IngredientRowState = {
  productName: '',
  quantity: '100',
  unit: 'g',
};

interface IngredientProductFieldProps {
  value: string;
  selectedProductId?: string;
  onQueryChange: (name: string) => void;
  onSelectProduct: (product: ProductCatalogItem) => void;
  onShowToast: (title: string, desc: string, variant?: 'info' | 'success' | 'warning' | 'error') => void;
}

function IngredientProductField({
  value,
  selectedProductId,
  onQueryChange,
  onSelectProduct,
  onShowToast,
}: IngredientProductFieldProps) {
  const [results, setResults] = useState<ProductCatalogItem[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [showCreateForm, setShowCreateForm] = useState(false);

  // Inline quick-create product form state
  const [newName, setNewName] = useState('');
  const [newCalories, setNewCalories] = useState('');
  const [newProtein, setNewProtein] = useState('');
  const [newFat, setNewFat] = useState('');
  const [newCarbs, setNewCarbs] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);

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
    const query = value.trim();
    if (!isDropdownOpen || query.length < 1 || selectedProductId) {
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
  }, [value, isDropdownOpen, selectedProductId]);

  const trimmedQuery = value.trim();
  const hasExactMatch = results.some(
    (p) => p.name.trim().toLowerCase() === trimmedQuery.toLowerCase()
  );
  const showMissingPrompt =
    !selectedProductId && trimmedQuery.length >= 1 && !isSearching && !hasExactMatch;

  const handleOpenCreateForm = () => {
    setNewName(trimmedQuery);
    setNewCalories('');
    setNewProtein('');
    setNewFat('');
    setNewCarbs('');
    setCreateError(null);
    setIsDropdownOpen(false);
    setShowCreateForm(true);
  };

  const handleCreateProduct = async () => {
    setCreateError(null);
    if (!newName.trim()) {
      setCreateError('Вкажіть назву продукту.');
      return;
    }
    const cal = parseFloat(newCalories);
    const pro = parseFloat(newProtein || '0');
    const fat = parseFloat(newFat || '0');
    const carb = parseFloat(newCarbs || '0');
    if (isNaN(cal) || cal < 0 || isNaN(pro) || pro < 0 || isNaN(fat) || fat < 0 || isNaN(carb) || carb < 0) {
      setCreateError('Вкажіть коректні значення КБЖВ (≥ 0).');
      return;
    }

    setIsCreating(true);
    try {
      const created = await createProduct({
        name: newName.trim(),
        caloriesPer100g: cal,
        proteinPer100g: pro,
        fatPer100g: fat,
        carbsPer100g: carb,
      });
      onSelectProduct(created);
      setShowCreateForm(false);
      onShowToast('Продукт додано', `«${created.name}» додано до каталогу продуктів.`, 'success');
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError
          ? err.problem?.detail || err.message
          : 'Не вдалося додати продукт до каталогу';
      setCreateError(msg);
    } finally {
      setIsCreating(false);
    }
  };

  return (
    <div ref={containerRef} className="relative flex-1 space-y-2">
      <div className="relative">
        <Input
          placeholder="Пошук продукту з каталогу (напр. Яйця C0)"
          prefixIcon={<Search className="h-3.5 w-3.5" />}
          value={value}
          onFocus={() => {
            if (!selectedProductId && trimmedQuery.length >= 1) {
              setIsDropdownOpen(true);
            }
          }}
          onChange={(e) => {
            onQueryChange(e.target.value);
            setShowCreateForm(false);
            setIsDropdownOpen(e.target.value.trim().length >= 1);
          }}
        />
        {selectedProductId && (
          <span
            title="Продукт обрано з каталогу"
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-emerald-400"
          >
            <Check className="h-3.5 w-3.5" />
          </span>
        )}
      </div>

      {/* Autocomplete Dropdown */}
      {isDropdownOpen && !selectedProductId && trimmedQuery.length >= 1 && (
        <div className="absolute z-30 left-0 right-0 mt-1 rounded-lg border border-zinc-700 bg-zinc-950 shadow-xl shadow-black/70 max-h-60 overflow-y-auto divide-y divide-zinc-800/70">
          {isSearching && (
            <div className="px-3 py-2 text-xs text-zinc-400">Пошук у таблиці продуктів...</div>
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
                className="w-full text-left px-3 py-2 hover:bg-zinc-900 transition-colors flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="text-xs font-medium text-zinc-100 truncate">
                    {product.name}
                    {product.brand ? (
                      <span className="text-zinc-500 font-normal"> · {product.brand}</span>
                    ) : null}
                  </div>
                  <div className="text-[11px] font-mono text-zinc-400">
                    {Math.round(product.caloriesPer100g)} ккал · Б {product.proteinPer100g}г · Ж{' '}
                    {product.fatPer100g}г · В {product.carbsPer100g}г / 100г
                  </div>
                </div>
              </button>
            ))}

          {showMissingPrompt && (
            <div className="p-2.5 bg-zinc-900/90 flex items-center justify-between gap-2">
              <span className="text-xs text-amber-300">
                Продукт &quot;{trimmedQuery}&quot; відсутній у таблиці.
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleOpenCreateForm}
                className="text-[11px] border-emerald-800/70 text-emerald-300 hover:bg-emerald-950/50 shrink-0"
              >
                Додати продукт?
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Inline Missing Product Creation Mini-Form */}
      {showCreateForm && (
        <div className="p-3 rounded-lg bg-zinc-950 border border-emerald-800/60 space-y-2.5">
          <div className="text-xs font-medium text-emerald-300">
            Новий продукт у таблицю (значення на 100 г / 1 шт)
          </div>
          <Input
            placeholder="Назва продукту"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <Input
              type="number"
              min="0"
              step="any"
              placeholder="Ккал *"
              value={newCalories}
              onChange={(e) => setNewCalories(e.target.value)}
            />
            <Input
              type="number"
              min="0"
              step="any"
              placeholder="Білки (г)"
              value={newProtein}
              onChange={(e) => setNewProtein(e.target.value)}
            />
            <Input
              type="number"
              min="0"
              step="any"
              placeholder="Жири (г)"
              value={newFat}
              onChange={(e) => setNewFat(e.target.value)}
            />
            <Input
              type="number"
              min="0"
              step="any"
              placeholder="Вугл. (г)"
              value={newCarbs}
              onChange={(e) => setNewCarbs(e.target.value)}
            />
          </div>
          {createError && <div className="text-xs text-rose-400">{createError}</div>}
          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setShowCreateForm(false)}
              className="text-xs"
            >
              Скасувати
            </Button>
            <Button
              type="button"
              variant="default"
              size="sm"
              loading={isCreating}
              onClick={handleCreateProduct}
              className="text-xs"
            >
              Зберегти і обрати
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

export function RecipeFormModal({
  isOpen,
  onClose,
  initialRecipe,
  onSaved,
  onShowToast,
}: RecipeFormModalProps) {
  const isEdit = Boolean(initialRecipe);

  const [title, setTitle] = useState('');
  const [instructions, setInstructions] = useState('');
  const [prepTimeMinutes, setPrepTimeMinutes] = useState('');
  const [ingredients, setIngredients] = useState<IngredientRowState[]>([{ ...EMPTY_INGREDIENT }]);

  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    if (initialRecipe) {
      setTitle(initialRecipe.title || '');
      setInstructions(initialRecipe.instructions || '');
      setPrepTimeMinutes(
        initialRecipe.prepTimeMinutes > 0 ? String(initialRecipe.prepTimeMinutes) : ''
      );
      const mapped =
        initialRecipe.ingredients && initialRecipe.ingredients.length > 0
          ? initialRecipe.ingredients.map((ing) => ({
              productId: ing.productId,
              productName: ing.productName,
              quantity: String(ing.quantity),
              unit: ing.unit || ('g' as MeasurementUnit),
            }))
          : [{ ...EMPTY_INGREDIENT }];
      setIngredients(mapped);

      // Hydrate nutrition data for existing recipe ingredients from product catalog
      if (initialRecipe.ingredients && initialRecipe.ingredients.length > 0) {
        let cancelled = false;
        Promise.all(
          initialRecipe.ingredients.map(async (ing) => {
            try {
              const matches = await searchProducts(ing.productName, 5);
              return (
                matches.find((p) => p.id === ing.productId) ||
                matches.find(
                  (p) => p.name.trim().toLowerCase() === ing.productName.trim().toLowerCase()
                ) ||
                null
              );
            } catch {
              return null;
            }
          })
        ).then((foundProducts) => {
          if (cancelled) return;
          setIngredients((prev) =>
            prev.map((row, idx) => {
              const match = foundProducts[idx];
              if (!match) return row;
              return {
                ...row,
                productId: row.productId || match.id,
                caloriesPer100g: match.caloriesPer100g,
                proteinPer100g: match.proteinPer100g,
                fatPer100g: match.fatPer100g,
                carbsPer100g: match.carbsPer100g,
              };
            })
          );
        });
        return () => {
          cancelled = true;
        };
      }
    } else {
      setTitle('');
      setInstructions('');
      setPrepTimeMinutes('');
      setIngredients([{ ...EMPTY_INGREDIENT }]);
    }
  }, [isOpen, initialRecipe]);

  const computedMacros = useMemo(() => {
    return ingredients.reduce(
      (acc, row) => {
        const qty = parseFloat(row.quantity);
        if (isNaN(qty) || qty <= 0 || row.caloriesPer100g === undefined) {
          return acc;
        }
        const factor = row.unit === 'pcs' ? qty : qty / 100;
        return {
          calories: acc.calories + row.caloriesPer100g * factor,
          protein: acc.protein + (row.proteinPer100g ?? 0) * factor,
          fat: acc.fat + (row.fatPer100g ?? 0) * factor,
          carbs: acc.carbs + (row.carbsPer100g ?? 0) * factor,
        };
      },
      { calories: 0, protein: 0, fat: 0, carbs: 0 }
    );
  }, [ingredients]);

  const handleAddIngredientRow = () => {
    setIngredients((prev) => [...prev, { ...EMPTY_INGREDIENT }]);
  };

  const handleRemoveIngredientRow = (index: number) => {
    setIngredients((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== index) : prev));
  };

  const handleIngredientQueryChange = (index: number, name: string) => {
    setIngredients((prev) =>
      prev.map((row, idx) =>
        idx === index
          ? {
              ...row,
              productName: name,
              productId: undefined,
              caloriesPer100g: undefined,
              proteinPer100g: undefined,
              fatPer100g: undefined,
              carbsPer100g: undefined,
            }
          : row
      )
    );
  };

  const handleIngredientSelectProduct = (index: number, product: ProductCatalogItem) => {
    setIngredients((prev) =>
      prev.map((row, idx) =>
        idx === index
          ? {
              ...row,
              productId: product.id,
              productName: product.name,
              caloriesPer100g: product.caloriesPer100g,
              proteinPer100g: product.proteinPer100g,
              fatPer100g: product.fatPer100g,
              carbsPer100g: product.carbsPer100g,
            }
          : row
      )
    );
  };

  const handleIngredientFieldChange = (
    index: number,
    field: 'quantity' | 'unit',
    value: string
  ) => {
    setIngredients((prev) =>
      prev.map((row, idx) =>
        idx === index
          ? { ...row, [field]: field === 'unit' ? (value as MeasurementUnit) : value }
          : row
      )
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!title.trim()) {
      setError('Вкажіть назву рецепту.');
      return;
    }

    const parsedIngredients: RecipeIngredientInput[] = [];
    for (const row of ingredients) {
      if (!row.productName.trim()) continue;
      if (!row.productId) {
        setError(
          `Оберіть продукт «${row.productName.trim()}» зі списку або додайте його до таблиці продуктів.`
        );
        return;
      }
      const qty = parseFloat(row.quantity);
      if (isNaN(qty) || qty <= 0) {
        setError(`Некоректна кількість для інгредієнта «${row.productName.trim()}».`);
        return;
      }
      parsedIngredients.push({
        productId: row.productId,
        productName: row.productName.trim(),
        quantity: qty,
        unit: row.unit,
      });
    }

    if (parsedIngredients.length === 0) {
      setError('Додайте хоча б один інгредієнт.');
      return;
    }

    const parsedPrep = parseInt(prepTimeMinutes, 10);
    const payload: CreateOrUpdateRecipePayload = {
      householdId: getActiveHouseholdId(),
      title: title.trim(),
      instructions: instructions.trim() || 'Змішайте та приготуйте інгредієнти.',
      prepTimeMinutes: !isNaN(parsedPrep) && parsedPrep > 0 ? parsedPrep : 0,
      ingredients: parsedIngredients,
    };

    setIsSubmitting(true);
    try {
      const saved =
        isEdit && initialRecipe
          ? await updateRecipe(initialRecipe.id, payload)
          : await createRecipe(payload);

      onShowToast(
        isEdit ? 'Рецепт оновлено' : 'Рецепт створено',
        `Страву «${saved.title || payload.title}» збережено в базі даних.`,
        'success'
      );
      onSaved(saved, isEdit);
      onClose();
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError
          ? err.problem?.detail || err.message
          : 'Не вдалося зберегти рецепт';
      setError(msg);
      onShowToast('Помилка збереження', msg, 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="2xl"
      title={
        <div className="flex items-center gap-2">
          <UtensilsCrossed className="h-4 w-4 text-emerald-400" />
          <span>{isEdit ? 'Редагувати рецепт' : 'Новий рецепт'}</span>
        </div>
      }
      description="Створіть або відредагуйте власну страву домогосподарства для планування меню та 1-Click Cook."
    >
      <form onSubmit={handleSubmit} className="space-y-4 max-h-[72vh] overflow-y-auto pr-1">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <FormField className="sm:col-span-2">
            <FormLabel required>Назва страви</FormLabel>
            <Input
              placeholder="Наприклад: Сирники з медом"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </FormField>

          <FormField>
            <FormLabel>Час приготування (хв)</FormLabel>
            <Input
              type="number"
              min="0"
              placeholder="Необов'язково"
              value={prepTimeMinutes}
              onChange={(e) => setPrepTimeMinutes(e.target.value)}
            />
          </FormField>
        </div>

        <FormField>
          <FormLabel>Інструкція приготування</FormLabel>
          <textarea
            rows={3}
            placeholder="1. Змішати інгредієнти&#10;2. Смажити на середньому вогні по 3 хв з кожного боку"
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            className="w-full rounded-lg bg-zinc-950 border border-zinc-800 hover:border-zinc-700 focus:border-zinc-400 focus:ring-1 focus:ring-zinc-400 px-3.5 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 outline-none transition-all"
          />
        </FormField>

        {/* Dynamic Ingredients List */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <FormLabel required>Інгредієнти</FormLabel>
            <Button
              type="button"
              variant="outline"
              size="sm"
              icon={<Plus className="h-3.5 w-3.5" />}
              onClick={handleAddIngredientRow}
            >
              Додати інгредінт
            </Button>
          </div>

          <div className="space-y-2">
            {ingredients.map((row, idx) => (
              <div
                key={idx}
                className="p-2.5 rounded-lg bg-zinc-900/40 border border-zinc-800/80 space-y-2"
              >
                <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-start">
                  <IngredientProductField
                    value={row.productName}
                    selectedProductId={row.productId}
                    onQueryChange={(name) => handleIngredientQueryChange(idx, name)}
                    onSelectProduct={(product) => handleIngredientSelectProduct(idx, product)}
                    onShowToast={onShowToast}
                  />
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min="0.1"
                      step="any"
                      value={row.quantity}
                      onChange={(e) =>
                        handleIngredientFieldChange(idx, 'quantity', e.target.value)
                      }
                      className="w-24 px-3 py-2 text-sm font-mono bg-zinc-950 border border-zinc-800 rounded-lg text-zinc-100 outline-none focus:border-zinc-400"
                    />
                    <select
                      value={row.unit}
                      onChange={(e) =>
                        handleIngredientFieldChange(idx, 'unit', e.target.value)
                      }
                      className="w-20 rounded-lg bg-zinc-950 border border-zinc-800 px-2 py-2 text-sm text-zinc-100 outline-none focus:border-zinc-400"
                    >
                      <option value="g">г</option>
                      <option value="ml">мл</option>
                      <option value="pcs">шт</option>
                    </select>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      disabled={ingredients.length <= 1}
                      onClick={() => handleRemoveIngredientRow(idx)}
                      className="text-zinc-500 hover:text-rose-400 shrink-0"
                      aria-label="Видалити інгредієнт"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Auto-calculated Macros Summary Card */}
        <div className="p-3 rounded-xl bg-zinc-900/50 border border-zinc-800/80 space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-300">
            <Sparkles className="h-3.5 w-3.5 text-amber-400" />
            <span>Автоматичний розрахунок КБЖВ (з обраних продуктів)</span>
          </div>
          <div className="grid grid-cols-4 gap-2 p-2.5 rounded-lg bg-zinc-950/70 border border-zinc-800/60 text-center font-mono">
            <div>
              <div className="text-[10px] text-zinc-500 uppercase">Калорії</div>
              <div className="text-sm font-bold text-amber-400 mt-0.5">
                {Math.round(computedMacros.calories)}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-zinc-500 uppercase">Білки</div>
              <div className="text-sm font-bold text-sky-300 mt-0.5">
                {Number(computedMacros.protein.toFixed(1))}г
              </div>
            </div>
            <div>
              <div className="text-[10px] text-zinc-500 uppercase">Жири</div>
              <div className="text-sm font-bold text-rose-300 mt-0.5">
                {Number(computedMacros.fat.toFixed(1))}г
              </div>
            </div>
            <div>
              <div className="text-[10px] text-zinc-500 uppercase">Вуглеводи</div>
              <div className="text-sm font-bold text-emerald-300 mt-0.5">
                {Number(computedMacros.carbs.toFixed(1))}г
              </div>
            </div>
          </div>
        </div>

        <FormError message={error} />

        <div className="flex items-center justify-end gap-2 pt-3 border-t border-zinc-800">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            Скасувати
          </Button>
          <Button type="submit" variant="default" size="sm" loading={isSubmitting}>
            {isEdit ? 'Зберегти зміни' : 'Створити рецепт'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
