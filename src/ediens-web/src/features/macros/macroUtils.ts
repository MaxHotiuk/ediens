import { MealLog, MealType, MeasurementUnit, InventoryItem } from '../../types/api';
import { Coffee, Moon, Sun, Sunrise, type LucideIcon } from 'lucide-react';

export interface MealTypeMeta {
  id: MealType;
  label: string;
  badgeClass: string;
  iconBgClass: string;
  icon: LucideIcon;
}

export const MEAL_TYPE_LIST: readonly MealTypeMeta[] = [
  {
    id: 'Breakfast',
    label: 'Сніданок',
    badgeClass: 'bg-[#EAB34B]/10 text-[#EAB34B] border-[#EAB34B]/20',
    iconBgClass: 'bg-[#EAB34B]/10 text-[#EAB34B] border-[#EAB34B]/20',
    icon: Sunrise,
  },
  {
    id: 'Lunch',
    label: 'Обід',
    badgeClass: 'bg-[#52D6A8]/10 text-[#52D6A8] border-[#52D6A8]/20',
    iconBgClass: 'bg-[#52D6A8]/10 text-[#52D6A8] border-[#52D6A8]/20',
    icon: Sun,
  },
  {
    id: 'Dinner',
    label: 'Вечеря',
    badgeClass: 'bg-[#9B8AFB]/10 text-[#9B8AFB] border-[#9B8AFB]/20',
    iconBgClass: 'bg-[#9B8AFB]/10 text-[#9B8AFB] border-[#9B8AFB]/20',
    icon: Moon,
  },
  {
    id: 'Snack',
    label: 'Перекус',
    badgeClass: 'bg-[#C8F560]/10 text-[#C8F560] border-[#C8F560]/20',
    iconBgClass: 'bg-[#C8F560]/10 text-[#C8F560] border-[#C8F560]/20',
    icon: Coffee,
  },
] as const;

export function getMealTypeMeta(mealType: MealType | string): MealTypeMeta {
  return MEAL_TYPE_LIST.find((m) => m.id === mealType) ?? MEAL_TYPE_LIST[3];
}

export function getTodayUtcDate(): string {
  return new Date().toISOString().split('T')[0];
}

export function formatMacroNumber(value: number): number {
  return Math.round(value * 10) / 10;
}

export function formatRemainingText(remaining: number, unit: string): string {
  if (remaining < 0) {
    return `+${formatMacroNumber(Math.abs(remaining))} ${unit} понад ціль`;
  }
  return `${formatMacroNumber(remaining)} ${unit}`;
}

export interface FrequentMealSuggestion {
  key: string;
  title: string;
  productName: string;
  quantity: number;
  unit: MeasurementUnit;
  mealType: MealType;
  calories: number;
  protein: number;
  fat: number;
  carbs: number;
  count: number;
  lastLoggedAt: string;
}

function normalizeUnit(rawUnit: string | undefined): MeasurementUnit {
  const lower = (rawUnit || 'g').trim().toLowerCase();
  if (lower === 'ml') return 'ml';
  if (lower === 'pcs') return 'pcs';
  return 'g';
}

function normalizeMealType(rawType: string | undefined): MealType {
  if (rawType === 'Breakfast' || rawType === 'Lunch' || rawType === 'Dinner' || rawType === 'Snack') {
    return rawType;
  }
  return 'Snack';
}

/**
 * Derives unique frequent/recent single-item or dish meal suggestions from meal history.
 */
export function deriveFrequentMeals(meals: MealLog[], limit = 6): FrequentMealSuggestion[] {
  const map = new Map<string, FrequentMealSuggestion>();

  const sorted = [...meals].sort(
    (a, b) => new Date(b.loggedAt).getTime() - new Date(a.loggedAt).getTime()
  );

  for (const meal of sorted) {
    const firstItem = meal.items && meal.items.length > 0 ? meal.items[0] : null;
    const productName = firstItem?.productName?.trim() || 'Прийом їжі';
    const normalizedKey = productName.toLowerCase();

    const existing = map.get(normalizedKey);
    if (existing) {
      existing.count += 1;
      continue;
    }

    const quantity = firstItem && firstItem.quantity > 0 ? firstItem.quantity : 100;
    const unit = normalizeUnit(firstItem?.unit);

    map.set(normalizedKey, {
      key: normalizedKey,
      title: productName,
      productName,
      quantity,
      unit,
      mealType: normalizeMealType(meal.mealType),
      calories: Math.round(meal.calories),
      protein: formatMacroNumber(meal.protein),
      fat: formatMacroNumber(meal.fat),
      carbs: formatMacroNumber(meal.carbs),
      count: 1,
      lastLoggedAt: meal.loggedAt,
    });
  }

  return Array.from(map.values())
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return new Date(b.lastLoggedAt).getTime() - new Date(a.lastLoggedAt).getTime();
    })
    .slice(0, limit);
}

/**
 * Maps an inventory item's unit and stock to a sensible default meal logging portion.
 */
export function normalizeInventoryPortion(item: InventoryItem): {
  quantity: number;
  unit: MeasurementUnit;
} {
  const rawUnit = (item.unit || 'g').trim().toLowerCase();
  const available = Number.isFinite(item.quantity) && item.quantity > 0 ? item.quantity : 0;

  if (rawUnit === 'kg') {
    const grams = available > 0 ? Math.round(available * 1000) : 150;
    return { quantity: Math.min(150, grams), unit: 'g' };
  }
  if (rawUnit === 'l') {
    const ml = available > 0 ? Math.round(available * 1000) : 250;
    return { quantity: Math.min(250, ml), unit: 'ml' };
  }
  if (rawUnit === 'ml') {
    return { quantity: available > 0 ? Math.min(250, Math.round(available)) : 250, unit: 'ml' };
  }
  if (rawUnit === 'pcs') {
    return {
      quantity: available >= 1 ? Math.min(2, Math.floor(available)) : 1,
      unit: 'pcs',
    };
  }
  return {
    quantity: available > 0 ? Math.min(150, Math.round(available)) : 150,
    unit: 'g',
  };
}

export const STORAGE_LOCATION_LABELS: Record<string, string> = {
  Fridge: 'Холодильник',
  Freezer: 'Морозилка',
  Pantry: 'Комора',
};
