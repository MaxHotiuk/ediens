import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  CalendarCheck,
  Clock,
  Minus,
  Plus,
  ShoppingCart,
  UtensilsCrossed,
} from 'lucide-react';
import { InsufficientInventoryExtensions, MealType } from '../types/api';
import {
  EdiensApiError,
  ediensApi,
  generateUuid,
  getActiveHouseholdId,
} from '../api/client';
import {
  RecipeWithMeta,
  addPlannedRecipe,
  consumePlannedRecipe,
  deleteRecipe,
  getPlannedRecipes,
  getRecipeById,
  removePlannedRecipe,
  updatePlannedRecipe,
} from '../api/recipesAndPlanning';
import { getRecipeMacros, scaleRecipeIngredients } from '../lib/recipeScaling';
import { Button } from '../components/ui/Button';
import { FilterChip } from '../components/ui/Badge';
import { MiniMacroRingTile } from '../components/viz';
import { MissingIngredientsModal } from '../features/recipes/MissingIngredientsModal';
import { RecipeFormModal } from '../features/recipes/RecipeFormModal';
import { ConfirmDeleteModal } from '../features/recipes/ConfirmDeleteModal';
import { RecipeHero } from '../features/recipes/RecipeHero';
import { RecipeIngredientsSection } from '../features/recipes/RecipeIngredientsSection';
import { RecipeStepsCard } from '../features/recipes/RecipeStepsCard';
import { cn } from '../lib/utils';

const MEAL_TYPE_OPTIONS: ReadonlyArray<{ value: MealType; label: string }> = [
  { value: 'Breakfast', label: 'Сніданок' },
  { value: 'Lunch', label: 'Обід' },
  { value: 'Dinner', label: 'Вечеря' },
  { value: 'Snack', label: 'Перекус' },
];

export interface RecipeDetailPageProps {
  recipeId: string;
  initialRecipe?: RecipeWithMeta | null;
  isPlanned?: boolean;
  onBack: () => void;
  onShowToast: (title: string, desc: string, variant?: 'info' | 'success' | 'warning' | 'error') => void;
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
  const [recipe, setRecipe] = useState<RecipeWithMeta | null>(initialRecipe);
  const [isLoading, setIsLoading] = useState<boolean>(!initialRecipe);
  const [error, setError] = useState<string | null>(null);

