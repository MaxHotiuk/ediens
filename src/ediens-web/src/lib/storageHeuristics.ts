import { MeasurementUnit, ShoppingMeasurementUnit, StorageLocation } from '../types/api';

export const ALL_UNIT_OPTIONS: readonly {
  value: ShoppingMeasurementUnit;
  shortLabel: string;
  fullLabel: string;
}[] = [
  { value: 'pcs', shortLabel: 'шт', fullLabel: 'Штуки (шт)' },
  { value: 'g', shortLabel: 'г', fullLabel: 'Грами (г)' },
  { value: 'kg', shortLabel: 'кг', fullLabel: 'Кілограми (кг)' },
  { value: 'ml', shortLabel: 'мл', fullLabel: 'Мілілітри (мл)' },
  { value: 'l', shortLabel: 'л', fullLabel: 'Літри (л)' },
];

export function toCanonicalMeasurement(
  quantity: number,
  unit: ShoppingMeasurementUnit | string
): { quantity: number; unit: MeasurementUnit } {
  const normalized = unit.trim().toLowerCase();
  if (normalized === 'kg') {
    return { quantity: Math.round(quantity * 1000 * 100) / 100, unit: 'g' };
  }
  if (normalized === 'l') {
    return { quantity: Math.round(quantity * 1000 * 100) / 100, unit: 'ml' };
  }
  if (normalized === 'ml') {
    return { quantity, unit: 'ml' };
  }
  if (normalized === 'pcs') {
    return { quantity, unit: 'pcs' };
  }
  return { quantity, unit: 'g' };
}

export interface SmartStorageDefaults {
  location: StorageLocation;
  shelfLifeDays: number;
  expiryDateStr: string;
  categoryLabel: string;
}

/**
 * Infers default storage location and shelf life from a product name.
 */
export function getSmartStorageDefaults(productName: string): SmartStorageDefaults {
  const name = (productName || '').toLowerCase();

  let location: StorageLocation = 'Fridge';
  let shelfLifeDays = 4;
  let categoryLabel = "М'ясо / молочні (+4 дн)";

  if (
    name.includes('заморож') ||
    name.includes('frozen') ||
    name.includes('freezer') ||
    name.includes('морозив') ||
    name.includes('пельмен') ||
    name.includes('вареник') ||
    name.includes('лід') ||
    name.includes('напівфабрикат')
  ) {
    location = 'Freezer';
    shelfLifeDays = 180;
    categoryLabel = 'Заморозка (+180 дн)';
  } else if (
    name.includes("м'яс") ||
    name.includes('мяс') ||
    name.includes('куряч') ||
    name.includes('курк') ||
    name.includes('філе') ||
    name.includes('свинин') ||
    name.includes('яловичин') ||
    name.includes('фарш') ||
    name.includes('стейк') ||
    name.includes('ковбас') ||
    name.includes('сосиск') ||
    name.includes('шинк') ||
    name.includes('риба') ||
    name.includes('рибн') ||
    name.includes('лосось') ||
    name.includes('тунець') ||
    name.includes('хек') ||
    name.includes('креветк') ||
    name.includes('бекон') ||
    name.includes('meat') ||
    name.includes('chicken') ||
    name.includes('beef') ||
    name.includes('pork') ||
    name.includes('fish') ||
    name.includes('salmon') ||
    name.includes('tuna') ||
    name.includes('steak') ||
    name.includes('bacon')
  ) {
    location = 'Fridge';
    shelfLifeDays = 4;
    categoryLabel = "М'ясо / риба (+4 дн)";
  } else if (
    name.includes('молок') ||
    name.includes('сир') ||
    name.includes('творог') ||
    name.includes('кефір') ||
    name.includes('йогурт') ||
    name.includes('сметан') ||
    name.includes('масло') ||
    name.includes('вершк') ||
    name.includes('ряжанк') ||
    name.includes('яйц') ||
    name.includes('milk') ||
    name.includes('cheese') ||
    name.includes('yogurt') ||
    name.includes('butter') ||
    name.includes('cream') ||
    name.includes('dairy') ||
    name.includes('egg')
  ) {
    location = 'Fridge';
    shelfLifeDays = 4;
    categoryLabel = 'Молочні / яйця (+4 дн)';
  } else if (
    name.includes('яблук') ||
    name.includes('банан') ||
    name.includes('огірок') ||
    name.includes('помідор') ||
    name.includes('томат') ||
    name.includes('салат') ||
    name.includes('зелень') ||
    name.includes('шпинат') ||
    name.includes('моркв') ||
    name.includes('капуст') ||
    name.includes('апельсин') ||
    name.includes('лимон') ||
    name.includes('ягід') ||
    name.includes('полуниц') ||
    name.includes('чорниц') ||
    name.includes('авокадо') ||
    name.includes('fruit') ||
    name.includes('vegetable') ||
    name.includes('tomato') ||
    name.includes('cucumber') ||
    name.includes('apple') ||
    name.includes('banana') ||
    name.includes('berry') ||
    name.includes('salad') ||
    name.includes('greens') ||
    name.includes('spinach')
  ) {
    location = 'Fridge';
    shelfLifeDays = 7;
    categoryLabel = 'Овочі / фрукти (+7 дн)';
  } else if (
    name.includes('круп') ||
    name.includes('рис') ||
    name.includes('гречк') ||
    name.includes('вівсян') ||
    name.includes('борошн') ||
    name.includes('макарон') ||
    name.includes('паста') ||
    name.includes('спагет') ||
    name.includes('консерв') ||
    name.includes('тушонк') ||
    name.includes('горох') ||
    name.includes('квасол') ||
    name.includes('кукурудз') ||
    name.includes('олія') ||
    name.includes('цукор') ||
    name.includes('сіль') ||
    name.includes('перець') ||
    name.includes('спеці') ||
    name.includes('хліб') ||
    name.includes('батон') ||
    name.includes('печив') ||
    name.includes('чай') ||
    name.includes('кава') ||
    name.includes('соус') ||
    name.includes('кетчуп') ||
    name.includes('майонез') ||
    name.includes('шоколад') ||
    name.includes('горіх') ||
    name.includes('цибул') ||
    name.includes('часник') ||
    name.includes('картоп') ||
    name.includes('grain') ||
    name.includes('rice') ||
    name.includes('pasta') ||
    name.includes('canned') ||
    name.includes('flour') ||
    name.includes('oil') ||
    name.includes('sugar') ||
    name.includes('bread') ||
    name.includes('coffee') ||
    name.includes('tea') ||
    name.includes('oats') ||
    name.includes('cereal') ||
    name.includes('nuts') ||
    name.includes('beans')
  ) {
    location = 'Pantry';
    shelfLifeDays = 90;
    categoryLabel = 'Бакалія / консерви (+90 дн)';
  }

  const d = new Date();
  d.setDate(d.getDate() + shelfLifeDays);
  const expiryDateStr = d.toISOString().split('T')[0];

  return { location, shelfLifeDays, expiryDateStr, categoryLabel };
}

