# Refinement Wave 1 Audit — Modal System, Sidebar Layout & Inventory Toolbar

**Inspector:** 1C (Read-Only Auditor)  
**Scope:** `src/ediens-web/src/components/ui/Modal.tsx`, `src/ediens-web/src/components/layout/**`, `src/ediens-web/src/components/viz/**`, `src/ediens-web/src/pages/HomePage.tsx`, `src/ediens-web/src/pages/InventoryPage.tsx`, `src/ediens-web/src/features/inventory/**`, `src/ediens-web/src/index.css`, and cross-app modal/widget usages.

---

## 1. Modal System: Root-Cause Diagnosis & Fix Spec

### 1.1 Root-Cause Diagnosis (Why Modals Fail to Scroll & Clip at Bottom)

1. **Missing React Portal (`createPortal`)**:
   - `Modal.tsx` (lines 60–116) and `QuickActionSheet.tsx` (lines 86–160) render directly inside their calling component's DOM tree instead of portaling into `document.body`.
2. **Transform Stacking Context Trap (`animate-fade-in`)**:
   - In `src/ediens-web/tailwind.config.js` (lines 75–78, 93), `animate-fade-in` uses `@keyframes fadeIn` with `transform: scale(0.98)` → `transform: scale(1)` and `animation-fill-mode: forwards`.
   - Every major page/view root wraps its content in `animate-fade-in`:
     - `HomePage.tsx:82` (`<div className="space-y-6 sm:space-y-7 animate-fade-in">`)
     - `InventoryDashboard.tsx:282` (`<div className="space-y-5 animate-fade-in">`)
     - `RecipeDetailPage.tsx:432` (`<div className="mx-auto max-w-4xl pb-28 animate-fade-in">`)
     - `MacroTrackerView.tsx:348` (`<div className="space-y-6 animate-fade-in">`)
     - `ShoppingListView.tsx:467` (`<div className="space-y-5 animate-fade-in">`)
   - In CSS, any ancestor with `transform !== none` (including `forwards`-retained `scale(1)`) establishes a **new containing block for `position: fixed` descendants** and a **new stacking context**.
   - As a result, `Modal`'s `<div className="fixed inset-0 z-50 ...">` is positioned relative to the page `<main>` container (which has `lg:pl-64` and `pb-28 lg:pb-10`) instead of the browser viewport, causing bottom/edge clipping and z-index collisions with `AppShell`'s fixed sidebar (`z-30`), mobile header (`z-30`), mobile bottom dock (`z-40`), and sticky top banner (`z-50`).
3. **Viewport Unit & Single-Container Scroll Defect in `Modal.tsx`**:
   - `Modal.tsx:74` puts `max-h-[90vh] overflow-y-auto p-6 sm:p-7` directly on the outer dialog card:
     - `90vh` ignores mobile dynamic browser toolbars (`90dvh` is required).
     - Header, close button (`absolute right-5 top-5`), and `footer` scroll together with body content instead of staying pinned.
     - Missing `overscroll-contain` allows wheel/touch scroll chaining to leak.
4. **Nested Scroll Traps in Feature Modals**:
   - `HouseholdModal.tsx:440` wraps body content in `max-h-[72vh] overflow-y-auto pr-1` inside `Modal`.
   - `TransferReviewModal.tsx:156` wraps item rows in `max-h-[55vh] overflow-y-auto pr-1` inside `Modal`.
   - Both create double-scrollbars and prematurely clip content before `Modal`'s own `max-h` is reached.
5. **Body Scroll Lock Race**:
   - `Modal.tsx:47-53` unconditionally resets `document.body.style.overflow = ''` on unmount/close rather than preserving previous overflow or reference-counting open overlays (`QuickActionSheet` + `Modal`).

### 1.2 Exact Fix Spec (`Modal.tsx` & `QuickActionSheet.tsx`)

1. **Portal to `document.body`**:
   - Wrap the `Modal` (and `QuickActionSheet`) overlay JSX in `createPortal(..., document.body)` from `react-dom` (guarded with `typeof document !== 'undefined'`). This immediately escapes all `animate-fade-in` / `backdrop-filter` stacking contexts and `lg:pl-64` layout offsets.
