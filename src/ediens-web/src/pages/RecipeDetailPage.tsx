import { useState, useEffect, useCallback } from 'react';
import { InsufficientInventoryExtensions } from '../types/api';
import {
  ediensApi,
  getActiveHouseholdId,
  EdiensApiError,
  generateUuid,
} from '../api/client';
import {
  getRecipeById,
  getPlannedRecipes,
  addPlannedRecipe,
  updatePlannedRecipe,
  deleteRecipe,
  RecipeWithMeta,
} from '../api/recipesAndPlanning';
import { MissingIngredientsModal } from '../features/recipes/MissingIngredientsModal';
import { RecipeFormModal } from '../features/recipes/RecipeFormModal';
import { Button } from '../components/ui/Button';
import {
  ArrowLeft,
  Clock,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  Users,
  Minus,
  Plus,
  CalendarPlus,
  UtensilsCrossed,
  Flame,
  Pencil,
  Trash2,
  ChefHat,
  CalendarCheck,
} from 'lucide-react';

export interface RecipeDetailPageProps {
  recipeId: string;
  initialRecipe?: RecipeWithMeta | null;
  isPlanned?: boolean;
  onBack: () => void;
  onShowToast: (title: string, desc: string, variant?: 'info' | 'success' | 'warning' | 'error') => void;
  onRecipeChanged?: () => void;
}

