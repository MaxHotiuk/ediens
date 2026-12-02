import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  NutritionTargets,
  MacroProgress,
  MealLog,
  CreateMealLogRequest,
  ProductCatalogItem,
  InventoryItem,
  MealType,
} from '../../types/api';
import { ediensApi, EdiensApiError, generateUuid } from '../../api/client';
import { MacroSummaryHero } from './MacroSummaryHero';
import { FoodQuickSearchPanel } from './FoodQuickSearchPanel';
import { MealLogForm, MealLogPayload, MealLogPrefillRequest } from './MealLogForm';
import { MealHistoryList } from './MealHistoryList';
import { EditTargetsModal } from './EditTargetsModal';
import {
  FrequentMealSuggestion,
  deriveFrequentMeals,
  getTodayUtcDate,
  normalizeInventoryPortion,
} from './macroUtils';
import { inferDefaultUnit } from '../../lib/storageHeuristics';

export interface MacroTrackerViewProps {
  householdId?: string;
  onShowToast: (title: string, desc: string, variant?: 'info' | 'success' | 'warning' | 'error') => void;
}

const defaultProgress: MacroProgress = {
  calories: { current: 0, target: 2200, remaining: 2200 },
  protein: { current: 0, target: 160, remaining: 160 },
  fat: { current: 0, target: 65, remaining: 65 },
  carbs: { current: 0, target: 240, remaining: 240 },
  remainingCalories: 2200,
  remainingProtein: 160,
  percentages: { calories: 0, protein: 0, fat: 0, carbs: 0 },
};

const defaultTargets: NutritionTargets = {
  targetCalories: 2200,
  targetProtein: 160,
  targetFat: 65,
  targetCarbs: 240,
};

function isLogMealQuickAction(event: Event): boolean {
  const custom = event as CustomEvent<string | { action?: string; type?: string } | undefined>;
  const detail = custom.detail;
  if (typeof detail === 'string') {
    return detail === 'log-meal';
  }
  if (detail && typeof detail === 'object') {
    return detail.action === 'log-meal' || detail.type === 'log-meal';
  }
  return false;
}

function normalizeMealType(rawType: string | undefined): MealType {
  if (rawType === 'Breakfast' || rawType === 'Lunch' || rawType === 'Dinner' || rawType === 'Snack') {
    return rawType;
  }
  return 'Snack';
}

