import { useState, useEffect, useCallback } from 'react';
import {
  InventoryItem,
  ProductCatalogItem,
} from '../../types/api';
import { ediensApi, EdiensApiError } from '../../api/client';
import { PillSearchInput } from '../../components/ui/Input';
import { Badge, FreshnessBadge } from '../../components/ui/Badge';
import { FoodMediaCard } from '../../components/viz/FoodMediaCard';
import { CompactItemRow } from '../../components/viz/CompactItemRow';
import { MacroDotSummary } from '../../components/viz/MacroDotSummary';
import {
  Loader2,
  Package,
  PencilLine,
  Plus,
  Refrigerator,
  Search,
  Sparkles,
  Utensils,
  X,
} from 'lucide-react';
import { cn } from '../../lib/utils';
import {
  FrequentMealSuggestion,
  STORAGE_LOCATION_LABELS,
  getMealTypeMeta,
} from './macroUtils';

export interface FoodQuickSearchPanelProps {
  householdId?: string;
  frequentMeals: FrequentMealSuggestion[];
  onSelectCatalogProduct: (product: ProductCatalogItem) => void;
  onSelectInventoryItem: (item: InventoryItem) => void;
  onEatCatalogProduct?: (product: ProductCatalogItem) => void;
  onEatInventoryItem?: (item: InventoryItem) => void;
  onQuickRepeatMeal: (suggestion: FrequentMealSuggestion) => void;
  onEditFrequentMeal: (suggestion: FrequentMealSuggestion) => void;
  onQuickCustomEntry: (initialName?: string) => void;
}

