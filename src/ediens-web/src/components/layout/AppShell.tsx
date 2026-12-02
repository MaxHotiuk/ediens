import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Home,
  LogOut,
  Pencil,
  Plus,
  Refrigerator,
  ShoppingCart,
} from 'lucide-react';
import { ediensApi } from '../../api/client';
import { MacroProgress } from '../../types/api';
import { SegmentedNutritionArc } from '../viz/SegmentedNutritionArc';
import { MacroDotSummary } from '../viz/MacroDotSummary';
import { QuickActionSheet, QuickActionType } from './QuickActionSheet';
import { formatMacroNumber, formatRemainingText } from '../../features/macros/macroUtils';
import { cn } from '../../lib/utils';

export type AppTab = 'home' | 'inventory' | 'macros' | 'shopping' | 'products';

export interface AppShellProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  onQuickAction?: (action: QuickActionType) => void;
  macroProgress?: MacroProgress | null;
  userEmail?: string | null;
  userDisplayName?: string | null;
  householdSlot?: React.ReactNode;
  onEditProfile?: () => void;
  onLogout?: () => void;
  topBanner?: React.ReactNode;
  hideChrome?: boolean;
  children: React.ReactNode;
}

interface NavDestination {
  id: AppTab;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_DESTINATIONS: NavDestination[] = [
  { id: 'home', label: 'Головна', shortLabel: 'Головна', icon: Home },
  { id: 'inventory', label: 'Запаси', shortLabel: 'Запаси', icon: Refrigerator },
  { id: 'macros', label: 'Макроси', shortLabel: 'Макроси', icon: Activity },
  { id: 'shopping', label: 'Покупки', shortLabel: 'Покупки', icon: ShoppingCart },
];

function getUserInitials(displayName?: string | null, email?: string | null): string {
  const source = (displayName || email || 'Ē').trim();
  if (!source) return 'Ē';
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

const MOBILE_MACROS_EXPANDED_KEY = 'ediens:home:mobile-macros-expanded';

const MOBILE_MACRO_ITEMS = [
  { key: 'protein', label: 'Білки', color: '#E85D5D' },
  { key: 'carbs', label: 'Вуглеводи', color: '#9B8AFB' },
  { key: 'fat', label: 'Жири', color: '#9FE870' },
] as const;

export function AppShell({
  activeTab,
  onSelectTab,
  onQuickAction,
  macroProgress: macroProgressProp,
  userEmail,
  userDisplayName,
  householdSlot,
  onEditProfile,
  onLogout,
  topBanner,
  hideChrome = false,
  children,
}: AppShellProps) {
  const [isQuickSheetOpen, setIsQuickSheetOpen] = useState(false);
  const [accountMenuLocation, setAccountMenuLocation] = useState<'sidebar' | 'mobile' | null>(null);
  const sidebarAccountRef = useRef<HTMLDivElement>(null);
  const mobileAccountRef = useRef<HTMLDivElement>(null);
  const [arcMode, setArcMode] = useState<'remaining' | 'consumed'>('remaining');
  const [fetchedMacroProgress, setFetchedMacroProgress] = useState<MacroProgress | null>(null);
  const [isMobileMacrosExpanded, setIsMobileMacrosExpanded] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(MOBILE_MACROS_EXPANDED_KEY) === 'true';
    } catch {
      return false;
    }
  });

  const toggleMobileMacrosExpanded = () => {
    setIsMobileMacrosExpanded((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(MOBILE_MACROS_EXPANDED_KEY, String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const shouldFetchProgress = macroProgressProp === undefined;

  const loadMacroProgress = useCallback(async () => {
    if (!shouldFetchProgress) return;
    try {
      const progress = await ediensApi.nutrition.getProgress();
      setFetchedMacroProgress(progress);
    } catch {
      // Non-blocking: sidebar widget falls back to zero state if offline/unauthenticated
    }
  }, [shouldFetchProgress]);

  useEffect(() => {
    if (!shouldFetchProgress) return;

    loadMacroProgress();

    const handleRefresh = () => {
      void loadMacroProgress();
    };

    window.addEventListener('ediens:refresh-data', handleRefresh);
    window.addEventListener('ediens:macros-updated', handleRefresh);
    window.addEventListener('focus', handleRefresh);

    return () => {
      window.removeEventListener('ediens:refresh-data', handleRefresh);
      window.removeEventListener('ediens:macros-updated', handleRefresh);
      window.removeEventListener('focus', handleRefresh);
    };
  }, [shouldFetchProgress, loadMacroProgress]);

  const macroProgress =
    macroProgressProp !== undefined ? macroProgressProp : fetchedMacroProgress;

  const caloriesCurrent = macroProgress?.calories?.current ?? 0;
  const caloriesTarget = macroProgress?.calories?.target ?? 0;
  const proteinCurrent = macroProgress?.protein?.current ?? 0;
  const carbsCurrent = macroProgress?.carbs?.current ?? 0;
  const fatCurrent = macroProgress?.fat?.current ?? 0;

  const isOverTarget = caloriesTarget > 0 && caloriesCurrent > caloriesTarget;
  const remainingCalories = Math.max(0, Math.round(caloriesTarget - caloriesCurrent));
  const overCalories = Math.max(0, Math.round(caloriesCurrent - caloriesTarget));
  const progressPercent =
    caloriesTarget > 0
      ? Math.min(100, Math.max(0, Math.round((caloriesCurrent / caloriesTarget) * 100)))
      : 0;

  const userLabel = userDisplayName || userEmail || 'Користувач';
  const userInitials = getUserInitials(userDisplayName, userEmail);

  useEffect(() => {
    if (!accountMenuLocation) return;

    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      const insideSidebar = sidebarAccountRef.current?.contains(target);
      const insideMobile = mobileAccountRef.current?.contains(target);
      if (!insideSidebar && !insideMobile) {
        setAccountMenuLocation(null);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setAccountMenuLocation(null);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [accountMenuLocation]);

  const renderAccountMenu = (placement: 'up' | 'down') => (
    <div
      role="menu"
      aria-label="Меню облікового запису"
      className={cn(
        'absolute z-50 rounded-2xl border border-white/[0.08] bg-[#141916]/95 backdrop-blur-2xl shadow-[0_18px_48px_-12px_rgba(0,0,0,0.85)] p-1.5 animate-fade-in',
        placement === 'up' ? 'bottom-full mb-2 left-0 right-0' : 'top-full mt-2 right-0 w-60'
      )}
    >
      <div className="px-3 py-2 border-b border-white/[0.06] mb-1">
        <div className="text-xs font-semibold text-botanical-mist truncate">
          {userDisplayName || 'Обліковий запис'}
        </div>
        {userEmail && (
          <div className="text-[11px] text-botanical-sage truncate">{userEmail}</div>
        )}
      </div>

      {onEditProfile && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            setAccountMenuLocation(null);
            onEditProfile();
          }}
          className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-botanical-mist hover:bg-white/[0.06] transition-colors text-left"
        >
          <Pencil className="h-3.5 w-3.5 text-botanical-mint shrink-0" />
          <span>Редагувати дані</span>
        </button>
      )}

      {onLogout && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            setAccountMenuLocation(null);
            onLogout();
          }}
          className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-[#F3A2A2] hover:bg-[#E85D5D]/15 transition-colors text-left"
        >
          <LogOut className="h-3.5 w-3.5 shrink-0" />
          <span>Вийти</span>
        </button>
      )}
    </div>
  );

  const handleSelectQuickAction = (action: QuickActionType) => {
    onQuickAction?.(action);
  };

  const renderDockButton = (item: NavDestination) => {
    const Icon = item.icon;
    const isActive = activeTab === item.id;

    return (
      <button
        key={item.id}
        type="button"
        onClick={() => onSelectTab(item.id)}
        aria-current={isActive ? 'page' : undefined}
        className={`flex flex-col items-center justify-center gap-1 py-1.5 rounded-full transition-colors ${
          isActive
            ? 'text-botanical-mist'
            : 'text-botanical-sage hover:text-botanical-mist'
        }`}
      >
        <div
          className={`flex items-center justify-center h-7 w-10 rounded-full transition-colors ${
            isActive ? 'bg-botanical-lime/15 text-botanical-lime' : ''
          }`}
        >
          <Icon className="h-[18px] w-[18px]" />
        </div>
        <span className="text-[10px] font-medium leading-none tracking-tight">
          {item.shortLabel}
        </span>
      </button>
    );
  };

  return (
    <div className="min-h-[100dvh] overflow-x-clip bg-obsidian-canvas text-botanical-mist obsidian-ambient-glow flex flex-col">
      {/* Optional Top Alert Banner (e.g. RateLimitBanner) */}
      {topBanner && <div className="sticky top-0 z-50">{topBanner}</div>}

      {/* Desktop Left Floating Rail (lg+) */}
      <aside
        aria-label="Основна навігація"
        className="hidden lg:flex lg:flex-col lg:fixed lg:inset-y-4 lg:left-4 lg:w-64 z-30 rounded-card obsidian-glass p-3.5 justify-between gap-4 overflow-y-auto overscroll-contain"
      >
        <div className="space-y-5">
          {/* Brand Header -> Products Catalog */}
          <button
            type="button"
            onClick={() => onSelectTab('products')}
            aria-label="Каталог продуктів"
            aria-current={activeTab === 'products' ? 'page' : undefined}
            title="Каталог продуктів"
            className={cn(
              'w-full flex items-center gap-3 px-2 py-1.5 rounded-2xl border transition-all text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[#52D6A8]/50',
              activeTab === 'products'
                ? 'bg-obsidian-elevated border-botanical-lime/30 shadow-sm'
                : 'border-transparent hover:bg-white/[0.03]'
            )}
          >
            <div
              className={cn(
                'h-9 w-9 rounded-2xl border flex items-center justify-center font-bold font-mono text-base text-botanical-lime shadow-sm shrink-0 transition-colors',
                activeTab === 'products'
                  ? 'bg-botanical-lime/15 border-botanical-lime/45'
                  : 'bg-obsidian-elevated border-white/[0.08]'
              )}
            >
              ē
            </div>
            <div className="min-w-0 flex-1">
              <div className="font-bold text-base tracking-tight text-botanical-mist leading-none">
                ēdiens
              </div>
              <div className="text-[10px] font-semibold uppercase tracking-widest text-botanical-sage mt-1 truncate">
                {activeTab === 'products' ? 'КАТАЛОГ ПРОДУКТІВ' : 'КУХОННИЙ ХАБ'}
              </div>
            </div>
            {activeTab === 'products' && (
              <span className="h-1.5 w-1.5 rounded-full bg-botanical-lime shrink-0 mr-1" />
            )}
          </button>

          {/* Primary Lime-Mint Quick Action Button */}
          <button
            type="button"
            onClick={() => setIsQuickSheetOpen(true)}
            className="w-full btn-botanical-primary rounded-full py-2.5 px-4 text-sm flex items-center justify-center gap-2"
          >
            <Plus className="h-4 w-4 stroke-[2.5]" />
            <span>Швидка дія</span>
          </button>

          {/* Navigation Destinations */}
          <nav className="space-y-1">
            {NAV_DESTINATIONS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-full text-sm font-medium transition-all ${
                    isActive
                      ? 'bg-obsidian-elevated text-botanical-mist border border-white/[0.08] shadow-sm'
                      : 'text-botanical-sage hover:text-botanical-mist hover:bg-white/[0.03] border border-transparent'
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      isActive ? 'text-botanical-lime' : 'text-botanical-sage'
                    }`}
                  />
                  <span className="truncate">{item.label}</span>
                  {isActive && (
                    <span className="ml-auto h-1.5 w-1.5 rounded-full bg-botanical-lime" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Persistent Remaining Calories Widget */}
          {activeTab !== 'macros' && (
          <section aria-label="Залишок калорій" className="pt-1">
            <div className="rounded-[22px] border border-white/[0.06] bg-[#141916]/90 p-3">
              <button
                type="button"
                onClick={() => onSelectTab('macros')}
                className="w-full text-left group focus:outline-none"
                title="Відкрити щоденник макросів"
              >
                <div className="flex items-center justify-between gap-2 mb-2 px-0.5">
                  <span className="text-[10px] font-semibold uppercase tracking-widest text-botanical-sage">
                    Залишок калорій
                  </span>
                  <ArrowUpRight className="h-3.5 w-3.5 text-botanical-lime opacity-80 group-hover:opacity-100 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all" />
                </div>

                <SegmentedNutritionArc
                  current={caloriesCurrent}
                  target={caloriesTarget}
                  mode={arcMode}
                  compact
                  subtitle={
                    caloriesTarget > 0
                      ? `з ${Math.round(caloriesTarget).toLocaleString('uk-UA')} ккал`
                      : 'Ціль калорій не задана'
                  }
                  className="border-0 bg-transparent p-0"
                >
                  <div className="flex justify-center">
                    <MacroDotSummary
                      protein={proteinCurrent}
                      carbs={carbsCurrent}
                      fat={fatCurrent}
                      size="sm"
                      className="justify-center"
                    />
                  </div>
                </SegmentedNutritionArc>
              </button>

              <div className="mt-3 pt-2.5 border-t border-white/[0.06] flex items-center justify-center">
                <div className="inline-flex w-full items-center rounded-full bg-[#0D110F] border border-white/[0.06] p-0.5">
                  <button
                    type="button"
                    onClick={() => setArcMode('remaining')}
                    className={`flex-1 px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors ${
                      arcMode === 'remaining'
                        ? 'bg-[#181E1B] text-[#F3F6F4] border border-white/[0.08]'
                        : 'text-[#7E8B84] hover:text-[#F3F6F4]'
                    }`}
                  >
                    Залишок
                  </button>
                  <button
                    type="button"
                    onClick={() => setArcMode('consumed')}
                    className={`flex-1 px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors ${
                      arcMode === 'consumed'
                        ? 'bg-[#181E1B] text-[#F3F6F4] border border-white/[0.08]'
                        : 'text-[#7E8B84] hover:text-[#F3F6F4]'
                    }`}
                  >
                    Спожито
                  </button>
                </div>
              </div>
            </div>
          </section>
          )}
        </div>

        {/* Bottom Account Pill */}
        {(userEmail || userDisplayName || onLogout || onEditProfile) && (
          <div ref={sidebarAccountRef} className="relative pt-3 border-t border-white/[0.06] shrink-0">
            {accountMenuLocation === 'sidebar' && renderAccountMenu('up')}
            <button
              type="button"
              onClick={() =>
                setAccountMenuLocation((prev) => (prev === 'sidebar' ? null : 'sidebar'))
              }
              aria-expanded={accountMenuLocation === 'sidebar'}
              aria-haspopup="menu"
              aria-label="Меню облікового запису"
              title={userEmail || userLabel}
              className={cn(
                'w-full flex items-center gap-2.5 px-2.5 py-2 rounded-full bg-obsidian-elevated/80 border transition-colors text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[#52D6A8]/50',
                accountMenuLocation === 'sidebar'
                  ? 'border-[#52D6A8]/45 bg-[#181E1B]'
                  : 'border-white/[0.05] hover:border-white/[0.12] hover:bg-obsidian-elevated'
              )}
            >
              <div className="h-7 w-7 rounded-full bg-botanical-glow/70 border border-botanical-mint/25 text-botanical-mist text-[11px] font-semibold flex items-center justify-center shrink-0">
                {userInitials}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-medium text-botanical-mist truncate">
                  {userLabel}
                </div>
              </div>
              <ChevronUp
                className={cn(
                  'h-3.5 w-3.5 text-botanical-sage transition-transform shrink-0',
                  accountMenuLocation === 'sidebar' && 'rotate-180 text-botanical-mist'
                )}
              />
            </button>
          </div>
        )}
      </aside>

      {/* Content Column */}
      <div className="flex-1 flex flex-col lg:pl-72 min-w-0">
        {/* Mobile/Tablet Compact Top Bar (< lg) */}
        {!hideChrome && (
          <header className="lg:hidden sticky top-0 z-30 bg-obsidian-canvas/80 backdrop-blur-xl border-b border-white/[0.05] pt-[env(safe-area-inset-top)]">
            <div className="px-4 h-14 flex items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={() => onSelectTab('products')}
                  aria-label="Каталог продуктів"
                  aria-current={activeTab === 'products' ? 'page' : undefined}
                  title="Каталог продуктів"
                  className={cn(
                    'h-8 w-8 rounded-full border flex items-center justify-center font-bold font-mono text-sm text-botanical-lime shrink-0 transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-[#52D6A8]/50',
                    activeTab === 'products'
                      ? 'bg-botanical-lime/15 border-botanical-lime/55 ring-2 ring-botanical-lime/20'
                      : 'bg-obsidian-elevated border-white/[0.08] hover:border-botanical-lime/35'
                  )}
                >
                  ē
                </button>
                {householdSlot && (
                  <div className="min-w-0 flex items-center">{householdSlot}</div>
                )}
              </div>

              {(userEmail || userDisplayName || onLogout || onEditProfile) && (
                <div ref={mobileAccountRef} className="relative flex items-center shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      setAccountMenuLocation((prev) => (prev === 'mobile' ? null : 'mobile'))
                    }
                    aria-expanded={accountMenuLocation === 'mobile'}
                    aria-haspopup="menu"
                    aria-label="Меню облікового запису"
                    title={userLabel}
                    className={cn(
                      'h-8 w-8 rounded-full bg-obsidian-elevated border text-botanical-mist text-[11px] font-semibold flex items-center justify-center transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#52D6A8]/50',
                      accountMenuLocation === 'mobile'
                        ? 'border-[#52D6A8]/50 ring-2 ring-[#52D6A8]/20'
                        : 'border-white/[0.08] hover:border-white/[0.16]'
                    )}
                  >
                    {userInitials}
                  </button>
                  {accountMenuLocation === 'mobile' && renderAccountMenu('down')}
                </div>
              )}
            </div>
          </header>
        )}

        {/* Mobile Compact Remaining Calories Bar (< lg) */}
        {!hideChrome && activeTab !== 'macros' && (
          <div className="lg:hidden px-4 pt-3">
            {activeTab === 'home' && isMobileMacrosExpanded ? (
              <div className="rounded-[22px] border border-white/[0.06] bg-[#141916]/90 p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-semibold uppercase tracking-widest text-botanical-sage">
                    Баланс КБЖВ
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onSelectTab('macros')}
                      aria-label="Відкрити щоденник макросів"
                      title="Відкрити щоденник макросів"
                      className="flex h-7 w-7 items-center justify-center rounded-full border border-white/[0.06] bg-[#181E1B] text-botanical-lime transition-colors hover:border-white/[0.14]"
                    >
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={toggleMobileMacrosExpanded}
                      aria-label="Згорнути КБЖВ"
                      aria-expanded={true}
                      title="Згорнути"
                      className="flex h-7 w-7 items-center justify-center rounded-full border border-white/[0.06] bg-[#181E1B] text-botanical-sage transition-colors hover:border-white/[0.14] hover:text-botanical-mist"
                    >
                      <ChevronUp className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <SegmentedNutritionArc
                  current={caloriesCurrent}
                  target={caloriesTarget}
                  mode={arcMode}
                  subtitle={
                    caloriesTarget > 0
                      ? arcMode === 'consumed'
                        ? `з ${Math.round(caloriesTarget).toLocaleString('uk-UA')} ккал`
                        : isOverTarget
                          ? `понад ціль ${Math.round(caloriesTarget).toLocaleString('uk-UA')} ккал`
                          : `з ${Math.round(caloriesTarget).toLocaleString('uk-UA')} ккал`
                      : 'Ціль калорій не задана'
                  }
                  className="border-0 bg-transparent p-0"
                >
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-2.5">
                      <div className="inline-flex rounded-full border border-white/[0.07] bg-[#0D110F] p-0.5">
                        <button
                          type="button"
                          onClick={() => setArcMode('remaining')}
                          className={cn(
                            'rounded-full px-3 py-1 text-xs font-medium transition-colors',
                            arcMode === 'remaining'
                              ? 'bg-[#1F2723] text-[#C8F560]'
                              : 'text-[#7E8B84] hover:text-[#F3F6F4]'
                          )}
                        >
                          Залишок
                        </button>
                        <button
                          type="button"
                          onClick={() => setArcMode('consumed')}
                          className={cn(
                            'rounded-full px-3 py-1 text-xs font-medium transition-colors',
                            arcMode === 'consumed'
                              ? 'bg-[#1F2723] text-[#52D6A8]'
                              : 'text-[#7E8B84] hover:text-[#F3F6F4]'
                          )}
                        >
                          Спожито
                        </button>
                      </div>

                      <div className="text-xs text-[#7E8B84] tabular-nums">
                        {arcMode === 'remaining' ? (
                          <span>
                            Спожито:{' '}
                            <span className="font-semibold text-[#DDE4E0]">
                              {Math.round(caloriesCurrent).toLocaleString('uk-UA')} ккал
                            </span>
                          </span>
                        ) : (
                          <span>
                            {isOverTarget ? 'Перевищення: ' : 'Залишилось: '}
                            <span
                              className={cn(
                                'font-semibold',
                                isOverTarget ? 'text-[#E85D5D]' : 'text-[#C8F560]'
                              )}
                            >
                              {formatRemainingText(
                                macroProgress?.calories?.remaining ?? caloriesTarget - caloriesCurrent,
                                'ккал'
                              )}
                            </span>
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      {MOBILE_MACRO_ITEMS.map((macro) => {
                        const metric = macroProgress?.[macro.key];
                        const current = metric?.current ?? 0;
                        const target = metric?.target ?? 0;
                        const remaining = metric?.remaining ?? target - current;
                        const pct =
                          macroProgress?.percentages?.[macro.key] ??
                          (target > 0 ? Math.round((current / target) * 100) : 0);
                        const macroOver = remaining < 0;

                        return (
                          <div
                            key={macro.key}
                            className="rounded-2xl border border-white/[0.05] bg-[#151A17] px-3.5 py-2.5"
                          >
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="inline-flex items-center gap-2 font-medium text-[#DDE4E0]">
                                <span
                                  className="h-2 w-2 shrink-0 rounded-full"
                                  style={{ backgroundColor: macro.color }}
                                  aria-hidden="true"
                                />
                                {macro.label}
                              </span>

                              <div className="flex items-baseline gap-1.5 tabular-nums">
                                <span className="font-semibold text-[#F3F6F4]">
                                  {formatMacroNumber(current)} г
                                </span>
                                <span className="text-[#7E8B84]">
                                  / {formatMacroNumber(target)} г
                                </span>
                              </div>
                            </div>

                            <div className="mt-1.5 flex items-center justify-between text-[11px] tabular-nums">
                              <span className="text-[#7E8B84]">{Math.round(pct)}% від цілі</span>
                              <span
                                className={cn(
                                  macroOver ? 'font-medium text-[#E85D5D]' : 'text-[#8D9B93]'
                                )}
                              >
                                {macroOver
                                  ? formatRemainingText(remaining, 'г')
                                  : `ще ${formatMacroNumber(remaining)} г`}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </SegmentedNutritionArc>
              </div>
            ) : (
              <div className="w-full rounded-2xl border border-white/[0.06] bg-[#141916]/90 px-3.5 py-2.5 transition-colors hover:border-white/[0.12]">
                <div className="flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={
                      activeTab === 'home'
                        ? toggleMobileMacrosExpanded
                        : () => onSelectTab('macros')
                    }
                    aria-label={
                      activeTab === 'home'
                        ? 'Розгорнути баланс КБЖВ'
                        : 'Залишок калорій — відкрити макроси'
                    }
                    aria-expanded={activeTab === 'home' ? false : undefined}
                    className="min-w-0 flex-1 text-left focus:outline-none"
                  >
                    <div className="flex items-baseline gap-1.5 flex-wrap">
                      <span
                        className={`text-[11px] font-semibold uppercase tracking-wider ${
                          isOverTarget ? 'text-[#E85D5D]' : 'text-botanical-sage'
                        }`}
                      >
                        {isOverTarget ? 'Перевищено' : 'Залишок'}
                      </span>
                      <span className="text-sm font-bold text-botanical-mist tabular-nums">
                        {isOverTarget
                          ? `+${overCalories.toLocaleString('uk-UA')}`
                          : remainingCalories.toLocaleString('uk-UA')}{' '}
                        ккал
                      </span>
                      <span className="text-[11px] text-[#7E8B84] tabular-nums">
                        {caloriesTarget > 0
                          ? `з ${Math.round(caloriesTarget).toLocaleString('uk-UA')}`
                          : 'ціль не задана'}
                      </span>
                    </div>
                  </button>

                  <div className="flex items-center gap-2 shrink-0">
                    <MacroDotSummary
                      protein={proteinCurrent}
                      carbs={carbsCurrent}
                      fat={fatCurrent}
                      size="sm"
                      className="hidden sm:inline-flex"
                    />
                    {activeTab === 'home' && (
                      <button
                        type="button"
                        onClick={toggleMobileMacrosExpanded}
                        aria-label="Розгорнути КБЖВ"
                        aria-expanded={false}
                        title="Розгорнути КБЖВ"
                        className="flex h-6 w-6 items-center justify-center rounded-full text-botanical-sage hover:text-botanical-mist transition-colors"
                      >
                        <ChevronDown className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onSelectTab('macros')}
                      aria-label="Відкрити макроси"
                      title="Відкрити макроси"
                      className="flex h-6 w-6 items-center justify-center rounded-full text-botanical-lime hover:bg-white/[0.05] transition-colors"
                    >
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={
                    activeTab === 'home'
                      ? toggleMobileMacrosExpanded
                      : () => onSelectTab('macros')
                  }
                  tabIndex={-1}
                  aria-hidden="true"
                  className="mt-2 w-full flex items-center gap-2.5 text-left focus:outline-none"
                >
                  <div className="h-1.5 flex-1 rounded-full bg-[#262D29] overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        isOverTarget
                          ? 'bg-[#E85D5D]'
                          : 'bg-gradient-to-r from-[#C8F560] to-[#52D6A8]'
                      }`}
                      style={{ width: `${progressPercent}%` }}
                    />
                  </div>
                  <MacroDotSummary
                    protein={proteinCurrent}
                    carbs={carbsCurrent}
                    fat={fatCurrent}
                    size="sm"
                    className="sm:hidden shrink-0"
                  />
                </button>
              </div>
            )}
          </div>
        )}

        {/* Desktop Compact Top Header Bar (lg+) */}
        <header className="hidden lg:block w-full">
          <div className="max-w-5xl mx-auto px-6 pt-5 pb-1 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              {householdSlot}
            </div>
            {(userDisplayName || userEmail) && (
              <div className="text-xs text-botanical-sage truncate max-w-xs">
                <span className="uppercase tracking-widest text-[10px] mr-2">КУХНЯ</span>
                <span className="text-botanical-mist font-medium">{userLabel}</span>
              </div>
            )}
          </div>
        </header>

        {/* Centered Main Canvas */}
        <main
          className={`flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 ${
            hideChrome
              ? 'pt-[calc(0.75rem+env(safe-area-inset-top,0px))] sm:pt-5 pb-0'
              : 'pt-4 sm:pt-5 pb-[calc(7rem+env(safe-area-inset-bottom,0px))] lg:pb-10'
          }`}
        >
          {children}
        </main>
      </div>

      {/* Mobile/Tablet Floating Glass Bottom Dock (< lg) */}
      {!hideChrome && (
        <nav
          aria-label="Нижня навігація"
          className="lg:hidden fixed bottom-[calc(1rem+env(safe-area-inset-bottom,0px))] left-4 right-4 max-w-md mx-auto rounded-full obsidian-glass px-2 py-1.5 z-40 shadow-[0_14px_40px_rgba(0,0,0,0.7)]"
        >
          <div className="grid grid-cols-5 items-center">
            {NAV_DESTINATIONS.slice(0, 2).map(renderDockButton)}

            {/* Elevated Center Quick Action Button */}
            <div className="flex justify-center">
              <button
                type="button"
                onClick={() => setIsQuickSheetOpen(true)}
                aria-label="Швидка дія"
                className="-mt-5 h-12 w-12 rounded-full btn-botanical-primary flex items-center justify-center shadow-[0_10px_26px_rgba(200,245,96,0.28)] ring-4 ring-[#0A0D0B]"
              >
                <Plus className="h-5 w-5 stroke-[2.5]" />
              </button>
            </div>

            {NAV_DESTINATIONS.slice(2, 4).map(renderDockButton)}
          </div>
        </nav>
      )}

      {/* Quick Action Modal / Bottom Sheet */}
      <QuickActionSheet
        isOpen={isQuickSheetOpen}
        onClose={() => setIsQuickSheetOpen(false)}
        onSelectAction={handleSelectQuickAction}
      />
    </div>
  );
}
