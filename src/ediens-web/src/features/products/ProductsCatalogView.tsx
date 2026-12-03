import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpDown,
  Flame,
  Package,
  Pencil,
  Plus,
  RefreshCw,
  ScanBarcode,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { ediensApi, EdiensApiError } from '../../api/client';
import { ProductCatalogItem, ProductSortBy } from '../../types/api';
import { Button } from '../../components/ui/Button';
import { FilterChip } from '../../components/ui/Badge';
import { PillSearchInput } from '../../components/ui/Input';
import { Card, CardContent } from '../../components/ui/Card';
import { Modal } from '../../components/ui/Modal';
import { ProductFormModal } from './ProductFormModal';

export interface ProductsCatalogViewProps {
  onShowToast: (
    title: string,
    description: string,
    variant?: 'info' | 'success' | 'warning' | 'error'
  ) => void;
}

type ProductQuickFilter = 'ALL' | 'HIGH_PROTEIN' | 'LOW_CALORIE' | 'WITH_BARCODE';

const SORT_ORDER: ProductSortBy[] = [
  'name',
  'newest',
  'protein_desc',
  'calories_desc',
  'calories_asc',
];

const SORT_LABELS: Record<ProductSortBy, string> = {
  name: 'За назвою (А–Я)',
  newest: 'Нещодавно оновлені',
  protein_desc: 'Більше білка',
  calories_desc: 'Більше калорій',
  calories_asc: 'Менше калорій',
};

