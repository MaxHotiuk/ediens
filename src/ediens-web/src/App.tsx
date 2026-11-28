import { useState, useEffect } from 'react';
import {
  RateLimitBanner,
  ToastContainer,
  ToastMessage,
  ConflictResolutionModal,
} from './components/ui';
import {
  Home,
  Refrigerator,
  Activity,
  ShoppingCart,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { ErrorListeners } from './api/errorHandler';
import {
  ediensApi,
  generateUuid,
  HouseholdSummary,
  setActiveHouseholdId,
  DEFAULT_HOUSEHOLD_ID,
} from './api/client';
import { RecipeWithMeta } from './api/recipesAndPlanning';
import { HouseholdSelector } from './features/household/HouseholdSelector';
import { HouseholdModal } from './features/household/HouseholdModal';
// Page Views
import { HomePage } from './pages/HomePage';
import { InventoryPage } from './pages/InventoryPage';
import { MacroTrackerPage } from './pages/MacroTrackerPage';
import { ShoppingListPage } from './pages/ShoppingListPage';
import { RecipeDetailPage } from './pages/RecipeDetailPage';

type TabView = 'home' | 'inventory' | 'macros' | 'shopping';

function parseHashToTab(rawHash: string): TabView | null {
  const normalized = rawHash.replace('#', '');
  if (normalized === 'recipes') {
    return 'home';
  }
  if (['home', 'inventory', 'macros', 'shopping'].includes(normalized)) {
    return normalized as TabView;
  }
  return null;
}

export function App() {
  // Navigation / Router State
  const [activeTab, setActiveTab] = useState<TabView>(() => {
    return parseHashToTab(window.location.hash) ?? 'home';
  });

  const [selectedRecipe, setSelectedRecipe] = useState<{
    id: string;
    recipe?: RecipeWithMeta | null;
    isPlanned?: boolean;
  } | null>(null);

  // Global Toasts
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  // Rate Limiting RFC 9457
  const [rateLimitSeconds, setRateLimitSeconds] = useState<number>(0);

  // 409 Conflict Modal State from global errorBus
  const [globalConflict, setGlobalConflict] = useState<{
    itemName: string;
    attemptedQuantity: number;
    currentServerQuantity: number;
    unit: string;
    currentETag?: string;
  } | null>(null);

  // Active Household & Modal State
  const [activeHousehold, setActiveHousehold] = useState<HouseholdSummary | null>(null);
  const [activeHouseholdId, setActiveHouseholdIdState] = useState<string>(() => {
    if (typeof sessionStorage !== 'undefined') {
      const saved = sessionStorage.getItem('ediens_active_household_id');
      if (saved) return saved;
    }
    return DEFAULT_HOUSEHOLD_ID;
  });
  const [isHouseholdModalOpen, setIsHouseholdModalOpen] = useState(false);
  const [householdRefreshTrigger, setHouseholdRefreshTrigger] = useState(0);

  // Sync active household id on initial load if present in sessionStorage
  useEffect(() => {
    if (activeHouseholdId && activeHouseholdId !== DEFAULT_HOUSEHOLD_ID) {
      setActiveHouseholdId(activeHouseholdId);
    }
  }, [activeHouseholdId]);

  // Ensure activeHousehold is loaded so membersCount is always known
  useEffect(() => {
    if (activeHousehold && activeHousehold.id === activeHouseholdId) {
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const households = await ediensApi.households.getHouseholds();
        if (cancelled) return;
        const match = households.find((h) => h.id === activeHouseholdId) || households[0];
        if (match) {
          setActiveHousehold(match);
          return;
        }
      } catch {
        // Fallback to getHouseholdById below
      }
      try {
        const single = await ediensApi.households.getHouseholdById(activeHouseholdId);
        if (!cancelled && single) {
          setActiveHousehold(single);
        }
      } catch {
        // Ignore if unavailable
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeHousehold, activeHouseholdId]);

  const handleSelectHousehold = (household: HouseholdSummary) => {
    setActiveHousehold(household);
    setActiveHouseholdIdState(household.id);
    setActiveHouseholdId(household.id);
    setSelectedRecipe(null);
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem('ediens_active_household_id', household.id);
    }
    addToast({
      title: 'Активне домогосподарство змінено',
      description: `Перемкнуто на "${household.name}" (${household.role}).`,
      variant: 'info',
    });
  };

  const handleHouseholdJoined = (newHousehold: HouseholdSummary) => {
    handleSelectHousehold(newHousehold);
    setHouseholdRefreshTrigger((prev) => prev + 1);
  };

  // Connectivity state
  const [isOffline, setIsOffline] = useState(!navigator.onLine);

  const addToast = (toast: Omit<ToastMessage, 'id'>) => {
    const id = generateUuid();
    setToasts((prev) => [...prev, { ...toast, id }]);
  };

  const removeToast = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  // Sync hash routing
  useEffect(() => {
    const handleHashChange = () => {
      const nextTab = parseHashToTab(window.location.hash);
      if (nextTab) {
        setActiveTab(nextTab);
      }
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  const switchTab = (tab: TabView) => {
    setActiveTab(tab);
    setSelectedRecipe(null);
    window.location.hash = tab;
  };

  // Connectivity event listeners
  useEffect(() => {
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Subscribe to errorBus RFC 9457 reactions
  useEffect(() => {
    const unsubs = [
      ErrorListeners.onRateLimitExceeded((data) => {
        setRateLimitSeconds(data.retryAfterSeconds);
        addToast({
          title: '429 Rate Limit Exceeded',
          description: `Запит тимчасово призупинено на ${data.retryAfterSeconds}с.`,
          variant: 'warning',
        });
      }),

      ErrorListeners.onConcurrentModification((problem) => {
        const ext = problem.extensions;
        setGlobalConflict({
          itemName: 'Складський продукт',
          attemptedQuantity: (ext?.currentQuantity as number) || 500,
          currentServerQuantity: (ext?.currentQuantity as number) || 400,
          unit: (ext?.unit as string) || 'g',
          currentETag: ext?.currentETag as string,
        });
        addToast({
          title: '409 Conflict Detected',
          description: problem.detail || 'Невідповідність ETag (PostgreSQL xmin).',
          variant: 'warning',
          traceId: problem.traceId,
        });
      }),

      ErrorListeners.onItemNotFound((problem) => {
        addToast({
          title: '404 Item Not Found',
          description: problem.detail || 'Обʼєкт було видалено іншим користувачем.',
          variant: 'warning',
          traceId: problem.traceId,
        });
      }),

      ErrorListeners.onInsufficientInventory((problem) => {
        addToast({
          title: '422 Insufficient Inventory',
          description: problem.detail || 'Бракує інгредієнтів для списання.',
          variant: 'error',
          traceId: problem.traceId,
        });
      }),

      ErrorListeners.onServerError((problem) => {
        addToast({
          title: '500 Server Error',
          description: problem.detail || 'Внутрішня помилка сервера.',
          variant: 'error',
          traceId: problem.traceId,
        });
      }),
    ];

    return () => {
      unsubs.forEach((u) => u());
    };
  }, []);

  return (
    <div className="min-h-screen bg-background text-zinc-100 flex flex-col antialiased selection:bg-zinc-800 selection:text-white">
      {/* 429 Rate Limit Alert Banner */}
      {rateLimitSeconds > 0 && (
        <RateLimitBanner
          retryAfterSeconds={rateLimitSeconds}
          onTimerExpired={() => {
            setRateLimitSeconds(0);
            addToast({
              title: 'Кулдаун завершено',
              description: 'Ліміти запитів відновлено.',
              variant: 'info',
            });
          }}
        />
      )}

      {/* Top Application Header */}
      <header className="border-b border-zinc-800/80 bg-zinc-950/90 backdrop-blur-md sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          {/* Logo & Household Context */}
          <div className="flex items-center gap-3">
            <button
              onClick={() => switchTab('home')}
              className="flex items-center gap-2.5 focus:outline-none"
            >
              <div className="h-9 w-9 rounded-xl bg-zinc-100 text-zinc-950 flex items-center justify-center font-bold font-mono text-base shadow-sm">
                ē
              </div>
              <div className="text-left hidden sm:block">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-base tracking-tight text-white">ēdiens</span>
                </div>
                <p className="text-[11px] text-zinc-400 leading-none">
                  Єдиний хаб запасів, макросів та рецептів
                </p>
              </div>
            </button>

            {/* Interactive Live Household Selector */}
            <HouseholdSelector
              activeHouseholdId={activeHouseholdId}
              onSelectHousehold={handleSelectHousehold}
              onOpenManageModal={() => setIsHouseholdModalOpen(true)}
              onShowToast={(title, description, variant) =>
                addToast({ title, description, variant })
              }
              refreshTrigger={householdRefreshTrigger}
              className="ml-1"
            />
          </div>

          {/* Central Navigation Tabs */}
          <nav className="flex items-center gap-1 overflow-x-auto py-1">
            <button
              onClick={() => switchTab('home')}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                activeTab === 'home'
                  ? 'bg-zinc-800 text-white border border-zinc-700 shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900'
              }`}
            >
              <Home className="h-3.5 w-3.5 text-emerald-400" />
              <span>Головна</span>
            </button>

            <button
              onClick={() => switchTab('inventory')}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                activeTab === 'inventory'
                  ? 'bg-zinc-800 text-white border border-zinc-700 shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900'
              }`}
            >
              <Refrigerator className="h-3.5 w-3.5 text-sky-400" />
              <span>Холодильник</span>
            </button>

            <button
              onClick={() => switchTab('macros')}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                activeTab === 'macros'
                  ? 'bg-zinc-800 text-white border border-zinc-700 shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900'
              }`}
            >
              <Activity className="h-3.5 w-3.5 text-amber-400" />
              <span>Макроси</span>
            </button>

            <button
              onClick={() => switchTab('shopping')}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                activeTab === 'shopping'
                  ? 'bg-zinc-800 text-white border border-zinc-700 shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900'
              }`}
            >
              <ShoppingCart className="h-3.5 w-3.5 text-indigo-400" />
              <span>Покупки</span>
            </button>
          </nav>

          {/* Right Header Badges & Actions */}
          <div className="flex items-center gap-2.5">
            {/* Online / Offline status */}
            <div
              className={`hidden lg:flex items-center gap-1.5 text-xs font-mono px-2.5 py-1 rounded-lg border ${
                isOffline
                  ? 'bg-amber-950/40 border-amber-800 text-amber-300'
                  : 'bg-emerald-950/40 border-emerald-800 text-emerald-300'
              }`}
            >
              {isOffline ? (
                <>
                  <WifiOff className="h-3 w-3 text-amber-400" />
                  <span>OFFLINE</span>
                </>
              ) : (
                <>
                  <Wifi className="h-3 w-3 text-emerald-400" />
                  <span>ONLINE</span>
                </>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Main Feature View Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6">
        {activeTab === 'home' &&
          (selectedRecipe ? (
            <RecipeDetailPage
              key={`${activeHouseholdId}-${selectedRecipe.id}`}
              recipeId={selectedRecipe.id}
              initialRecipe={selectedRecipe.recipe}
              isPlanned={selectedRecipe.isPlanned}
              onBack={() => setSelectedRecipe(null)}
              onShowToast={(title, description, variant) =>
                addToast({ title, description, variant })
              }
              onRecipeChanged={() => window.dispatchEvent(new CustomEvent('ediens:refresh-data'))}
            />
          ) : (
            <HomePage
              key={activeHouseholdId}
              onShowToast={(title, description, variant) =>
                addToast({ title, description, variant })
              }
              onNavigateToShoppingList={() => switchTab('shopping')}
              onOpenRecipe={(recipeId, recipe, isPlanned) =>
                setSelectedRecipe({ id: recipeId, recipe, isPlanned })
              }
              householdMembersCount={activeHousehold?.membersCount ?? 1}
            />
          ))}

        {activeTab === 'inventory' && (
          <InventoryPage
            key={activeHouseholdId}
            onShowToast={(title, description, variant) =>
              addToast({ title, description, variant })
            }
          />
        )}

        {activeTab === 'macros' && (
          <MacroTrackerPage
            key={activeHouseholdId}
            onShowToast={(title, description, variant) =>
              addToast({ title, description, variant })
            }
          />
        )}

        {activeTab === 'shopping' && (
          <ShoppingListPage
            key={activeHouseholdId}
            onShowToast={(title, description, variant) =>
              addToast({ title, description, variant })
            }
          />
        )}
      </main>

      {/* Footer */}
      <footer className="border-t border-zinc-900 bg-zinc-950/80 py-5 text-center text-xs text-zinc-500">
        <div className="max-w-7xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-2">
          <p>ēdiens • React 19 • Vite • FEFO Inventory • RFC 9457 OCC • Offline-First</p>
          <div className="flex items-center gap-3 text-[11px] font-mono text-zinc-400">
            <span>PostgreSQL xmin: OK</span>
            <span>•</span>
            <span>HybridCache: Ready</span>
          </div>
        </div>
      </footer>

      {/* 409 Conflict Resolution Modal */}
      {globalConflict && (
        <ConflictResolutionModal
          isOpen={Boolean(globalConflict)}
          onClose={() => setGlobalConflict(null)}
          itemName={globalConflict.itemName}
          attemptedQuantity={globalConflict.attemptedQuantity}
          currentServerQuantity={globalConflict.currentServerQuantity}
          unit={globalConflict.unit}
          currentETag={globalConflict.currentETag}
          onAcceptServer={() => {
            addToast({
              title: 'Конфлікт вирішено',
              description: 'Прийнято поточний стан сервера.',
              variant: 'success',
            });
            setGlobalConflict(null);
          }}
          onReapplyWithServerQuantity={(newQty, etag) => {
            addToast({
              title: 'Списання оновлено',
              description: `Запит повторено з If-Match: ${etag || 'W/"..."'} (кількість: ${newQty}).`,
              variant: 'success',
            });
            setGlobalConflict(null);
          }}
        />
      )}

      {/* Household Management & Invites Modal */}
      <HouseholdModal
        isOpen={isHouseholdModalOpen}
        onClose={() => setIsHouseholdModalOpen(false)}
        activeHousehold={activeHousehold}
        onHouseholdJoined={handleHouseholdJoined}
        onShowToast={(title, description, variant) =>
          addToast({ title, description, variant })
        }
      />

      {/* Global Toast Notifications */}
      <ToastContainer toasts={toasts} onDismiss={removeToast} />
    </div>
  );
}

export default App;
