import { useState, useEffect, useCallback } from 'react';
import { Loader2 } from 'lucide-react';
import {
  RateLimitBanner,
  ToastContainer,
  ToastMessage,
  ToastVariant,
} from './components/ui';
import {
  AppShell as LayoutShell,
  AppTab,
  QuickActionType,
} from './components/layout';
import { ErrorListeners } from './api/errorHandler';
import { generateUuid } from './api/client';
import { HouseholdSummary, PreparedDishDto } from './types/api';
import { RecipeWithMeta } from './api/recipesAndPlanning';
import { HouseholdSelector } from './features/household/HouseholdSelector';
import { HouseholdModal } from './features/household/HouseholdModal';
import { AccountModal, AuthProvider, AuthPage, useAuth } from './features/auth';
import { HomePage } from './pages/HomePage';
import { InventoryPage } from './pages/InventoryPage';
import { MacroTrackerPage } from './pages/MacroTrackerPage';
import { ShoppingListPage } from './pages/ShoppingListPage';
import { ProductsPage } from './pages/ProductsPage';
import { RecipeDetailPage } from './pages/RecipeDetailPage';
import { PreparedDishDetailPage } from './pages/PreparedDishDetailPage';

const QUICK_ACTION_TAB_MAP: Record<QuickActionType, AppTab> = {
  'log-meal': 'macros',
  'add-inventory': 'inventory',
  'create-recipe': 'home',
  'add-shopping': 'shopping',
};

