import React, { useState, useEffect } from 'react';
import { Modal } from '../../components/ui/Modal';
import { Button } from '../../components/ui/Button';
import { Input, FormField, FormLabel, FormError } from '../../components/ui/Input';
import { NutritionTargets } from '../../types/api';
import { EdiensApiError } from '../../api/client';
import { SlidersHorizontal, Check } from 'lucide-react';

export interface EditTargetsModalProps {
  isOpen: boolean;
  onClose: () => void;
  targets: NutritionTargets;
  onSave: (targets: NutritionTargets) => Promise<void>;
}

const TARGET_BOUNDS = {
  calories: { min: 500, max: 10000, label: 'Калорії (500–10000 ккал)' },
  protein: { min: 20, max: 500, label: 'Білки (20–500 г)' },
  fat: { min: 10, max: 300, label: 'Жири (10–300 г)' },
  carbs: { min: 20, max: 1000, label: 'Вуглеводи (20–1000 г)' },
} as const;

export function EditTargetsModal({ isOpen, onClose, targets, onSave }: EditTargetsModalProps) {
  const [calories, setCalories] = useState(String(targets.targetCalories));
  const [protein, setProtein] = useState(String(targets.targetProtein));
  const [fat, setFat] = useState(String(targets.targetFat));
  const [carbs, setCarbs] = useState(String(targets.targetCarbs));
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setCalories(String(targets.targetCalories));
    setProtein(String(targets.targetProtein));
    setFat(String(targets.targetFat));
    setCarbs(String(targets.targetCarbs));
    setError(null);
  }, [isOpen, targets]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const c = parseFloat(calories);
    const p = parseFloat(protein);
    const f = parseFloat(fat);
    const cb = parseFloat(carbs);

    if (
      isNaN(c) || c < TARGET_BOUNDS.calories.min || c > TARGET_BOUNDS.calories.max ||
      isNaN(p) || p < TARGET_BOUNDS.protein.min || p > TARGET_BOUNDS.protein.max ||
      isNaN(f) || f < TARGET_BOUNDS.fat.min || f > TARGET_BOUNDS.fat.max ||
      isNaN(cb) || cb < TARGET_BOUNDS.carbs.min || cb > TARGET_BOUNDS.carbs.max
    ) {
      setError(
        `Допустимі межі: ${TARGET_BOUNDS.calories.label}, ${TARGET_BOUNDS.protein.label}, ${TARGET_BOUNDS.fat.label}, ${TARGET_BOUNDS.carbs.label}.`
      );
      return;
    }

    setError(null);
    setIsSaving(true);
    try {
      await onSave({
        ...targets,
        targetCalories: Math.round(c),
        targetProtein: Math.round(p),
        targetFat: Math.round(f),
        targetCarbs: Math.round(cb),
      });
      onClose();
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError
          ? err.problem?.detail || err.message
          : 'Не вдалося зберегти добові цілі. Перевірте введені дані.';
      setError(msg);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => {
        if (!isSaving) onClose();
      }}
      title={
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-[#C8F560]/20 bg-[#C8F560]/10 text-[#C8F560]">
            <SlidersHorizontal className="h-4 w-4" />
          </span>
          <span>Налаштувати цілі КБЖВ</span>
        </div>
      }
      description="Встановіть добову норму калорій та макронутрієнтів для розрахунку залишку."
    >
      <form onSubmit={handleSubmit} className="space-y-4 pt-1">
        <FormField>
          <FormLabel htmlFor="target-calories" required>
            <span className="h-2 w-2 rounded-full bg-[#B8F068]" aria-hidden="true" />
            <span>Цільові калорії</span>
          </FormLabel>
          <Input
            id="target-calories"
            type="number"
            min={TARGET_BOUNDS.calories.min}
            max={TARGET_BOUNDS.calories.max}
            value={calories}
            disabled={isSaving}
            onChange={(e) => setCalories(e.target.value)}
            suffix="ккал"
          />
        </FormField>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <FormField>
            <FormLabel htmlFor="target-protein" required>
              <span className="h-2 w-2 rounded-full bg-[#E85D5D]" aria-hidden="true" />
              <span>Білки</span>
            </FormLabel>
            <Input
              id="target-protein"
              type="number"
              min={TARGET_BOUNDS.protein.min}
              max={TARGET_BOUNDS.protein.max}
              value={protein}
              disabled={isSaving}
              onChange={(e) => setProtein(e.target.value)}
              suffix="г"
            />
          </FormField>

          <FormField>
            <FormLabel htmlFor="target-carbs" required>
              <span className="h-2 w-2 rounded-full bg-[#9B8AFB]" aria-hidden="true" />
              <span>Вуглеводи</span>
            </FormLabel>
            <Input
              id="target-carbs"
              type="number"
              min={TARGET_BOUNDS.carbs.min}
              max={TARGET_BOUNDS.carbs.max}
              value={carbs}
              disabled={isSaving}
              onChange={(e) => setCarbs(e.target.value)}
              suffix="г"
            />
          </FormField>

          <FormField>
            <FormLabel htmlFor="target-fat" required>
              <span className="h-2 w-2 rounded-full bg-[#9FE870]" aria-hidden="true" />
              <span>Жири</span>
            </FormLabel>
            <Input
              id="target-fat"
              type="number"
              min={TARGET_BOUNDS.fat.min}
              max={TARGET_BOUNDS.fat.max}
              value={fat}
              disabled={isSaving}
              onChange={(e) => setFat(e.target.value)}
              suffix="г"
            />
          </FormField>
        </div>

        {error && <FormError message={error} />}

        <div className="pt-2">
          <Button
            variant="primary"
            size="pill-lg"
            type="submit"
            loading={isSaving}
            disabled={isSaving}
            icon={<Check className="h-4 w-4 text-[#0A0D0B]" />}
            className="w-full"
          >
            Зберегти цілі
          </Button>
        </div>
      </form>
    </Modal>
  );
}