2. **Flex Column Shell + Sticky Header/Footer + `90dvh`**:
   - Overlay container: `fixed inset-0 z-[60] flex items-end sm:items-center justify-center p-0 sm:p-4` (above `topBanner` `z-50` and bottom dock `z-40`).
   - Dialog card:
     ```tsx
     'relative z-10 flex w-full flex-col max-h-[90dvh] overflow-hidden rounded-t-[28px] sm:rounded-[28px] border border-white/[0.08] bg-[#141916]/95 backdrop-blur-2xl shadow-[0_24px_80px_-16px_rgba(0,0,0,0.85)] transition-all animate-fade-in'
     ```
   - **Sticky/Pinned Header**: `shrink-0 px-6 pt-6 pb-4 sm:px-7 sm:pt-7 pr-14 border-b border-white/[0.06]` (only when `title || description`, with the close button pinned at `right-5 top-5 z-20`).
   - **Scrollable Body**: `flex-1 min-h-0 overflow-y-auto overscroll-contain px-6 py-4 sm:px-7 text-sm text-[#D7DFDA]`.
   - **Sticky/Pinned Footer**: `shrink-0 px-6 pb-6 pt-4 sm:px-7 sm:pb-7 border-t border-white/[0.06] flex items-center justify-end gap-2.5` (only when `footer` is provided; add `pb-[max(1.5rem,env(safe-area-inset-bottom))]` on mobile).
3. **Reference-Counted Body Scroll Lock**:
   - Track active modal count (e.g., `data-modal-count` attribute on `document.body` or a module-level counter) so `document.body.style.overflow = 'hidden'` is only cleared when the last open modal/sheet closes.

### 1.3 Audit of Every Feature Modal in `src/ediens-web/src`

| Modal Component | File | Current State | Required Action |
| :--- | :--- | :--- | :--- |
| `Modal` (base) | `components/ui/Modal.tsx` | No portal, `max-h-[90vh]`, outer `overflow-y-auto`, no `overscroll-contain` | **Refactor** per §1.2 |
| `QuickActionSheet` | `components/layout/QuickActionSheet.tsx` | No portal, `z-50`, no `max-h-[90dvh]` | **Add `createPortal(..., document.body)`** + `max-h-[90dvh] overflow-y-auto overscroll-contain` |
| `HouseholdModal` | `features/household/HouseholdModal.tsx` | Nested `max-h-[72vh] overflow-y-auto pr-1` at line 440 | **Remove** nested `max-h-[72vh] overflow-y-auto` |
| `TransferReviewModal` | `features/shopping/TransferReviewModal.tsx` | Nested `max-h-[55vh] overflow-y-auto pr-1` at line 156; submit button is inside `<form>` body instead of `Modal` `footer` | **Remove** nested `max-h-[55vh] overflow-y-auto`; optionally move submit button to `footer` via `form` id |
| `AddInventoryModal` | `features/inventory/AddInventoryModal.tsx` | Uses `Modal` `footer`; has `absolute z-50 max-h-60` product dropdown at line 387 | **No change to `Modal` props**; verify dropdown doesn't clip near bottom of scrollable body |
| `EditInventoryModal` | `features/inventory/EditInventoryModal.tsx` | Standard `Modal` with `maxWidth="md"` | Inherits fix automatically |
| `RecipeFormModal` | `features/recipes/RecipeFormModal.tsx` | Uses `Modal` `maxWidth="2xl"` + `footer` with `form="..."` | Inherits fix automatically (biggest beneficiary of sticky header/footer) |
| `MissingIngredientsModal` | `features/recipes/MissingIngredientsModal.tsx` | Uses `Modal` `maxWidth="lg"` + `footer` | Inherits fix automatically |
| `ConfirmDeleteModal` | `features/recipes/ConfirmDeleteModal.tsx` | Uses `Modal` `maxWidth="sm"` + `footer` | Inherits fix automatically |
| `ConfirmActionModal` | `features/home/ConfirmActionModal.tsx` | Uses `Modal` + `footer` | Inherits fix automatically |
| `CookPlannedModal` | `features/home/CookPlannedModal.tsx` | Uses `Modal` + `footer` | Inherits fix automatically |
| `EditTargetsModal` | `features/macros/EditTargetsModal.tsx` | Uses `Modal` + `footer` | Inherits fix automatically |
| `ConflictResolutionModal` | `components/ui/ConflictResolutionModal.tsx` | Uses `Modal` `maxWidth="lg"` + `footer` | Inherits fix automatically |