export function RecipeDetailPage({
  recipeId,
  initialRecipe = null,
  isPlanned = false,
  onBack,
  onShowToast,
  onRecipeChanged,
}: RecipeDetailPageProps) {
  const [recipe, setRecipe] = useState<RecipeWithMeta | null>(initialRecipe);
  const [isLoading, setIsLoading] = useState<boolean>(!initialRecipe);
  const [error, setError] = useState<string | null>(null);

  const [servings, setServings] = useState<number>(1);
  const [plannedServings, setPlannedServings] = useState<number>(isPlanned ? 1 : 0);
  const [plannedItemId, setPlannedItemId] = useState<string | null>(null);
  const [isUpdatingPlanned, setIsUpdatingPlanned] = useState<boolean>(false);
  const [isAddingToPlan, setIsAddingToPlan] = useState<boolean>(false);
  const [isCooking, setIsCooking] = useState<boolean>(false);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState<boolean>(false);

  const [missingModalData, setMissingModalData] = useState<{
    recipeTitle: string;
    missingIngredients: InsufficientInventoryExtensions['missingIngredients'];
  } | null>(null);

  const loadRecipe = useCallback(async () => {
    setIsLoading((prev) => prev || !recipe);
    setError(null);
    const hid = getActiveHouseholdId();
    try {
      const [data, plannedList] = await Promise.all([
        getRecipeById(recipeId, hid),
        getPlannedRecipes(hid).catch(() => []),
      ]);
      setRecipe(data);
      const match = plannedList.find((p) => p.recipeId === recipeId);
      setPlannedItemId(match ? match.id : null);
      setPlannedServings(match ? match.servings : 0);
      if (match && match.servings > 0) {
        setServings(match.servings);
      }
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError
          ? err.problem?.detail || err.message
          : err instanceof Error
          ? err.message
          : 'Не вдалося завантажити деталі рецепта';
      setError(msg);
      if (!recipe) {
        onShowToast('Помилка', msg, 'error');
      }
    } finally {
      setIsLoading(false);
    }
  }, [recipeId]);

  useEffect(() => {
    setRecipe(initialRecipe);
    loadRecipe();
  }, [recipeId, initialRecipe, loadRecipe]);

  const handleChangeServings = async (delta: number) => {
    const nextServings = Math.max(1, Math.min(10, servings + delta));
    if (nextServings === servings) return;
    setServings(nextServings);

    if (plannedItemId) {
      setIsUpdatingPlanned(true);
      try {
        await updatePlannedRecipe(plannedItemId, { servings: nextServings }, getActiveHouseholdId());
        setPlannedServings(nextServings);
        window.dispatchEvent(new CustomEvent('ediens:planned-updated'));
        window.dispatchEvent(new CustomEvent('ediens:refresh-data'));
        onRecipeChanged?.();
      } catch (err: unknown) {
        const msg =
          err instanceof EdiensApiError
            ? err.problem?.detail || err.message
            : 'Не вдалося оновити кількість порцій у плані';
        onShowToast('Помилка', msg, 'error');
      } finally {
        setIsUpdatingPlanned(false);
      }
    }
  };

  const handleAddToPlan = async () => {
    if (!recipe) return;
    setIsAddingToPlan(true);
    try {
      const created = await addPlannedRecipe(recipe.id, servings, getActiveHouseholdId());
      setPlannedItemId(created.id);
      setPlannedServings(created.servings ?? servings);
      onShowToast(
        'Додано в план',
        `Страву «${recipe.title}» (${servings} порц.) додано до плану. Бракуючі інгредієнти автоматично синхронізовано зі списком покупок.`,
        'success'
      );
      window.dispatchEvent(new CustomEvent('ediens:refresh-data'));
      window.dispatchEvent(new CustomEvent('ediens:planned-updated'));
      onRecipeChanged?.();
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError
          ? err.problem?.detail || err.message
          : 'Не вдалося додати рецепт у план';
      onShowToast('Помилка', msg, 'error');
    } finally {
      setIsAddingToPlan(false);
    }
  };

  const handleCook = async () => {
    if (!recipe) return;
    setIsCooking(true);
    try {
      const hid = getActiveHouseholdId();
      const result = await ediensApi.recipes.cookRecipe(recipe.id, {
        householdId: hid,
        servings,
        mealType: 'Dinner',
      });

      const actualServings = result.servingsCooked || servings;
      const calories = result.loggedMacros?.calories ?? Math.round(baseCalories * servings);
      const protein = result.loggedMacros?.protein ?? Number((baseProtein * servings).toFixed(1));

      onShowToast(
        '1-Click Cook виконано!',
        `Страву «${recipe.title}» (${actualServings} порц.) успішно приготовано! Списано запаси за FEFO, а КБЖВ (+${calories} ккал, +${protein}г білка) додано до щоденника.`,
        'success'
      );

      window.dispatchEvent(new CustomEvent('ediens:refresh-data'));
      window.dispatchEvent(new CustomEvent('ediens:inventory-updated'));
      window.dispatchEvent(new CustomEvent('ediens:macros-updated'));
      onRecipeChanged?.();
      await loadRecipe();
    } catch (err: unknown) {
      if (err instanceof EdiensApiError && err.status === 422) {
        const ext = err.problem?.extensions as Record<string, unknown> | undefined;
        const missing = (ext?.missingIngredients || []) as InsufficientInventoryExtensions['missingIngredients'];
        setMissingModalData({
          recipeTitle: recipe.title,
          missingIngredients: missing,
        });
      } else {
        const msg =
          err instanceof EdiensApiError
            ? err.problem?.detail || err.message
            : 'Помилка виконання 1-Click Cook';
        onShowToast('Помилка', msg, 'error');
      }
    } finally {
      setIsCooking(false);
    }
  };

  const handleAddMissingToShoppingList = async (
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

      await ediensApi.shoppingList.sync(getActiveHouseholdId(), {
        clientChanges,
      });

      onShowToast(
        'Додано до списку покупок',
        `${missing.length} інгредієнт(ів) успішно внесено до списку покупок домогосподарства.`,
        'success'
      );
      window.dispatchEvent(new CustomEvent('ediens:refresh-data'));
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError
          ? err.problem?.detail || err.message
          : 'Помилка додавання до списку покупок';
      onShowToast('Помилка', msg, 'error');
    }
  };

  const handleDelete = async () => {
    if (!recipe) return;
    setIsDeleting(true);
    try {
      await deleteRecipe(recipe.id, getActiveHouseholdId());
      onShowToast('Рецепт видалено', `Страву «${recipe.title}» видалено.`, 'info');
      window.dispatchEvent(new CustomEvent('ediens:refresh-data'));
      onRecipeChanged?.();
      onBack();
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError
          ? err.problem?.detail || err.message
          : 'Не вдалося видалити рецепт';
      onShowToast('Помилка видалення', msg, 'error');
    } finally {
      setIsDeleting(false);
    }
  };

  if (isLoading && !recipe) {
    return (
      <div className="space-y-6 animate-fade-in">
        <Button variant="ghost" size="sm" icon={<ArrowLeft className="h-4 w-4" />} onClick={onBack}>
          Назад до рецептів
        </Button>
        <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-8 text-center text-sm text-zinc-400">
          Завантаження деталей рецепта...
        </div>
      </div>
    );
  }

  if (!recipe) {
    return (
      <div className="space-y-6 animate-fade-in">
        <Button variant="ghost" size="sm" icon={<ArrowLeft className="h-4 w-4" />} onClick={onBack}>
          Назад до рецептів
        </Button>
        <div className="rounded-xl border border-rose-900/50 bg-rose-950/20 p-6 text-sm text-rose-300">
          {error || 'Рецепт не знайдено.'}
        </div>
      </div>
    );
  }

  const isRecipePlanned = plannedServings > 0;
  const isUrgent = (recipe.expiringIngredientsCount ?? 0) > 0 && !isRecipePlanned;

  const rAny = recipe as unknown as Record<string, unknown>;
  const baseCalories = Number(recipe.totalCalories ?? rAny.calories ?? 0) || 0;
  const baseProtein = Number(recipe.totalProtein ?? rAny.protein ?? 0) || 0;
  const baseFat = Number(recipe.totalFat ?? rAny.fat ?? 0) || 0;
  const baseCarbs = Number(recipe.totalCarbs ?? rAny.carbs ?? 0) || 0;

  const scaledCalories = Math.round(baseCalories * servings);
  const scaledProtein = Number((baseProtein * servings).toFixed(1));
  const scaledFat = Number((baseFat * servings).toFixed(1));
  const scaledCarbs = Number((baseCarbs * servings).toFixed(1));

  const computedIngredients = (recipe.ingredients || []).map((ing) => {
    const available =
      (ing as { availableQuantity?: number }).availableQuantity !== undefined
        ? Number((ing as { availableQuantity?: number }).availableQuantity)
        : ing.isAvailable
        ? Number(ing.quantity)
        : 0;

    const required = Number((ing.quantity * servings).toFixed(1));
    const shortfall = Math.max(0, Number((required - available).toFixed(1)));
    const isAvailable = available >= required;

    return {
      productId: ing.productId,
      productName: ing.productName,
      requiredQuantity: required,
      availableQuantity: available,
      shortfall,
      unit: ing.unit,
      isAvailable,
    };
  });

  const missingCount = computedIngredients.filter((i) => i.shortfall > 0).length;
  const isAllAvailable = missingCount === 0;

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Top Navigation & Edit/Delete */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="ghost" size="sm" icon={<ArrowLeft className="h-4 w-4" />} onClick={onBack}>
          Назад до рецептів
        </Button>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            icon={<Pencil className="h-3.5 w-3.5" />}
            onClick={() => setIsEditModalOpen(true)}
          >
            Редагувати
          </Button>
          <Button
            variant="outline"
            size="sm"
            loading={isDeleting}
            icon={<Trash2 className="h-3.5 w-3.5 text-rose-400" />}
            onClick={handleDelete}
            className="border-rose-900/50 text-rose-300 hover:bg-rose-950/40"
          >
            Видалити
          </Button>
        </div>
      </div>

      {/* Main Header Card */}
      <div
        className={`rounded-xl border p-6 space-y-5 ${
          isUrgent
            ? 'border-amber-500/60 bg-amber-950/15 ring-1 ring-amber-500/20'
            : 'border-zinc-800 bg-zinc-950/70'
        }`}
      >
        {isUrgent && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-mono font-semibold text-amber-300 bg-amber-950/60 border border-amber-700/60 px-2.5 py-0.5 rounded-full flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-amber-400" />
              Терміново: продукти псуються ({recipe.expiringIngredientsCount})
            </span>
          </div>
        )}

        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white flex items-center gap-3">
          <ChefHat className="h-7 w-7 text-amber-400 shrink-0" />
          <span>{recipe.title}</span>
        </h1>

        {/* Servings (1..10) & Planned Tag */}
        <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-zinc-900/60 border border-zinc-800/80">
          <div className="flex items-center justify-between sm:justify-start gap-3">
            <div className="flex items-center gap-2 text-sm text-zinc-300">
              <Users className="h-4 w-4 text-sky-400" />
              <span>Порції (1–10):</span>
            </div>
            <div className="flex items-center gap-1.5 bg-zinc-950 rounded-lg border border-zinc-800 p-1">
              <button
                type="button"
                onClick={() => handleChangeServings(-1)}
                disabled={isUpdatingPlanned || servings <= 1}
                aria-label="Зменшити порції"
                className="h-7 w-7 rounded flex items-center justify-center text-zinc-300 hover:text-white hover:bg-zinc-800 disabled:opacity-30 transition-colors"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <span className="font-mono font-bold text-sm text-white min-w-[4.5rem] text-center">
                {servings} {servings === 1 ? 'порція' : servings < 5 ? 'порції' : 'порцій'}
              </span>
              <button
                type="button"
                onClick={() => handleChangeServings(1)}
                disabled={isUpdatingPlanned || servings >= 10}
                aria-label="Збільшити порції"
                className="h-7 w-7 rounded flex items-center justify-center text-zinc-300 hover:text-white hover:bg-zinc-800 disabled:opacity-30 transition-colors"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {isRecipePlanned && (
            <span className="text-xs font-mono font-medium text-emerald-300 bg-emerald-950/50 border border-emerald-800/60 px-2.5 py-1 rounded-full flex items-center gap-1.5">
              <CalendarCheck className="h-3.5 w-3.5 text-emerald-400" />
              У плані
            </span>
          )}
        </div>

        {/* Full КБЖВ Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="p-3.5 rounded-xl bg-zinc-900/70 border border-zinc-800/70 text-center">
            <div className="text-[11px] font-mono text-zinc-400 uppercase">Калорії</div>
            <div className="text-xl font-bold font-mono text-amber-400 mt-1">{scaledCalories} ккал</div>
          </div>
          <div className="p-3.5 rounded-xl bg-zinc-900/70 border border-zinc-800/70 text-center">
            <div className="text-[11px] font-mono text-zinc-400 uppercase">Білки</div>
            <div className="text-xl font-bold font-mono text-sky-300 mt-1">{scaledProtein} г</div>
          </div>
          <div className="p-3.5 rounded-xl bg-zinc-900/70 border border-zinc-800/70 text-center">
            <div className="text-[11px] font-mono text-zinc-400 uppercase">Жири</div>
            <div className="text-xl font-bold font-mono text-rose-300 mt-1">{scaledFat} г</div>
          </div>
          <div className="p-3.5 rounded-xl bg-zinc-900/70 border border-zinc-800/70 text-center">
            <div className="text-[11px] font-mono text-zinc-400 uppercase">Вуглеводи</div>
            <div className="text-xl font-bold font-mono text-emerald-300 mt-1">{scaledCarbs} г</div>
          </div>
        </div>

        {/* Primary Actions */}
        <div className="flex flex-wrap items-center gap-3 pt-1">
          {!isRecipePlanned && (
            <Button
              variant="outline"
              size="md"
              loading={isAddingToPlan}
              icon={<CalendarPlus className="h-4 w-4 text-emerald-400" />}
              onClick={handleAddToPlan}
              className="border-emerald-800/60 text-emerald-300 hover:bg-emerald-950/40"
            >
              Додати в план
            </Button>
          )}

          <Button
            variant={isAllAvailable ? 'default' : 'secondary'}
            size="md"
            loading={isCooking}
            icon={
              isAllAvailable ? (
                <UtensilsCrossed className="h-4 w-4 text-zinc-950" />
              ) : (
                <Flame className="h-4 w-4 text-amber-400" />
              )
            }
            onClick={handleCook}
          >
            Спожити зараз (1-Click Cook)
          </Button>
        </div>
      </div>

      {/* Ingredients & Instructions Two-Column Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        {/* Ingredients */}
        <div className="lg:col-span-2 rounded-xl border border-zinc-800 bg-zinc-950/70 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-white">
              Інгредієнти ({servings}x)
            </h2>
            {!isAllAvailable && (
              <span className="text-xs font-mono text-amber-400">
                {missingCount} бракує
              </span>
            )}
          </div>

          <div className="space-y-2.5">
            {computedIngredients.map((ing, idx) => (
              <div
                key={`${ing.productId}-${idx}`}
                className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-zinc-900/50 border border-zinc-800/70 text-sm"
              >
                <div className="flex items-center gap-2 min-w-0">
                  {ing.isAvailable ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                  ) : (
                    <AlertCircle className="h-4 w-4 text-rose-400 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className={`truncate font-medium ${ing.isAvailable ? 'text-zinc-200' : 'text-zinc-300'}`}>
                      {ing.productName}
                    </div>
                    <div className="text-[11px] font-mono text-zinc-500">
                      В наявності: {ing.availableQuantity} {ing.unit}
                    </div>
                  </div>
                </div>

                <div className="text-right shrink-0 font-mono text-xs space-y-0.5">
                  <div className={ing.isAvailable ? 'text-zinc-300' : 'text-white font-semibold'}>
                    {ing.requiredQuantity} {ing.unit}
                  </div>
                  {ing.shortfall > 0 && (
                    <div className="text-[10px] text-rose-400 bg-rose-950/50 px-1.5 py-0.5 rounded border border-rose-900/40">
                      -{ing.shortfall} {ing.unit}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Instructions */}
        <div className="lg:col-span-3 rounded-xl border border-zinc-800 bg-zinc-950/70 p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-white">
              Інструкція приготування
            </h2>
            {recipe.prepTimeMinutes > 0 && (
              <div className="flex items-center gap-1.5 text-xs font-mono text-zinc-300 bg-zinc-900 px-2.5 py-0.5 rounded-full border border-zinc-800">
                <Clock className="h-3.5 w-3.5 text-sky-400" />
                <span>{recipe.prepTimeMinutes} хв</span>
              </div>
            )}
          </div>
          <div className="p-4 rounded-xl bg-zinc-900/50 border border-zinc-800/70 text-sm text-zinc-300 whitespace-pre-line leading-relaxed">
            {recipe.instructions || 'Інструкція не вказана.'}
          </div>
        </div>
      </div>

      {/* 422 Missing Ingredients Modal */}
      {missingModalData && (
        <MissingIngredientsModal
          isOpen={!!missingModalData}
          onClose={() => setMissingModalData(null)}
          recipeTitle={missingModalData.recipeTitle}
          missingIngredients={missingModalData.missingIngredients}
          onAddToShoppingList={handleAddMissingToShoppingList}
        />
      )}

      {/* Edit Recipe Modal */}
      {isEditModalOpen && (
        <RecipeFormModal
          isOpen={isEditModalOpen}
          onClose={() => setIsEditModalOpen(false)}
          initialRecipe={recipe}
          onSaved={(savedRecipe) => {
            setRecipe(savedRecipe);
            setIsEditModalOpen(false);
            window.dispatchEvent(new CustomEvent('ediens:refresh-data'));
            onRecipeChanged?.();
          }}
          onShowToast={onShowToast}
        />
      )}
    </div>
  );
}
