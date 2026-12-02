import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  NutritionTargets,
  MacroProgress,
  MealLog,
  MealLogDetailDto,
  DailyNutritionHistoryDto,
  HouseholdMember,
  CreateMealLogRequest,
  ProductCatalogItem,
  InventoryItem,
  MealType,
  MeasurementUnit,
} from '../../types/api';
import { DirectProductTarget, EatConfirmPayload } from '../../types/modals';
import { ediensApi, EdiensApiError, generateUuid } from '../../api/client';
import { useAuth } from '../auth';
import { EatModal } from '../consumption/EatModal';
import { MacroSummaryHero } from './MacroSummaryHero';
import { FoodQuickSearchPanel } from './FoodQuickSearchPanel';
import { MealLogForm, MealLogPayload, MealLogPrefillRequest } from './MealLogForm';
import { MealHistoryList } from './MealHistoryList';
import { MacroHistoryPanel, HistoryRangeDays } from './MacroHistoryPanel';
import { EditTargetsModal } from './EditTargetsModal';
import {
  FrequentMealSuggestion,
  deriveFrequentMeals,
  getTodayUtcDate,
  normalizeInventoryPortion,
} from './macroUtils';
import { calculateMacrosForAmount, inferDefaultUnit } from '../../lib/storageHeuristics';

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

function shiftUtcDate(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().split('T')[0];
}

function computeHistoryWindow(selectedDate: string, rangeDays: HistoryRangeDays): {
  from: string;
  to: string;
} {
  const todayStr = getTodayUtcDate();
  const defaultFrom = shiftUtcDate(todayStr, -(rangeDays - 1));
  if (selectedDate >= defaultFrom && selectedDate <= todayStr) {
    return { from: defaultFrom, to: todayStr };
  }
  const shiftedTo = shiftUtcDate(selectedDate, Math.floor(rangeDays / 2));
  const to = shiftedTo > todayStr ? todayStr : shiftedTo;
  const from = shiftUtcDate(to, -(rangeDays - 1));
  return { from, to };
}

