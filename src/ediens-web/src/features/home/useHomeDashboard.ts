import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  getPlannedRecipes,
  addPlannedRecipe,
  updatePlannedRecipe,
  removePlannedRecipe,
  clearPlannedRecipes,
  consumePlannedRecipe,
  getRecipes,
  getExpiringRecommendations,
  PlannedRecipeItem,
  RecipeWithMeta,
} from '../../api/recipesAndPlanning';
import { ediensApi, getActiveHouseholdId, EdiensApiError, generateUuid } from '../../api/client';
import {
  InsufficientInventoryExtensions,
  InventoryItem,
  MacroProgress,
  MealType,
} from '../../types/api';
import { getRecipeMacros, scaleRecipeIngredients } from '../../lib/recipeScaling';

export type RecipeCatalogFilter = 'all' | 'cookable' | 'expiring';

type ToastFn = (
  title: string,
  desc: string,
  variant?: 'info' | 'success' | 'warning' | 'error'
) => void;

function normalizeRecipe(r: RecipeWithMeta): RecipeWithMeta {
  const raw = r as unknown as Record<string, unknown>;
  const resolvedId = r.id || (raw.recipeId as string) || '';
  const macros = getRecipeMacros(r as unknown as Record<string, number | undefined>);
  return {
    ...r,
    id: resolvedId,
    totalCalories: macros.calories,
    totalProtein: macros.protein,
    totalFat: macros.fat,
    totalCarbs: macros.carbs,
    ingredients: Array.isArray(r.ingredients) ? r.ingredients : [],
  };
}

function getErrorMessage(err: unknown, fallback: string): string {
  return err instanceof EdiensApiError ? err.problem?.detail || err.message : fallback;
}

export function isRecipeCookable(recipe: RecipeWithMeta): boolean {
  if (recipe.canCookImmediately === true) {
    return true;
  }
  const ingredients = Array.isArray(recipe.ingredients) ? recipe.ingredients : [];
  if (ingredients.length === 0) {
    return false;
  }
  return scaleRecipeIngredients(ingredients, 1).every((ing) => ing.hasEnough);
}