  const [servings, setServings] = useState<number>(1);
  const [mealType, setMealType] = useState<MealType>('Dinner');
  const [plannedServings, setPlannedServings] = useState<number>(isPlanned ? 1 : 0);
  const [plannedItemId, setPlannedItemId] = useState<string | null>(null);
  const [isUpdatingPlanned, setIsUpdatingPlanned] = useState<boolean>(false);
  const [isPlanBusy, setIsPlanBusy] = useState<boolean>(false);
  const [isCooking, setIsCooking] = useState<boolean>(false);
  const [isAddingMissing, setIsAddingMissing] = useState<boolean>(false);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);
  const [isDeleteConfirmOpen, setIsDeleteConfirmOpen] = useState<boolean>(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState<boolean>(false);

  const [missingModalData, setMissingModalData] = useState<{
    recipeTitle: string;
    missingIngredients: InsufficientInventoryExtensions['missingIngredients'];
  } | null>(null);

  const onShowToastRef = useRef(onShowToast);
  onShowToastRef.current = onShowToast;

  const hasInitialRecipeRef = useRef(Boolean(initialRecipe));
  hasInitialRecipeRef.current = Boolean(initialRecipe);

  const loadRecipe = useCallback(async () => {
    setIsLoading((prev) => prev && !hasInitialRecipeRef.current);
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

  const handleChangeServings = async (delta: number) => {
    const nextServings = Math.max(1, Math.min(10, servings + delta));
    if (nextServings === servings) return;
    setServings(nextServings);

    if (plannedItemId) {
      setIsUpdatingPlanned(true);
      try {
        await updatePlannedRecipe(
          plannedItemId,
          { servings: nextServings },
          getActiveHouseholdId()
        );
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

  const handleTogglePlan = async () => {
    if (!recipe || isPlanBusy) return;
    const hid = getActiveHouseholdId();
    setIsPlanBusy(true);
    try {
      if (plannedItemId) {
        await removePlannedRecipe(plannedItemId, hid);
        setPlannedItemId(null);
        setPlannedServings(0);
        onShowToast(
          'Прибрано з плану',
          `Страву «${recipe.title}» видалено з плану меню.`,
          'info'
        );
      } else {
        const created = await addPlannedRecipe(recipe.id, servings, hid);
        setPlannedItemId(created.id);
        setPlannedServings(created.servings ?? servings);
        onShowToast(
          'Додано в план',
          `Страву «${recipe.title}» (${servings} порц.) додано до плану. Бракуючі інгредієнти синхронізовано зі списком покупок.`,
          'success'
        );
      }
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

  const handleCook = async () => {
    if (!recipe) return;
    setIsCooking(true);
    try {
      const hid = getActiveHouseholdId();
      const baseMacros = getRecipeMacros(recipe);

      let actualServings = servings;
      let loggedCalories = Math.round(baseMacros.calories * servings);
      let loggedProtein = Number((baseMacros.protein * servings).toFixed(1));

      if (plannedItemId) {
        const result = await consumePlannedRecipe(
          plannedItemId,
          { servings, mealType },
          hid
        );
        actualServings = result.servingsConsumed || servings;
        loggedCalories = result.loggedMacros?.calories ?? loggedCalories;
        loggedProtein = result.loggedMacros?.protein ?? loggedProtein;

        if (result.remainingPlannedServings <= 0) {
          setPlannedItemId(null);
          setPlannedServings(0);
        } else {
          setPlannedServings(result.remainingPlannedServings);
        }
        window.dispatchEvent(new CustomEvent('ediens:planned-updated'));
      } else {
        const result = await ediensApi.recipes.cookRecipe(recipe.id, {
          householdId: hid,
          servings,
          mealType,
        });
        actualServings = result.servingsCooked || servings;
        loggedCalories = result.loggedMacros?.calories ?? loggedCalories;
        loggedProtein = result.loggedMacros?.protein ?? loggedProtein;
      }

      onShowToast(
        'Страву приготовано!',
        `«${recipe.title}» (${actualServings} порц.) спожито: запаси списано, а КБЖВ (+${loggedCalories} ккал, +${loggedProtein}г білка) додано до щоденника.`,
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
            : 'Не вдалося приготувати страву';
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

  const isRecipePlanned = plannedServings > 0 || Boolean(plannedItemId);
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

  const computedIngredients = scaleRecipeIngredients(recipe.ingredients || [], servings);
  const missingIngredientsList = computedIngredients.filter(
    (ing) => !ing.isOptional && !ing.hasEnough
  );
  const missingCount = missingIngredientsList.length;
  const isAllAvailable = missingCount === 0;

  const handlePrimaryCta = async () => {
    if (isAllAvailable) {
      await handleCook();
      return;
    }

    setIsAddingMissing(true);
    try {
      await handleAddMissingToShoppingList(
        missingIngredientsList.map((ing) => ({
          productId: ing.productId,
          productName: ing.productName,
          requiredQuantity: ing.requiredQuantity,
          availableQuantity: ing.availableQuantity,
          unit: ing.unit,
          shortfall: ing.shortfall,
        }))
      );
    } finally {
      setIsAddingMissing(false);
    }
  };

  const heroImageUrl = (recipe as { imageUrl?: string | null }).imageUrl ?? null;

  return (
    <div className="mx-auto max-w-4xl pb-28 animate-fade-in">
      {/* Full-Bleed Botanical Hero */}
      <RecipeHero
        title={recipe.title}
        imageUrl={heroImageUrl}
        canModify={canModifyRecipe}
        isPlanned={isRecipePlanned}
        isPlanBusy={isPlanBusy}
        expiringIngredientsCount={recipe.expiringIngredientsCount ?? 0}
        onBack={onBack}
        onTogglePlan={handleTogglePlan}
        onEdit={() => setIsEditModalOpen(true)}
        onDelete={() => setIsDeleteConfirmOpen(true)}
      />

      {/* 4 Overlapping Frosted Macro Ring Tiles */}
      <div className="relative z-10 -mt-10 grid grid-cols-4 gap-2.5 px-2 sm:gap-3 sm:px-4">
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

      {/* Title, Metadata & Controls */}
      <section className="mt-6 space-y-5">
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
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#C8F560]/30 bg-[#C8F560]/12 px-3 py-1 text-xs font-medium text-[#C8F560]">
                <CalendarCheck className="h-3.5 w-3.5" />
                <span>У плані</span>
              </span>
            )}
          </div>

          <h1 className="text-2xl font-bold tracking-tight text-[#F3F6F4] sm:text-3xl">
            {recipe.title}
          </h1>
        </div>

        {/* Servings Stepper & Meal-Type FilterChips */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="inline-flex w-fit items-center gap-2 rounded-full border border-white/[0.07] bg-[#141916] p-1.5">
            <button
              type="button"
              onClick={() => handleChangeServings(-1)}
              disabled={isUpdatingPlanned || servings <= 1}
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
              disabled={isUpdatingPlanned || servings >= 10}
              aria-label="Збільшити порції"
              className="flex h-8 w-8 items-center justify-center rounded-full bg-[#181E1B] text-[#D7DFDA] transition-colors hover:bg-[#222B26] hover:text-[#F3F6F4] disabled:opacity-35"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-2 overflow-x-auto pb-1 sm:pb-0">
            {MEAL_TYPE_OPTIONS.map((option) => (
              <FilterChip
                key={option.value}
                active={mealType === option.value}
                onClick={() => setMealType(option.value)}
              >
                {option.label}
              </FilterChip>
            ))}
          </div>
        </div>
      </section>

      {/* Ingredients & Preparation Steps */}
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-5">
          <RecipeIngredientsSection
            ingredients={computedIngredients}
            servings={servings}
            missingCount={missingCount}
            onAddMissingItem={handleAddMissingToShoppingList}
          />
        </div>

        <div className="lg:col-span-7">
          <RecipeStepsCard
            instructions={recipe.instructions}
            prepTimeMinutes={recipe.prepTimeMinutes}
          />
        </div>
      </div>

      {/* Sticky Primary CTA Footer */}
      <div className="sticky bottom-4 z-20 mt-8">
        <div className="rounded-[28px] border border-white/[0.08] bg-[#0A0D0B]/85 p-2.5 shadow-[0_-12px_40px_rgba(0,0,0,0.65)] backdrop-blur-xl">
          <Button
            type="button"
            variant="primary"
            size="pill-lg"
            loading={isAllAvailable ? isCooking : isAddingMissing}
            icon={
              isAllAvailable ? (
                <UtensilsCrossed className="h-4 w-4" />
              ) : (
                <ShoppingCart className="h-4 w-4" />
              )
            }
            onClick={handlePrimaryCta}
            className="w-full"
          >
            {isAllAvailable ? 'Приготувати страву' : 'Додати бракуюче в список'}
          </Button>
        </div>
      </div>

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
          }}
          onShowToast={onShowToast}
        />
      )}
    </div>
  );
}
