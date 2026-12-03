import { useEffect, useState } from 'react';
import { getActiveHouseholdId } from '../api/client';
import { RecipeWithMeta } from '../api/recipesAndPlanning';
import { PreparedDishDto } from '../types/api';
import { useAuth } from '../features/auth';
import { PlannedMealsStrip } from '../features/home/PlannedMealsStrip';
import { ConfirmActionModal } from '../features/home/ConfirmActionModal';
import { RecipeCatalogSection } from '../features/home/RecipeCatalogSection';
import { useHomeDashboard } from '../features/home/useHomeDashboard';
import { PreparedDishesList } from '../features/consumption/PreparedDishesList';
import { EatModal } from '../features/consumption/EatModal';
import { DirectProductPickerModal } from '../features/consumption/DirectProductPickerModal';
import { MissingIngredientsModal } from '../features/recipes/MissingIngredientsModal';
import { UncertainProductsModal } from '../features/recipes/UncertainProductsModal';
import { RecipeFormModal } from '../features/recipes/RecipeFormModal';
import { IngredientSelectionModal } from '../features/recipes/IngredientSelectionModal';

export interface HomePageProps {
  householdId?: string;
  onShowToast: (
    title: string,
    desc: string,
    variant?: 'info' | 'success' | 'warning' | 'error'
  ) => void;
  onNavigateToShoppingList?: () => void;
  onNavigateToInventory?: () => void;
  onNavigateToMacros?: () => void;
  onOpenRecipe?: (recipeId: string, recipe?: RecipeWithMeta | null, isPlanned?: boolean) => void;
  onOpenPreparedDish?: (dish: PreparedDishDto) => void;
  householdMembersCount?: number;
}

type HomeSectionKey = 'prepared' | 'planned' | 'recipes';

const COLLAPSE_STORAGE_KEY = 'ediens:home:collapsed-sections';

function loadCollapsedSections(): Record<HomeSectionKey, boolean> {
  try {
    const raw = window.localStorage.getItem(COLLAPSE_STORAGE_KEY);
    if (!raw) return { prepared: false, planned: false, recipes: false };
    const parsed = JSON.parse(raw) as Partial<Record<HomeSectionKey, boolean>>;
    return {
      prepared: Boolean(parsed.prepared),
      planned: Boolean(parsed.planned),
      recipes: Boolean(parsed.recipes),
    };
  } catch {
    return { prepared: false, planned: false, recipes: false };
  }
}