export function useHomeDashboard(
  householdId: string | undefined,
  onShowToast: ToastFn
) {
  const resolveHouseholdId = useCallback(
    () => householdId || getActiveHouseholdId(),
    [householdId]
  );

  const [plannedRecipes, setPlannedRecipes] = useState<PlannedRecipeItem[]>([]);
  const [catalogRecipes, setCatalogRecipes] = useState<RecipeWithMeta[]>([]);
  const [recommendedRecipes, setRecommendedRecipes] = useState<RecipeWithMeta[]>([]);
  const [inventoryItems, setInventoryItems] = useState<InventoryItem[]>([]);
  const [macroProgress, setMacroProgress] = useState<MacroProgress | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const [recipeSearch, setRecipeSearch] = useState('');
  const [recipeFilter, setRecipeFilter] = useState<RecipeCatalogFilter>('all');

  const [isClearConfirmOpen, setIsClearConfirmOpen] = useState(false);
  const [isClearingPlanned, setIsClearingPlanned] = useState(false);
  const [removeConfirmItem, setRemoveConfirmItem] = useState<PlannedRecipeItem | null>(null);
  const [consumeModalItem, setConsumeModalItem] = useState<PlannedRecipeItem | null>(null);
  const [consumingPlannedId, setConsumingPlannedId] = useState<string | null>(null);
  const [updatingPlannedId, setUpdatingPlannedId] = useState<string | null>(null);
  const [missingModalData, setMissingModalData] = useState<{
    recipeTitle: string;
    missingIngredients: InsufficientInventoryExtensions['missingIngredients'];
  } | null>(null);

  const loadDashboard = useCallback(async () => {
    setIsLoading(true);
    const hid = resolveHouseholdId();
    try {
      const [plannedRes, catalogRes, recsRes, expiringRes, inventoryRes, macrosRes] =
        await Promise.allSettled([
          getPlannedRecipes(hid),
          getRecipes(hid),
          ediensApi.recipes.getRecommendations({ householdId: hid, limit: 50 }),
          getExpiringRecommendations(hid),
          hid ? ediensApi.inventory.getItems({ householdId: hid }) : Promise.resolve([]),
          ediensApi.nutrition.getProgress(),
        ]);

      if (plannedRes.status === 'fulfilled') setPlannedRecipes(plannedRes.value);
      if (catalogRes.status === 'fulfilled') {
        setCatalogRecipes(catalogRes.value.map(normalizeRecipe));
      }

      const mergedRecs = new Map<string, RecipeWithMeta>();
      if (recsRes.status === 'fulfilled') {
        for (const r of recsRes.value) {
          const norm = normalizeRecipe(r as RecipeWithMeta);
          if (norm.id) mergedRecs.set(norm.id, norm);
        }
      }
      if (expiringRes.status === 'fulfilled') {
        for (const r of expiringRes.value) {
          const norm = normalizeRecipe(r);
          if (!norm.id) continue;
          const existing = mergedRecs.get(norm.id);
          mergedRecs.set(norm.id, existing ? { ...existing, ...norm } : norm);
        }
      }
      setRecommendedRecipes(Array.from(mergedRecs.values()));

      if (inventoryRes.status === 'fulfilled') {
        setInventoryItems(Array.isArray(inventoryRes.value) ? inventoryRes.value : []);
      }
      if (macrosRes.status === 'fulfilled') {
        setMacroProgress(macrosRes.value);
      }
    } catch (err: unknown) {
      onShowToast(
        'Помилка',
        getErrorMessage(err, 'Не вдалося завантажити дані головної сторінки'),
        'error'
      );
    } finally {
      setIsLoading(false);
    }
  }, [resolveHouseholdId, onShowToast]);

  useEffect(() => {
    loadDashboard();
    const handleRefresh = () => loadDashboard();
    window.addEventListener('ediens:refresh-data', handleRefresh);
    window.addEventListener('ediens:inventory-updated', handleRefresh);
    window.addEventListener('ediens:planned-updated', handleRefresh);
    window.addEventListener('ediens:macros-updated', handleRefresh);
    window.addEventListener('focus', handleRefresh);
    return () => {
      window.removeEventListener('ediens:refresh-data', handleRefresh);
      window.removeEventListener('ediens:inventory-updated', handleRefresh);
      window.removeEventListener('ediens:planned-updated', handleRefresh);
      window.removeEventListener('ediens:macros-updated', handleRefresh);
      window.removeEventListener('focus', handleRefresh);
    };
  }, [loadDashboard]);

  const handleUpdateServings = async (item: PlannedRecipeItem, delta: number) => {
    const nextServings = Math.max(1, Math.min(20, item.servings + delta));
    if (nextServings === item.servings) return;

    setUpdatingPlannedId(item.id);
    try {
      await updatePlannedRecipe(item.id, { servings: nextServings }, resolveHouseholdId());
      window.dispatchEvent(new CustomEvent('ediens:planned-updated'));
      await loadDashboard();
    } catch (err: unknown) {
      onShowToast(
        'Помилка',
        getErrorMessage(err, 'Не вдалося оновити кількість порцій'),
        'error'
      );
    } finally {
      setUpdatingPlannedId(null);
    }
  };

  const handleRemovePlanned = async (item: PlannedRecipeItem) => {
    setUpdatingPlannedId(item.id);
    try {
      await removePlannedRecipe(item.id, resolveHouseholdId());
      setPlannedRecipes((prev) => prev.filter((p) => p.id !== item.id));
      setRemoveConfirmItem(null);
      window.dispatchEvent(new CustomEvent('ediens:planned-updated'));
      onShowToast('Видалено з плану', 'Рецепт прибрано із запланованих.', 'info');
    } catch (err: unknown) {
      onShowToast(
        'Помилка',
        getErrorMessage(err, 'Не вдалося видалити рецепт із плану'),
        'error'
      );
    } finally {
      setUpdatingPlannedId(null);
    }
  };

  const handleConfirmClearPlanned = async () => {
    setIsClearingPlanned(true);
    try {
      await clearPlannedRecipes(resolveHouseholdId());
      setPlannedRecipes([]);
      setIsClearConfirmOpen(false);
      window.dispatchEvent(new CustomEvent('ediens:planned-updated'));
      onShowToast('План очищено', 'Список запланованих рецептів успішно очищено.', 'info');
    } catch (err: unknown) {
      onShowToast(
        'Помилка',
        getErrorMessage(err, 'Не вдалося очистити список запланованих рецептів'),
        'error'
      );
    } finally {
      setIsClearingPlanned(false);
    }
  };

  const executeConsumePlanned = async (
    item: PlannedRecipeItem,
    servings: number,
    mealType: MealType
  ) => {
    const title = item.recipeTitle || 'Запланована страва';
    setConsumingPlannedId(item.id);
    try {
      await consumePlannedRecipe(item.id, { servings, mealType }, resolveHouseholdId());
      setConsumeModalItem(null);
      onShowToast(
        'Страву приготовано!',
        `«${title}» (${servings} порц.) списано із запасів, а макроси додано до щоденника.`,
        'success'
      );
      window.dispatchEvent(new CustomEvent('ediens:refresh-data'));
      window.dispatchEvent(new CustomEvent('ediens:inventory-updated'));
      window.dispatchEvent(new CustomEvent('ediens:macros-updated'));
      window.dispatchEvent(new CustomEvent('ediens:planned-updated'));
      await loadDashboard();
    } catch (err: unknown) {
      if (err instanceof EdiensApiError && err.status === 422) {
        const ext = err.problem?.extensions as Record<string, unknown> | undefined;
        const missing = (ext?.missingIngredients ||
          []) as InsufficientInventoryExtensions['missingIngredients'];
        setConsumeModalItem(null);
        setMissingModalData({ recipeTitle: title, missingIngredients: missing });
      } else {
        onShowToast(
          'Помилка',
          getErrorMessage(err, 'Не вдалося приготувати заплановану страву'),
          'error'
        );
      }
    } finally {
      setConsumingPlannedId(null);
    }
  };

  const handleAddToPlan = async (recipeId: string, title?: string) => {
    try {
      await addPlannedRecipe(recipeId, 1, resolveHouseholdId());
      window.dispatchEvent(new CustomEvent('ediens:planned-updated'));
      onShowToast(
        'Додано в план',
        `Страву ${title ? `«${title}» ` : ''}(1 порц.) додано до запланованих.`,
        'success'
      );
      await loadDashboard();
    } catch (err: unknown) {
      onShowToast('Помилка', getErrorMessage(err, 'Не вдалося додати страву в план'), 'error');
    }
  };

  const handleAddMissingToShopping = async (
    missing: InsufficientInventoryExtensions['missingIngredients']
  ) => {
    try {
      const clientChanges = missing
        .map((m) => {
          const shortfall =
            m.shortfall ??
            Math.max(0, Math.round((m.requiredQuantity - (m.availableQuantity || 0)) * 100) / 100);
          return {
            id: generateUuid(),
            productName: m.productName,
            quantity: shortfall,
            unit: m.unit,
            isPurchased: false,
            clientUpdatedAt: new Date().toISOString(),
          };
        })
        .filter((item) => item.quantity > 0);

      if (clientChanges.length === 0) return;
      await ediensApi.shoppingList.sync(resolveHouseholdId(), { clientChanges });
      onShowToast(
        'Додано до списку покупок',
        `${clientChanges.length} інгредієнт(ів) внесено до списку покупок.`,
        'success'
      );
    } catch (err: unknown) {
      onShowToast(
        'Помилка',
        getErrorMessage(err, 'Помилка додавання до списку покупок'),
        'error'
      );
    }
  };

  const plannedRecipeIds = useMemo(
    () => new Set(plannedRecipes.map((p) => p.recipeId)),
    [plannedRecipes]
  );

  const allMergedRecipes = useMemo(() => {
    const recMap = new Map(recommendedRecipes.map((r) => [r.id, r]));
    const mergedMap = new Map<string, RecipeWithMeta>();

    for (const cat of catalogRecipes) {
      const rec = recMap.get(cat.id);
      mergedMap.set(cat.id, {
        ...cat,
        expiringIngredientsCount:
          rec?.expiringIngredientsCount ?? cat.expiringIngredientsCount ?? 0,
        canCookImmediately: rec?.canCookImmediately ?? cat.canCookImmediately,
        matchScore: rec?.matchScore ?? cat.matchScore ?? 0,
        ingredients: rec?.ingredients?.length ? rec.ingredients : cat.ingredients,
      });
    }
    for (const rec of recommendedRecipes) {
      if (!mergedMap.has(rec.id)) mergedMap.set(rec.id, rec);
    }

    return Array.from(mergedMap.values());
  }, [catalogRecipes, recommendedRecipes]);

  const filterCounts = useMemo(() => {
    let cookable = 0;
    let expiring = 0;
    for (const r of allMergedRecipes) {
      if (isRecipeCookable(r)) cookable += 1;
      if ((r.expiringIngredientsCount ?? 0) > 0) expiring += 1;
    }
    return {
      all: allMergedRecipes.length,
      cookable,
      expiring,
    };
  }, [allMergedRecipes]);

  const enrichedAndSortedRecipes = useMemo(() => {
    const query = recipeSearch.trim().toLowerCase();
    const filtered = allMergedRecipes.filter((r) => {
      if (query && !r.title.toLowerCase().includes(query)) return false;
      if (recipeFilter === 'cookable') return isRecipeCookable(r);
      if (recipeFilter === 'expiring') return (r.expiringIngredientsCount ?? 0) > 0;
      return true;
    });

    const urgent: RecipeWithMeta[] = [];
    const rest: RecipeWithMeta[] = [];
    for (const r of filtered) {
      if ((r.expiringIngredientsCount ?? 0) > 0 && !plannedRecipeIds.has(r.id)) {
        urgent.push(r);
      } else {
        rest.push(r);
      }
    }

    urgent.sort((a, b) => {
      const expDiff = (b.expiringIngredientsCount ?? 0) - (a.expiringIngredientsCount ?? 0);
      return expDiff !== 0 ? expDiff : (b.matchScore ?? 0) - (a.matchScore ?? 0);
    });

    return [...urgent, ...rest];
  }, [allMergedRecipes, plannedRecipeIds, recipeSearch, recipeFilter]);

  const expiringSoonItems = useMemo(() => {
    return inventoryItems
      .filter((item) => item.daysUntilExpiration <= 2)
      .sort((a, b) => a.daysUntilExpiration - b.daysUntilExpiration);
  }, [inventoryItems]);

  const topExpiringRecipe = useMemo(() => {
    const candidates = allMergedRecipes
      .filter((r) => (r.expiringIngredientsCount ?? 0) > 0)
      .sort((a, b) => {
        const expDiff = (b.expiringIngredientsCount ?? 0) - (a.expiringIngredientsCount ?? 0);
        return expDiff !== 0 ? expDiff : (b.matchScore ?? 0) - (a.matchScore ?? 0);
      });
    return candidates[0] ?? null;
  }, [allMergedRecipes]);

  const readinessScore = useMemo(() => {
    if (allMergedRecipes.length > 0) {
      return Math.round((filterCounts.cookable / allMergedRecipes.length) * 100);
    }
    if (inventoryItems.length > 0) {
      const freshCount = inventoryItems.filter((i) => i.daysUntilExpiration > 2).length;
      return Math.round((freshCount / inventoryItems.length) * 100);
    }
    return 0;
  }, [allMergedRecipes.length, filterCounts.cookable, inventoryItems]);

  return {
    plannedRecipes,
    plannedRecipeIds,
    allMergedRecipes,
    enrichedAndSortedRecipes,
    filterCounts,
    inventoryItems,
    expiringSoonItems,
    topExpiringRecipe,
    readinessScore,
    macroProgress,
    isLoading,
    recipeSearch,
    setRecipeSearch,
    recipeFilter,
    setRecipeFilter,
    isClearConfirmOpen,
    setIsClearConfirmOpen,
    isClearingPlanned,
    removeConfirmItem,
    setRemoveConfirmItem,
    consumeModalItem,
    setConsumeModalItem,
    consumingPlannedId,
    updatingPlannedId,
    missingModalData,
    setMissingModalData,
    loadDashboard,
    handleUpdateServings,
    handleRemovePlanned,
    handleConfirmClearPlanned,
    executeConsumePlanned,
    handleAddToPlan,
    handleAddMissingToShopping,
  };
}