export function FoodQuickSearchPanel({
  householdId,
  frequentMeals,
  onSelectCatalogProduct,
  onSelectInventoryItem,
  onEatCatalogProduct,
  onEatInventoryItem,
  onQuickRepeatMeal,
  onEditFrequentMeal,
  onQuickCustomEntry,
}: FoodQuickSearchPanelProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<ProductCatalogItem[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [showInventoryPicker, setShowInventoryPicker] = useState(false);
  const [inventoryItems, setInventoryItems] = useState<InventoryItem[]>([]);
  const [isLoadingInventory, setIsLoadingInventory] = useState(false);
  const [inventoryError, setInventoryError] = useState<string | null>(null);

  const trimmedQuery = searchQuery.trim();
  const isSearchActive = trimmedQuery.length >= 2;

  useEffect(() => {
    if (!isSearchActive) {
      setSearchResults([]);
      setSearchError(null);
      setIsSearching(false);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      setIsSearching(true);
      setSearchError(null);
      try {
        const results = await ediensApi.products.search(trimmedQuery, 8);
        if (!cancelled) {
          setSearchResults(results);
        }
      } catch (err: unknown) {
        if (!cancelled) {
          const msg =
            err instanceof EdiensApiError
              ? err.problem?.detail || err.message
              : 'Помилка пошуку в каталозі продуктів';
          setSearchError(msg);
          setSearchResults([]);
        }
      } finally {
        if (!cancelled) {
          setIsSearching(false);
        }
      }
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [trimmedQuery, isSearchActive]);

  const loadInventory = useCallback(async () => {
    setIsLoadingInventory(true);
    setInventoryError(null);
    try {
      const items = await ediensApi.inventory.getItems({ householdId });
      const activeItems = items
        .filter((item) => item.quantity > 0)
        .sort((a, b) => a.daysUntilExpiration - b.daysUntilExpiration);
      setInventoryItems(activeItems);
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError
          ? err.problem?.detail || err.message
          : 'Не вдалося завантажити продукти з запасів';
      setInventoryError(msg);
      setInventoryItems([]);
    } finally {
      setIsLoadingInventory(false);
    }
  }, [householdId]);

  const handleToggleInventory = () => {
    const next = !showInventoryPicker;
    setShowInventoryPicker(next);
    if (next) {
      loadInventory();
    }
  };

  const handleQuickCustomClick = () => {
    setShowInventoryPicker(false);
    onQuickCustomEntry(trimmedQuery || undefined);
  };

  const handleEatProductQuickClick = () => {
    if (isSearchActive && searchResults.length > 0 && onEatCatalogProduct) {
      onEatCatalogProduct(searchResults[0]);
      return;
    }
    setShowInventoryPicker(true);
    loadInventory();
  };

  const visibleInventory = isSearchActive
    ? inventoryItems.filter((item) =>
        item.productName.toLowerCase().includes(trimmedQuery.toLowerCase())
      )
    : inventoryItems;

  return (
    <section className="space-y-4">
      <div className="relative">
        <PillSearchInput
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Пошук продукту або страви..."
          aria-label="Пошук продукту або страви"
          className="h-11 pr-10"
        />
        {isSearching ? (
          <div className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2">
            <Loader2 className="h-4 w-4 animate-spin text-[#52D6A8]" />
          </div>
        ) : (
          searchQuery.length > 0 && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Очистити пошук"
              className="absolute right-3 top-1/2 -translate-y-1/2 flex h-6 w-6 items-center justify-center rounded-full bg-white/[0.06] text-[#7E8B84] hover:text-[#F3F6F4]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )
        )}
      </div>

      {/* Quick-action pill buttons */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
        <button
          type="button"
          onClick={handleQuickCustomClick}
          className="flex h-11 items-center justify-center gap-2 rounded-full border border-white/[0.07] bg-[#151A17] px-4 text-xs sm:text-sm font-medium text-[#F3F6F4] transition-all hover:border-[#C8F560]/40 hover:bg-[#1A211D] active:scale-[0.98]"
        >
          <PencilLine className="h-4 w-4 shrink-0 text-[#C8F560]" />
          <span className="truncate">Швидкий запис</span>
        </button>

        <button
          type="button"
          onClick={handleToggleInventory}
          aria-pressed={showInventoryPicker}
          className={cn(
            'flex h-11 items-center justify-center gap-2 rounded-full border px-4 text-xs sm:text-sm font-medium transition-all active:scale-[0.98]',
            showInventoryPicker
              ? 'border-[#52D6A8]/50 bg-[#52D6A8]/15 text-[#52D6A8]'
              : 'border-white/[0.07] bg-[#151A17] text-[#F3F6F4] hover:border-[#52D6A8]/40 hover:bg-[#1A211D]'
          )}
        >
          <Refrigerator className="h-4 w-4 shrink-0 text-[#52D6A8]" />
          <span className="truncate">З запасів</span>
        </button>

        {(onEatCatalogProduct || onEatInventoryItem) && (
          <button
            type="button"
            onClick={handleEatProductQuickClick}
            className="col-span-2 sm:col-span-1 flex h-11 items-center justify-center gap-2 rounded-full border border-[#C8F560]/30 bg-[#C8F560]/10 px-4 text-xs sm:text-sm font-medium text-[#C8F560] transition-all hover:border-[#C8F560]/55 hover:bg-[#C8F560]/15 active:scale-[0.98]"
          >
            <Utensils className="h-4 w-4 shrink-0" />
            <span className="truncate">Зʼїсти продукт</span>
          </button>
        )}
      </div>

      {/* Inventory Quick-Pick Panel */}
      {showInventoryPicker && (
        <div className="rounded-[24px] border border-white/[0.06] bg-[#141916] p-4 sm:p-5 space-y-3 animate-fade-in">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Refrigerator className="h-4 w-4 text-[#52D6A8]" />
              <h2 className="text-sm font-semibold text-[#F3F6F4]">
                Продукти з ваших запасів
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setShowInventoryPicker(false)}
              aria-label="Закрити вибір із запасів"
              className="flex h-7 w-7 items-center justify-center rounded-full bg-white/[0.05] text-[#7E8B84] hover:text-[#F3F6F4]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {isLoadingInventory ? (
            <div className="flex items-center justify-center gap-2 py-6 text-xs text-[#7E8B84]">
              <Loader2 className="h-4 w-4 animate-spin text-[#52D6A8]" />
              <span>Завантаження запасів...</span>
            </div>
          ) : inventoryError ? (
            <div className="rounded-2xl border border-[#E85D5D]/25 bg-[#E85D5D]/10 px-3.5 py-2.5 text-xs text-[#F3A2A2]">
              {inventoryError}
            </div>
          ) : visibleInventory.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/[0.08] p-5 text-center space-y-1">
              <Package className="mx-auto h-6 w-6 text-[#7E8B84]" />
              <p className="text-xs text-[#8D9B93]">
                {isSearchActive
                  ? `У запасах не знайдено «${trimmedQuery}».`
                  : 'У холодильнику та коморі поки порожньо.'}
              </p>
            </div>
          ) : (
            <div className="space-y-2 max-h-72 overflow-y-auto pr-0.5">
              {visibleInventory.slice(0, 10).map((item) => {
                const locationLabel =
                  STORAGE_LOCATION_LABELS[item.location] ?? item.location;
                return (
                  <CompactItemRow
                    key={item.id}
                    title={item.productName}
                    icon={<Package className="h-4 w-4 text-[#52D6A8]" />}
                    subtitle={
                      <span className="inline-flex items-center gap-1.5 tabular-nums">
                        <span>
                          {item.quantity} {item.unit}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{locationLabel}</span>
                      </span>
                    }
                    trailingValue={
                      <FreshnessBadge
                        status={item.freshnessStatus}
                        days={item.daysUntilExpiration}
                        className="hidden sm:inline-flex"
                      />
                    }
                    actionIcon={
                      onEatInventoryItem ? (
                        <Utensils className="h-4 w-4 text-[#C8F560]" />
                      ) : (
                        <Plus className="h-4 w-4" />
                      )
                    }
                    actionLabel={
                      onEatInventoryItem
                        ? `Зʼїсти ${item.productName}`
                        : `Додати ${item.productName} до прийому їжі`
                    }
                    onAction={() => {
                      if (onEatInventoryItem) {
                        onEatInventoryItem(item);
                      } else {
                        onSelectInventoryItem(item);
                      }
                      setShowInventoryPicker(false);
                    }}
                    onClick={() => {
                      onSelectInventoryItem(item);
                      setShowInventoryPicker(false);
                    }}
                  />
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Live Catalog Search Results */}
      {isSearchActive && (
        <div className="rounded-[24px] border border-white/[0.06] bg-[#141916] p-4 sm:p-5 space-y-3 animate-fade-in">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Search className="h-4 w-4 text-[#C8F560]" />
              <h2 className="text-sm font-semibold text-[#F3F6F4]">
                Результати каталогу
              </h2>
            </div>
            <Badge variant="secondary">{searchResults.length}</Badge>
          </div>

          {searchError ? (
            <div className="rounded-2xl border border-[#E85D5D]/25 bg-[#E85D5D]/10 px-3.5 py-2.5 text-xs text-[#F3A2A2]">
              {searchError}
            </div>
          ) : !isSearching && searchResults.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/[0.08] p-5 text-center space-y-3">
              <p className="text-xs text-[#8D9B93]">
                У каталозі не знайдено «{trimmedQuery}».
              </p>
              <button
                type="button"
                onClick={handleQuickCustomClick}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#C8F560]/30 bg-[#C8F560]/10 px-4 py-2 text-xs font-semibold text-[#C8F560] transition-colors hover:bg-[#C8F560]/20"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Записати «{trimmedQuery}» вручну</span>
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {/* 2-col visual quick-picks strip for top catalog matches */}
              <div className="grid grid-cols-2 gap-3">
                {searchResults.slice(0, 4).map((product) => (
                  <FoodMediaCard
                    key={product.id}
                    title={product.name}
                    metadata={`${Math.round(product.caloriesPer100g)} ккал · Б ${Math.round(product.proteinPer100g)}г · В ${Math.round(product.carbsPer100g)}г · Ж ${Math.round(product.fatPer100g)}г`}
                    aspectRatio="4/3"
                    actionIcon={
                      onEatCatalogProduct ? (
                        <Utensils className="h-4 w-4 text-[#C8F560]" />
                      ) : (
                        <Plus className="h-4 w-4" />
                      )
                    }
                    actionLabel={
                      onEatCatalogProduct
                        ? `Зʼїсти ${product.name}`
                        : `Вибрати ${product.name}`
                    }
                    onAction={() =>
                      onEatCatalogProduct
                        ? onEatCatalogProduct(product)
                        : onSelectCatalogProduct(product)
                    }
                    onClick={() => onSelectCatalogProduct(product)}
                  />
                ))}
              </div>

              {searchResults.length > 4 && (
                <div className="space-y-2">
                  {searchResults.slice(4).map((product) => (
                    <CompactItemRow
                      key={product.id}
                      title={product.name}
                      subtitle={
                        <MacroDotSummary
                          calories={product.caloriesPer100g}
                          protein={product.proteinPer100g}
                          carbs={product.carbsPer100g}
                          fat={product.fatPer100g}
                        />
                      }
                      trailingValue={
                        product.brand ? (
                          <span className="hidden sm:inline max-w-[100px] truncate text-[11px] text-[#7E8B84]">
                            {product.brand}
                          </span>
                        ) : undefined
                      }
                      actionIcon={
                        onEatCatalogProduct ? (
                          <Utensils className="h-4 w-4 text-[#C8F560]" />
                        ) : (
                          <Plus className="h-4 w-4" />
                        )
                      }
                      actionLabel={
                        onEatCatalogProduct
                          ? `Зʼїсти ${product.name}`
                          : `Вибрати ${product.name}`
                      }
                      onAction={() =>
                        onEatCatalogProduct
                          ? onEatCatalogProduct(product)
                          : onSelectCatalogProduct(product)
                      }
                      onClick={() => onSelectCatalogProduct(product)}
                    />
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Frequent / Quick-Picks Strip when browsing */}
      {!isSearchActive && !showInventoryPicker && frequentMeals.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between px-0.5">
            <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.08em] text-[#8D9B93]">
              <Sparkles className="h-3.5 w-3.5 text-[#C8F560]" />
              <span>Швидкий вибір із недавніх</span>
            </h2>
            <span className="text-[11px] text-[#7E8B84]">Натисніть + для миттєвого запису</span>
          </div>

          <div className="grid grid-cols-2 gap-3">
            {frequentMeals.slice(0, 4).map((item) => {
              const meta = getMealTypeMeta(item.mealType);
              return (
                <FoodMediaCard
                  key={item.key}
                  title={item.title}
                  metadata={`${item.calories} ккал · ${item.quantity}${item.unit} · ${meta.label}`}
                  aspectRatio="4/3"
                  actionIcon={<Plus className="h-4 w-4" />}
                  actionLabel={`Швидко повторити ${item.title}`}
                  onAction={() => onQuickRepeatMeal(item)}
                  onClick={() => onEditFrequentMeal(item)}
                />
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