function formatMacro(val: number): string {
  const rounded = Math.round(val * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

async function deleteProductById(id: string): Promise<void> {
  const productsApi = ediensApi.products as typeof ediensApi.products & {
    delete?: (productId: string) => Promise<void>;
    deleteProduct?: (productId: string) => Promise<void>;
  };
  if (typeof productsApi.delete === 'function') {
    await productsApi.delete(id);
  } else if (typeof productsApi.deleteProduct === 'function') {
    await productsApi.deleteProduct(id);
  } else {
    await ediensApi.client.delete(`/products/${id}`);
  }
}

export function ProductsCatalogView({ onShowToast }: ProductsCatalogViewProps) {
  const [products, setProducts] = useState<ProductCatalogItem[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [quickFilter, setQuickFilter] = useState<ProductQuickFilter>('ALL');
  const [sortBy, setSortBy] = useState<ProductSortBy>('name');

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<ProductCatalogItem | null>(null);
  const [deletingProduct, setDeletingProduct] = useState<ProductCatalogItem | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const loadProducts = useCallback(
    async (sort: ProductSortBy) => {
      setIsLoading(true);
      setLoadError(null);
      try {
        const result = await ediensApi.products.list({ sort, limit: 500 });
        setProducts(result.items);
        setTotalCount(result.totalCount);
      } catch (err: unknown) {
        const msg =
          err instanceof EdiensApiError
            ? err.problem?.detail || err.message
            : 'Не вдалося завантажити каталог продуктів';
        setLoadError(msg);
        onShowToast('Помилка завантаження', msg, 'error');
      } finally {
        setIsLoading(false);
      }
    },
    [onShowToast]
  );

  useEffect(() => {
    void loadProducts(sortBy);
  }, [loadProducts, sortBy]);

  useEffect(() => {
    const handleRefresh = () => {
      void loadProducts(sortBy);
    };
    window.addEventListener('ediens:products-updated', handleRefresh);
    window.addEventListener('ediens:refresh-data', handleRefresh);
    return () => {
      window.removeEventListener('ediens:products-updated', handleRefresh);
      window.removeEventListener('ediens:refresh-data', handleRefresh);
    };
  }, [loadProducts, sortBy]);

  const stats = useMemo(() => {
    let highProtein = 0;
    let withBarcode = 0;
    for (const p of products) {
      if (p.proteinPer100g >= 15) highProtein += 1;
      if (p.barcode) withBarcode += 1;
    }
    return {
      total: totalCount || products.length,
      highProtein,
      withBarcode,
    };
  }, [products, totalCount]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter((p) => {
      if (quickFilter === 'HIGH_PROTEIN' && p.proteinPer100g < 15) return false;
      if (quickFilter === 'LOW_CALORIE' && p.caloriesPer100g > 150) return false;
      if (quickFilter === 'WITH_BARCODE' && !p.barcode) return false;

      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.brand && p.brand.toLowerCase().includes(q)) ||
        (p.barcode && p.barcode.toLowerCase().includes(q))
      );
    });
  }, [products, searchQuery, quickFilter]);

  const cycleSort = () => {
    setSortBy((prev) => {
      const idx = SORT_ORDER.indexOf(prev);
      return SORT_ORDER[(idx + 1) % SORT_ORDER.length];
    });
  };

  const handleOpenCreate = () => {
    setEditingProduct(null);
    setIsFormOpen(true);
  };

  const handleOpenEdit = (product: ProductCatalogItem) => {
    setEditingProduct(product);
    setIsFormOpen(true);
  };

  const handleProductSaved = (saved: ProductCatalogItem, mode: 'create' | 'edit') => {
    setProducts((prev) => {
      if (mode === 'edit') {
        return prev.map((p) => (p.id === saved.id ? saved : p));
      }
      return [saved, ...prev];
    });
    if (mode === 'create') {
      setTotalCount((c) => c + 1);
    }

    onShowToast(
      mode === 'edit' ? 'Продукт оновлено' : 'Продукт додано',
      `«${saved.name}» · ${Math.round(saved.caloriesPer100g)} ккал / 100 г`,
      'success'
    );
  };

  const handleConfirmDelete = async () => {
    if (!deletingProduct) return;
    const target = deletingProduct;
    setIsDeleting(true);
    try {
      await deleteProductById(target.id);
      setProducts((prev) => prev.filter((p) => p.id !== target.id));
      setTotalCount((c) => Math.max(0, c - 1));
      setDeletingProduct(null);
      onShowToast('Продукт видалено', `«${target.name}» видалено з каталогу.`, 'info');
    } catch (err: unknown) {
      if (err instanceof EdiensApiError && err.status === 409) {
        setDeletingProduct(null);
        onShowToast(
          err.problem?.title || 'Неможливо видалити продукт',
          err.problem?.detail || err.message || 'Продукт використовується і не може бути видалений.',
          'error'
        );
      } else {
        const msg =
          err instanceof EdiensApiError
            ? err.problem?.detail || err.message
            : 'Не вдалося видалити продукт';
        onShowToast('Помилка видалення', msg, 'error');
      }
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-5 animate-fade-in">
      {/* Header Banner */}
      <section className="rounded-[26px] border border-white/[0.06] bg-[#141916]/90 p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="inline-flex items-center gap-2 text-[10px] font-semibold uppercase tracking-widest text-botanical-sage">
              <span className="h-5 w-5 rounded-lg bg-botanical-lime/15 border border-botanical-lime/30 flex items-center justify-center font-mono text-[11px] font-bold text-botanical-lime">
                ē
              </span>
              <span>КАТАЛОГ ПРОДУКТІВ</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-botanical-mist">
              База продуктів та КБЖВ
            </h1>
            <p className="text-xs sm:text-sm text-botanical-sage leading-relaxed max-w-xl">
              Переглядайте всі продукти та редагуйте їхні макроси на 100 г — зміни автоматично
              застосовуються для запасів і щоденника харчування.
            </p>
          </div>

          <Button
            variant="primary"
            size="pill-lg"
            icon={<Plus className="h-4 w-4 stroke-[2.5]" />}
            onClick={handleOpenCreate}
            className="w-full sm:w-auto shrink-0 min-h-[44px]"
          >
            Додати продукт
          </Button>
        </div>

        {/* Compact Stats Strip */}
        <div className="mt-4 pt-4 border-t border-white/[0.06] grid grid-cols-3 gap-2.5 sm:gap-3">
          <div className="rounded-2xl bg-[#101412] border border-white/[0.05] px-3 py-2.5">
            <div className="text-[10px] uppercase tracking-wider text-botanical-sage truncate">
              Усього
            </div>
            <div className="mt-0.5 text-base sm:text-lg font-bold text-botanical-mist tabular-nums">
              {stats.total}
            </div>
          </div>

          <div className="rounded-2xl bg-[#101412] border border-white/[0.05] px-3 py-2.5">
            <div className="text-[10px] uppercase tracking-wider text-botanical-sage truncate">
              Білок 15г+
            </div>
            <div className="mt-0.5 text-base sm:text-lg font-bold text-[#E85D5D] tabular-nums">
              {stats.highProtein}
            </div>
          </div>

          <div className="rounded-2xl bg-[#101412] border border-white/[0.05] px-3 py-2.5">
            <div className="text-[10px] uppercase tracking-wider text-botanical-sage truncate">
              Штрих-код
            </div>
            <div className="mt-0.5 text-base sm:text-lg font-bold text-botanical-mint tabular-nums">
              {stats.withBarcode}
            </div>
          </div>
        </div>
      </section>

      {/* Search, Quick Filters & Sort */}
      <section className="space-y-3">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <div className="relative flex-1 min-w-0">
            <PillSearchInput
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Пошук за назвою, брендом або штрих-кодом..."
              aria-label="Пошук у каталозі продуктів"
              className="h-11 pr-10 text-base sm:text-sm"
            />
            {searchQuery.length > 0 && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Очистити пошук"
                className="absolute right-3 top-1/2 -translate-y-1/2 h-6 w-6 rounded-full bg-white/[0.06] text-[#7E8B84] hover:text-[#F3F6F4] flex items-center justify-center"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={cycleSort}
              className="flex-1 sm:flex-initial h-11 inline-flex items-center justify-center gap-2 rounded-full border border-white/[0.07] bg-[#151A17] hover:border-white/[0.14] px-4 text-xs font-medium text-[#D7DFDA] transition-colors"
              title="Змінити сортування"
            >
              <ArrowUpDown className="h-3.5 w-3.5 text-botanical-mint shrink-0" />
              <span className="truncate">{SORT_LABELS[sortBy]}</span>
            </button>

            <button
              type="button"
              onClick={() => void loadProducts(sortBy)}
              aria-label="Оновити каталог"
              title="Оновити каталог"
              className="h-11 w-11 rounded-full border border-white/[0.07] bg-[#151A17] hover:border-white/[0.14] text-[#8D9B93] hover:text-[#F3F6F4] flex items-center justify-center transition-colors shrink-0"
            >
              <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin text-botanical-mint' : ''}`} />
            </button>
          </div>
        </div>

        {/* Filter Chips */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1 -mx-1 px-1">
          <FilterChip
            active={quickFilter === 'ALL'}
            onClick={() => setQuickFilter('ALL')}
            className="shrink-0"
          >
            Усі ({products.length})
          </FilterChip>
          <FilterChip
            active={quickFilter === 'HIGH_PROTEIN'}
            icon={<Sparkles className="h-3.5 w-3.5" />}
            onClick={() => setQuickFilter('HIGH_PROTEIN')}
            className="shrink-0"
          >
            Високий білок
          </FilterChip>
          <FilterChip
            active={quickFilter === 'LOW_CALORIE'}
            icon={<Flame className="h-3.5 w-3.5" />}
            onClick={() => setQuickFilter('LOW_CALORIE')}
            className="shrink-0"
          >
            До 150 ккал
          </FilterChip>
          <FilterChip
            active={quickFilter === 'WITH_BARCODE'}
            icon={<ScanBarcode className="h-3.5 w-3.5" />}
            onClick={() => setQuickFilter('WITH_BARCODE')}
            className="shrink-0"
          >
            Зі штрих-кодом
          </FilterChip>
        </div>
      </section>

      {/* Product Grid */}
      {isLoading && products.length === 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="h-[118px] rounded-[22px] border border-white/[0.05] bg-[#141916] animate-pulse p-4"
            />
          ))}
        </div>
      ) : loadError && products.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center space-y-3">
            <p className="text-sm text-[#F3A2A2]">{loadError}</p>
            <Button variant="secondary" onClick={() => void loadProducts(sortBy)}>
              Спробувати ще раз
            </Button>
          </CardContent>
        </Card>
      ) : filteredProducts.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center space-y-3">
            <div className="mx-auto h-12 w-12 rounded-2xl bg-[#181E1B] border border-white/[0.06] flex items-center justify-center text-[#7E8B84]">
              <Package className="h-6 w-6" />
            </div>
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-[#F3F6F4]">
                {searchQuery.trim()
                  ? `Не знайдено «${searchQuery.trim()}»`
                  : 'Продуктів за цим фільтром немає'}
              </h2>
              <p className="text-xs text-[#7E8B84]">
                Ви можете додати новий продукт із власними КБЖВ просто зараз.
              </p>
            </div>
            <div className="flex items-center justify-center gap-2 pt-1">
              {(searchQuery || quickFilter !== 'ALL') && (
                <Button
                  variant="ghost"
                  size="md"
                  onClick={() => {
                    setSearchQuery('');
                    setQuickFilter('ALL');
                  }}
                >
                  Скинути фільтри
                </Button>
              )}
              <Button
                variant="primary"
                size="md"
                icon={<Plus className="h-4 w-4" />}
                onClick={handleOpenCreate}
              >
                {searchQuery.trim() ? `Створити «${searchQuery.trim()}»` : 'Додати продукт'}
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <section aria-label="Список продуктів" className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {filteredProducts.map((product) => {
            const proKcal = Math.max(0, product.proteinPer100g) * 4;
            const fatKcal = Math.max(0, product.fatPer100g) * 9;
            const carbsKcal = Math.max(0, product.carbsPer100g) * 4;
            const totalKcal = proKcal + fatKcal + carbsKcal;
            const proPct = totalKcal > 0 ? (proKcal / totalKcal) * 100 : 0;
            const fatPct = totalKcal > 0 ? (fatKcal / totalKcal) * 100 : 0;
            const carbsPct = totalKcal > 0 ? (carbsKcal / totalKcal) * 100 : 0;

            return (
              <div
                key={product.id}
                role="button"
                tabIndex={0}
                onClick={() => handleOpenEdit(product)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleOpenEdit(product);
                  }
                }}
                className="group rounded-[22px] border border-white/[0.06] bg-[#141916] hover:bg-[#171D1A] hover:border-white/[0.13] p-4 transition-all cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#52D6A8]/50 active:scale-[0.99]"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <h2 className="text-sm sm:text-[15px] font-semibold text-[#F3F6F4] leading-snug line-clamp-2 group-hover:text-botanical-lime transition-colors">
                      {product.name}
                    </h2>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[#7E8B84]">
                      {product.brand && (
                        <span className="truncate max-w-[180px]">{product.brand}</span>
                      )}
                      {product.barcode && (
                        <span className="inline-flex items-center gap-1 font-mono text-[10px] px-1.5 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.05] text-[#9AA8A0]">
                          <ScanBarcode className="h-2.5 w-2.5 text-[#52D6A8]" />
                          {product.barcode}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <div className="text-right tabular-nums">
                      <div className="text-sm sm:text-base font-bold font-mono text-[#C8F560] leading-none">
                        {Math.round(product.caloriesPer100g)}
                      </div>
                      <div className="text-[10px] text-[#7E8B84] mt-0.5">ккал/100г</div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleOpenEdit(product);
                        }}
                        aria-label={`Редагувати ${product.name}`}
                        title="Редагувати продукт"
                        className="h-9 w-9 rounded-full border border-white/[0.07] bg-[#181E1B] text-[#9AA8A0] group-hover:text-[#F3F6F4] group-hover:border-[#C8F560]/35 flex items-center justify-center transition-colors shrink-0"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDeletingProduct(product);
                        }}
                        aria-label={`Видалити ${product.name}`}
                        title="Видалити продукт"
                        className="h-9 w-9 rounded-full border border-white/[0.07] bg-[#181E1B] text-[#9AA8A0] hover:text-[#F3A2A2] hover:border-[#E85D5D]/35 hover:bg-[#E85D5D]/10 flex items-center justify-center transition-colors shrink-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Macros Breakdown */}
                <div className="mt-3 pt-3 border-t border-white/[0.05] space-y-2">
                  <div className="grid grid-cols-3 gap-2 text-xs tabular-nums">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="h-2 w-2 rounded-full bg-[#E85D5D] shrink-0" />
                      <span className="text-[#7E8B84] text-[11px]">Б</span>
                      <span className="font-mono font-semibold text-[#E8EEEC] truncate">
                        {formatMacro(product.proteinPer100g)}г
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="h-2 w-2 rounded-full bg-[#9FE870] shrink-0" />
                      <span className="text-[#7E8B84] text-[11px]">Ж</span>
                      <span className="font-mono font-semibold text-[#E8EEEC] truncate">
                        {formatMacro(product.fatPer100g)}г
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="h-2 w-2 rounded-full bg-[#9B8AFB] shrink-0" />
                      <span className="text-[#7E8B84] text-[11px]">В</span>
                      <span className="font-mono font-semibold text-[#E8EEEC] truncate">
                        {formatMacro(product.carbsPer100g)}г
                      </span>
                    </div>
                  </div>

                  {/* Proportional 3-segment Macro Bar */}
                  <div className="h-1 w-full rounded-full bg-[#222925] overflow-hidden flex gap-[2px]">
                    {totalKcal > 0 && (
                      <>
                        {proPct > 0 && (
                          <div className="h-full bg-[#E85D5D]" style={{ width: `${proPct}%` }} />
                        )}
                        {fatPct > 0 && (
                          <div className="h-full bg-[#9FE870]" style={{ width: `${fatPct}%` }} />
                        )}
                        {carbsPct > 0 && (
                          <div className="h-full bg-[#9B8AFB]" style={{ width: `${carbsPct}%` }} />
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </section>
      )}

      <ProductFormModal
        isOpen={isFormOpen}
        product={editingProduct}
        initialName={!editingProduct ? searchQuery.trim() : undefined}
        onClose={() => {
          setIsFormOpen(false);
          setEditingProduct(null);
        }}
        onSaved={handleProductSaved}
      />

      <Modal
        isOpen={Boolean(deletingProduct)}
        onClose={() => {
          if (!isDeleting) setDeletingProduct(null);
        }}
        title="Видалити продукт?"
        description={
          deletingProduct
            ? `Ви впевнені, що хочете видалити «${deletingProduct.name}» з каталогу?`
            : undefined
        }
        maxWidth="sm"
      >
        <div className="flex items-center justify-end gap-2.5 pt-2">
          <Button
            type="button"
            variant="secondary"
            size="md"
            disabled={isDeleting}
            onClick={() => setDeletingProduct(null)}
          >
            Скасувати
          </Button>
          <Button
            type="button"
            variant="danger"
            size="md"
            loading={isDeleting}
            icon={<Trash2 className="h-4 w-4" />}
            onClick={handleConfirmDelete}
          >
            {isDeleting ? 'Видалення...' : 'Видалити'}
          </Button>
        </div>
      </Modal>
    </div>
  );
}