---

## 2. Sidebar Remaining Calories Relocation & Kitchen Readiness Purge

### 2.1 Purge All Kitchen Readiness UI Components, Props & State

1. **`src/ediens-web/src/pages/HomePage.tsx`**:
   - Remove `import { ScoreRingCard } from '../components/viz/ScoreRingCard';` (line 4).
   - Remove `<ScoreRingCard ... />` block (lines 86–117).
   - Remove unused derived variables `totalRecipesCount`, `cookableCount`, `inventoryCount`, `expiringCount`, `heroPrimaryMetric`, `heroSubtitle`, `heroStatusText` (lines 59–79) if no longer referenced.
2. **`src/ediens-web/src/features/home/useHomeDashboard.ts`**:
   - Remove `readinessScore` `useMemo` (lines 393–402) and remove `readinessScore` from the returned object (line 413).
3. **`src/ediens-web/src/components/viz/`**:
   - Remove `export * from './ScoreRingCard';` from `components/viz/index.ts` (line 2).
   - Delete `src/ediens-web/src/components/viz/ScoreRingCard.tsx` (grep confirmed `HomePage.tsx` is its only consumer).

### 2.2 Relocate Remaining Calories Block to Persistent Sidebar & Mobile Shell

1. **Remove from `HomePage.tsx`**:
   - Remove `import { DailyNutritionCard } from '../features/home/DailyNutritionCard';` (line 10).
   - Remove `<div className="lg:col-span-5"><DailyNutritionCard ... /></div>` (lines 127–132).
   - Update the top bento container (lines 84–133) so `ExpiringSpotlightCard` renders cleanly at full width without an empty 7/5 grid split.
   - Note: `SegmentedNutritionArc` in `components/viz/SegmentedNutritionArc.tsx` is still used by `features/macros/MacroSummaryHero.tsx` — keep `SegmentedNutritionArc.tsx`.
2. **Lift `macroProgress` Data Fetching to App/Shell Level**:
   - Currently `useHomeDashboard.ts:102` fetches `ediensApi.nutrition.getProgress()` and listens to `ediens:refresh-data` and `ediens:macros-updated`.
   - Extract a shared hook (e.g., `useDailyNutritionProgress(householdId)`) called in `App.tsx` (or `AppShell.tsx`) so `macroProgress` is available persistently across all tabs (`home`, `inventory`, `macros`, `shopping`) and stays synchronized via `ediens:refresh-data` and `ediens:macros-updated`.
3. **Desktop Sidebar Placement (`AppShell.tsx`)**:
   - Widen the desktop floating rail slightly from `lg:w-56` to `lg:w-64` (and update content column `lg:pl-64` → `lg:pl-72` at `AppShell.tsx:209`) so `SegmentedNutritionArc` + `MacroDotSummary` fit without cramped wrapping.
   - Add `overflow-y-auto overscroll-contain` to the `<aside>` (`AppShell.tsx:108-111`) so shorter viewports never clip the bottom user/logout pill.
   - Render a compact `DailyNutritionCard` (or `SidebarNutritionCard` variant with `SegmentedNutritionArc` + `MacroDotSummary` + `Залишок`/`Спожито` toggle + click/link to `onSelectTab('macros')`) inside `<aside>` between `<nav>` and the bottom user/logout section.
4. **Mobile Shell Placement (`< lg` in `AppShell.tsx`)**:
   - Since `<aside>` is `hidden lg:flex`, render a compact mobile Remaining Calories bar (`lg:hidden`, hidden when `hideChrome` is true) directly below the mobile `<header>` (or at the top of `<main>`):
     - Shows remaining/consumed kcal (`Залишилось X ккал` / `з Y ккал`), a slim lime-to-mint progress bar, compact `MacroDotSummary` (`size="sm"`), and a tap action `onSelectTab('macros')`.

