import { useEffect, useState } from 'react';
import { RecipeWithMeta } from '../api/recipesAndPlanning';
import { useAuth } from '../features/auth';
import { PlannedMealsStrip } from '../features/home/PlannedMealsStrip';
import { ConfirmActionModal } from '../features/home/ConfirmActionModal';
import { RecipeCatalogSection } from '../features/home/RecipeCatalogSection';
import { ExpiringSpotlightCard } from '../features/home/ExpiringSpotlightCard';
import { useHomeDashboard } from '../features/home/useHomeDashboard';
import { PreparedDishesList } from '../features/consumption/PreparedDishesList';
import { EatModal } from '../features/consumption/EatModal';
import { DirectProductPickerModal } from '../features/consumption/DirectProductPickerModal';
import { MissingIngredientsModal } from '../features/recipes/MissingIngredientsModal';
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
  householdMembersCount?: number;
}

export function HomePage({
  householdId,
  onShowToast,
  onNavigateToShoppingList,
  onNavigateToInventory,
  onOpenRecipe,
}: HomePageProps) {
  const { user } = useAuth();
  const [isFormModalOpen, setIsFormModalOpen] = useState(false);
  const [editingRecipe, setEditingRecipe] = useState<RecipeWithMeta | null>(null);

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
    <div className="space-y-6 sm:space-y-7 animate-fade-in">
      {/* Full-width Expiring Spotlight */}
      <ExpiringSpotlightCard
        expiringItems={dashboard.expiringSoonItems}
        topExpiringRecipe={dashboard.topExpiringRecipe}
        onOpenInventory={onNavigateToInventory}
        onOpenRecipe={onOpenRecipe}
      />

      {/* Prepared Dishes ("Готові страви") + Quick "Зʼїсти продукт" */}
      <PreparedDishesList
        dishes={dashboard.preparedDishes}
        discardingDishId={dashboard.discardingDishId}
        onEatDish={dashboard.openEatPreparedDish}
        onDiscardDish={dashboard.handleDiscardPreparedDish}
        onOpenDirectProductPicker={() => dashboard.setIsProductPickerOpen(true)}
      />

      {/* Today's Planned Meals */}
      <PlannedMealsStrip
        plannedRecipes={dashboard.plannedRecipes}
        updatingPlannedId={dashboard.updatingPlannedId}
        consumingPlannedId={dashboard.consumingPlannedId}
        onOpenRecipe={onOpenRecipe}
        onUpdateServings={dashboard.handleUpdateServings}
        onCookClick={dashboard.openEatPlanned}
        onRequestRemove={(item) => dashboard.setRemoveConfirmItem(item)}
        onRequestClearAll={() => dashboard.setIsClearConfirmOpen(true)}
      />

      {/* Recipes Gallery */}
      <RecipeCatalogSection
        recipes={dashboard.enrichedAndSortedRecipes}
        plannedRecipeIds={dashboard.plannedRecipeIds}
        isLoading={dashboard.isLoading}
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
    </div>
  );
}