function parseHashRoute(
  rawHash: string,
  rawPathname = ''
): { tab: AppTab | null; recipeId: string | null; preparedDishId: string | null } {
  const normalized = rawHash.replace(/^#\/?/, '');
  if (normalized.startsWith('recipe/')) {
    const recipeId = normalized.slice('recipe/'.length).trim();
    return { tab: 'home', recipeId: recipeId || null, preparedDishId: null };
  }
  if (normalized.startsWith('prepared/')) {
    const preparedDishId = normalized.slice('prepared/'.length).trim();
    return { tab: 'home', recipeId: null, preparedDishId: preparedDishId || null };
  }
  if (
    normalized === 'home' ||
    normalized === 'inventory' ||
    normalized === 'macros' ||
    normalized === 'shopping' ||
    normalized === 'products'
  ) {
    return { tab: normalized, recipeId: null, preparedDishId: null };
  }
  if (rawPathname.startsWith('/prepared/')) {
    const preparedDishId = rawPathname.slice('/prepared/'.length).trim();
    if (preparedDishId) {
      return { tab: 'home', recipeId: null, preparedDishId };
    }
  }
  return { tab: null, recipeId: null, preparedDishId: null };
}

function AuthenticatedWorkspace() {
  const {
    status,
    user,
    activeHousehold,
    activeHouseholdId,
    setActiveHouseholdId,
    refreshHouseholds,
    logout,
  } = useAuth();

  const [activeTab, setActiveTab] = useState<AppTab>(() => {
    return parseHashRoute(window.location.hash, window.location.pathname).tab ?? 'home';
  });

  const [selectedRecipe, setSelectedRecipe] = useState<{
    id: string;
    recipe?: RecipeWithMeta | null;
    isPlanned?: boolean;
  } | null>(() => {
    const initial = parseHashRoute(window.location.hash, window.location.pathname);
    return initial.recipeId ? { id: initial.recipeId } : null;
  });

  const [selectedPreparedDish, setSelectedPreparedDish] = useState<{
    id: string;
    dish?: PreparedDishDto | null;
  } | null>(() => {
    const initial = parseHashRoute(window.location.hash, window.location.pathname);
    return initial.preparedDishId ? { id: initial.preparedDishId } : null;
  });

  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [rateLimitSeconds, setRateLimitSeconds] = useState<number>(0);
  const [isHouseholdModalOpen, setIsHouseholdModalOpen] = useState(false);
  const [isAccountModalOpen, setIsAccountModalOpen] = useState(false);
  const [householdRefreshTrigger, setHouseholdRefreshTrigger] = useState(0);

  const addToast = useCallback((toast: Omit<ToastMessage, 'id'>) => {
    const id = generateUuid();
    setToasts((prev) => [...prev, { ...toast, id }]);
  }, []);

  const showToast = useCallback(
    (title: string, description: string, variant?: ToastVariant) => {
      addToast({ title, description, variant });
    },
    [addToast]
  );

  const removeToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const handleSelectHousehold = useCallback(
    (household: HouseholdSummary) => {
      if (household.id === activeHouseholdId) {
        return;
      }
      setActiveHouseholdId(household.id);
      setSelectedRecipe(null);
      setSelectedPreparedDish(null);
      addToast({
        title: 'Активне домогосподарство змінено',
        description: `Перемкнуто на «${household.name}».`,
        variant: 'info',
      });
    },
    [activeHouseholdId, setActiveHouseholdId, addToast]
  );

  const handleHouseholdJoined = useCallback(
    async (newHousehold: HouseholdSummary) => {
      setActiveHouseholdId(newHousehold.id);
      setSelectedRecipe(null);
      setSelectedPreparedDish(null);
      setHouseholdRefreshTrigger((prev) => prev + 1);
      await refreshHouseholds().catch(() => undefined);
    },
    [setActiveHouseholdId, refreshHouseholds]
  );

  const handleHouseholdUpdated = useCallback(async () => {
    setHouseholdRefreshTrigger((prev) => prev + 1);
    await refreshHouseholds().catch(() => undefined);
  }, [refreshHouseholds]);

  const handleHouseholdRemoved = useCallback(async () => {
    setSelectedRecipe(null);
    setSelectedPreparedDish(null);
    setHouseholdRefreshTrigger((prev) => prev + 1);
    await refreshHouseholds().catch(() => undefined);
  }, [refreshHouseholds]);

  const handleLogout = useCallback(async () => {
    setSelectedRecipe(null);
    setSelectedPreparedDish(null);
    setIsHouseholdModalOpen(false);
    setRateLimitSeconds(0);
    setToasts([]);
    await logout();
  }, [logout]);

  useEffect(() => {
    const handleHashChange = () => {
      const parsed = parseHashRoute(window.location.hash, window.location.pathname);
      if (parsed.tab) {
        setActiveTab(parsed.tab);
      }
      if (parsed.recipeId) {
        setSelectedPreparedDish(null);
        setSelectedRecipe((prev) =>
          prev?.id === parsed.recipeId ? prev : { id: parsed.recipeId! }
        );
      } else if (parsed.preparedDishId) {
        setSelectedRecipe(null);
        setSelectedPreparedDish((prev) =>
          prev?.id === parsed.preparedDishId ? prev : { id: parsed.preparedDishId! }
        );
      } else if (parsed.tab) {
        setSelectedRecipe(null);
        setSelectedPreparedDish(null);
      }
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  const switchTab = useCallback((tab: AppTab) => {
    setActiveTab(tab);
    setSelectedRecipe(null);
    setSelectedPreparedDish(null);
    window.location.hash = tab;
  }, []);

  const handleQuickAction = useCallback(
    (action: QuickActionType) => {
      const targetTab = QUICK_ACTION_TAB_MAP[action];
      switchTab(targetTab);
      window.setTimeout(() => {
        window.dispatchEvent(
          new CustomEvent('ediens:quick-action', { detail: { action } })
        );
      }, 60);
    },
    [switchTab]
  );

  const handleOpenRecipe = useCallback(
    (recipeId: string, recipe?: RecipeWithMeta | null, isPlanned?: boolean) => {
      setSelectedPreparedDish(null);
      setSelectedRecipe({ id: recipeId, recipe, isPlanned });
      window.location.hash = `recipe/${recipeId}`;
    },
    []
  );

  const handleBackFromRecipe = useCallback(() => {
    setSelectedRecipe(null);
    window.location.hash = 'home';
  }, []);

  const handleOpenPreparedDish = useCallback((dish: PreparedDishDto) => {
    setSelectedRecipe(null);
    setSelectedPreparedDish({ id: dish.id, dish });
    window.location.hash = `prepared/${dish.id}`;
  }, []);

  const handleBackFromPreparedDish = useCallback(() => {
    setSelectedPreparedDish(null);
    window.location.hash = 'home';
  }, []);

  const handleRateLimitExpired = useCallback(() => {
    setRateLimitSeconds(0);
    addToast({
      title: 'Обмеження знято',
      description: 'Можна продовжувати роботу.',
      variant: 'info',
    });
  }, [addToast]);

  useEffect(() => {
    if (status !== 'authenticated') {
      return;
    }

    const unsubs = [
      ErrorListeners.onRateLimitExceeded((data) => {
        setRateLimitSeconds(data.retryAfterSeconds);
        addToast({
          title: 'Забагато запитів',
          description: `Будь ласка, зачекайте ${data.retryAfterSeconds} с перед наступною спробою.`,
          variant: 'warning',
        });
      }),

      ErrorListeners.onConcurrentModification((problem) => {
        addToast({
          title: 'Дані було оновлено',
          description:
            problem.detail || 'Цей запис уже змінив інший учасник домогосподарства.',
          variant: 'warning',
          traceId: problem.traceId,
        });
      }),

      ErrorListeners.onHouseholdAccessDenied((problem) => {
        refreshHouseholds().catch(() => undefined);
        addToast({
          title: 'Доступ обмежено',
          description:
            problem.detail ||
            'У вас немає прав для цієї дії в обраному домогосподарстві.',
          variant: 'error',
          traceId: problem.traceId,
        });
      }),

      ErrorListeners.onItemNotFound((problem) => {
        addToast({
          title: 'Запис не знайдено',
          description: problem.detail || 'Обʼєкт уже було видалено або переміщено.',
          variant: 'warning',
          traceId: problem.traceId,
        });
      }),

      ErrorListeners.onInsufficientInventory((problem) => {
        addToast({
          title: 'Недостатньо запасів',
          description: problem.detail || 'На складі бракує потрібної кількості продуктів.',
          variant: 'error',
          traceId: problem.traceId,
        });
      }),

      ErrorListeners.onServerError((problem) => {
        addToast({
          title: 'Помилка сервера',
          description: problem.detail || 'Виникла тимчасова помилка. Спробуйте ще раз.',
          variant: 'error',
          traceId: problem.traceId,
        });
      }),

      ErrorListeners.onServiceUnavailable((problem) => {
        addToast({
          title: 'Зовнішній сервіс недоступний',
          description:
            problem.detail ||
            'Сервіс тимчасово не відповідає. Ви можете ввести дані вручну.',
          variant: 'warning',
          traceId: problem.traceId,
        });
      }),
    ];

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [status, addToast, refreshHouseholds]);

  if (status === 'loading') {
    return (
      <div className="min-h-screen bg-[#0A0D0B] text-[#F3F6F4] obsidian-ambient-glow flex items-center justify-center p-4">
        <div className="flex flex-col items-center gap-3.5 text-[#7E8B84] animate-fade-in">
          <div className="h-12 w-12 rounded-2xl bg-[#181E1B] border border-white/[0.08] flex items-center justify-center font-bold font-mono text-xl text-[#C8F560] shadow-[0_14px_40px_-10px_rgba(82,214,168,0.22)]">
            ē
          </div>
          <div className="flex items-center gap-2 text-xs font-medium text-[#A8B5AE]">
            <Loader2 className="h-4 w-4 animate-spin text-[#52D6A8]" />
            <span>Завантаження сесії...</span>
          </div>
        </div>
      </div>
    );
  }

  if (status === 'unauthenticated') {
    return (
      <>
        <AuthPage />
        <AccountModal
        isOpen={isAccountModalOpen}
        onClose={() => setIsAccountModalOpen(false)}
        onLogout={handleLogout}
        onShowToast={showToast}
      />

      <ToastContainer toasts={toasts} onDismiss={removeToast} />
      </>
    );
  }

  return (
    <>
      <LayoutShell
        activeTab={activeTab}
        onSelectTab={switchTab}
        onQuickAction={handleQuickAction}
        userEmail={user?.email}
        userDisplayName={user?.displayName}
        householdSlot={
          <HouseholdSelector
            activeHouseholdId={activeHouseholdId}
            onSelectHousehold={handleSelectHousehold}
            onOpenManageModal={() => setIsHouseholdModalOpen(true)}
            onShowToast={showToast}
            refreshTrigger={householdRefreshTrigger}
          />
        }
        onEditProfile={() => setIsAccountModalOpen(true)}
        onLogout={handleLogout}
        topBanner={
          rateLimitSeconds > 0 ? (
            <RateLimitBanner
              retryAfterSeconds={rateLimitSeconds}
              onTimerExpired={handleRateLimitExpired}
            />
          ) : undefined
        }
        hideChrome={Boolean(selectedRecipe || selectedPreparedDish)}
      >
        {activeTab === 'home' &&
          (selectedRecipe ? (
            <RecipeDetailPage
              key={`${activeHouseholdId}-${selectedRecipe.id}`}
              recipeId={selectedRecipe.id}
              initialRecipe={selectedRecipe.recipe}
              isPlanned={selectedRecipe.isPlanned}
              onBack={handleBackFromRecipe}
              onShowToast={showToast}
              onRecipeChanged={() => window.dispatchEvent(new CustomEvent('ediens:refresh-data'))}
            />
          ) : selectedPreparedDish ? (
            <PreparedDishDetailPage
              key={`${activeHouseholdId}-${selectedPreparedDish.id}`}
              dishId={selectedPreparedDish.id}
              initialDish={selectedPreparedDish.dish}
              onBack={handleBackFromPreparedDish}
              onShowToast={showToast}
              onDishChanged={() => window.dispatchEvent(new CustomEvent('ediens:refresh-data'))}
            />
          ) : (
            <HomePage
              key={activeHouseholdId}
              onShowToast={showToast}
              onNavigateToShoppingList={() => switchTab('shopping')}
              onNavigateToInventory={() => switchTab('inventory')}
              onNavigateToMacros={() => switchTab('macros')}
              onOpenRecipe={handleOpenRecipe}
              onOpenPreparedDish={handleOpenPreparedDish}
              householdMembersCount={activeHousehold?.membersCount ?? 1}
            />
          ))}

        {activeTab === 'inventory' && (
          <InventoryPage key={activeHouseholdId} onShowToast={showToast} />
        )}

        {activeTab === 'macros' && (
          <MacroTrackerPage key={activeHouseholdId} onShowToast={showToast} />
        )}

        {activeTab === 'shopping' && (
          <ShoppingListPage key={activeHouseholdId} onShowToast={showToast} />
        )}

        {activeTab === 'products' && <ProductsPage onShowToast={showToast} />}
      </LayoutShell>

      <HouseholdModal
        isOpen={isHouseholdModalOpen}
        onClose={() => setIsHouseholdModalOpen(false)}
        activeHousehold={activeHousehold}
        currentUserId={user?.id}
        onHouseholdJoined={handleHouseholdJoined}
        onHouseholdCreated={handleHouseholdJoined}
        onHouseholdUpdated={handleHouseholdUpdated}
        onHouseholdDeleted={handleHouseholdRemoved}
        onHouseholdLeft={handleHouseholdRemoved}
        onShowToast={showToast}
      />

      <AccountModal
        isOpen={isAccountModalOpen}
        onClose={() => setIsAccountModalOpen(false)}
        onLogout={handleLogout}
        onShowToast={showToast}
      />

      <ToastContainer toasts={toasts} onDismiss={removeToast} />
    </>
  );
}

export function App() {
  return (
    <AuthProvider>
      <AuthenticatedWorkspace />
    </AuthProvider>
  );
}

export default App;
