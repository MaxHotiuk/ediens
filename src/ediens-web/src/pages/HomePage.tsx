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
  deleteRecipe,
  PlannedRecipeItem,
  RecipeWithMeta,
} from '../api/recipesAndPlanning';
import { ediensApi, getActiveHouseholdId, EdiensApiError, generateUuid } from '../api/client';
import { InsufficientInventoryExtensions, Recipe } from '../types/api';
import { MissingIngredientsModal } from '../features/recipes/MissingIngredientsModal';
import { RecipeCard, RecipeShortfallItem } from '../features/recipes/RecipeCard';
import { RecipeFormModal } from '../features/recipes/RecipeFormModal';
import { Card, CardContent } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { Modal } from '../components/ui/Modal';
import { Input } from '../components/ui/Input';
import {
  Home,
  CalendarClock,
  Sparkles,
  Plus,
  Minus,
  Trash2,
  UtensilsCrossed,
  Clock,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  Search,
  Users,
} from 'lucide-react';

export interface HomePageProps {
  onShowToast: (title: string, desc: string, variant?: 'info' | 'success' | 'warning' | 'error') => void;
  onNavigateToShoppingList?: () => void;
  onOpenRecipe?: (recipeId: string, recipe?: RecipeWithMeta | null, isPlanned?: boolean) => void;
  householdMembersCount?: number;
}

