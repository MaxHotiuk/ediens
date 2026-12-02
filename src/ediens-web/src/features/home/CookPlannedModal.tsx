import { useState, useEffect } from 'react';
import { PlannedRecipeItem } from '../../api/recipesAndPlanning';
import { MealType } from '../../types/api';
import { getRecipeMacros } from '../../lib/recipeScaling';
import { Modal } from '../../components/ui/Modal';
import { Button } from '../../components/ui/Button';
import { MacroDotSummary } from '../../components/viz/MacroDotSummary';
import { Minus, Plus, Users, UtensilsCrossed } from 'lucide-react';

export interface CookPlannedModalProps {
  item: PlannedRecipeItem | null;
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (item: PlannedRecipeItem, servings: number, mealType: MealType) => Promise<void>;
  householdMembersCount?: number;
  isSubmitting?: boolean;
}

const MEAL_TYPE_OPTIONS: ReadonlyArray<{ id: MealType; label: string }> = [
  { id: 'Breakfast', label: 'Сніданок' },
  { id: 'Lunch', label: 'Обід' },
  { id: 'Dinner', label: 'Вечеря' },
  { id: 'Snack', label: 'Перекус' },
];

function getDefaultMealType(): MealType {
  const hour = new Date().getHours();
  if (hour < 11) return 'Breakfast';
  if (hour < 16) return 'Lunch';
  if (hour < 21) return 'Dinner';
  return 'Snack';
}

/**
 * Dark Botanical Obsidian modal for selecting meal type and servings when cooking a planned recipe.
 */
export function CookPlannedModal({
  item,
  isOpen,
  onClose,
  onConfirm,
  householdMembersCount = 1,
  isSubmitting = false,
}: CookPlannedModalProps) {
  const [servings, setServings] = useState(1);
  const [mealType, setMealType] = useState<MealType>(getDefaultMealType);

  useEffect(() => {
    if (!isOpen || !item) return;
    const safeMax = Math.max(1, item.servings);
    const preferred = Math.min(safeMax, Math.max(1, householdMembersCount));
    setServings(preferred);
    setMealType(getDefaultMealType());
  }, [isOpen, item, householdMembersCount]);

  if (!item) return null;

  const title = item.recipeTitle || 'Запланована страва';
  const totalPlannedServings = Math.max(1, item.servings);
  const rawMacros = getRecipeMacros(item as unknown as Record<string, number | undefined>);
  const scaleFactor = servings / totalPlannedServings;
  const estCalories = Math.round(rawMacros.calories * scaleFactor);
  const estProtein = Math.round(rawMacros.protein * scaleFactor * 10) / 10;
  const estFat = Math.round(rawMacros.fat * scaleFactor * 10) / 10;
  const estCarbs = Math.round(rawMacros.carbs * scaleFactor * 10) / 10;

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => {
        if (!isSubmitting) onClose();
      }}
      maxWidth="sm"
      title="Приготувати заплановану страву"
      description={title}
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button
            variant="ghost"
            size="sm"
            disabled={isSubmitting}
            onClick={onClose}
          >
            Скасувати
          </Button>
          <Button
            variant="primary"
            size="sm"
            loading={isSubmitting}
            icon={<UtensilsCrossed className="h-3.5 w-3.5" />}
            onClick={() => onConfirm(item, servings, mealType)}
          >
            Приготувати ({servings} порц.)
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="space-y-2">
          <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#7E8B84]">
            Прийом їжі
          </span>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            {MEAL_TYPE_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                disabled={isSubmitting}
                onClick={() => setMealType(option.id)}
                className={`py-2 px-2.5 text-xs font-medium rounded-full border transition-all ${
                  mealType === option.id
                    ? 'bg-[#C8F560]/15 text-[#C8F560] border-[#C8F560]/35'
                    : 'bg-[#151A17] border-white/[0.07] text-[#8D9B93] hover:text-[#F3F6F4] hover:border-white/[0.12]'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between p-3.5 rounded-[18px] bg-[#151A17] border border-white/[0.07]">
          <div className="flex items-center gap-2 text-xs text-[#D7DFDA]">
            <Users className="h-4 w-4 text-[#52D6A8]" />
            <span>Заплановано: {item.servings} порц.</span>
          </div>
          <div className="flex items-center gap-1 rounded-full bg-[#0D110F] border border-white/[0.07] p-1">
            <button
              type="button"
              onClick={() => setServings((s) => Math.max(1, s - 1))}
              disabled={isSubmitting || servings <= 1}
              aria-label="Зменшити порції"
              className="h-7 w-7 rounded-full flex items-center justify-center text-[#A8B5AE] hover:text-[#F3F6F4] hover:bg-[#181E1B] disabled:opacity-30 transition-colors"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <span className="font-mono font-bold text-sm text-[#F3F6F4] min-w-[2.5rem] text-center tabular-nums">
              {servings}
            </span>
            <button
              type="button"
              onClick={() => setServings((s) => Math.min(totalPlannedServings, s + 1))}
              disabled={isSubmitting || servings >= totalPlannedServings}
              aria-label="Збільшити порції"
              className="h-7 w-7 rounded-full flex items-center justify-center text-[#A8B5AE] hover:text-[#F3F6F4] hover:bg-[#181E1B] disabled:opacity-30 transition-colors"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {estCalories > 0 && (
          <div className="flex items-center justify-center px-3.5 py-2.5 rounded-2xl bg-[#151A17] border border-white/[0.06]">
            <MacroDotSummary
              calories={estCalories}
              protein={estProtein}
              carbs={estCarbs}
              fat={estFat}
              showCaloriesDot
              size="md"
            />
          </div>
        )}

        <p className="text-[11px] text-[#7E8B84] leading-relaxed">
          Інгредієнти будуть автоматично списані із запасів, а калорії та макроси додані до щоденника.
        </p>
      </div>
    </Modal>
  );
}
