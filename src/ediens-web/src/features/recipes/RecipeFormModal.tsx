import React, { useState, useEffect } from 'react';
import { Modal } from '../../components/ui/Modal';
import { Button } from '../../components/ui/Button';
import { Input, FormField, FormLabel, FormError } from '../../components/ui/Input';
import { MeasurementUnit } from '../../types/api';
import {
  createRecipe,
  updateRecipe,
  RecipeWithMeta,
  RecipeIngredientInput,
} from '../../api/recipesAndPlanning';
import { getActiveHouseholdId, EdiensApiError } from '../../api/client';
import { Plus, Trash2, UtensilsCrossed } from 'lucide-react';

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
  calories: string;
  protein: string;
  fat: string;
  carbs: string;
}

const EMPTY_INGREDIENT: IngredientRowState = {
  productName: '',
  quantity: '100',
  unit: 'g',
  calories: '',
  protein: '',
  fat: '',
  carbs: '',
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
  const [description, setDescription] = useState('');
  const [instructions, setInstructions] = useState('');
  const [prepTimeMinutes, setPrepTimeMinutes] = useState('15');
  const [totalCalories, setTotalCalories] = useState('');
  const [totalProtein, setTotalProtein] = useState('');
  const [totalFat, setTotalFat] = useState('');
  const [totalCarbs, setTotalCarbs] = useState('');
  const [ingredients, setIngredients] = useState<IngredientRowState[]>([{ ...EMPTY_INGREDIENT }]);
  const [showIngredientMacros, setShowIngredientMacros] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    if (initialRecipe) {
      setTitle(initialRecipe.title || '');
      setDescription(initialRecipe.description || '');
      setInstructions(initialRecipe.instructions || '');
      setPrepTimeMinutes(String(initialRecipe.prepTimeMinutes || 15));
      setTotalCalories(initialRecipe.totalCalories ? String(initialRecipe.totalCalories) : '');
      setTotalProtein(initialRecipe.totalProtein ? String(initialRecipe.totalProtein) : '');
      setTotalFat(initialRecipe.totalFat ? String(initialRecipe.totalFat) : '');
      setTotalCarbs(initialRecipe.totalCarbs ? String(initialRecipe.totalCarbs) : '');
      setIngredients(
        initialRecipe.ingredients && initialRecipe.ingredients.length > 0
          ? initialRecipe.ingredients.map((ing) => ({
              productId: ing.productId,
              productName: ing.productName,
              quantity: String(ing.quantity),
              unit: ing.unit || 'g',
              calories: '',
              protein: '',
              fat: '',
              carbs: '',
            }))
          : [{ ...EMPTY_INGREDIENT }]
      );
    } else {
      setTitle('');
      setDescription('');
      setInstructions('');
      setPrepTimeMinutes('15');
      setTotalCalories('');
      setTotalProtein('');
      setTotalFat('');
      setTotalCarbs('');
      setIngredients([{ ...EMPTY_INGREDIENT }]);
    }
  }, [isOpen, initialRecipe]);

  const handleAddIngredientRow = () => {
    setIngredients((prev) => [...prev, { ...EMPTY_INGREDIENT }]);
  };

  const handleRemoveIngredientRow = (index: number) => {
    setIngredients((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== index) : prev));
  };

  const handleIngredientChange = (
    index: number,
    field: keyof IngredientRowState,
    value: string
  ) => {
    setIngredients((prev) =>
      prev.map((row, idx) => (idx === index ? { ...row, [field]: value } : row))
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
      const qty = parseFloat(row.quantity);
      if (isNaN(qty) || qty <= 0) {
        setError(`Некоректна кількість для інгредієнта «${row.productName.trim()}».`);
        return;
      }
      parsedIngredients.push({
        ...(row.productId ? { productId: row.productId } : {}),
        productName: row.productName.trim(),
        quantity: qty,
        unit: row.unit,
        ...(row.calories !== '' ? { calories: parseFloat(row.calories) || 0 } : {}),
        ...(row.protein !== '' ? { protein: parseFloat(row.protein) || 0 } : {}),
        ...(row.fat !== '' ? { fat: parseFloat(row.fat) || 0 } : {}),
        ...(row.carbs !== '' ? { carbs: parseFloat(row.carbs) || 0 } : {}),
      });
    }

    if (parsedIngredients.length === 0) {
      setError('Додайте хоча б один інгредієнт.');
      return;
    }

    const prepMinutes = Math.max(1, parseInt(prepTimeMinutes, 10) || 15);
    const payload = {
      householdId: getActiveHouseholdId(),
      title: title.trim(),
      description: description.trim(),
      instructions: instructions.trim() || 'Змішайте та приготуйте інгредієнти.',
      prepTimeMinutes: prepMinutes,
      ...(totalCalories !== '' ? { totalCalories: parseFloat(totalCalories) || 0 } : {}),
      ...(totalProtein !== '' ? { totalProtein: parseFloat(totalProtein) || 0 } : {}),
      ...(totalFat !== '' ? { totalFat: parseFloat(totalFat) || 0 } : {}),
      ...(totalCarbs !== '' ? { totalCarbs: parseFloat(totalCarbs) || 0 } : {}),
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
            <FormLabel required>Час приготування (хв)</FormLabel>
            <Input
              type="number"
              min="1"
              value={prepTimeMinutes}
              onChange={(e) => setPrepTimeMinutes(e.target.value)}
            />
          </FormField>
        </div>

        <FormField>
          <FormLabel>Короткий опис</FormLabel>
          <Input
            placeholder="Сніданок з високим вмістом білка..."
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </FormField>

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

        {/* Optional Recipe Macros */}
        <div className="p-3 rounded-xl bg-zinc-900/50 border border-zinc-800/80 space-y-2">
          <div className="text-xs font-medium text-zinc-300">
            Макроси на 1 порцію (необов&apos;язково)
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <Input
              type="number"
              min="0"
              step="any"
              placeholder="Ккал"
              value={totalCalories}
              onChange={(e) => setTotalCalories(e.target.value)}
            />
            <Input
              type="number"
              min="0"
              step="any"
              placeholder="Білки (г)"
              value={totalProtein}
              onChange={(e) => setTotalProtein(e.target.value)}
            />
            <Input
              type="number"
              min="0"
              step="any"
              placeholder="Жири (г)"
              value={totalFat}
              onChange={(e) => setTotalFat(e.target.value)}
            />
            <Input
              type="number"
              min="0"
              step="any"
              placeholder="Вуглеводи (г)"
              value={totalCarbs}
              onChange={(e) => setTotalCarbs(e.target.value)}
            />
          </div>
        </div>

        {/* Dynamic Ingredients List */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <FormLabel required>Інгредієнти</FormLabel>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowIngredientMacros((v) => !v)}
                className="text-[11px] text-zinc-400 hover:text-zinc-200 underline"
              >
                {showIngredientMacros ? 'Сховати КБЖВ інгредієнтів' : '+ КБЖВ інгредієнтів'}
              </button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                icon={<Plus className="h-3.5 w-3.5" />}
                onClick={handleAddIngredientRow}
              >
                Додати інгредієнт
              </Button>
            </div>
          </div>

          <div className="space-y-2">
            {ingredients.map((row, idx) => (
              <div
                key={idx}
                className="p-2.5 rounded-lg bg-zinc-900/40 border border-zinc-800/80 space-y-2"
              >
                <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-center">
                  <div className="flex-1">
                    <Input
                      placeholder="Назва продукту (напр. Яйця C0)"
                      value={row.productName}
                      onChange={(e) =>
                        handleIngredientChange(idx, 'productName', e.target.value)
                      }
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min="0.1"
                      step="any"
                      value={row.quantity}
                      onChange={(e) =>
                        handleIngredientChange(idx, 'quantity', e.target.value)
                      }
                      className="w-24 px-3 py-2 text-sm font-mono bg-zinc-950 border border-zinc-800 rounded-lg text-zinc-100 outline-none focus:border-zinc-400"
                    />
                    <select
                      value={row.unit}
                      onChange={(e) =>
                        handleIngredientChange(idx, 'unit', e.target.value as MeasurementUnit)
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

                {showIngredientMacros && (
                  <div className="grid grid-cols-4 gap-2 pt-1">
                    <Input
                      type="number"
                      min="0"
                      step="any"
                      placeholder="Ккал"
                      value={row.calories}
                      onChange={(e) => handleIngredientChange(idx, 'calories', e.target.value)}
                    />
                    <Input
                      type="number"
                      min="0"
                      step="any"
                      placeholder="Б (г)"
                      value={row.protein}
                      onChange={(e) => handleIngredientChange(idx, 'protein', e.target.value)}
                    />
                    <Input
                      type="number"
                      min="0"
                      step="any"
                      placeholder="Ж (г)"
                      value={row.fat}
                      onChange={(e) => handleIngredientChange(idx, 'fat', e.target.value)}
                    />
                    <Input
                      type="number"
                      min="0"
                      step="any"
                      placeholder="В (г)"
                      value={row.carbs}
                      onChange={(e) => handleIngredientChange(idx, 'carbs', e.target.value)}
                    />
                  </div>
                )}
              </div>
            ))}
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
