import { useState, useEffect, useCallback } from 'react';
import {
  getPlannedRecipes,
  addPlannedRecipe,
  updatePlannedRecipe,
  removePlannedRecipe,
  getRecipes,
  getExpiringRecommendations,
  syncFromPlanned,
  PlannedRecipeItem,
  RecipeWithMeta,
} from '../api/recipesAndPlanning';
import { ediensApi, getActiveHouseholdId, EdiensApiError, generateUuid } from '../api/client';
import { InsufficientInventoryExtensions } from '../types/api';
import { MissingIngredientsModal } from '../features/recipes/MissingIngredientsModal';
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
  ShoppingCart,
  RefreshCw,
  UtensilsCrossed,
  Clock,
  AlertTriangle,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  Search,
} from 'lucide-react';

export interface HomePageProps {
  onShowToast: (title: string, desc: string, variant?: 'info' | 'success' | 'warning' | 'error') => void;
  onNavigateToShoppingList?: () => void;
}

export function HomePage({ onShowToast, onNavigateToShoppingList }: HomePageProps) {
  const [plannedRecipes, setPlannedRecipes] = useState<PlannedRecipeItem[]>([]);
  const [catalogRecipes, setCatalogRecipes] = useState<RecipeWithMeta[]>([]);
  const [expiringRecipes, setExpiringRecipes] = useState<RecipeWithMeta[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isSyncingShopping, setIsSyncingShopping] = useState(false);

  // Add to Plan Picker Modal
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');
  const [pickerServings, setPickerServings] = useState(1);
  const [addingRecipeId, setAddingRecipeId] = useState<string | null>(null);

  // Busy states for planned items & cook
  const [updatingPlannedId, setUpdatingPlannedId] = useState<string | null>(null);
  const [cookingRecipeId, setCookingRecipeId] = useState<string | null>(null);

  // 422 Missing Ingredients Modal
  const [missingModalData, setMissingModalData] = useState<{
    recipeTitle: string;
    missingIngredients: InsufficientInventoryExtensions['missingIngredients'];
  } | null>(null);

  const loadDashboard = useCallback(async () => {
    setIsLoading(true);
    const hid = getActiveHouseholdId();
    try {
      const [plannedRes, catalogRes, expiringRes] = await Promise.allSettled([
        getPlannedRecipes(hid),
        getRecipes(hid),
        getExpiringRecommendations(hid),
      ]);

      if (plannedRes.status === 'fulfilled') {
        setPlannedRecipes(plannedRes.value);
      }
      if (catalogRes.status === 'fulfilled') {
        setCatalogRecipes(catalogRes.value);
      }
      if (expiringRes.status === 'fulfilled') {
        const list = expiringRes.value;
        const expiringOnly = list.filter((r) => (r.expiringIngredientsCount ?? 0) > 0);
        setExpiringRecipes(expiringOnly.length > 0 ? expiringOnly : list);
      }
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
    return () => {
      window.removeEventListener('ediens:refresh-data', handleRefresh);
      window.removeEventListener('ediens:inventory-updated', handleRefresh);
    };
  }, [loadDashboard]);

  const handleUpdateServings = async (item: PlannedRecipeItem, delta: number) => {
    const nextServings = Math.max(1, Math.min(20, item.servings + delta));
    if (nextServings === item.servings) return;

    setUpdatingPlannedId(item.id);
    try {
      await updatePlannedRecipe(item.id, { servings: nextServings }, getActiveHouseholdId());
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

  const handleAddToPlan = async (recipeId: string, servings = 1, title?: string) => {
    setAddingRecipeId(recipeId);
    try {
      await addPlannedRecipe(recipeId, servings, getActiveHouseholdId());
      onShowToast(
        'Додано в план',
        `Страву ${title ? `«${title}» ` : ''}(${servings} порц.) додано до запланованих.`,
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

  const handleSyncToShopping = async () => {
    setIsSyncingShopping(true);
    try {
      const res = await syncFromPlanned(getActiveHouseholdId());
      onShowToast(
        'Синхронізовано з покупками',
        res.message || 'Бракуючі інгредієнти із запланованих страв додано до списку покупок.',
        'success'
      );
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError
          ? err.problem?.detail || err.message
          : 'Не вдалося синхронізувати список покупок';
      onShowToast('Помилка синхронізації', msg, 'error');
    } finally {
      setIsSyncingShopping(false);
    }
  };

  const handleCookExpiring = async (recipe: RecipeWithMeta) => {
    setCookingRecipeId(recipe.id);
    try {
      const result = await ediensApi.recipes.cookRecipe(recipe.id, {
        householdId: getActiveHouseholdId(),
        servings: 1,
        mealType: 'Dinner',
      });
      const calories = result.loggedMacros?.calories ?? Math.round(recipe.totalCalories);
      onShowToast(
        'Приготовано (1-Click Cook)!',
        `Страву «${recipe.title}» приготовано, запаси списано за FEFO (+${calories} ккал).`,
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
    } finally {
      setCookingRecipeId(null);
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

  const filteredCatalog = catalogRecipes.filter(
    (r) =>
      !pickerSearch.trim() ||
      r.title.toLowerCase().includes(pickerSearch.trim().toLowerCase()) ||
      r.description?.toLowerCase().includes(pickerSearch.trim().toLowerCase())
  );

  return (
    <div className="space-y-8 animate-fade-in">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white flex items-center gap-2.5">
            <Home className="h-6 w-6 text-emerald-400" />
            <span>Головна панель</span>
          </h1>
          <p className="text-xs text-zinc-400 mt-1">
            Плануйте меню домогосподарства, контролюйте бракуючі продукти та рятуйте інгредієнти з терміном, що спливає.
          </p>
        </div>

        <Button
          variant="outline"
          size="sm"
          loading={isLoading}
          icon={<RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />}
          onClick={loadDashboard}
          className="text-xs self-start sm:self-auto"
        >
          Оновити дані
        </Button>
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
              variant="default"
              size="sm"
              icon={<Plus className="h-3.5 w-3.5 text-zinc-950" />}
              onClick={() => setIsPickerOpen(true)}
              className="text-xs"
            >
              Додати в план
            </Button>

            {plannedRecipes.length > 0 && (
              <Button
                variant="outline"
                size="sm"
                loading={isSyncingShopping}
                icon={<ShoppingCart className="h-3.5 w-3.5 text-amber-400" />}
                onClick={handleSyncToShopping}
                className="text-xs border-amber-800/60 text-amber-300 hover:bg-amber-950/40"
              >
                Синхронізувати в покупки
              </Button>
            )}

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

        {plannedRecipes.length === 0 ? (
          <Card className="border-dashed border-zinc-800 bg-zinc-950/40">
            <CardContent className="p-8 text-center space-y-3">
              <CalendarClock className="h-8 w-8 text-zinc-600 mx-auto" />
              <div className="text-sm font-medium text-zinc-300">
                План меню наразі порожній
              </div>
              <p className="text-xs text-zinc-500 max-w-md mx-auto">
                Додайте рецепти з каталогу або з рекомендацій нижче, щоб автоматично порахувати потрібні продукти для покупок.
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
              const isBusy = updatingPlannedId === item.id;

              return (
                <div
                  key={item.id}
                  className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-4 space-y-3 hover:border-zinc-700 transition-all"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="font-semibold text-zinc-100 text-sm">{title}</h3>
                        <Badge
                          variant={isAllAvailable ? 'fefo-fresh' : 'fefo-warning'}
                          dot
                          className="text-[10px] font-mono"
                        >
                          {isAllAvailable ? 'Все в наявності' : `Бракує: ${missingCount}`}
                        </Badge>
                      </div>
                      {prepTime !== undefined && (
                        <div className="flex items-center gap-1 text-[11px] font-mono text-zinc-400">
                          <Clock className="h-3 w-3 text-sky-400" />
                          <span>{prepTime} хв</span>
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => handleRemovePlanned(item)}
                      disabled={isBusy}
                      title="Прибрати з плану"
                      aria-label="Прибрати з плану"
                      className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-950/30 transition-colors disabled:opacity-40"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>

                  {/* Servings Stepper */}
                  <div className="flex items-center justify-between p-2.5 rounded-lg bg-zinc-900/50 border border-zinc-800/60">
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

      {/* Section 2: Expiring Products Recommendations */}
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-amber-400" />
            <h2 className="text-lg font-semibold text-white">
              Рецепти для продуктів, термін яких спливає
            </h2>
          </div>
          <Badge variant="outline" className="text-[11px] font-mono text-amber-300 border-amber-800/60">
            FEFO пріоритет
          </Badge>
        </div>

        {expiringRecipes.length === 0 ? (
          <Card className="border-dashed border-zinc-800 bg-zinc-950/40">
            <CardContent className="p-6 text-center space-y-2">
              <Sparkles className="h-7 w-7 text-zinc-600 mx-auto" />
              <div className="text-sm font-medium text-zinc-300">
                Наразі немає термінових рекомендацій для продуктів, що спливають
              </div>
              <p className="text-xs text-zinc-500">
                Коли у холодильнику з&apos;являться продукти з терміном придатності &lt; 72 годин, тут з&apos;являться рецепти для їх використання.
              </p>
            </CardContent>
          </Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {expiringRecipes.map((recipe) => (
              <div
                key={recipe.id}
                className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-4 flex flex-col justify-between gap-3 hover:border-zinc-700 transition-all"
              >
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    {(recipe.expiringIngredientsCount ?? 0) > 0 ? (
                      <span className="text-[11px] font-mono font-semibold text-amber-300 bg-amber-950/50 border border-amber-800/60 px-2 py-0.5 rounded flex items-center gap-1">
                        <Sparkles className="h-3 w-3 text-amber-400" />
                        Спливає інгредієнтів: {recipe.expiringIngredientsCount}
                      </span>
                    ) : (
                      <Badge variant="fefo-fresh" className="text-[11px] font-mono">
                        Рекомендовано
                      </Badge>
                    )}

                    <div className="flex items-center gap-1 text-xs font-mono text-zinc-400">
                      <Clock className="h-3 w-3 text-sky-400" />
                      <span>{recipe.prepTimeMinutes} хв</span>
                    </div>
                  </div>

                  <div>
                    <h3 className="font-semibold text-zinc-100 text-sm">{recipe.title}</h3>
                    {recipe.description && (
                      <p className="text-xs text-zinc-400 mt-1 line-clamp-2">
                        {recipe.description}
                      </p>
                    )}
                  </div>

                  <div className="grid grid-cols-4 gap-1.5 p-2 rounded-lg bg-zinc-900/60 border border-zinc-800/60 text-center font-mono text-[11px]">
                    <div>
                      <span className="text-zinc-500">Ккал </span>
                      <span className="font-bold text-amber-400">
                        {Math.round(recipe.totalCalories)}
                      </span>
                    </div>
                    <div>
                      <span className="text-zinc-500">Б </span>
                      <span className="font-bold text-sky-300">{recipe.totalProtein}г</span>
                    </div>
                    <div>
                      <span className="text-zinc-500">Ж </span>
                      <span className="font-bold text-rose-300">{recipe.totalFat}г</span>
                    </div>
                    <div>
                      <span className="text-zinc-500">В </span>
                      <span className="font-bold text-emerald-300">{recipe.totalCarbs}г</span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-900">
                  <Button
                    variant="outline"
                    size="sm"
                    loading={addingRecipeId === recipe.id}
                    icon={<Plus className="h-3.5 w-3.5 text-emerald-400" />}
                    onClick={() => handleAddToPlan(recipe.id, 1, recipe.title)}
                    className="text-xs border-emerald-800/60 text-emerald-300 hover:bg-emerald-950/40"
                  >
                    + Додати в план
                  </Button>
                  <Button
                    variant="default"
                    size="sm"
                    loading={cookingRecipeId === recipe.id}
                    icon={<UtensilsCrossed className="h-3.5 w-3.5 text-zinc-950" />}
                    onClick={() => handleCookExpiring(recipe)}
                    className="text-xs"
                  >
                    Приготувати
                  </Button>
                </div>
              </div>
            ))}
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
                Рецептів не знайдено. Створіть власний рецепт у вкладці «Рецепти».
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
                      {r.prepTimeMinutes} хв • {Math.round(r.totalCalories)} ккал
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
    </div>
  );
}
