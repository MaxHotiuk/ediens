import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  CalendarCheck,
  ChefHat,
  Clock,
  Minus,
  Plus,
  UtensilsCrossed,
} from 'lucide-react';
import {
  HouseholdMember,
  InsufficientInventoryExtensions,
  PlannedRecipeItem,
} from '../types/api';
import {
  EatConfirmPayload,
  EatTarget,
  IngredientSelectionResult,
} from '../types/modals';
import {
  EdiensApiError,
  ediensApi,
  generateUuid,
  getActiveHouseholdId,
} from '../api/client';
import {
  RecipeWithMeta,
  addPlannedRecipe,
  deleteRecipe,
  getPlannedRecipes,
  getRecipeById,
  removePlannedRecipe,
  updatePlannedRecipe,
} from '../api/recipesAndPlanning';
import { getRecipeMacros } from '../lib/recipeScaling';
import { useAuth } from '../features/auth';
import { Button } from '../components/ui/Button';
import { MiniMacroRingTile } from '../components/viz';
import { EatModal } from '../features/consumption/EatModal';
import { MissingIngredientsModal } from '../features/recipes/MissingIngredientsModal';
import {
  UncertainIngredientItem,
  UncertainProductsModal,
  extractUncertainIngredients,
} from '../features/recipes/UncertainProductsModal';
import { RecipeFormModal } from '../features/recipes/RecipeFormModal';
import { ConfirmDeleteModal } from '../features/recipes/ConfirmDeleteModal';
import { RecipeHero } from '../features/recipes/RecipeHero';
import { RecipeIngredientsSection } from '../features/recipes/RecipeIngredientsSection';
import { RecipeStepsCard } from '../features/recipes/RecipeStepsCard';
import { IngredientSelectionModal } from '../features/recipes/IngredientSelectionModal';
import {
  buildChosenIngredientsPayload,
  buildIngredientBlocks,
  groupRecipeIngredients,
  hasConfigurableIngredientBlocks,
} from '../features/recipes/ingredientBlocks';
import { cn } from '../lib/utils';

export interface RecipeDetailPageProps {
  recipeId: string;
  initialRecipe?: RecipeWithMeta | null;
  isPlanned?: boolean;
  onBack: () => void;
  onShowToast: (
    title: string,
    desc: string,
    variant?: 'info' | 'success' | 'warning' | 'error'
  ) => void;
  onRecipeChanged?: () => void;
}

function formatServingsLabel(count: number): string {
  if (count === 1) return '1 порція';
  if (count < 5) return `${count} порції`;
  return `${count} порцій`;
}