export function MacroTrackerView({ householdId, onShowToast }: MacroTrackerViewProps) {
  const { user } = useAuth();

  const [targets, setTargets] = useState<NutritionTargets>(defaultTargets);
  const [progress, setProgress] = useState<MacroProgress>(defaultProgress);
  const [meals, setMeals] = useState<MealLog[]>([]);
  const [recentHistoryMeals, setRecentHistoryMeals] = useState<MealLog[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [prefill, setPrefill] = useState<MealLogPrefillRequest | null>(null);

  // Persistent multi-day macro history state
  const [historyDays, setHistoryDays] = useState<DailyNutritionHistoryDto[]>([]);
  const [historyRangeDays, setHistoryRangeDays] = useState<HistoryRangeDays>(14);
  const [selectedHistoryDate, setSelectedHistoryDate] = useState<string>(() => getTodayUtcDate());
  const [isHistoryLoading, setIsHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  // Unified EatModal state for DirectProduct consumption
  const [householdMembers, setHouseholdMembers] = useState<HouseholdMember[]>([]);
  const [eatTarget, setEatTarget] = useState<DirectProductTarget | null>(null);
  const [isEatSubmitting, setIsEatSubmitting] = useState(false);

  const prefillVersionRef = useRef(0);
  const inventoryLookupSeqRef = useRef(0);
  const eatLookupSeqRef = useRef(0);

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

  const loadHistory = useCallback(
    async (targetDate: string, range: HistoryRangeDays) => {
      const { from, to } = computeHistoryWindow(targetDate, range);
      setIsHistoryLoading(true);
      setHistoryError(null);
      try {
        const res = await ediensApi.nutrition.getHistory({ from, to });
        setHistoryDays(Array.isArray(res?.days) ? res.days : []);
      } catch (err: unknown) {
        const msg =
          err instanceof EdiensApiError
            ? err.problem?.detail || err.message
            : 'Не вдалося завантажити історію КБЖВ';
        setHistoryError(msg);
      } finally {
        setIsHistoryLoading(false);
      }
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
      loadHistory(selectedHistoryDate, historyRangeDays);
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
  }, [loadData, loadHistory, selectedHistoryDate, historyRangeDays, triggerPrefill]);

  useEffect(() => {
    loadHistory(selectedHistoryDate, historyRangeDays);
  }, [loadHistory, selectedHistoryDate, historyRangeDays]);

  useEffect(() => {
    if (!householdId) {
      setHouseholdMembers([]);
      return;
    }
    let cancelled = false;
    ediensApi.households
      .getMembers(householdId)
      .then((members) => {
        if (cancelled) return;
        const realMembers = members.filter(
          (m) => m.role === 'Owner' || m.role === 'Member'
        );
        setHouseholdMembers(realMembers);
      })
      .catch(() => {
        if (!cancelled) setHouseholdMembers([]);
      });
    return () => {
      cancelled = true;
    };
  }, [householdId]);

  const frequentMeals = useMemo(() => {
    const source = recentHistoryMeals.length > 0 ? recentHistoryMeals : meals;
    return deriveFrequentMeals(source, 6);
  }, [recentHistoryMeals, meals]);

  const handleManualRefresh = async () => {
    setIsRefreshing(true);
    try {
      await Promise.all([
        loadData(),
        loadHistory(selectedHistoryDate, historyRangeDays),
      ]);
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
      await Promise.all([
        loadData(),
        loadHistory(selectedHistoryDate, historyRangeDays),
      ]);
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
      window.dispatchEvent(new CustomEvent('ediens:macros-updated'));
      await Promise.all([
        loadData(),
        loadHistory(selectedHistoryDate, historyRangeDays),
      ]);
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

  const handleEatCatalogProduct = (product: ProductCatalogItem) => {
    eatLookupSeqRef.current += 1;
    const inferredUnit = inferDefaultUnit(product.name);
    setEatTarget({
      kind: 'direct-product',
      productId: product.id,
      inventoryItemId: null,
      productName: product.name,
      unit: inferredUnit,
      caloriesPer100g: product.caloriesPer100g,
      proteinPer100g: product.proteinPer100g,
      fatPer100g: product.fatPer100g,
      carbsPer100g: product.carbsPer100g,
    });
  };

  const handleEatInventoryItem = async (item: InventoryItem) => {
    const seq = ++eatLookupSeqRef.current;
    const portion = normalizeInventoryPortion(item);
    setEatTarget({
      kind: 'direct-product',
      productId: item.productId ?? null,
      inventoryItemId: item.id,
      productName: item.productName,
      availableQuantity: item.quantity,
      unit: item.unit || portion.unit,
      caloriesPer100g: 0,
      proteinPer100g: 0,
      fatPer100g: 0,
      carbsPer100g: 0,
    });

    try {
      const matches = await ediensApi.products.search(item.productName, 1);
      if (seq !== eatLookupSeqRef.current || matches.length === 0) return;
      const best = matches[0];
      setEatTarget((prev) => {
        if (!prev || prev.inventoryItemId !== item.id) return prev;
        return {
          ...prev,
          productId: prev.productId ?? best.id,
          caloriesPer100g: best.caloriesPer100g,
          proteinPer100g: best.proteinPer100g,
          fatPer100g: best.fatPer100g,
          carbsPer100g: best.carbsPer100g,
        };
      });
    } catch {
      // Non-blocking catalog enrichment
    }
  };

  const handleConfirmEat = async (payload: EatConfirmPayload) => {
    if (payload.target.kind !== 'direct-product') return;
    const target = payload.target;
    setIsEatSubmitting(true);
    try {
      if (householdId) {
        await ediensApi.meals.eat(householdId, {
          sourceType: 'DirectProduct',
          mealType: payload.mealType,
          inventoryItemId: target.inventoryItemId ?? null,
          productId: target.productId ?? null,
          unit: target.unit,
          deductFromStock: Boolean(target.inventoryItemId || target.productId),
          quantity: payload.totalAmount,
          consumers: payload.memberPortions.map((m) => ({
            userId: m.userId,
            amount: m.amount,
          })),
        });
      } else {
        const rawUnit = String(target.unit || 'g').toLowerCase();
        const safeUnit: MeasurementUnit =
          rawUnit === 'ml' ? 'ml' : rawUnit === 'pcs' ? 'pcs' : 'g';
        const calculated = calculateMacrosForAmount(
          {
            caloriesPer100g: target.caloriesPer100g,
            proteinPer100g: target.proteinPer100g,
            fatPer100g: target.fatPer100g,
            carbsPer100g: target.carbsPer100g,
          },
          target.productName,
          payload.totalAmount,
          safeUnit
        );
        await ediensApi.meals.logMeal({
          mealType: payload.mealType,
          loggedAt: new Date().toISOString(),
          items: [
            {
              productId: target.productId ?? null,
              productName: target.productName,
              quantity: payload.totalAmount,
              unit: safeUnit,
              calories: calculated.calories,
              protein: calculated.protein,
              fat: calculated.fat,
              carbs: calculated.carbs,
            },
          ],
          calories: calculated.calories,
          protein: calculated.protein,
          fat: calculated.fat,
          carbs: calculated.carbs,
        });
      }

      onShowToast(
        'Продукт спожито!',
        `${target.productName} додано до щоденника харчування.`,
        'success'
      );
      setEatTarget(null);
      window.dispatchEvent(new CustomEvent('ediens:macros-updated'));
      if (target.inventoryItemId || target.productId) {
        window.dispatchEvent(new CustomEvent('ediens:inventory-updated'));
      }
      await Promise.all([
        loadData(),
        loadHistory(selectedHistoryDate, historyRangeDays),
      ]);
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError
          ? err.problem?.detail || err.message
          : 'Не вдалося зафіксувати споживання продукту';
      onShowToast('Помилка споживання', msg, 'error');
      throw err;
    } finally {
      setIsEatSubmitting(false);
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

  const handleRepeatLoggedMeal = (meal: MealLog | MealLogDetailDto) => {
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
            onEatCatalogProduct={handleEatCatalogProduct}
            onEatInventoryItem={handleEatInventoryItem}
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

      <MacroHistoryPanel
        days={historyDays}
        selectedDate={selectedHistoryDate}
        rangeDays={historyRangeDays}
        isLoading={isHistoryLoading}
        error={historyError}
        onSelectDate={setSelectedHistoryDate}
        onChangeRangeDays={setHistoryRangeDays}
        onDeleteMeal={handleDeleteMeal}
        onRepeatLoggedMeal={handleRepeatLoggedMeal}
      />

      <EditTargetsModal
        isOpen={isEditModalOpen}
        onClose={() => setIsEditModalOpen(false)}
        targets={targets}
        onSave={handleSaveTargets}
      />

      <EatModal
        isOpen={eatTarget !== null}
        onClose={() => {
          if (!isEatSubmitting) setEatTarget(null);
        }}
        target={eatTarget}
        householdMembers={householdMembers}
        currentUserId={user?.id}
        isSubmitting={isEatSubmitting}
        onConfirm={handleConfirmEat}
      />
    </div>
  );
}