export function HomePage({
  onShowToast,
  onNavigateToShoppingList,
  onOpenRecipe,
  householdMembersCount = 1,
}: HomePageProps) {
  const [plannedRecipes, setPlannedRecipes] = useState<PlannedRecipeItem[]>([]);
  const [catalogRecipes, setCatalogRecipes] = useState<RecipeWithMeta[]>([]);
  const [recommendedRecipes, setRecommendedRecipes] = useState<RecipeWithMeta[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [recipeSearch, setRecipeSearch] = useState('');

  // Create / Edit Recipe Modal
  const [isFormModalOpen, setIsFormModalOpen] = useState(false);
  const [editingRecipe, setEditingRecipe] = useState<RecipeWithMeta | null>(null);

  // Add to Plan Picker Modal
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');
  const [pickerServings, setPickerServings] = useState(1);
  const [addingRecipeId, setAddingRecipeId] = useState<string | null>(null);

  // Clear Planned Confirmation Modal
  const [isClearConfirmOpen, setIsClearConfirmOpen] = useState(false);
  const [isClearingPlanned, setIsClearingPlanned] = useState(false);

  // Consume Planned Servings Modal (when servings > 1)
  const [consumeModalItem, setConsumeModalItem] = useState<PlannedRecipeItem | null>(null);
  const [consumeServings, setConsumeServings] = useState(1);
  const [consumingPlannedId, setConsumingPlannedId] = useState<string | null>(null);

  // Busy states for planned items
  const [updatingPlannedId, setUpdatingPlannedId] = useState<string | null>(null);

  // 422 Missing Ingredients Modal
  const [missingModalData, setMissingModalData] = useState<{
    recipeTitle: string;
    missingIngredients: InsufficientInventoryExtensions['missingIngredients'];
  } | null>(null);

  const loadDashboard = useCallback(async () => {
    setIsLoading(true);
    const hid = getActiveHouseholdId();
    try {
      const [plannedRes, catalogRes, recsRes, expiringRes] = await Promise.allSettled([
        getPlannedRecipes(hid),
        getRecipes(hid),
        ediensApi.recipes.getRecommendations({ householdId: hid, limit: 50 }),
        getExpiringRecommendations(hid),
      ]);

      if (plannedRes.status === 'fulfilled') {
        setPlannedRecipes(plannedRes.value);
      }
      if (catalogRes.status === 'fulfilled') {
        setCatalogRecipes(catalogRes.value);
      }

      const mergedRecs = new Map<string, RecipeWithMeta>();
      if (recsRes.status === 'fulfilled') {
        for (const r of recsRes.value) {
          mergedRecs.set(r.id, r as RecipeWithMeta);
        }
      }
      if (expiringRes.status === 'fulfilled') {
        for (const r of expiringRes.value) {
          const existing = mergedRecs.get(r.id);
          mergedRecs.set(r.id, existing ? { ...existing, ...r } : r);
        }
      }
      setRecommendedRecipes(Array.from(mergedRecs.values()));
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError
          ? err.problem?.detail || err.message
          : 'Не вдалося завантажити дані головної сторінки';
      onShowToast('Помилка', msg, 'error');
    } finally {
      setIsLoading(false);
    }
  }, [onShowToast]);

  useEffect(() => {
    loadDashboard();
    const handleRefresh = () => loadDashboard();
    window.addEventListener('ediens:refresh-data', handleRefresh);
    window.addEventListener('ediens:inventory-updated', handleRefresh);
    window.addEventListener('ediens:planned-updated', handleRefresh);
    window.addEventListener('focus', handleRefresh);
    return () => {
      window.removeEventListener('ediens:refresh-data', handleRefresh);
      window.removeEventListener('ediens:inventory-updated', handleRefresh);
      window.removeEventListener('ediens:planned-updated', handleRefresh);
      window.removeEventListener('focus', handleRefresh);
    };
  }, [loadDashboard]);

  const handleUpdateServings = async (item: PlannedRecipeItem, delta: number) => {
    const nextServings = Math.max(1, Math.min(20, item.servings + delta));
    if (nextServings === item.servings) return;

    setUpdatingPlannedId(item.id);
    try {
      await updatePlannedRecipe(item.id, { servings: nextServings }, getActiveHouseholdId());
      window.dispatchEvent(new CustomEvent('ediens:planned-updated'));
      await loadDashboard();
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError
          ? err.problem?.detail || err.message
          : 'Не вдалося оновити кількість порцій';
      onShowToast('Помилка', msg, 'error');
    } finally {
      setUpdatingPlannedId(null);
    }
  };

  const handleRemovePlanned = async (item: PlannedRecipeItem) => {
    setUpdatingPlannedId(item.id);
    try {
      await removePlannedRecipe(item.id, getActiveHouseholdId());
      setPlannedRecipes((prev) => prev.filter((p) => p.id !== item.id));
      window.dispatchEvent(new CustomEvent('ediens:planned-updated'));
      onShowToast('Видалено з плану', 'Рецепт прибрано із запланованих.', 'info');
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError
          ? err.problem?.detail || err.message
          : 'Не вдалося видалити рецепт із плану';
      onShowToast('Помилка', msg, 'error');
    } finally {
      setUpdatingPlannedId(null);
    }
  };

  const handleConfirmClearPlanned = async () => {
    setIsClearingPlanned(true);
    try {
      await clearPlannedRecipes(getActiveHouseholdId());
      setPlannedRecipes([]);
      setIsClearConfirmOpen(false);
      window.dispatchEvent(new CustomEvent('ediens:planned-updated'));
      onShowToast('План очищено', 'Список запланованих рецептів успішно очищено.', 'info');
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError
          ? err.problem?.detail || err.message
          : 'Не вдалося очистити список запланованих рецептів';
      onShowToast('Помилка', msg, 'error');
    } finally {
      setIsClearingPlanned(false);
    }
  };

  const executeConsumePlanned = async (item: PlannedRecipeItem, servings: number) => {
    const title = item.recipeTitle || item.title || item.recipe?.title || 'Запланована страва';
    setConsumingPlannedId(item.id);
    try {
      await consumePlannedRecipe(item.id, { servings, mealType: 'Dinner' }, getActiveHouseholdId());
      setConsumeModalItem(null);
      onShowToast(
        'Страву спожито!',
        `«${title}» (${servings} порц.) спожито: інгредієнти списано за FEFO, а макроси додано до щоденника.`,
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
        setMissingModalData({
          recipeTitle: title,
          missingIngredients: missing,
        });
      } else {
        const msg =
          err instanceof EdiensApiError
            ? err.problem?.detail || err.message
            : 'Не вдалося спожити заплановану страву';
        onShowToast('Помилка', msg, 'error');
      }
    } finally {
      setConsumingPlannedId(null);
    }
  };

  const handleConsumeClick = (item: PlannedRecipeItem) => {
    if (item.servings === 1) {
      executeConsumePlanned(item, 1);
      return;
    }
    const defaultServings = Math.min(item.servings, Math.max(1, householdMembersCount ?? 1));
    setConsumeServings(defaultServings);
    setConsumeModalItem(item);
  };

  const handleAddToPlan = async (recipeId: string, servings = 1, title?: string) => {
    setAddingRecipeId(recipeId);
    try {
      await addPlannedRecipe(recipeId, servings, getActiveHouseholdId());
      window.dispatchEvent(new CustomEvent('ediens:planned-updated'));
      onShowToast(
        'Додано в план',
        `Страву ${title ? `«${title}» ` : ''}(${servings} порц.) додано до запланованих. Бракуючі інгредієнти автоматично додано до списку покупок.`,
        'success'
      );
      setIsPickerOpen(false);
      await loadDashboard();
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError
          ? err.problem?.detail || err.message
          : 'Не вдалося додати страву в план';
      onShowToast('Помилка', msg, 'error');
    } finally {
      setAddingRecipeId(null);
    }
  };

  const handleCookCatalogRecipe = async (
    recipe: Recipe,
    servings: number = 1,
    mealType: string = 'Dinner'
  ) => {
    try {
      const result = await ediensApi.recipes.cookRecipe(recipe.id, {
        householdId: getActiveHouseholdId(),
        servings,
        mealType,
      });
      const calories = result.loggedMacros?.calories ?? Math.round(recipe.totalCalories * servings);
      onShowToast(
        'Приготовано (1-Click Cook)!',
        `Страву «${recipe.title}» (${servings} порц.) приготовано, запаси списано за FEFO (+${calories} ккал).`,
        'success'
      );
      window.dispatchEvent(new CustomEvent('ediens:refresh-data'));
      window.dispatchEvent(new CustomEvent('ediens:inventory-updated'));
      window.dispatchEvent(new CustomEvent('ediens:macros-updated'));
      await loadDashboard();
    } catch (err: unknown) {
      if (err instanceof EdiensApiError && err.status === 422) {
        const ext = err.problem?.extensions as Record<string, unknown> | undefined;
        const missing = (ext?.missingIngredients ||
          []) as InsufficientInventoryExtensions['missingIngredients'];
        setMissingModalData({
          recipeTitle: recipe.title,
          missingIngredients: missing,
        });
      } else {
        const msg =
          err instanceof EdiensApiError
            ? err.problem?.detail || err.message
            : 'Помилка приготування страви';
        onShowToast('Помилка', msg, 'error');
      }
    }
  };

  const handleDeleteRecipe = async (recipe: Recipe) => {
    try {
      await deleteRecipe(recipe.id, getActiveHouseholdId());
      setCatalogRecipes((prev) => prev.filter((r) => r.id !== recipe.id));
      setRecommendedRecipes((prev) => prev.filter((r) => r.id !== recipe.id));
      onShowToast('Рецепт видалено', `Страву «${recipe.title}» видалено.`, 'info');
      window.dispatchEvent(new CustomEvent('ediens:refresh-data'));
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError
          ? err.problem?.detail || err.message
          : 'Не вдалося видалити рецепт';
      onShowToast('Помилка видалення', msg, 'error');
    }
  };

  const handleAddMissingToShopping = async (
    missing: InsufficientInventoryExtensions['missingIngredients']
  ) => {
    try {
      const clientChanges = missing.map((m) => ({
        id: generateUuid(),
        productName: m.productName,
        quantity: Math.max(1, m.requiredQuantity - (m.availableQuantity || 0)),
        unit: m.unit,
        isPurchased: false,
        clientUpdatedAt: new Date().toISOString(),
      }));
      await ediensApi.shoppingList.sync(getActiveHouseholdId(), { clientChanges });
      onShowToast(
        'Додано до списку покупок',
        `${missing.length} інгредієнт(ів) внесено до списку покупок.`,
        'success'
      );
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError
          ? err.problem?.detail || err.message
          : 'Помилка додавання до списку покупок';
      onShowToast('Помилка', msg, 'error');
    }
  };

  const handleAddShortfall = async (items: RecipeShortfallItem[]) => {
    await handleAddMissingToShopping(
      items.map((i) => ({
        productId: i.productId,
        productName: i.productName,
        requiredQuantity: i.requiredQuantity,
        availableQuantity: i.availableQuantity,
        unit: i.unit,
      }))
    );
  };

  const plannedRecipeIds = useMemo(
    () => new Set(plannedRecipes.map((p) => p.recipeId)),
    [plannedRecipes]
  );

  // Merge catalogRecipes with recommendation metadata (expiringIngredientsCount, canCookImmediately, matchScore, ingredients)
  const enrichedAndSortedRecipes = useMemo(() => {
    const recMap = new Map<string, RecipeWithMeta>();
    for (const r of recommendedRecipes) {
      recMap.set(r.id, r);
    }

    const mergedMap = new Map<string, RecipeWithMeta>();
    for (const cat of catalogRecipes) {
      const rec = recMap.get(cat.id);
      mergedMap.set(cat.id, {
        ...cat,
        expiringIngredientsCount: rec?.expiringIngredientsCount ?? cat.expiringIngredientsCount ?? 0,
        canCookImmediately: rec?.canCookImmediately ?? cat.canCookImmediately,
        matchScore: rec?.matchScore ?? cat.matchScore ?? 0,
        ingredients: rec?.ingredients?.length ? rec.ingredients : cat.ingredients,
      });
    }
    for (const rec of recommendedRecipes) {
      if (!mergedMap.has(rec.id)) {
        mergedMap.set(rec.id, rec);
      }
    }

    const all = Array.from(mergedMap.values()).filter(
      (r) =>
        !recipeSearch.trim() ||
        r.title.toLowerCase().includes(recipeSearch.trim().toLowerCase())
    );

    const urgent: RecipeWithMeta[] = [];
    const rest: RecipeWithMeta[] = [];

    for (const r of all) {
      const isUrgent = (r.expiringIngredientsCount ?? 0) > 0 && !plannedRecipeIds.has(r.id);
      if (isUrgent) {
        urgent.push(r);
      } else {
        rest.push(r);
      }
    }

    urgent.sort((a, b) => {
      const expDiff = (b.expiringIngredientsCount ?? 0) - (a.expiringIngredientsCount ?? 0);
      if (expDiff !== 0) return expDiff;
      return (b.matchScore ?? 0) - (a.matchScore ?? 0);
    });

    return [...urgent, ...rest];
  }, [catalogRecipes, recommendedRecipes, plannedRecipeIds, recipeSearch]);

  const filteredCatalog = catalogRecipes.filter(
    (r) =>
      !pickerSearch.trim() ||
      r.title.toLowerCase().includes(pickerSearch.trim().toLowerCase())
  );

  return (
    <div className="space-y-8 animate-fade-in">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white flex items-center gap-2.5">
            <Home className="h-6 w-6 text-emerald-400" />
            <span>Головна панель & Рецепти</span>
          </h1>
          <p className="text-xs text-zinc-400 mt-1">
            Плануйте меню домогосподарства, готуйте в 1 клік та рятуйте інгредієнти з терміном, що спливає.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="default"
            size="sm"
            icon={<Plus className="h-3.5 w-3.5 text-zinc-950" />}
            onClick={() => {
              setEditingRecipe(null);
              setIsFormModalOpen(true);
            }}
            className="text-xs"
          >
            + Новий рецепт
          </Button>

          {onNavigateToShoppingList && (
            <Button
              variant="ghost"
              size="sm"
              onClick={onNavigateToShoppingList}
              className="text-xs text-sky-400 hover:text-sky-300"
            >
              <span>Список покупок</span>
              <ArrowRight className="h-3.5 w-3.5 ml-1" />
            </Button>
          )}
        </div>
      </div>

      {/* Section 1: Planned Recipes */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-2">
            <CalendarClock className="h-5 w-5 text-sky-400" />
            <h2 className="text-lg font-semibold text-white">Заплановані рецепти</h2>
            <Badge variant="outline" className="text-[11px] font-mono">
              {plannedRecipes.length}
            </Badge>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              icon={<Plus className="h-3.5 w-3.5 text-emerald-400" />}
              onClick={() => setIsPickerOpen(true)}
              className="text-xs"
            >
              Додати в план
            </Button>

            {plannedRecipes.length > 0 && (
              <Button
                variant="outline"
                size="sm"
                icon={<Trash2 className="h-3.5 w-3.5 text-rose-400" />}
                onClick={() => setIsClearConfirmOpen(true)}
                className="text-xs border-rose-800/60 text-rose-300 hover:bg-rose-950/40"
              >
                Очистити
              </Button>
            )}
          </div>
        </div>

        {plannedRecipes.length === 0 ? (
          <Card className="border-dashed border-zinc-800 bg-zinc-950/40">
            <CardContent className="p-8 text-center space-y-3">
              <CalendarClock className="h-8 w-8 text-zinc-600 mx-auto" />
              <div className="text-sm font-medium text-zinc-300">
                План меню наразі порожній
              </div>
              <p className="text-xs text-zinc-500 max-w-md mx-auto">
                Додайте рецепти з каталогу нижче, щоб автоматично синхронізувати бракуючі продукти зі списком покупок.
              </p>
              <Button
                variant="outline"
                size="sm"
                icon={<Plus className="h-3.5 w-3.5" />}
                onClick={() => setIsPickerOpen(true)}
              >
                Обрати рецепт з каталогу
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {plannedRecipes.map((item) => {
              const title = item.recipeTitle || item.title || item.recipe?.title || 'Запланована страва';
              const prepTime = item.prepTimeMinutes ?? item.recipe?.prepTimeMinutes;
              const ingredients = item.ingredients || [];
              const missingCount =
                item.missingIngredientsCount ??
                ingredients.filter((i) => !i.isAvailable || i.shortfall > 0).length;
              const isAllAvailable =
                item.canCookImmediately !== undefined ? item.canCookImmediately : missingCount === 0;
              const isBusy = updatingPlannedId === item.id || consumingPlannedId === item.id;

              return (
                <div
                  key={item.id}
                  onClick={() => onOpenRecipe?.(item.recipeId, item.recipe ?? null, true)}
                  className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-4 space-y-3 hover:border-zinc-700 transition-all cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="font-semibold text-zinc-100 text-sm hover:text-emerald-300 transition-colors">
                          {title}
                        </h3>
                        <Badge
                          variant={isAllAvailable ? 'fefo-fresh' : 'fefo-warning'}
                          dot
                          className="text-[10px] font-mono"
                        >
                          {isAllAvailable ? 'Все в наявності' : `Бракує: ${missingCount}`}
                        </Badge>
                      </div>
                      {prepTime !== undefined && prepTime > 0 && (
                        <div className="flex items-center gap-1 text-[11px] font-mono text-zinc-400">
                          <Clock className="h-3 w-3 text-sky-400" />
                          <span>{prepTime} хв</span>
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                      <Button
                        variant="default"
                        size="sm"
                        loading={consumingPlannedId === item.id}
                        disabled={isBusy}
                        icon={<UtensilsCrossed className="h-3.5 w-3.5 text-zinc-950" />}
                        onClick={() => handleConsumeClick(item)}
                        className="text-xs h-7 px-2.5"
                      >
                        Спожити
                      </Button>

                      <button
                        type="button"
                        onClick={() => handleRemovePlanned(item)}
                        disabled={isBusy}
                        title="Видалити з плану"
                        aria-label="Видалити"
                        className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-950/30 transition-colors disabled:opacity-40"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {/* Servings Stepper */}
                  <div
                    className="flex items-center justify-between p-2.5 rounded-lg bg-zinc-900/50 border border-zinc-800/60"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <span className="text-xs text-zinc-400">Заплановано порцій:</span>
                    <div className="flex items-center gap-1 bg-zinc-950 rounded-lg border border-zinc-800 p-0.5">
                      <button
                        type="button"
                        onClick={() => handleUpdateServings(item, -1)}
                        disabled={isBusy || item.servings <= 1}
                        aria-label="Зменшити порції"
                        className="h-6 w-6 rounded flex items-center justify-center text-zinc-300 hover:text-white hover:bg-zinc-800 disabled:opacity-30"
                      >
                        <Minus className="h-3 w-3" />
                      </button>
                      <span className="font-mono font-bold text-xs text-white min-w-[3.5rem] text-center">
                        {item.servings} порц.
                      </span>
                      <button
                        type="button"
                        onClick={() => handleUpdateServings(item, 1)}
                        disabled={isBusy || item.servings >= 20}
                        aria-label="Збільшити порції"
                        className="h-6 w-6 rounded flex items-center justify-center text-zinc-300 hover:text-white hover:bg-zinc-800 disabled:opacity-30"
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                    </div>
                  </div>

                  {/* Ingredient Availability Summary */}
                  {ingredients.length > 0 && (
                    <div className="space-y-1 pt-1">
                      <div className="text-[11px] font-medium text-zinc-400 uppercase tracking-wider">
                        Інгредієнти:
                      </div>
                      <div className="space-y-1 max-h-32 overflow-y-auto pr-1">
                        {ingredients.map((ing, idx) => (
                          <div
                            key={idx}
                            className="flex items-center justify-between text-xs py-0.5"
                          >
                            <div className="flex items-center gap-1.5 text-zinc-300">
                              {ing.isAvailable ? (
                                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                              ) : (
                                <AlertCircle className="h-3.5 w-3.5 text-rose-400 shrink-0" />
                              )}
                              <span>{ing.productName}</span>
                            </div>
                            <span className="font-mono text-zinc-400">
                              {ing.requiredQuantity} {ing.unit}
                              {ing.shortfall > 0 && (
                                <span className="ml-1.5 text-rose-400">
                                  (-{ing.shortfall} {ing.unit})
                                </span>
                              )}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Section 2: All Recipes (Urgent Expiring First, Planned Not Highlighted) */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-amber-400" />
            <h2 className="text-lg font-semibold text-white">Всі рецепти</h2>
            <Badge variant="outline" className="text-[11px] font-mono">
              {enrichedAndSortedRecipes.length}
            </Badge>
          </div>

          <div className="w-full sm:w-64">
            <Input
              placeholder="Пошук серед рецептів..."
              prefixIcon={<Search className="h-4 w-4" />}
              value={recipeSearch}
              onChange={(e) => setRecipeSearch(e.target.value)}
            />
          </div>
        </div>

        {isLoading && enrichedAndSortedRecipes.length === 0 ? (
          <Card className="border-zinc-800 bg-zinc-950/40">
            <CardContent className="p-8 text-center text-xs text-zinc-400">
              Завантаження рецептів...
            </CardContent>
          </Card>
        ) : enrichedAndSortedRecipes.length === 0 ? (
          <Card className="border-dashed border-zinc-800 bg-zinc-950/40">
            <CardContent className="p-6 text-center space-y-2">
              <Sparkles className="h-7 w-7 text-zinc-600 mx-auto" />
              <div className="text-sm font-medium text-zinc-300">
                Рецептів не знайдено
              </div>
              <p className="text-xs text-zinc-500">
                Створіть свій перший рецепт кнопкою «+ Новий рецепт» або змініть пошуковий запит.
              </p>
            </CardContent>
          </Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {enrichedAndSortedRecipes.map((recipe) => {
              const isPlanned = plannedRecipeIds.has(recipe.id);
              const isUrgent = (recipe.expiringIngredientsCount ?? 0) > 0 && !isPlanned;
              return (
                <RecipeCard
                  key={recipe.id}
                  recipe={recipe}
                  isUrgent={isUrgent}
                  isPlanned={isPlanned}
                  onClick={(r) => onOpenRecipe?.(r.id, r as RecipeWithMeta, isPlanned)}
                  onCook={handleCookCatalogRecipe}
                  onAddToPlan={(r, servings) => handleAddToPlan(r.id, servings, r.title)}
                  onEdit={(r) => {
                    setEditingRecipe(r as RecipeWithMeta);
                    setIsFormModalOpen(true);
                  }}
                  onDelete={handleDeleteRecipe}
                  onAddShortfall={handleAddShortfall}
                />
              );
            })}
          </div>
        )}
      </section>

      {/* Catalog Recipe Picker Modal */}
      <Modal
        isOpen={isPickerOpen}
        onClose={() => setIsPickerOpen(false)}
        maxWidth="lg"
        title="Додати рецепт до плану"
        description="Оберіть страву з каталогу та кількість порцій."
      >
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-2.5">
            <div className="flex-1">
              <Input
                placeholder="Пошук рецепту..."
                prefixIcon={<Search className="h-4 w-4" />}
                value={pickerSearch}
                onChange={(e) => setPickerSearch(e.target.value)}
              />
            </div>
            <div className="flex items-center gap-2 bg-zinc-900 px-3 py-1.5 rounded-lg border border-zinc-800">
              <span className="text-xs text-zinc-400">Порцій:</span>
              <input
                type="number"
                min="1"
                max="20"
                value={pickerServings}
                onChange={(e) => setPickerServings(Math.max(1, parseInt(e.target.value, 10) || 1))}
                className="w-12 bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-xs font-mono text-white text-center"
              />
            </div>
          </div>

          <div className="max-h-80 overflow-y-auto space-y-2 pr-1">
            {filteredCatalog.length === 0 ? (
              <div className="text-center py-6 text-xs text-zinc-500">
                Рецептів не знайдено. Створіть власний рецепт кнопкою «+ Новий рецепт».
              </div>
            ) : (
              filteredCatalog.map((r) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between gap-3 p-3 rounded-xl border border-zinc-800 bg-zinc-900/40 hover:border-zinc-700"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-sm text-zinc-100 truncate">{r.title}</div>
                    <div className="text-[11px] text-zinc-400 font-mono">
                      {r.prepTimeMinutes > 0 ? `${r.prepTimeMinutes} хв • ` : ''}
                      {Math.round(r.totalCalories)} ккал
                    </div>
                  </div>
                  <Button
                    variant="default"
                    size="sm"
                    loading={addingRecipeId === r.id}
                    icon={<Plus className="h-3.5 w-3.5 text-zinc-950" />}
                    onClick={() => handleAddToPlan(r.id, pickerServings, r.title)}
                    className="text-xs shrink-0"
                  >
                    Обрати
                  </Button>
                </div>
              ))
            )}
          </div>
        </div>
      </Modal>

      {/* Clear Planned Confirmation Modal */}
      <Modal
        isOpen={isClearConfirmOpen}
        onClose={() => !isClearingPlanned && setIsClearConfirmOpen(false)}
        maxWidth="sm"
        title="Очистити план рецептів?"
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button
              variant="ghost"
              size="sm"
              disabled={isClearingPlanned}
              onClick={() => setIsClearConfirmOpen(false)}
            >
              Скасувати
            </Button>
            <Button
              variant="default"
              size="sm"
              loading={isClearingPlanned}
              onClick={handleConfirmClearPlanned}
              className="bg-rose-500 hover:bg-rose-400 text-white"
            >
              Очистити
            </Button>
          </div>
        }
      >
        <p className="text-xs text-zinc-300 leading-relaxed">
          Чи дійсно очистити список запланованих рецептів? Це не спише продукти з інвентаря, а лише очистить план.
        </p>
      </Modal>

      {/* Consume Planned Servings Modal */}
      <Modal
        isOpen={Boolean(consumeModalItem)}
        onClose={() => !consumingPlannedId && setConsumeModalItem(null)}
        maxWidth="sm"
        title="Скільки порцій спожити?"
        description={
          consumeModalItem
            ? consumeModalItem.recipeTitle ||
              consumeModalItem.title ||
              consumeModalItem.recipe?.title ||
              'Запланована страва'
            : undefined
        }
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button
              variant="ghost"
              size="sm"
              disabled={Boolean(consumingPlannedId)}
              onClick={() => setConsumeModalItem(null)}
            >
              Скасувати
            </Button>
            <Button
              variant="default"
              size="sm"
              loading={Boolean(consumingPlannedId)}
              icon={<UtensilsCrossed className="h-3.5 w-3.5 text-zinc-950" />}
              onClick={() =>
                consumeModalItem && executeConsumePlanned(consumeModalItem, consumeServings)
              }
            >
              Спожити ({consumeServings} порц.)
            </Button>
          </div>
        }
      >
        {consumeModalItem && (
          <div className="space-y-4">
            <div className="flex items-center justify-between p-3 rounded-xl bg-zinc-900/60 border border-zinc-800">
              <div className="flex items-center gap-2 text-xs text-zinc-300">
                <Users className="h-4 w-4 text-sky-400" />
                <span>Заплановано: {consumeModalItem.servings} порц.</span>
              </div>
              <div className="flex items-center gap-1.5 bg-zinc-950 rounded-lg border border-zinc-800 p-0.5">
                <button
                  type="button"
                  onClick={() => setConsumeServings((s) => Math.max(1, s - 1))}
                  disabled={consumeServings <= 1}
                  aria-label="Зменшити порції"
                  className="h-7 w-7 rounded flex items-center justify-center text-zinc-300 hover:text-white hover:bg-zinc-800 disabled:opacity-30"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <span className="font-mono font-bold text-sm text-white min-w-[2.5rem] text-center">
                  {consumeServings}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setConsumeServings((s) => Math.min(consumeModalItem.servings, s + 1))
                  }
                  disabled={consumeServings >= consumeModalItem.servings}
                  aria-label="Збільшити порції"
                  className="h-7 w-7 rounded flex items-center justify-center text-zinc-300 hover:text-white hover:bg-zinc-800 disabled:opacity-30"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <p className="text-[11px] text-zinc-400">
              За замовчуванням обрано кількість учасників домогосподарства ({Math.max(1, householdMembersCount ?? 1)}).
              Інгредієнти будуть списані за FEFO, а макроси залоговані у щоденник.
            </p>
          </div>
        )}
      </Modal>

      {/* 422 Missing Ingredients Modal */}
      {missingModalData && (
        <MissingIngredientsModal
          isOpen={Boolean(missingModalData)}
          onClose={() => setMissingModalData(null)}
          recipeTitle={missingModalData.recipeTitle}
          missingIngredients={missingModalData.missingIngredients}
          onAddToShoppingList={handleAddMissingToShopping}
          onNavigateToShoppingList={onNavigateToShoppingList}
        />
      )}

      {/* Create / Edit Recipe Modal */}
      <RecipeFormModal
        isOpen={isFormModalOpen}
        onClose={() => {
          setIsFormModalOpen(false);
          setEditingRecipe(null);
        }}
        initialRecipe={editingRecipe}
        onSaved={() => {
          loadDashboard();
          window.dispatchEvent(new CustomEvent('ediens:refresh-data'));
        }}
        onShowToast={onShowToast}
      />
    </div>
  );
}