---

## 3. Single-Row Inventory Toolbar Layout Spec

Currently `InventoryDashboard.tsx` (lines 316–436) stacks 3 separate rows:
1. Full-width `PillSearchInput` (lines 317–322)
2. Location `FilterChip` strip with full text labels (`Всі`, `Холодильник`, `Морозилка`, `Комора`) + `Select` sort dropdown (lines 326–376)
3. Freshness `FilterChip` strip (`Всі`, `Критичні`, `Спливають`, `Свіжі`, `Прострочені`) (lines 379–435)

### Target Single-Row Spec (`InventoryDashboard.tsx`)

Replace lines 316–436 with a single horizontal flex row:
```tsx
<div className="flex items-center gap-2 min-w-0">
  {/* Left: Flexible Search Input */}
  <div className="flex-1 min-w-0">
    <PillSearchInput
      placeholder="Пошук у запасах..."
      value={searchQuery}
      onChange={(e) => setSearchQuery(e.target.value)}
      aria-label="Пошук у запасах"
    />
  </div>

  {/* Right: Icon-Only Compact Filters & Sort */}
  <div className="flex items-center gap-1.5 shrink-0 overflow-x-auto no-scrollbar">
    {/* Location icon-only buttons, Freshness icon-only buttons/popover, Sort icon-only button */}
  </div>
</div>
```

- **Location Icon-Only Buttons** (`h-9 w-9 rounded-full flex items-center justify-center border transition-colors`, active: `bg-[#C8F560]/15 border-[#C8F560]/40 text-[#C8F560]`, inactive: `bg-[#141916] border-white/[0.08] text-[#8D9B93] hover:text-[#F3F6F4]`):
  - `'All'`: `LayoutGrid` icon — `aria-label={`Усі локації (${locationCounts.All})`}`, `title={`Усі локації (${locationCounts.All})`}`
  - `'Fridge'`: `Refrigerator` icon — `aria-label={`Холодильник (${locationCounts.Fridge})`}`, `title={`Холодильник (${locationCounts.Fridge})`}`
  - `'Freezer'`: `Snowflake` icon — `aria-label={`Морозилка (${locationCounts.Freezer})`}`, `title={`Морозилка (${locationCounts.Freezer})`}`
  - `'Pantry'`: `Archive` icon — `aria-label={`Комора (${locationCounts.Pantry})`}`, `title={`Комора (${locationCounts.Pantry})`}`
- **Freshness Icon-Only Controls**:
  - Either compact icon-only colored-dot buttons (`CRITICAL` `#E85D5D`, `EXPIRING_SOON` `#EAB34B`, `FRESH` `#52D6A8`, `EXPIRED` `#7E8B84`) with `aria-label` + `title` including count (toggle back to `'ALL'` on second click), OR a single icon-only `SlidersHorizontal` / `Filter` popover button showing an active dot when `freshnessFilter !== 'ALL'`.
- **Sort Icon-Only Button**:
  - Single `h-9 w-9` icon-only button (`ArrowUpDown`) that cycles `'EXPIRY' → 'NAME' → 'QUANTITY'` with `aria-label` & `title` displaying the active sort mode (e.g., `Сортування: Спочатку спливаючі`).

---

## 4. Active UI Language Check

- **`index.html`**: `<html lang="uk" class="dark">` — Ukrainian is the primary configured language.
- **Components & Pages**: All inspected navigation labels (`Головна`, `Запаси`, `Макроси`, `Покупки`, `Швидка дія`, `Вийти`), modal titles/descriptions/actions, FEFO badges, and nutrition labels (`Залишилось`, `Спожито`, `Перевищено`, `Б / В / Ж`) are in **Ukrainian**.
- **Stray English String Found**:
  - `src/ediens-web/src/components/layout/AppShell.tsx:127`: `KITCHEN HUB` under the `ēdiens` brand mark in the desktop sidebar. Recommend changing to `КУХОННИЙ ХАБ` (matching `КУХНЯ` on line 261) to maintain 100% Ukrainian UI consistency.
