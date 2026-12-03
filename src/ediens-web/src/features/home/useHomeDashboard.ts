import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  getPlannedRecipes,
  addPlannedRecipe,
  updatePlannedRecipe,
  removePlannedRecipe,
  clearPlannedRecipes,
  getRecipeById,
  getRecipes,
  getExpiringRecommendations,
  PlannedRecipeItem,
  RecipeWithMeta,
} from '../../api/recipesAndPlanning';
import { ediensApi, getActiveHouseholdId, EdiensApiError, generateUuid } from '../../api/client';
import {
  HouseholdMember,
  InsufficientInventoryExtensions,
  InventoryItem,
  PreparedDishDto,
} from '../../types/api';
import { EatConfirmPayload, EatTarget, IngredientSelectionResult } from '../../types/modals';
import { getRecipeMacros, scaleRecipeIngredients } from '../../lib/recipeScaling';
import {
  buildChosenIngredientsPayload,
  buildIngredientBlocks,
  hasConfigurableIngredientBlocks,
} from '../recipes/ingredientBlocks';
import {
  UncertainIngredientItem,
  extractUncertainIngredients,
} from '../recipes/UncertainProductsModal';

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
  return scaleRecipeIngredients(
    ingredients.map((ing) => ({ ...ing, quantity: ing.quantity ?? 0 })),
    1
  ).every((ing) => ing.hasEnough);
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
  const [preparedDishes, setPreparedDishes] = useState<PreparedDishDto[]>([]);
  const [householdMembers, setHouseholdMembers] = useState<HouseholdMember[]>([]);
  const [catalogRecipes, setCatalogRecipes] = useState<RecipeWithMeta[]>([]);
  const [recommendedRecipes, setRecommendedRecipes] = useState<RecipeWithMeta[]>([]);
  const [inventoryItems, setInventoryItems] = useState<InventoryItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  const [recipeSearch, setRecipeSearch] = useState('');
  const [recipeFilter, setRecipeFilter] = useState<RecipeCatalogFilter>('all');

  const [isClearConfirmOpen, setIsClearConfirmOpen] = useState(false);
  const [isClearingPlanned, setIsClearingPlanned] = useState(false);
  const [removeConfirmItem, setRemoveConfirmItem] = useState<PlannedRecipeItem | null>(null);
  const [eatTarget, setEatTarget] = useState<EatTarget | null>(null);
  const [isEating, setIsEating] = useState(false);
  const [isProductPickerOpen, setIsProductPickerOpen] = useState(false);
  const [discardingDishId, setDiscardingDishId] = useState<string | null>(null);
  const [consumingPlannedId, setConsumingPlannedId] = useState<string | null>(null);
  const [preparingPlannedId, setPreparingPlannedId] = useState<string | null>(null);
  const [updatingPlannedId, setUpdatingPlannedId] = useState<string | null>(null);
  const [planSelectionRecipe, setPlanSelectionRecipe] = useState<RecipeWithMeta | null>(null);
  const [isAddingToPlan, setIsAddingToPlan] = useState(false);
  const [prepareSelectionTarget, setPrepareSelectionTarget] = useState<{
    plannedItem: PlannedRecipeItem;
    recipe: RecipeWithMeta;
  } | null>(null);
  const [isPreparingPlanned, setIsPreparingPlanned] = useState(false);
  const [missingModalData, setMissingModalData] = useState<{
    recipeTitle: string;
    missingIngredients: InsufficientInventoryExtensions['missingIngredients'];
  } | null>(null);
  const [uncertainModalItems, setUncertainModalItems] = useState<UncertainIngredientItem[]>([]);

  const loadDashboard = useCallback(async () => {
    setIsLoading(true);
    const hid = resolveHouseholdId();
    try {
      const [
        plannedRes,
        catalogRes,
        recsRes,
        expiringRes,
        inventoryRes,
        preparedRes,
        membersRes,
      ] = await Promise.allSettled([
        getPlannedRecipes(hid),
        getRecipes(hid),
        ediensApi.recipes.getRecommendations({ householdId: hid, limit: 50 }),
        getExpiringRecommendations(hid),
        hid ? ediensApi.inventory.getItems({ householdId: hid }) : Promise.resolve([]),
        hid ? ediensApi.preparedDishes.list(hid) : Promise.resolve({ householdId: '', items: [] }),
        hid ? ediensApi.households.getMembers(hid) : Promise.resolve([]),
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
      if (preparedRes.status === 'fulfilled') {
        setPreparedDishes(
          Array.isArray(preparedRes.value.items) ? preparedRes.value.items : []
        );
      }
      if (membersRes.status === 'fulfilled') {
        setHouseholdMembers(Array.isArray(membersRes.value) ? membersRes.value : []);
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

  const openEatPreparedDish = (dish: PreparedDishDto) => {
    setEatTarget({
      kind: 'prepared-dish',
      preparedDishId: dish.id,
      title: dish.name,
      availableServings: dish.remainingServings,
      caloriesPerServing: dish.caloriesPerServing,
      proteinPerServing: dish.proteinPerServing,
      fatPerServing: dish.fatPerServing,
      carbsPerServing: dish.carbsPerServing,
    });
  };

  const handleDiscardPreparedDish = async (dish: PreparedDishDto) => {
    const hid = resolveHouseholdId();
    setDiscardingDishId(dish.id);
    try {
      await ediensApi.preparedDishes.delete(hid, dish.id);
      setPreparedDishes((prev) => prev.filter((d) => d.id !== dish.id));
      onShowToast('Страву видалено', `«${dish.name}» прибрано з готових страв.`, 'info');
    } catch (err: unknown) {
      onShowToast(
        'Помилка',
        getErrorMessage(err, 'Не вдалося видалити готову страву'),
        'error'
      );
    } finally {
      setDiscardingDishId(null);
    }
  };

  const executeEat = async (payload: EatConfirmPayload) => {
    const hid = resolveHouseholdId();
    const { target, mealType, memberPortions, totalAmount } = payload;

    setIsEating(true);
    if (target.kind === 'recipe' && target.plannedItem) {
      setConsumingPlannedId(target.plannedItem.id);
    }

    const title =
      target.kind === 'prepared-dish'
        ? target.title
        : target.kind === 'recipe'
          ? target.recipe.title
          : target.productName;

    try {
      if (target.kind === 'prepared-dish') {
        await ediensApi.meals.eat(hid, {
          sourceType: 'PreparedDish',
          mealType,
          preparedDishId: target.preparedDishId,
          quantity: totalAmount,
          consumers: memberPortions.map((p) => ({ userId: p.userId, amount: p.amount })),
        });
      } else if (target.kind === 'recipe') {
        await ediensApi.meals.eat(hid, {
          sourceType: 'Recipe',
          mealType,
          recipeId: target.recipe.id,
          deductInventory: true,
          chosenIngredients: target.plannedItem?.chosenIngredients ?? null,
          quantity: totalAmount,
          consumers: memberPortions.map((p) => ({ userId: p.userId, amount: p.amount })),
        });

        if (target.plannedItem) {
          const remaining = target.plannedItem.servings - totalAmount;
          if (remaining <= 0) {
            await removePlannedRecipe(target.plannedItem.id, hid);
          } else {
            await updatePlannedRecipe(target.plannedItem.id, { servings: remaining }, hid);
          }
        }
      } else {
        await ediensApi.meals.eat(hid, {
          sourceType: 'DirectProduct',
          mealType,
          inventoryItemId: target.inventoryItemId ?? null,
          productId: target.productId ?? null,
          unit: target.unit,
          deductFromStock: Boolean(target.inventoryItemId),
          quantity: totalAmount,
          consumers: memberPortions.map((p) => ({ userId: p.userId, amount: p.amount })),
        });
      }

      setEatTarget(null);
      if (target.kind === 'direct-product') {
        onShowToast(
          'Продукт спожито!',
          `«${title}» (${totalAmount} ${target.unit}) списано із запасів, а макроси додано до щоденника.`,
          'success'
        );
      } else {
        onShowToast(
          'Страву спожито!',
          `«${title}» (${totalAmount} порц.) додано до щоденника.`,
          'success'
        );
      }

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
        setEatTarget(null);
        setMissingModalData({ recipeTitle: title, missingIngredients: missing });
      } else {
        onShowToast(
          'Помилка',
          getErrorMessage(err, 'Не вдалося записати споживання'),
          'error'
        );
      }
    } finally {
      setIsEating(false);
      setConsumingPlannedId(null);
    }
  };

  const executeAddToPlan = async (
    recipeId: string,
    title?: string,
    selection?: IngredientSelectionResult
  ) => {
    setIsAddingToPlan(true);
    try {
      const recipe = allMergedRecipes.find((r) => r.id === recipeId);
      const chosenIngredients = recipe
        ? buildChosenIngredientsPayload(recipe.ingredients || [], selection)
        : undefined;
      await addPlannedRecipe(
        recipeId,
        1,
        resolveHouseholdId(),
        chosenIngredients ?? null
      );
      setPlanSelectionRecipe(null);
      const uncertain = extractUncertainIngredients(
        chosenIngredients ?? recipe?.ingredients ?? []
      );
      if (uncertain.length > 0) {
        setUncertainModalItems(uncertain);
      }
      window.dispatchEvent(new CustomEvent('ediens:planned-updated'));
      onShowToast(
        'Додано в план',
        `Страву ${title ? `«${title}» ` : ''}(1 порц.) додано до запланованих.`,
        'success'
      );
      await loadDashboard();
    } catch (err: unknown) {
      onShowToast('Помилка', getErrorMessage(err, 'Не вдалося додати страву в план'), 'error');
    } finally {
      setIsAddingToPlan(false);
    }
  };

  const handleAddToPlan = async (recipeId: string, title?: string) => {
    const existingPlanned = plannedRecipes.find((p) => p.recipeId === recipeId);
    if (existingPlanned) {
      await handleRemovePlanned(existingPlanned);
      return;
    }

    const recipe = allMergedRecipes.find((r) => r.id === recipeId);
    if (recipe && hasConfigurableIngredientBlocks(recipe.ingredients || [])) {
      setPlanSelectionRecipe(recipe);
      return;
    }

    await executeAddToPlan(recipeId, title ?? recipe?.title);
  };

  const handleConfirmPlanSelection = async (selection: IngredientSelectionResult) => {
    if (!planSelectionRecipe) return;
    await executeAddToPlan(planSelectionRecipe.id, planSelectionRecipe.title, selection);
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

  const openEatPlanned = useCallback(
    (item: PlannedRecipeItem) => {
      const matched = allMergedRecipes.find((r) => r.id === item.recipeId);
      const fallbackRecipe: RecipeWithMeta = matched ?? {
        id: item.recipeId,
        title: item.recipeTitle || 'Запланована страва',
        instructions: '',
        prepTimeMinutes: 0,
        totalCalories: item.calories ?? 0,
        totalProtein: item.protein ?? 0,
        totalFat: item.fat ?? 0,
        totalCarbs: item.carbs ?? 0,
        calories: item.calories ?? 0,
        protein: item.protein ?? 0,
        fat: item.fat ?? 0,
        carbs: item.carbs ?? 0,
        ingredients: (item.ingredients ?? []).map((ing) => ({
          id: ing.productId ?? undefined,
          productId: ing.productId ?? '',
          productName: ing.productName,
          quantity: ing.quantity,
          unit: ing.unit as RecipeWithMeta['ingredients'][number]['unit'],
          isUnmeasured: Boolean(ing.isUnmeasured),
          availableQuantity: ing.availableQuantity,
          isAvailable: ing.isAvailable,
          isOptional: ing.isOptional,
        })),
      };

      setEatTarget({
        kind: 'recipe',
        recipe: fallbackRecipe,
        plannedItem: item,
        initialServings: item.servings,
      });
    },
    [allMergedRecipes]
  );

  const planSelectionBlocks = useMemo(
    () =>
      planSelectionRecipe
        ? buildIngredientBlocks(planSelectionRecipe.ingredients || [], 1)
        : [],
    [planSelectionRecipe]
  );

  const prepareSelectionBlocks = useMemo(
    () =>
      prepareSelectionTarget
        ? buildIngredientBlocks(
            prepareSelectionTarget.recipe.ingredients || [],
            prepareSelectionTarget.plannedItem.servings
          )
        : [],
    [prepareSelectionTarget]
  );

  const prepareInitialSelection = useMemo<Partial<IngredientSelectionResult> | undefined>(() => {
    if (!prepareSelectionTarget?.plannedItem.chosenIngredients?.length) return undefined;
    const chosen = prepareSelectionTarget.plannedItem.chosenIngredients;
    const selectedOrOptions: Record<string, string> = {};
    const includedOptionalProductIds: string[] = [];

    for (const block of prepareSelectionBlocks) {
      if (block.kind === 'OR') {
        const match = block.options.find((opt) =>
          chosen.some((c) => c.productId === opt.productId)
        );
        if (match) selectedOrOptions[block.blockId] = match.productId;
      } else if (block.kind === 'OPTIONAL') {
        for (const opt of block.options) {
          if (chosen.some((c) => c.productId === opt.productId)) {
            includedOptionalProductIds.push(opt.productId);
          }
        }
      }
    }
    return { selectedOrOptions, includedOptionalProductIds };
  }, [prepareSelectionTarget, prepareSelectionBlocks]);

  const executePreparePlanned = async (
    item: PlannedRecipeItem,
    recipe: RecipeWithMeta | null,
    selection?: IngredientSelectionResult
  ) => {
    const hid = resolveHouseholdId();
    setPreparingPlannedId(item.id);
    setIsPreparingPlanned(true);
    try {
      const chosenIngredients =
        recipe && selection
          ? buildChosenIngredientsPayload(recipe.ingredients || [], selection)
          : item.chosenIngredients ?? null;

      await ediensApi.preparedDishes.prepare(hid, {
        recipeId: item.recipeId,
        servings: item.servings,
        plannedRecipeId: item.id,
        chosenIngredients: chosenIngredients ?? null,
      });

      setPrepareSelectionTarget(null);
      const uncertain = extractUncertainIngredients(
        chosenIngredients ?? recipe?.ingredients ?? item.ingredients ?? []
      );
      if (uncertain.length > 0) {
        setUncertainModalItems(uncertain);
      }
      onShowToast(
        'Заготовку створено!',
        `«${item.recipeTitle || recipe?.title || 'Страва'}» (${item.servings} порц.) додано до «Готових страв», а інгредієнти списано.`,
        'success'
      );

      window.dispatchEvent(new CustomEvent('ediens:refresh-data'));
      window.dispatchEvent(new CustomEvent('ediens:inventory-updated'));
      window.dispatchEvent(new CustomEvent('ediens:prepared-updated'));
      window.dispatchEvent(new CustomEvent('ediens:planned-updated'));
      await loadDashboard();
    } catch (err: unknown) {
      if (err instanceof EdiensApiError && err.status === 422) {
        const ext = err.problem?.extensions as Record<string, unknown> | undefined;
        const missing = (ext?.missingIngredients ||
          []) as InsufficientInventoryExtensions['missingIngredients'];
        setPrepareSelectionTarget(null);
        setMissingModalData({
          recipeTitle: item.recipeTitle || recipe?.title || 'Запланована страва',
          missingIngredients: missing,
        });
      } else {
        onShowToast(
          'Помилка',
          getErrorMessage(err, 'Не вдалося створити заготовку'),
          'error'
        );
      }
    } finally {
      setIsPreparingPlanned(false);
      setPreparingPlannedId(null);
    }
  };

  const handlePreparePlannedClick = async (item: PlannedRecipeItem) => {
    if (preparingPlannedId) return;
    let matched = allMergedRecipes.find((r) => r.id === item.recipeId) ?? null;
    if (!matched) {
      try {
        matched = await getRecipeById(item.recipeId);
      } catch {
        matched = null;
      }
    }

    if (matched && hasConfigurableIngredientBlocks(matched.ingredients || [])) {
      setPrepareSelectionTarget({ plannedItem: item, recipe: matched });
      return;
    }

    await executePreparePlanned(item, matched);
  };

  const handleConfirmPrepareSelection = async (selection: IngredientSelectionResult) => {
    if (!prepareSelectionTarget) return;
    await executePreparePlanned(
      prepareSelectionTarget.plannedItem,
      prepareSelectionTarget.recipe,
      selection
    );
  };

  return {
    plannedRecipes,
    plannedRecipeIds,
    preparedDishes,
    householdMembers,
    allMergedRecipes,
    enrichedAndSortedRecipes,
    filterCounts,
    inventoryItems,
    expiringSoonItems,
    topExpiringRecipe,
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
    eatTarget,
    setEatTarget,
    isEating,
    isProductPickerOpen,
    setIsProductPickerOpen,
    discardingDishId,
    consumingPlannedId,
    preparingPlannedId,
    updatingPlannedId,
    planSelectionRecipe,
    setPlanSelectionRecipe,
    planSelectionBlocks,
    isAddingToPlan,
    prepareSelectionTarget,
    setPrepareSelectionTarget,
    prepareSelectionBlocks,
    prepareInitialSelection,
    isPreparingPlanned,
    missingModalData,
    setMissingModalData,
    uncertainModalItems,
    setUncertainModalItems,
    loadDashboard,
    handleUpdateServings,
    handleRemovePlanned,
    handleConfirmClearPlanned,
    openEatPlanned,
    openEatPreparedDish,
    handleDiscardPreparedDish,
    executeEat,
    handleAddToPlan,
    handleConfirmPlanSelection,
    handlePreparePlannedClick,
    handleConfirmPrepareSelection,
    handleAddMissingToShopping,
  };
}
