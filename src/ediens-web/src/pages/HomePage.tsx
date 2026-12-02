import { useEffect, useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { RecipeWithMeta } from '../api/recipesAndPlanning';
import { ScoreRingCard } from '../components/viz/ScoreRingCard';
import { PlannedMealsStrip } from '../features/home/PlannedMealsStrip';
import { CookPlannedModal } from '../features/home/CookPlannedModal';
import { ConfirmActionModal } from '../features/home/ConfirmActionModal';
import { RecipeCatalogSection } from '../features/home/RecipeCatalogSection';
import { ExpiringSpotlightCard } from '../features/home/ExpiringSpotlightCard';
import { DailyNutritionCard } from '../features/home/DailyNutritionCard';
import { useHomeDashboard } from '../features/home/useHomeDashboard';
import { MissingIngredientsModal } from '../features/recipes/MissingIngredientsModal';
import { RecipeFormModal } from '../features/recipes/RecipeFormModal';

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
  onNavigateToMacros,
  onOpenRecipe,
  householdMembersCount = 1,
}: HomePageProps) {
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
  const totalRecipesCount = dashboard.allMergedRecipes.length;
  const cookableCount = dashboard.filterCounts.cookable;
  const inventoryCount = dashboard.inventoryItems.length;
  const expiringCount = dashboard.expiringSoonItems.length;

  const heroPrimaryMetric =
    totalRecipesCount > 0
      ? `${cookableCount} з ${totalRecipesCount} страв`
      : `${inventoryCount} продуктів`;

  const heroSubtitle =
    inventoryCount > 0
      ? `У запасах ${inventoryCount} позицій · ${dashboard.plannedRecipes.length} у плані`
      : 'Додайте продукти, щоб бачити готові рецепти';

  const heroStatusText =
    expiringCount > 0
      ? `${expiringCount} позицій потребують уваги`
      : inventoryCount > 0
        ? 'Запаси у доброму стані'
        : undefined;

  return (
    <div className="space-y-6 sm:space-y-7 animate-fade-in">
      {/* Screen 1 Top Bento: Hero Readiness + Expiring Spotlight + Daily Nutrition */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <div className="lg:col-span-7 flex flex-col gap-5">
          <ScoreRingCard
            microLabel="ГОТОВНІСТЬ КУХНІ"
            primaryMetric={heroPrimaryMetric}
            subtitle={heroSubtitle}
            statusText={heroStatusText}
            score={dashboard.readinessScore}
            scoreSublabel="ГОТОВО"
            actionSlot={
              <div className="flex flex-wrap items-center gap-4">
                {onNavigateToInventory && (
                  <button
                    type="button"
                    onClick={onNavigateToInventory}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#C8F560] hover:text-[#52D6A8] transition-colors"
                  >
                    <span>Запаси</span>
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </button>
                )}
                {onNavigateToMacros && (
                  <button
                    type="button"
                    onClick={onNavigateToMacros}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#52D6A8] hover:text-[#C8F560] transition-colors"
                  >
                    <span>Макроси</span>
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            }
          />

          <ExpiringSpotlightCard
            expiringItems={dashboard.expiringSoonItems}
            topExpiringRecipe={dashboard.topExpiringRecipe}
            onOpenInventory={onNavigateToInventory}
            onOpenRecipe={onOpenRecipe}
          />
        </div>

        <div className="lg:col-span-5">
          <DailyNutritionCard
            macroProgress={dashboard.macroProgress}
            onOpenMacros={onNavigateToMacros}
          />
        </div>
      </div>

      {/* Today's Planned Meals */}
      <PlannedMealsStrip
        plannedRecipes={dashboard.plannedRecipes}
        updatingPlannedId={dashboard.updatingPlannedId}
        consumingPlannedId={dashboard.consumingPlannedId}
        onOpenRecipe={onOpenRecipe}
        onUpdateServings={dashboard.handleUpdateServings}
        onCookClick={(item) => dashboard.setConsumeModalItem(item)}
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

      <CookPlannedModal
        item={dashboard.consumeModalItem}
        isOpen={Boolean(dashboard.consumeModalItem)}
        onClose={() => dashboard.setConsumeModalItem(null)}
        onConfirm={dashboard.executeConsumePlanned}
        householdMembersCount={householdMembersCount}
        isSubmitting={Boolean(dashboard.consumingPlannedId)}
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