export function HomePage({
  householdId,
  onShowToast,
  onNavigateToShoppingList,
  onOpenRecipe,
  onOpenPreparedDish,
}: HomePageProps) {
  const { user } = useAuth();
  const [isFormModalOpen, setIsFormModalOpen] = useState(false);
  const [editingRecipe, setEditingRecipe] = useState<RecipeWithMeta | null>(null);
  const [collapsedSections, setCollapsedSections] = useState<Record<HomeSectionKey, boolean>>(
    () => loadCollapsedSections()
  );

  const toggleSection = (key: HomeSectionKey) => {
    setCollapsedSections((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        window.localStorage.setItem(COLLAPSE_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const dashboard = useHomeDashboard(householdId, onShowToast);

  useEffect(() => {
    const handleQuickAction = (event: Event) => {
      const customEvent = event as CustomEvent<{ action?: string }>;
      if (customEvent.detail?.action === 'create-recipe') {
        setEditingRecipe(null);
        setIsFormModalOpen(true);
      }
    };

    window.addEventListener('ediens:quick-action', handleQuickAction);
    return () => {
      window.removeEventListener('ediens:quick-action', handleQuickAction);
    };
  }, []);

  const removeTitle = dashboard.removeConfirmItem?.recipeTitle || 'Запланована страва';

  return (
    <div className="space-y-4 sm:space-y-6 animate-fade-in">
      {/* Prepared Dishes ("Готові страви") + Quick "Зʼїсти продукт" */}
      <PreparedDishesList
        dishes={dashboard.preparedDishes}
        discardingDishId={dashboard.discardingDishId}
        isCollapsed={collapsedSections.prepared}
        onToggleCollapse={() => toggleSection('prepared')}
        onOpenDish={onOpenPreparedDish}
        onEatDish={dashboard.openEatPreparedDish}
        onDiscardDish={dashboard.handleDiscardPreparedDish}
        onOpenDirectProductPicker={() => dashboard.setIsProductPickerOpen(true)}
      />

      {/* Today's Planned Meals */}
      <PlannedMealsStrip
        plannedRecipes={dashboard.plannedRecipes}
        updatingPlannedId={dashboard.updatingPlannedId}
        consumingPlannedId={dashboard.consumingPlannedId}
        preparingPlannedId={dashboard.preparingPlannedId}
        isCollapsed={collapsedSections.planned}
        onToggleCollapse={() => toggleSection('planned')}
        onOpenRecipe={onOpenRecipe}
        onUpdateServings={dashboard.handleUpdateServings}
        onCookClick={dashboard.openEatPlanned}
        onPrepareClick={dashboard.handlePreparePlannedClick}
        onRequestRemove={(item) => dashboard.setRemoveConfirmItem(item)}
        onRequestClearAll={() => dashboard.setIsClearConfirmOpen(true)}
      />

      {/* Recipes Gallery */}
      <RecipeCatalogSection
        recipes={dashboard.enrichedAndSortedRecipes}
        plannedRecipeIds={dashboard.plannedRecipeIds}
        isLoading={dashboard.isLoading}
        isCollapsed={collapsedSections.recipes}
        onToggleCollapse={() => toggleSection('recipes')}
        searchQuery={dashboard.recipeSearch}
        onSearchChange={dashboard.setRecipeSearch}
        activeFilter={dashboard.recipeFilter}
        onFilterChange={dashboard.setRecipeFilter}
        filterCounts={dashboard.filterCounts}
        onCreateRecipe={() => {
          setEditingRecipe(null);
          setIsFormModalOpen(true);
        }}
        onOpenRecipe={onOpenRecipe}
        onAddToPlan={dashboard.handleAddToPlan}
      />

      <ConfirmActionModal
        isOpen={dashboard.isClearConfirmOpen}
        onClose={() => dashboard.setIsClearConfirmOpen(false)}
        onConfirm={dashboard.handleConfirmClearPlanned}
        title="Очистити план рецептів?"
        description="Чи дійсно очистити список запланованих рецептів? Продукти з інвентаря не списуватимуться."
        confirmLabel="Очистити"
        isLoading={dashboard.isClearingPlanned}
      />

      <ConfirmActionModal
        isOpen={Boolean(dashboard.removeConfirmItem)}
        onClose={() => dashboard.setRemoveConfirmItem(null)}
        onConfirm={() => {
          if (dashboard.removeConfirmItem) {
            return dashboard.handleRemovePlanned(dashboard.removeConfirmItem);
          }
        }}
        title="Видалити рецепт із плану?"
        description={
          <>
            Чи дійсно видалити рецепт{' '}
            <span className="font-semibold text-[#F3F6F4]">«{removeTitle}»</span> із запланованих?
          </>
        }
        confirmLabel="Видалити"
        isLoading={Boolean(
          dashboard.removeConfirmItem &&
          dashboard.updatingPlannedId === dashboard.removeConfirmItem.id
        )}
      />

      <DirectProductPickerModal
        isOpen={dashboard.isProductPickerOpen}
        onClose={() => dashboard.setIsProductPickerOpen(false)}
        inventoryItems={dashboard.inventoryItems}
        onSelectProduct={(productTarget) => {
          dashboard.setIsProductPickerOpen(false);
          dashboard.setEatTarget(productTarget);
        }}
      />

      <EatModal
        isOpen={Boolean(dashboard.eatTarget)}
        onClose={() => dashboard.setEatTarget(null)}
        target={dashboard.eatTarget}
        householdMembers={dashboard.householdMembers}
        currentUserId={user?.id}
        isSubmitting={dashboard.isEating}
        onConfirm={dashboard.executeEat}
      />

      {dashboard.missingModalData && (
        <MissingIngredientsModal
          isOpen={Boolean(dashboard.missingModalData)}
          onClose={() => dashboard.setMissingModalData(null)}
          recipeTitle={dashboard.missingModalData.recipeTitle}
          missingIngredients={dashboard.missingModalData.missingIngredients}
          onAddToShoppingList={dashboard.handleAddMissingToShopping}
          onNavigateToShoppingList={onNavigateToShoppingList}
        />
      )}

      {dashboard.planSelectionRecipe && (
        <IngredientSelectionModal
          isOpen={Boolean(dashboard.planSelectionRecipe)}
          onClose={() => dashboard.setPlanSelectionRecipe(null)}
          recipeId={dashboard.planSelectionRecipe.id}
          recipeTitle={dashboard.planSelectionRecipe.title}
          servings={1}
          mode="plan"
          blocks={dashboard.planSelectionBlocks}
          isSubmitting={dashboard.isAddingToPlan}
          onConfirm={dashboard.handleConfirmPlanSelection}
        />
      )}

      {dashboard.prepareSelectionTarget && (
        <IngredientSelectionModal
          isOpen={Boolean(dashboard.prepareSelectionTarget)}
          onClose={() => dashboard.setPrepareSelectionTarget(null)}
          recipeId={dashboard.prepareSelectionTarget.recipe.id}
          recipeTitle={dashboard.prepareSelectionTarget.recipe.title}
          servings={dashboard.prepareSelectionTarget.plannedItem.servings}
          mode="prepare"
          blocks={dashboard.prepareSelectionBlocks}
          initialSelection={dashboard.prepareInitialSelection}
          isSubmitting={dashboard.isPreparingPlanned}
          onConfirm={dashboard.handleConfirmPrepareSelection}
        />
      )}

      <RecipeFormModal
        isOpen={isFormModalOpen}
        onClose={() => {
          setIsFormModalOpen(false);
          setEditingRecipe(null);
        }}
        initialRecipe={editingRecipe}
        onSaved={() => {
          dashboard.loadDashboard();
          window.dispatchEvent(new CustomEvent('ediens:refresh-data'));
        }}
        onShowToast={onShowToast}
      />

      {dashboard.uncertainModalItems.length > 0 && (
        <UncertainProductsModal
          isOpen={dashboard.uncertainModalItems.length > 0}
          onClose={() => dashboard.setUncertainModalItems([])}
          householdId={householdId || getActiveHouseholdId()}
          uncertainIngredients={dashboard.uncertainModalItems}
          onShowToast={onShowToast}
        />
      )}
    </div>
  );
}
