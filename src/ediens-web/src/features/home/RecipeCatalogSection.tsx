import { RecipeWithMeta } from '../../api/recipesAndPlanning';
import { RecipeCatalogFilter } from './useHomeDashboard';
import { RecipeCard } from '../recipes/RecipeCard';
import { Button } from '../../components/ui/Button';
import { Badge, FilterChip } from '../../components/ui/Badge';
import { PillSearchInput } from '../../components/ui/Input';
import { ChefHat, CheckCircle2, Clock, Plus } from 'lucide-react';
import { SectionCollapseToggle } from './HomeSectionWidgets';

export interface RecipeCatalogSectionProps {
  recipes: RecipeWithMeta[];
  plannedRecipeIds: Set<string>;
  isLoading: boolean;
  isCollapsed?: boolean;
  onToggleCollapse?: () => void;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  activeFilter: RecipeCatalogFilter;
  onFilterChange: (filter: RecipeCatalogFilter) => void;
  filterCounts: {
    all: number;
    cookable: number;
    expiring: number;
  };
  onCreateRecipe: () => void;
  onOpenRecipe?: (recipeId: string, recipe?: RecipeWithMeta | null, isPlanned?: boolean) => void;
  onAddToPlan: (recipeId: string, title?: string) => Promise<void>;
}

/**
 * Searchable & filterable recipe gallery in Dark Botanical Obsidian rhythm:
 * PillSearchInput + tactile FilterChips + 2-col mobile / 3-col desktop RecipeCard grid.
 */
export function RecipeCatalogSection({
  recipes,
  plannedRecipeIds,
  isLoading,
  isCollapsed = false,
  onToggleCollapse,
  searchQuery,
  onSearchChange,
  activeFilter,
  onFilterChange,
  filterCounts,
  onCreateRecipe,
  onOpenRecipe,
  onAddToPlan,
}: RecipeCatalogSectionProps) {
  return (
    <section className="space-y-2.5 sm:space-y-3.5">
      <div className="flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0">
          {onToggleCollapse && (
            <SectionCollapseToggle
              isCollapsed={isCollapsed}
              onToggle={onToggleCollapse}
              label="Рецепти"
            />
          )}
          <h2 className="text-lg font-semibold tracking-tight text-[#F3F6F4] truncate">Рецепти</h2>
          <Badge variant="secondary" className="font-mono text-[11px] tabular-nums shrink-0">
            {recipes.length}
          </Badge>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!isCollapsed && (
            <div className="hidden sm:block sm:w-64">
              <PillSearchInput
                placeholder="Пошук рецептів..."
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
              />
            </div>
          )}

          <button
            type="button"
            onClick={onCreateRecipe}
            aria-label="Додати рецепт"
            title="Додати рецепт"
            className="sm:hidden h-9 w-9 rounded-full bg-[#181E1B] border border-white/[0.10] text-[#C8F560] flex items-center justify-center hover:border-[#C8F560]/40 active:scale-95 transition-all"
          >
            <Plus className="h-4 w-4 stroke-[2.5]" />
          </button>

          {!isCollapsed && (
            <Button
              variant="secondary"
              size="md"
              icon={<Plus className="h-4 w-4 text-[#C8F560]" />}
              onClick={onCreateRecipe}
              className="hidden sm:inline-flex text-xs shrink-0"
            >
              Додати рецепт
            </Button>
          )}
        </div>
      </div>

      {!isCollapsed && (
        <div className="space-y-2 sm:space-y-3">
          <div className="sm:hidden">
            <PillSearchInput
              placeholder="Пошук рецептів..."
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              className="h-9 text-xs"
            />
          </div>

          {/* Tactile Filter Pills */}
          <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto pb-0.5">
            <FilterChip
              active={activeFilter === 'all'}
              count={filterCounts.all}
              onClick={() => onFilterChange('all')}
              className="px-2.5 py-1 text-[11px] sm:px-3 sm:py-1.5 sm:text-xs"
            >
              Всі
            </FilterChip>

            <FilterChip
              active={activeFilter === 'cookable'}
              count={filterCounts.cookable}
              icon={<CheckCircle2 className="h-3.5 w-3.5" />}
              onClick={() => onFilterChange('cookable')}
              className="px-2.5 py-1 text-[11px] sm:px-3 sm:py-1.5 sm:text-xs"
            >
              З того, що є
            </FilterChip>

            <FilterChip
              active={activeFilter === 'expiring'}
              count={filterCounts.expiring}
              icon={<Clock className="h-3.5 w-3.5" />}
              onClick={() => onFilterChange('expiring')}
              className="px-2.5 py-1 text-[11px] sm:px-3 sm:py-1.5 sm:text-xs"
            >
              Скоро спливає
            </FilterChip>
          </div>

          {isLoading && recipes.length === 0 ? (
            <div className="rounded-[24px] border border-white/[0.06] bg-[#141916] p-8 text-center text-xs text-[#7E8B84]">
              Завантаження рецептів...
            </div>
          ) : recipes.length === 0 ? (
            <div className="rounded-[24px] border border-dashed border-white/[0.08] bg-[#141916]/60 p-6 text-center space-y-2">
              <div className="mx-auto h-10 w-10 rounded-2xl bg-[#181E1B] border border-white/[0.06] flex items-center justify-center text-[#7E8B84]">
                <ChefHat className="h-5 w-5" />
              </div>
              <div className="text-sm font-medium text-[#D7DFDA]">Рецептів не знайдено</div>
              <p className="text-xs text-[#7E8B84] max-w-md mx-auto">
                Спробуйте інший фільтр або створіть власний рецепт кнопкою «Додати рецепт».
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
              {recipes.map((recipe) => {
                const isPlanned = plannedRecipeIds.has(recipe.id);
                return (
                  <RecipeCard
                    key={recipe.id}
                    recipe={recipe}
                    variant="compact"
                    isPlanned={isPlanned}
                    onClick={(r) => onOpenRecipe?.(r.id, r as RecipeWithMeta, isPlanned)}
                    onAddToPlan={(r) => onAddToPlan(r.id, r.title)}
                  />
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