/**
 * Heuristic default unit by product name when not explicitly provided.
 */
export function inferDefaultUnit(productName: string): MeasurementUnit {
  const name = (productName || '').toLowerCase();
  if (name.includes('молок') || name.includes('кефір') || name.includes('олія') || name.includes('вода')) {
    return 'ml';
  }
  if (name.includes('яйц') || name.includes('банан') || name.includes('яблук') || name.includes('авокадо')) {
    return 'pcs';
  }
  return 'g';
}

/**
 * Matches backend UnitHelper.GetPieceWeightRatio (100g equivalent multiplier).
 */
export function getPieceWeightRatio(productName: string): number {
  const name = (productName || '').toLowerCase();
  if (name.includes('яйц') || name.includes('egg')) return 0.55;
  if (name.includes('банан') || name.includes('banana')) return 1.2;
  if (name.includes('яблук') || name.includes('apple')) return 1.5;
  if (name.includes('апельсин') || name.includes('orange')) return 1.5;
  if (name.includes('авокадо') || name.includes('avocado')) return 1.5;
  if (name.includes('йогурт') || name.includes('yogurt')) return 1.25;
  if (name.includes('батончик') || name.includes('bar')) return 0.5;
  if (name.includes('скибк') || name.includes('хліб') || name.includes('bread') || name.includes('toast')) {
    return 0.35;
  }
  return 1.0;
}

export function calculateMacrosForAmount(
  per100g: {
    caloriesPer100g: number;
    proteinPer100g: number;
    fatPer100g: number;
    carbsPer100g: number;
  },
  productName: string,
  quantity: number,
  unit: string
): { calories: number; protein: number; fat: number; carbs: number } {
  const safeQty = Number.isFinite(quantity) && quantity > 0 ? quantity : 0;
  const normalizedUnit = (unit || 'g').trim().toLowerCase();
  let ratio = safeQty / 100;
  if (normalizedUnit === 'pcs') {
    ratio = safeQty * getPieceWeightRatio(productName);
  } else if (normalizedUnit === 'kg' || normalizedUnit === 'l') {
    ratio = (safeQty * 1000) / 100;
  }

  return {
    calories: Math.round(per100g.caloriesPer100g * ratio),
    protein: Math.round(per100g.proteinPer100g * ratio * 10) / 10,
    fat: Math.round(per100g.fatPer100g * ratio * 10) / 10,
    carbs: Math.round(per100g.carbsPer100g * ratio * 10) / 10,
  };
}

/**
 * Formats a YYYY-MM-DD date string to end-of-day UTC ISO string.
 */
export function toEndOfDayUtcIso(dateStr: string): string {
  if (!dateStr) {
    const d = new Date();
    d.setDate(d.getDate() + 7);
    return `${d.toISOString().split('T')[0]}T23:59:59.000Z`;
  }
  const cleanDate = dateStr.includes('T') ? dateStr.split('T')[0] : dateStr;
  return `${cleanDate}T23:59:59.000Z`;
}
