import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Plus, PlusCircle, Sparkles, UtensilsCrossed } from 'lucide-react';
import { Modal } from '../../components/ui/Modal';
import { Button } from '../../components/ui/Button';
import {
  FormError,
  FormField,
  FormLabel,
  Input,
  Textarea,
} from '../../components/ui/Input';
import { MacroDotSummary } from '../../components/viz';
import { toCanonicalMeasurement } from '../../lib/storageHeuristics';
import { MeasurementUnit, ProductCatalogItem } from '../../types/api';
import {
  CreateOrUpdateRecipePayload,
  RecipeIngredientInput,
  RecipeWithMeta,
  createProduct,
  createRecipe,
  searchProducts,
  updateRecipe,
} from '../../api/recipesAndPlanning';
import { EdiensApiError, getActiveHouseholdId } from '../../api/client';
import { getPieceWeightRatio } from '../../lib/storageHeuristics';
import { IngredientRowEditor, IngredientRowState } from './IngredientRowEditor';

export interface RecipeFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialRecipe?: RecipeWithMeta | null;
  onSaved: (recipe: RecipeWithMeta, isEdit: boolean) => void;
  onShowToast: (title: string, desc: string, variant?: 'info' | 'success' | 'warning' | 'error') => void;
}

const EMPTY_INGREDIENT: IngredientRowState = {
  productName: '',
  quantity: '100',
  unit: 'g',
  isUnmeasured: false,
  isOptional: false,
  optionGroupKey: null,
  groupLabel: null,
};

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

  // Separate quick-create product step state
  const [creatingProductForRow, setCreatingProductForRow] = useState<number | null>(null);
  const [newProductName, setNewProductName] = useState('');
  const [newProductCalories, setNewProductCalories] = useState('');
  const [newProductProtein, setNewProductProtein] = useState('');
  const [newProductFat, setNewProductFat] = useState('');
  const [newProductCarbs, setNewProductCarbs] = useState('');
  const [createProductError, setCreateProductError] = useState<string | null>(null);
  const [isCreatingProduct, setIsCreatingProduct] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setCreatingProductForRow(null);
    setCreateProductError(null);

    if (initialRecipe) {
      setTitle(initialRecipe.title || '');
      setInstructions(initialRecipe.instructions || '');
      setPrepTimeMinutes(
        initialRecipe.prepTimeMinutes > 0 ? String(initialRecipe.prepTimeMinutes) : ''
      );
      const mapped: IngredientRowState[] =
        initialRecipe.ingredients && initialRecipe.ingredients.length > 0
          ? initialRecipe.ingredients.map((ing, idx) => ({
              productId: ing.productId,
              productName: ing.productName,
              quantity:
                ing.quantity !== null && ing.quantity !== undefined ? String(ing.quantity) : '',
              unit: ing.unit || ('g' as MeasurementUnit),
              isUnmeasured: Boolean(ing.isUnmeasured),
              isOptional: Boolean(ing.isOptional),
              optionGroupKey: ing.optionGroupKey ?? null,
              groupLabel: ing.groupLabel ?? null,
              sortOrder: ing.sortOrder ?? idx,
            }))
          : [{ ...EMPTY_INGREDIENT }];
      setIngredients(mapped);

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
    const seenGroupKeys = new Set<string>();
    return ingredients.reduce(
      (acc, row) => {
        if (row.isOptional) {
          return acc;
        }
        const qty = parseFloat(row.quantity);
        if (isNaN(qty) || qty <= 0 || row.caloriesPer100g === undefined) {
          return acc;
        }
        const groupKey = row.optionGroupKey?.trim().toLowerCase();
        if (groupKey) {
          if (seenGroupKeys.has(groupKey)) {
            return acc;
          }
          seenGroupKeys.add(groupKey);
        }
        const factor =
          row.unit === 'pcs'
            ? qty * getPieceWeightRatio(row.productName)
            : qty / 100;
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

  const handleToggleIngredientUnmeasured = (index: number, isUnmeasured: boolean) => {
    setIngredients((prev) =>
      prev.map((row, idx) => {
        if (idx !== index) return row;
        const nextQty = isUnmeasured
          ? row.quantity === '100'
            ? ''
            : row.quantity
          : row.quantity.trim() === ''
          ? '100'
          : row.quantity;
        return { ...row, isUnmeasured, quantity: nextQty };
      })
    );
  };

  const handleToggleIngredientOptional = (index: number, isOptional: boolean) => {
    setIngredients((prev) =>
      prev.map((row, idx) => (idx === index ? { ...row, isOptional } : row))
    );
  };

  const handleOptionGroupChange = (
    index: number,
    optionGroupKey: string | null,
    groupLabel: string | null
  ) => {
    setIngredients((prev) =>
      prev.map((row, idx) =>
        idx === index ? { ...row, optionGroupKey, groupLabel } : row
      )
    );
  };

  const openQuickCreateStep = (rowIndex: number, initialName: string) => {
    setCreatingProductForRow(rowIndex);
    setNewProductName(initialName);
    setNewProductCalories('');
    setNewProductProtein('');
    setNewProductFat('');
    setNewProductCarbs('');
    setCreateProductError(null);
  };

  const handleCreateProductSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creatingProductForRow === null) return;
    setCreateProductError(null);

    if (!newProductName.trim()) {
      setCreateProductError('Вкажіть назву продукту.');
      return;
    }

    const cal = parseFloat(newProductCalories);
    const pro = parseFloat(newProductProtein || '0');
    const fat = parseFloat(newProductFat || '0');
    const carb = parseFloat(newProductCarbs || '0');
    if (
      isNaN(cal) ||
      cal < 0 ||
      isNaN(pro) ||
      pro < 0 ||
      isNaN(fat) ||
      fat < 0 ||
      isNaN(carb) ||
      carb < 0
    ) {
      setCreateProductError('Вкажіть коректні значення КБЖВ (≥ 0).');
      return;
    }

    setIsCreatingProduct(true);
    try {
      const created = await createProduct({
        name: newProductName.trim(),
        caloriesPer100g: cal,
        proteinPer100g: pro,
        fatPer100g: fat,
        carbsPer100g: carb,
      });
      handleIngredientSelectProduct(creatingProductForRow, created);
      setCreatingProductForRow(null);
      onShowToast('Продукт додано', `«${created.name}» додано до каталогу продуктів.`, 'success');
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError
          ? err.problem?.detail || err.message
          : 'Не вдалося додати продукт до каталогу';
      setCreateProductError(msg);
    } finally {
      setIsCreatingProduct(false);
    }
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
          `Оберіть продукт «${row.productName.trim()}» зі списку або створіть його в каталозі.`
        );
        return;
      }
      const isUnmeasured = Boolean(row.isUnmeasured);
      const trimmedQty = row.quantity.trim();
      let finalQuantity: number | null = null;
      let finalUnit: MeasurementUnit = row.unit as MeasurementUnit;

      if (isUnmeasured) {
        if (trimmedQty.length > 0) {
          const qty = parseFloat(trimmedQty);
          if (isNaN(qty) || qty <= 0) {
            setError(`Некоректна орієнтовна вага для інгредієнта «${row.productName.trim()}».`);
            return;
          }
          const canonical = toCanonicalMeasurement(qty, row.unit);
          finalQuantity = canonical.quantity;
          finalUnit = canonical.unit;
        }
      } else {
        const qty = parseFloat(trimmedQty);
        if (isNaN(qty) || qty <= 0) {
          setError(`Некоректна кількість для інгредієнта «${row.productName.trim()}».`);
          return;
        }
        const canonical = toCanonicalMeasurement(qty, row.unit);
        finalQuantity = canonical.quantity;
        finalUnit = canonical.unit;
      }

      const normalizedGroupKey = row.optionGroupKey?.trim() || null;
      parsedIngredients.push({
        productId: row.productId,
        productName: row.productName.trim(),
        quantity: finalQuantity,
        unit: finalUnit,
        isUnmeasured,
        isOptional: Boolean(row.isOptional),
        optionGroupKey: normalizedGroupKey,
        groupLabel: normalizedGroupKey ? row.groupLabel?.trim() || null : null,
        sortOrder: parsedIngredients.length,
      });
    }

    if (parsedIngredients.length === 0) {
      setError('Додайте хоча б один інгредінт.');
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
        `Страву «${saved.title || payload.title}» збережено.`,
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

  const isCreatingStep = creatingProductForRow !== null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="2xl"
      title={
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#52D6A8]/25 bg-[#52D6A8]/10 text-[#C8F560]">
            {isCreatingStep ? (
              <PlusCircle className="h-4 w-4" />
            ) : (
              <UtensilsCrossed className="h-4 w-4" />
            )}
          </span>
          <span>
            {isCreatingStep
              ? 'Новий продукт у каталог'
              : isEdit
              ? 'Редагувати рецепт'
              : 'Новий рецепт'}
          </span>
        </div>
      }
      description={
        isCreatingStep
          ? 'Вкажіть поживну цінність на 100 г (або на 100 мл для рідин), щоб використовувати продукт у рецептах.'
          : 'Створіть або відредагуйте власну страву домогосподарства для планування меню та швидкого приготування.'
      }
      footer={
        isCreatingStep ? (
          <div className="flex w-full flex-col gap-2">
            <Button
              type="submit"
              form="quick-create-product-form"
              variant="primary"
              size="pill-lg"
              loading={isCreatingProduct}
              className="w-full"
            >
              Зберегти і обрати
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              icon={<ArrowLeft className="h-3.5 w-3.5" />}
              onClick={() => setCreatingProductForRow(null)}
              className="w-full text-[#A8B5AE]"
            >
              Назад до рецепту
            </Button>
          </div>
        ) : (
          <Button
            type="submit"
            form="recipe-form-modal"
            variant="primary"
            size="pill-lg"
            loading={isSubmitting}
            className="w-full"
          >
            {isEdit ? 'Зберегти зміни' : 'Створити рецепт'}
          </Button>
        )
      }
    >
      {isCreatingStep ? (
        <form
          id="quick-create-product-form"
          onSubmit={handleCreateProductSubmit}
          className="space-y-4"
        >
          <FormField>
            <FormLabel required>Назва продукту</FormLabel>
            <Input
              placeholder="Наприклад: Сир кисломолочний 5%"
              value={newProductName}
              onChange={(e) => setNewProductName(e.target.value)}
            />
          </FormField>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <FormField>
              <FormLabel required>Ккал / 100г</FormLabel>
              <Input
                type="number"
                min="0"
                step="any"
                placeholder="0"
                value={newProductCalories}
                onChange={(e) => setNewProductCalories(e.target.value)}
              />
            </FormField>
            <FormField>
              <FormLabel>Білки (г)</FormLabel>
              <Input
                type="number"
                min="0"
                step="any"
                placeholder="0"
                value={newProductProtein}
                onChange={(e) => setNewProductProtein(e.target.value)}
              />
            </FormField>
            <FormField>
              <FormLabel>Жири (г)</FormLabel>
              <Input
                type="number"
                min="0"
                step="any"
                placeholder="0"
                value={newProductFat}
                onChange={(e) => setNewProductFat(e.target.value)}
              />
            </FormField>
            <FormField>
              <FormLabel>Вуглеводи (г)</FormLabel>
              <Input
                type="number"
                min="0"
                step="any"
                placeholder="0"
                value={newProductCarbs}
                onChange={(e) => setNewProductCarbs(e.target.value)}
              />
            </FormField>
          </div>

          <FormError message={createProductError} />
        </form>
      ) : (
        <form id="recipe-form-modal" onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <FormField className="sm:col-span-2">
              <FormLabel required>Назва страви</FormLabel>
              <Input
                placeholder="Наприклад: Сирники з медом"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </FormField>

            <FormField>
              <FormLabel>Час (хв)</FormLabel>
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
            <Textarea
              rows={3}
              placeholder="1. Змішати інгредієнти&#10;2. Смажити на середньому вогні по 3 хв з кожного боку"
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
            />
          </FormField>

          {/* Dynamic Ingredients List */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <FormLabel required>Інгредієнти</FormLabel>
              <Button
                type="button"
                variant="outline"
                size="sm"
                icon={<Plus className="h-3.5 w-3.5 text-[#C8F560]" />}
                onClick={handleAddIngredientRow}
              >
                Додати інгредієнт
              </Button>
            </div>

            <div className="space-y-2.5">
              {ingredients.map((row, idx) => (
                <IngredientRowEditor
                  key={idx}
                  row={row}
                  canRemove={ingredients.length > 1}
                  onQueryChange={(name) => handleIngredientQueryChange(idx, name)}
                  onSelectProduct={(product) => handleIngredientSelectProduct(idx, product)}
                  onFieldChange={(field, value) => handleIngredientFieldChange(idx, field, value)}
                  onToggleUnmeasured={(isUnm) => handleToggleIngredientUnmeasured(idx, isUnm)}
                  onToggleOptional={(isOpt) => handleToggleIngredientOptional(idx, isOpt)}
                  onOptionGroupChange={(groupKey, groupLabel) =>
                    handleOptionGroupChange(idx, groupKey, groupLabel)
                  }
                  onRemove={() => handleRemoveIngredientRow(idx)}
                  onRequestCreateProduct={(query) => openQuickCreateStep(idx, query)}
                />
              ))}
            </div>
          </div>

          {/* Auto-calculated Macros Summary Card */}
          <div className="rounded-[20px] border border-white/[0.06] bg-[#151A17] p-3.5 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-medium text-[#C2CCC6]">
              <Sparkles className="h-3.5 w-3.5 text-[#C8F560]" />
              <span>Орієнтовна поживна цінність (на 1 порцію)</span>
            </div>

            <MacroDotSummary
              calories={Math.round(computedMacros.calories)}
              protein={Number(computedMacros.protein.toFixed(1))}
              carbs={Number(computedMacros.carbs.toFixed(1))}
              fat={Number(computedMacros.fat.toFixed(1))}
              showCaloriesDot
              size="md"
            />
          </div>

          <FormError message={error} />
        </form>
      )}
    </Modal>
  );
}