export function MacroTrackerView({ householdId, onShowToast }: MacroTrackerViewProps) {
  const [targets, setTargets] = useState<NutritionTargets>(defaultTargets);
  const [progress, setProgress] = useState<MacroProgress>(defaultProgress);
  const [meals, setMeals] = useState<MealLog[]>([]);
  const [recentHistoryMeals, setRecentHistoryMeals] = useState<MealLog[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [prefill, setPrefill] = useState<MealLogPrefillRequest | null>(null);

  const prefillVersionRef = useRef(0);
  const inventoryLookupSeqRef = useRef(0);

  const triggerPrefill = useCallback(
    (next: Omit<MealLogPrefillRequest, 'version'>) => {
      prefillVersionRef.current += 1;
      setPrefill({
        ...next,
        version: prefillVersionRef.current,
      });
    },
    []
  );

  const loadData = useCallback(async () => {
    const todayStr = getTodayUtcDate();
    try {
      const [targetsData, progressData, mealsData, historyData] = await Promise.all([
        ediensApi.nutrition.getTargets(),
        ediensApi.nutrition.getProgress(todayStr),
        ediensApi.meals.getMeals({ date: todayStr }),
        ediensApi.meals.getMeals().catch(() => [] as MealLog[]),
      ]);

      if (targetsData) setTargets(targetsData);
      if (progressData) setProgress(progressData);
      if (mealsData) setMeals(mealsData);
      if (historyData) setRecentHistoryMeals(historyData);
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError
          ? err.problem?.detail || err.message
          : 'Не вдалося завантажити макро-профіль із сервера';
      onShowToast('Помилка завантаження', msg, 'error');
    }
  }, [onShowToast]);

  useEffect(() => {
    loadData();
    const handleRefresh = () => {
      loadData();
    };
    const handleQuickAction = (event: Event) => {
      if (!isLogMealQuickAction(event)) return;
      triggerPrefill({
        focusInput: true,
        scrollIntoView: true,
      });
    };

    window.addEventListener('ediens:macros-updated', handleRefresh);
    window.addEventListener('ediens:refresh-data', handleRefresh);
    window.addEventListener('ediens:quick-action', handleQuickAction);

    return () => {
      window.removeEventListener('ediens:macros-updated', handleRefresh);
      window.removeEventListener('ediens:refresh-data', handleRefresh);
      window.removeEventListener('ediens:quick-action', handleQuickAction);
    };
  }, [loadData, triggerPrefill]);

  const frequentMeals = useMemo(() => {
    const source = recentHistoryMeals.length > 0 ? recentHistoryMeals : meals;
    return deriveFrequentMeals(source, 6);
  }, [recentHistoryMeals, meals]);

  const handleManualRefresh = async () => {
    setIsRefreshing(true);
    try {
      await loadData();
      onShowToast('Оновлено', 'Дані КБЖВ синхронізовано із сервером.', 'info');
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleSaveTargets = async (newTargets: NutritionTargets) => {
    try {
      const updated = await ediensApi.nutrition.updateTargets(newTargets);
      setTargets(updated);
      onShowToast('Цілі оновлено', 'Добові норми КБЖВ успішно збережено в профіль.', 'success');
      await loadData();
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError ? err.problem?.detail || err.message : 'Помилка збереження цілей';
      onShowToast('Помилка', msg, 'error');
      throw err;
    }
  };

  const handleLogMeal = useCallback(
    async (mealData: MealLogPayload) => {
      try {
        const payload: CreateMealLogRequest = {
          mealType: mealData.mealType,
          loggedAt: mealData.loggedAt,
          items: [
            {
              productName: mealData.productName,
              quantity: mealData.quantity,
              unit: mealData.unit,
              calories: mealData.calories,
              protein: mealData.protein,
              fat: mealData.fat,
              carbs: mealData.carbs,
            },
          ],
          calories: mealData.calories,
          protein: mealData.protein,
          fat: mealData.fat,
          carbs: mealData.carbs,
        };

        const response = await ediensApi.meals.logMeal(payload, mealData.idempotencyKey);

        onShowToast(
          'Прийом їжі збережено',
          `+${Math.round(response.calories)} ккал додано до денного балансу.`,
          'success'
        );
        window.dispatchEvent(new CustomEvent('ediens:macros-updated'));
        await loadData();
      } catch (err: unknown) {
        const msg =
          err instanceof EdiensApiError ? err.problem?.detail || err.message : 'Помилка збереження прийому їжі';
        onShowToast('Помилка логування', msg, 'error');
        throw err;
      }
    },
    [loadData, onShowToast]
  );

  const handleDeleteMeal = async (id: string) => {
    try {
      await ediensApi.meals.deleteMeal(id);
      setMeals((prev) => prev.filter((m) => m.id !== id));
      onShowToast('Запис видалено', 'Калорії та макроси повернено до доступного бюджету.', 'info');
      await loadData();
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError ? err.problem?.detail || err.message : 'Помилка видалення запису';
      onShowToast('Помилка', msg, 'error');
    }
  };

  const handleSelectCatalogProduct = (product: ProductCatalogItem) => {
    inventoryLookupSeqRef.current += 1;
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

    triggerPrefill({
      productName: product.name,
      quantity: defaultQty,
      unit: inferredUnit,
      per100g: {
        caloriesPer100g: product.caloriesPer100g,
        proteinPer100g: product.proteinPer100g,
        fatPer100g: product.fatPer100g,
        carbsPer100g: product.carbsPer100g,
      },
      scrollIntoView: true,
    });
  };

  const handleSelectInventoryItem = async (item: InventoryItem) => {
    const seq = ++inventoryLookupSeqRef.current;
    const portion = normalizeInventoryPortion(item);

    triggerPrefill({
      productName: item.productName,
      quantity: portion.quantity,
      unit: portion.unit,
      directMacros: null,
      per100g: null,
      scrollIntoView: true,
    });

    try {
      const matches = await ediensApi.products.search(item.productName, 1);
      if (seq !== inventoryLookupSeqRef.current || matches.length === 0) return;

      const best = matches[0];
      triggerPrefill({
        productName: item.productName,
        quantity: portion.quantity,
        unit: portion.unit,
        per100g: {
          caloriesPer100g: best.caloriesPer100g,
          proteinPer100g: best.proteinPer100g,
          fatPer100g: best.fatPer100g,
          carbsPer100g: best.carbsPer100g,
        },
      });
    } catch {
      // Non-blocking enrichment; user can enter macros manually if catalog lookup fails
    }
  };

  const handleQuickRepeatMeal = async (suggestion: FrequentMealSuggestion) => {
    try {
      await handleLogMeal({
        mealType: suggestion.mealType,
        productName: suggestion.productName,
        quantity: suggestion.quantity,
        unit: suggestion.unit,
        calories: suggestion.calories,
        protein: suggestion.protein,
        fat: suggestion.fat,
        carbs: suggestion.carbs,
        idempotencyKey: generateUuid(),
        loggedAt: new Date().toISOString(),
      });
    } catch {
      // Error toast is already surfaced by handleLogMeal
    }
  };

  const handleEditFrequentMeal = (suggestion: FrequentMealSuggestion) => {
    inventoryLookupSeqRef.current += 1;
    triggerPrefill({
      productName: suggestion.productName,
      quantity: suggestion.quantity,
      unit: suggestion.unit,
      mealType: suggestion.mealType,
      directMacros: {
        calories: suggestion.calories,
        protein: suggestion.protein,
        fat: suggestion.fat,
        carbs: suggestion.carbs,
      },
      scrollIntoView: true,
    });
  };

  const handleRepeatLoggedMeal = (meal: MealLog) => {
    inventoryLookupSeqRef.current += 1;
    const firstItem = meal.items && meal.items.length > 0 ? meal.items[0] : null;
    const rawUnit = (firstItem?.unit || 'g').toLowerCase();
    const unit = rawUnit === 'ml' ? 'ml' : rawUnit === 'pcs' ? 'pcs' : 'g';

    triggerPrefill({
      productName: firstItem?.productName || 'Прийом їжі',
      quantity: firstItem?.quantity && firstItem.quantity > 0 ? firstItem.quantity : 100,
      unit,
      mealType: normalizeMealType(meal.mealType),
      directMacros: {
        calories: Math.round(meal.calories),
        protein: Math.round(meal.protein * 10) / 10,
        fat: Math.round(meal.fat * 10) / 10,
        carbs: Math.round(meal.carbs * 10) / 10,
      },
      scrollIntoView: true,
    });
  };

  const handleQuickCustomEntry = (initialName?: string) => {
    inventoryLookupSeqRef.current += 1;
    triggerPrefill({
      ...(initialName ? { productName: initialName, directMacros: null, per100g: null } : {}),
      focusInput: true,
      scrollIntoView: true,
    });
  };

  return (
    <div className="space-y-6 animate-fade-in">
      <MacroSummaryHero
        progress={progress}
        onOpenEditTargets={() => setIsEditModalOpen(true)}
        onRefresh={handleManualRefresh}
        isRefreshing={isRefreshing}
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 lg:grid-rows-[auto_1fr] gap-6 items-start">
        <div className="lg:col-span-7 lg:col-start-1 lg:row-start-1 min-w-0">
          <FoodQuickSearchPanel
            householdId={householdId}
            frequentMeals={frequentMeals}
            onSelectCatalogProduct={handleSelectCatalogProduct}
            onSelectInventoryItem={handleSelectInventoryItem}
            onQuickRepeatMeal={handleQuickRepeatMeal}
            onEditFrequentMeal={handleEditFrequentMeal}
            onQuickCustomEntry={handleQuickCustomEntry}
          />
        </div>

        <div className="lg:col-span-5 lg:col-start-8 lg:row-start-1 lg:row-span-2 lg:sticky lg:top-24 min-w-0">
          <MealLogForm onLogMeal={handleLogMeal} prefill={prefill} />
        </div>

        <div className="lg:col-span-7 lg:col-start-1 lg:row-start-2 min-w-0">
          <MealHistoryList
            meals={meals}
            frequentMeals={frequentMeals}
            onDeleteMeal={handleDeleteMeal}
            onQuickRepeatMeal={handleQuickRepeatMeal}
            onRepeatLoggedMeal={handleRepeatLoggedMeal}
          />
        </div>
      </div>

      <EditTargetsModal
        isOpen={isEditModalOpen}
        onClose={() => setIsEditModalOpen(false)}
        targets={targets}
        onSave={handleSaveTargets}
      />
    </div>
  );
}