export function RecipeDetailPage({
  recipeId,
  initialRecipe = null,
  isPlanned = false,
  onBack,
  onShowToast,
  onRecipeChanged,
}: RecipeDetailPageProps) {
  const { user } = useAuth();
  const [recipe, setRecipe] = useState<RecipeWithMeta | null>(initialRecipe);
  const [isLoading, setIsLoading] = useState<boolean>(!initialRecipe);
  const [error, setError] = useState<string | null>(null);

  const [servings, setServings] = useState<number>(1);
  const [plannedItem, setPlannedItem] = useState<PlannedRecipeItem | null>(null);
  const [plannedServings, setPlannedServings] = useState<number>(isPlanned ? 1 : 0);
  const [householdMembers, setHouseholdMembers] = useState<HouseholdMember[]>([]);

  const [isPlanBusy, setIsPlanBusy] = useState<boolean>(false);
  const [isEating, setIsEating] = useState<boolean>(false);
  const [isPreparing, setIsPreparing] = useState<boolean>(false);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  const [isDeleteConfirmOpen, setIsDeleteConfirmOpen] = useState<boolean>(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState<boolean>(false);
  const [selectionMode, setSelectionMode] = useState<'plan' | 'prepare' | 'eat' | null>(
    null
  );
  const [eatTarget, setEatTarget] = useState<EatTarget | null>(null);

  const [missingModalData, setMissingModalData] = useState<{
    recipeTitle: string;
    missingIngredients: InsufficientInventoryExtensions['missingIngredients'];
  } | null>(null);
  const [uncertainModalItems, setUncertainModalItems] = useState<UncertainIngredientItem[]>([]);

  const onShowToastRef = useRef(onShowToast);
  onShowToastRef.current = onShowToast;

  const hasInitialRecipeRef = useRef(Boolean(initialRecipe));
  hasInitialRecipeRef.current = Boolean(initialRecipe);

  const loadRecipe = useCallback(async () => {
    setIsLoading((prev) => prev && !hasInitialRecipeRef.current);
    setError(null);
    const hid = getActiveHouseholdId();
    try {
      const [data, plannedList, members] = await Promise.all([
        getRecipeById(recipeId, hid),
        getPlannedRecipes(hid).catch(() => []),
        hid
          ? ediensApi.households.getMembers(hid).catch(() => [])
          : Promise.resolve([]),
      ]);
      setRecipe(data);
      const match = plannedList.find((p) => p.recipeId === recipeId) ?? null;
      setPlannedItem(match);
      setPlannedServings(match ? match.servings : 0);
      setHouseholdMembers(
        members.filter((m) => m.role === 'Owner' || m.role === 'Member')
      );
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError
          ? err.problem?.detail || err.message
          : err instanceof Error
          ? err.message
          : 'Не вдалося завантажити деталі рецепта';
      setError(msg);
      if (!hasInitialRecipeRef.current) {
        onShowToastRef.current('Помилка', msg, 'error');
      }
    } finally {
      setIsLoading(false);
    }
  }, [recipeId]);

  useEffect(() => {
    setRecipe(initialRecipe);
    loadRecipe();
  }, [recipeId, initialRecipe, loadRecipe]);

  const handleChangeServings = (delta: number) => {
    setServings((prev) => Math.max(1, Math.min(10, prev + delta)));
  };

  const executeAddToPlan = async (selection?: IngredientSelectionResult) => {
    if (!recipe || isPlanBusy) return;
    const hid = getActiveHouseholdId();
    setIsPlanBusy(true);
    try {
      const chosenIngredients = buildChosenIngredientsPayload(
        recipe.ingredients || [],
        selection
      );
      const created = await addPlannedRecipe(
        recipe.id,
        servings,
        hid,
        chosenIngredients ?? null
      );
      setPlannedItem(created);
      setPlannedServings(created.servings ?? servings);
      setSelectionMode(null);
      const uncertain = extractUncertainIngredients(chosenIngredients ?? recipe.ingredients ?? []);
      if (uncertain.length > 0) {
        setUncertainModalItems(uncertain);
      }
      onShowToast(
        'Додано в план',
        `Страву «${recipe.title}» (${servings} порц.) додано до плану. Бракуючі інгредієнти синхронізовано зі списком покупок.`,
        'success'
      );
      window.dispatchEvent(new CustomEvent('ediens:refresh-data'));
      window.dispatchEvent(new CustomEvent('ediens:planned-updated'));
      onRecipeChanged?.();
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError
          ? err.problem?.detail || err.message
          : 'Не вдалося оновити план меню';
      onShowToast('Помилка', msg, 'error');
    } finally {
      setIsPlanBusy(false);
    }
  };

  const handleTogglePlan = async () => {
    if (!recipe || isPlanBusy) return;
    const hid = getActiveHouseholdId();
    if (plannedItem) {
      setIsPlanBusy(true);
      try {
        await removePlannedRecipe(plannedItem.id, hid);
        setPlannedItem(null);
        setPlannedServings(0);
        onShowToast(
          'Прибрано з плану',
          `Страву «${recipe.title}» видалено з плану меню.`,
          'info'
        );
        window.dispatchEvent(new CustomEvent('ediens:refresh-data'));
        window.dispatchEvent(new CustomEvent('ediens:planned-updated'));
        onRecipeChanged?.();
      } catch (err: unknown) {
        const msg =
          err instanceof EdiensApiError
            ? err.problem?.detail || err.message
            : 'Не вдалося оновити план меню';
        onShowToast('Помилка', msg, 'error');
      } finally {
        setIsPlanBusy(false);
      }
      return;
    }

    if (hasConfigurableIngredientBlocks(recipe.ingredients || [])) {
      setSelectionMode('plan');
      return;
    }

    await executeAddToPlan();
  };

  const handleOpenEat = () => {
    if (!recipe) return;
    if (hasConfigurableIngredientBlocks(recipe.ingredients || [])) {
      setSelectionMode('eat');
      return;
    }
    setEatTarget({
      kind: 'recipe',
      recipe,
      plannedItem,
      initialServings: servings,
    });
  };

  const executePrepare = async (selection?: IngredientSelectionResult) => {
    if (!recipe || isPreparing) return;
    const hid = getActiveHouseholdId();
    setIsPreparing(true);
    try {
      const chosenIngredients = buildChosenIngredientsPayload(
        recipe.ingredients || [],
        selection
      );
      await ediensApi.preparedDishes.prepare(hid, {
        recipeId: recipe.id,
        servings,
        plannedRecipeId: plannedItem?.id ?? null,
        chosenIngredients: chosenIngredients ?? null,
      });

      setSelectionMode(null);
      const uncertain = extractUncertainIngredients(chosenIngredients ?? recipe.ingredients ?? []);
      if (uncertain.length > 0) {
        setUncertainModalItems(uncertain);
      }
      onShowToast(
        'Заготовку створено!',
        `«${recipe.title}» (${servings} порц.) додано до «Готових страв», а інгредієнти списано.`,
        'success'
      );

      window.dispatchEvent(new CustomEvent('ediens:refresh-data'));
      window.dispatchEvent(new CustomEvent('ediens:inventory-updated'));
      window.dispatchEvent(new CustomEvent('ediens:prepared-updated'));
      window.dispatchEvent(new CustomEvent('ediens:planned-updated'));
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
            : 'Не вдалося створити заготовку';
        onShowToast('Помилка', msg, 'error');
      }
    } finally {
      setIsPreparing(false);
    }
  };

  const handlePrepareClick = async () => {
    if (!recipe || isPreparing) return;
    if (hasConfigurableIngredientBlocks(recipe.ingredients || [])) {
      setSelectionMode('prepare');
      return;
    }
    await executePrepare();
  };

  const handleConfirmEat = async (payload: EatConfirmPayload) => {
    if (!recipe) return;
    const hid = getActiveHouseholdId();
    setIsEating(true);
    try {
      const selectedIngredients =
        payload.target.kind === 'recipe'
          ? payload.target.selectedIngredients
          : undefined;
      const chosenIngredients = buildChosenIngredientsPayload(
        recipe.ingredients || [],
        selectedIngredients
      );

      const response = await ediensApi.meals.eat(hid, {
        sourceType: 'Recipe',
        recipeId: recipe.id,
        mealType: payload.mealType,
        deductInventory: true,
        chosenIngredients: chosenIngredients ?? null,
        consumers: payload.memberPortions,
      });

      if (
        payload.target.kind === 'recipe' &&
        plannedItem &&
        plannedItem.servings > 0
      ) {
        const remaining = Number(
          (plannedItem.servings - payload.totalAmount).toFixed(2)
        );
        try {
          if (remaining <= 0) {
            await removePlannedRecipe(plannedItem.id, hid);
            setPlannedItem(null);
            setPlannedServings(0);
          } else {
            const updated = await updatePlannedRecipe(
              plannedItem.id,
              { servings: remaining },
              hid
            );
            setPlannedItem(updated);
            setPlannedServings(updated.servings ?? remaining);
          }
        } catch (syncErr) {
          console.warn('Failed to sync planned recipe after eating:', syncErr);
        }
      }

      const baseMacros = getRecipeMacros(recipe);
      const totalLoggedCalories =
        response.createdLogs?.reduce((sum, l) => sum + (l.calories ?? 0), 0) ||
        Math.round(baseMacros.calories * payload.totalAmount);
      const totalLoggedProtein =
        response.createdLogs?.reduce((sum, l) => sum + (l.protein ?? 0), 0) ||
        Number((baseMacros.protein * payload.totalAmount).toFixed(1));

      setEatTarget(null);
      onShowToast(
        'Страву спожито!',
        `«${recipe.title}» (${payload.totalAmount} порц.) спожито: +${Math.round(
          totalLoggedCalories
        )} ккал, +${Number(totalLoggedProtein.toFixed(1))}г білка.`,
        'success'
      );

      window.dispatchEvent(new CustomEvent('ediens:refresh-data'));
      window.dispatchEvent(new CustomEvent('ediens:inventory-updated'));
      window.dispatchEvent(new CustomEvent('ediens:macros-updated'));
      window.dispatchEvent(new CustomEvent('ediens:planned-updated'));
      onRecipeChanged?.();
      await loadRecipe();
    } catch (err: unknown) {
      if (err instanceof EdiensApiError && err.status === 422) {
        const ext = err.problem?.extensions as Record<string, unknown> | undefined;
        const missing = (ext?.missingIngredients || []) as InsufficientInventoryExtensions['missingIngredients'];
        setEatTarget(null);
        setMissingModalData({
          recipeTitle: recipe.title,
          missingIngredients: missing,
        });
      } else {
        const msg =
          err instanceof EdiensApiError
            ? err.problem?.detail || err.message
            : 'Не вдалося залогувати споживання';
        onShowToast('Помилка', msg, 'error');
      }
    } finally {
      setIsEating(false);
    }
  };

  const handleAddMissingToShoppingList = async (
    missing: InsufficientInventoryExtensions['missingIngredients']
  ) => {
    try {
      const clientChanges = missing
        .map((m) => {
          const exactShortfall =
            m.shortfall ??
            Math.max(
              0,
              Math.round((m.requiredQuantity - (m.availableQuantity || 0)) * 100) / 100
            );
          return {
            id: generateUuid(),
            productName: m.productName,
            quantity: exactShortfall,
            unit: m.unit,
            isPurchased: false,
            clientUpdatedAt: new Date().toISOString(),
          };
        })
        .filter((item) => item.quantity > 0);

      if (clientChanges.length === 0) return;

      await ediensApi.shoppingList.sync(getActiveHouseholdId(), {
        clientChanges,
      });

      onShowToast(
        'Додано до списку покупок',
        `${clientChanges.length} інгредієнт(ів) успішно внесено до списку покупок домогосподарства.`,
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

  const handleConfirmDelete = async () => {
    if (!recipe) return;
    setIsDeleting(true);
    try {
      await deleteRecipe(recipe.id, getActiveHouseholdId());
      setIsDeleteConfirmOpen(false);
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

  const ingredientBlocks = useMemo(
    () => buildIngredientBlocks(recipe?.ingredients || [], servings),
    [recipe?.ingredients, servings]
  );

  if (isLoading && !recipe) {
    return (
      <div className="space-y-6 animate-fade-in">
        <Button
          variant="secondary"
          size="sm"
          icon={<ArrowLeft className="h-4 w-4" />}
          onClick={onBack}
        >
          Назад до рецептів
        </Button>
        <div className="rounded-[24px] border border-white/[0.06] bg-[#141916] p-10 text-center text-sm text-[#7E8B84]">
          Завантаження деталей рецепта...
        </div>
      </div>
    );
  }

  if (!recipe) {
    return (
      <div className="space-y-6 animate-fade-in">
        <Button
          variant="secondary"
          size="sm"
          icon={<ArrowLeft className="h-4 w-4" />}
          onClick={onBack}
        >
          Назад до рецептів
        </Button>
        <div className="rounded-[24px] border border-[#E85D5D]/25 bg-[#E85D5D]/10 p-6 text-sm text-[#F3A2A2]">
          {error || 'Рецепт не знайдено.'}
        </div>
      </div>
    );
  }

  const isRecipePlanned = plannedServings > 0 || Boolean(plannedItem);
  const canModifyRecipe = Boolean(recipe.householdId);

  const baseMacros = getRecipeMacros(recipe);
  const scaledCalories = Math.round(baseMacros.calories * servings);
  const scaledProtein = Number((baseMacros.protein * servings).toFixed(1));
  const scaledFat = Number((baseMacros.fat * servings).toFixed(1));
  const scaledCarbs = Number((baseMacros.carbs * servings).toFixed(1));

  const macroKcalTotal = Math.max(1, scaledProtein * 4 + scaledCarbs * 4 + scaledFat * 9);
  const caloriesPct =
    scaledCalories > 0
      ? Math.min(100, Math.max(18, Math.round((scaledCalories / (750 * servings)) * 100)))
      : 0;
  const proteinPct =
    scaledProtein > 0
      ? Math.min(100, Math.max(12, Math.round(((scaledProtein * 4) / macroKcalTotal) * 100)))
      : 0;
  const carbsPct =
    scaledCarbs > 0
      ? Math.min(100, Math.max(12, Math.round(((scaledCarbs * 4) / macroKcalTotal) * 100)))
      : 0;
  const fatPct =
    scaledFat > 0
      ? Math.min(100, Math.max(12, Math.round(((scaledFat * 9) / macroKcalTotal) * 100)))
      : 0;

  const groupedIngredients = groupRecipeIngredients(recipe.ingredients || [], servings);
  const missingCount = groupedIngredients.missingRequiredCount;
  const isAllAvailable = missingCount === 0;

  return (
    <div className="fixed inset-0 lg:left-72 z-30 h-[100dvh] flex flex-col overflow-hidden bg-obsidian-canvas obsidian-ambient-glow">
      <div className="flex-1 overflow-y-auto overscroll-contain px-4 sm:px-6 pt-[calc(0.75rem+env(safe-area-inset-top,0px))] sm:pt-5 pb-6 sm:pb-8">
        <div className="mx-auto max-w-4xl space-y-6 animate-fade-in">
      {/* Compact Top Navigation & Action Bar */}
      <RecipeHero
        title={recipe.title}
        canModify={canModifyRecipe}
        canDelete={Boolean(getActiveHouseholdId())}
        isPlanned={isRecipePlanned}
        isPlanBusy={isPlanBusy}
        expiringIngredientsCount={recipe.expiringIngredientsCount ?? 0}
        onBack={onBack}
        onTogglePlan={handleTogglePlan}
        onEdit={() => setIsEditModalOpen(true)}
        onDelete={() => setIsDeleteConfirmOpen(true)}
      />

      {/* Title, Metadata Pills & Local Servings Stepper */}
      <section className="space-y-4">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {recipe.prepTimeMinutes > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.07] bg-[#141916] px-3 py-1 text-xs font-medium text-[#C2CCC6] tabular-nums">
                <Clock className="h-3.5 w-3.5 text-[#52D6A8]" />
                <span>{recipe.prepTimeMinutes} хв</span>
              </span>
            )}

            <span
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium',
                isAllAvailable
                  ? 'border-[#52D6A8]/25 bg-[#52D6A8]/10 text-[#52D6A8]'
                  : 'border-[#E85D5D]/25 bg-[#E85D5D]/10 text-[#F3A2A2]'
              )}
            >
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: isAllAvailable ? '#52D6A8' : '#E85D5D' }}
                aria-hidden="true"
              />
              <span>
                {isAllAvailable ? 'Всі інгредієнти є' : `Бракує: ${missingCount}`}
              </span>
            </span>

            {isRecipePlanned && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#C8F560]/30 bg-[#C8F560]/12 px-3 py-1 text-xs font-medium text-[#C8F560] tabular-nums">
                <CalendarCheck className="h-3.5 w-3.5" />
                <span>У плані: {plannedServings} порц.</span>
              </span>
            )}
          </div>

          <h1 className="text-2xl font-bold tracking-tight text-[#F3F6F4] sm:text-3xl">
            {recipe.title}
          </h1>
        </div>

        {/* 4 KBZhV Macro Ring Tiles */}
        <div className="grid grid-cols-4 gap-2.5 sm:gap-3">
          <MiniMacroRingTile
            label="Ккал"
            value={scaledCalories}
            percentage={caloriesPct}
            accent="calories"
          />
          <MiniMacroRingTile
            label="Білки"
            value={scaledProtein}
            unit="г"
            percentage={proteinPct}
            accent="protein"
          />
          <MiniMacroRingTile
            label="Вуглеводи"
            value={scaledCarbs}
            unit="г"
            percentage={carbsPct}
            accent="carbs"
          />
          <MiniMacroRingTile
            label="Жири"
            value={scaledFat}
            unit="г"
            percentage={fatPct}
            accent="fat"
          />
        </div>

        {/* Local Eat / Make Servings Stepper (independent from Planned count) */}
        <div className="flex items-center justify-between gap-3">
          <div className="inline-flex w-fit items-center gap-2 rounded-full border border-white/[0.07] bg-[#141916] p-1.5">
            <button
              type="button"
              onClick={() => handleChangeServings(-1)}
              disabled={servings <= 1}
              aria-label="Зменшити порції"
              className="flex h-8 w-8 items-center justify-center rounded-full bg-[#181E1B] text-[#D7DFDA] transition-colors hover:bg-[#222B26] hover:text-[#F3F6F4] disabled:opacity-35"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <span className="min-w-[5.25rem] text-center text-xs font-semibold text-[#F3F6F4] tabular-nums">
              {formatServingsLabel(servings)}
            </span>
            <button
              type="button"
              onClick={() => handleChangeServings(1)}
              disabled={servings >= 10}
              aria-label="Збільшити порції"
              className="flex h-8 w-8 items-center justify-center rounded-full bg-[#181E1B] text-[#D7DFDA] transition-colors hover:bg-[#222B26] hover:text-[#F3F6F4] disabled:opacity-35"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </section>

      {/* Ingredients (AND / OR / Optional) & Preparation Steps */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-5">
          <RecipeIngredientsSection
            ingredients={recipe.ingredients || []}
            servings={servings}
            missingCount={missingCount}
          />
        </div>

        <div className="lg:col-span-7">
          <RecipeStepsCard
            instructions={recipe.instructions}
            prepTimeMinutes={recipe.prepTimeMinutes}
          />
        </div>
      </div>
        </div>
      </div>

      {/* Compact Pinned Bottom Action Bar */}
      <footer className="shrink-0 sticky bottom-0 z-20 border-t border-white/10 bg-[#0A0D0B]/95 backdrop-blur-xl px-4 sm:px-6 pt-2.5 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))]">
        <div className="mx-auto max-w-4xl grid grid-cols-2 gap-2.5">
          <Button
            type="button"
            variant="secondary"
            size="pill-lg"
            loading={isPreparing}
            disabled={isEating}
            icon={<ChefHat className="h-4 w-4 text-[#52D6A8] shrink-0" />}
            onClick={handlePrepareClick}
            className="w-full h-11 px-3 text-xs sm:text-sm"
          >
            <span className="truncate">Приготувати заготовку</span>
          </Button>

          <Button
            type="button"
            variant="primary"
            size="pill-lg"
            loading={isEating}
            disabled={isPreparing}
            icon={<UtensilsCrossed className="h-4 w-4 shrink-0" />}
            onClick={handleOpenEat}
            className="w-full h-11 px-3 text-xs sm:text-sm"
          >
            <span className="truncate">Зʼїсти</span>
          </Button>
        </div>
      </footer>

      {/* Ingredient Selection Modal for OR / Optional Blocks */}
      {selectionMode && (
        <IngredientSelectionModal
          isOpen={Boolean(selectionMode)}
          onClose={() => setSelectionMode(null)}
          recipeId={recipe.id}
          recipeTitle={recipe.title}
          servings={servings}
          mode={selectionMode}
          blocks={ingredientBlocks}
          isSubmitting={isPlanBusy || isPreparing}
          onConfirm={async (selection) => {
            if (selectionMode === 'plan') {
              await executeAddToPlan(selection);
            } else if (selectionMode === 'prepare') {
              await executePrepare(selection);
            } else if (selectionMode === 'eat') {
              setSelectionMode(null);
              setEatTarget({
                kind: 'recipe',
                recipe,
                plannedItem,
                initialServings: servings,
                selectedIngredients: selection,
              });
            }
          }}
        />
      )}

      {/* Unified Eat Modal */}
      <EatModal
        isOpen={Boolean(eatTarget)}
        onClose={() => setEatTarget(null)}
        target={eatTarget}
        householdMembers={householdMembers}
        currentUserId={user?.id}
        isSubmitting={isEating}
        onConfirm={handleConfirmEat}
      />

      {/* Missing Ingredients Modal (fallback on 422 race condition) */}
      {missingModalData && (
        <MissingIngredientsModal
          isOpen={Boolean(missingModalData)}
          onClose={() => setMissingModalData(null)}
          recipeTitle={missingModalData.recipeTitle}
          missingIngredients={missingModalData.missingIngredients}
          onAddToShoppingList={handleAddMissingToShoppingList}
        />
      )}

      {/* Uncertain Products Modal (AvailableUncertain ingredients) */}
      {uncertainModalItems.length > 0 && (
        <UncertainProductsModal
          isOpen={uncertainModalItems.length > 0}
          onClose={() => setUncertainModalItems([])}
          householdId={getActiveHouseholdId()}
          uncertainIngredients={uncertainModalItems}
          onShowToast={onShowToast}
        />
      )}

      {/* Confirm Delete Modal */}
      <ConfirmDeleteModal
        isOpen={isDeleteConfirmOpen}
        onClose={() => setIsDeleteConfirmOpen(false)}
        onConfirm={handleConfirmDelete}
        title={`Видалити «${recipe.title}»?`}
        isDeleting={isDeleting}
      />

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
            void loadRecipe();
          }}
          onShowToast={onShowToast}
        />
      )}
    </div>
  );
}
