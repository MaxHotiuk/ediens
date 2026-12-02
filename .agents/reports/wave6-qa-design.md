# Wave 6 QA Report: Design Fidelity & Zero-Slop Audit (QA 6C)

**Auditor:** QA 6C — Design Fidelity & Zero-Slop Auditor  
**Workspace:** `/home/voyager/Documents/Uni/Y5Sem1/ediens/ediens`  
**Date:** 2026-12-02  
**TypeScript Verification:** `cd src/ediens-web && npx tsc --noEmit` — **PASS** (0 errors)

---

## Executive Summary

The Dark Botanical Obsidian redesign has been implemented with high visual cohesion across `index.html`, `tailwind.config.js`, `src/index.css`, `App.tsx`, `components/layout/**`, `components/ui/**`, `components/viz/**`, `pages/**`, and `features/**`.

- **Atmosphere & Color Tokens:** Verified `#0A0D0B` / `#0D110F` obsidian canvas, subtle top olive-emerald radial glow (`.obsidian-ambient-glow`), `#141916` / `#181E1B` / `#151A17` surfaces with `border-white/[0.06]` hairlines, semantic macro palette (`#B8F068`, `#E85D5D`, `#9B8AFB`, `#9FE870`), `tabular-nums`, and strict `#C8F560 -> #52D6A8` gradient discipline.
- **Zero-Slop Status:** **0** occurrences of raw backend/protocol jargon (`PostgreSQL`, `xmin`, `ETag`, `If-Match`, `Idempotency-Key`, `VALIDATION_FAILED`, `Outbox`, `HybridCache`, `1-Click Cook`, raw `409`/`422`/`429` codes in UI copy), **0** fake presets (`QUICK_MEALS`, `BARCODE_PRESETS`, `409 Тест`), and **0** emojis across all frontend source files.
- **Findings Summary:** **0 P0**, **5 P1**, **5 P2**.

---

## 1. Atmosphere, Tokens & Gradient Discipline

| Check | Status | Evidence |
|---|---|---|
| Canvas `#0A0D0B` / `#0D110F` | PASS | `index.html:13`, `tailwind.config.js:13-14`, `src/index.css:7-8` |
| Top olive-emerald radial glow | PASS | `src/index.css:28-33` (`.obsidian-ambient-glow`, `rgba(44, 74, 56, 0.36)` -> `#0A0D0B`) |
| Card/Row surfaces `#141916` / `#181E1B` / `#151A17` + `border-white/[0.06]` | PASS | `Card.tsx:8-15`, `CompactItemRow.tsx:84`, `FoodMediaCard.tsx:252`, `SegmentedNutritionArc.tsx:91`, `ScoreRingCard.tsx:60` |
| Gradient `#C8F560 -> #52D6A8` reserved for primary CTAs / active filter pills / center `+` | PASS | `src/index.css:51-56`, `Button.tsx:13`, `Badge.tsx:137`, `AppShell.tsx:136,293`, `ShoppingItemRow.tsx:49` (checked toggle) |
| Semantic macro tokens (`#B8F068`, `#E85D5D`, `#9B8AFB`, `#9FE870`) | PASS | `tailwind.config.js:27-32`, `MiniMacroRingTile.tsx:5-10`, `MacroDotSummary.tsx:37-56`, `MacroSummaryHero.tsx:22-26`, `MealLogForm.tsx:56-61`, `EditTargetsModal.tsx:99-165` |
| Typography (`Plus Jakarta Sans`, `Inter`, `JetBrains Mono`) | PASS | `index.html:11`, `tailwind.config.js:52-69`, `src/index.css:21` |
| `tabular-nums` alignment | PASS | Applied across `SegmentedNutritionArc`, `ScoreRingCard`, `MiniMacroRingTile`, `MacroDotSummary`, `FoodMediaCard`, `CompactItemRow`, `MacroSummaryHero`, `RecipeDetailPage`, `InventoryItemCard` (`.tabular-nums-clean`) |

---

## 2. Spatial, Component & Responsive Fidelity (`390px` Mobile vs `1440px` Desktop)

### Verified Passing
- **Navigation Shell (`AppShell.tsx`):**
  - Mobile (`< lg`): Sticky compact top bar (`h-14`), floating frosted bottom dock (`fixed bottom-4 left-4 right-4 max-w-md mx-auto rounded-full obsidian-glass`) with elevated center `+` button (`-mt-5 h-12 w-12 btn-botanical-primary`), and `QuickActionSheet` bottom-sheet modal (`rounded-t-[28px]`).
  - Desktop (`lg+`): Fixed minimal left rail (`lg:w-56`, `lg:inset-y-4 lg:left-4`) and airy centered canvas (`max-w-5xl`, `lg:pl-64`) leaving comfortable breathing room at `1440px`.
  - `hideChrome={Boolean(selectedRecipe)}` hides top bar & bottom dock on `RecipeDetailPage`.
- **Toast & Sticky Footer Clearance (`Toast.tsx`, `ShoppingListView.tsx`, `RecipeDetailPage.tsx`):**
  - `ToastContainer` sits at `bottom-24 lg:bottom-6` (`96px` from bottom on mobile), clearing the mobile bottom dock (`~72px`–`92px`) and `RecipeDetailPage` sticky CTA footer (`bottom-4`, `~88px`).
  - `ShoppingListView` sticky batch-transfer tray uses `sticky bottom-24 lg:bottom-6 z-20`, clearing the mobile bottom dock.
- **2-Col Visual Grids (`FoodMediaCard.tsx`, `RecipeCatalogSection.tsx`, `FoodQuickSearchPanel.tsx`):**
  - Clean `grid-cols-2 lg:grid-cols-3` on home catalog and `grid-cols-2` in quick-search/frequent picks with deterministic SVG botanical fallback covers and 2-line `line-clamp-1` footers.
- **No Horizontal Page Overflow:** `body` enforces `overflow-x: hidden`, and all responsive grids (`grid-cols-2`, `grid-cols-1 lg:grid-cols-12`, `HouseholdSelector` `w-72` dropdown) fit within `390px`.

---

## 3. Findings (Classified by Severity)

### P0 — Critical Blockers
*None.*

---

### P1 — Visual, Responsive & Residual Slop Defects

1. **[P1] `RecipeDetailPage` + `MiniMacroRingTile`: 4-column macro strip cramps & clips `"Вуглеводи"` at `390px` mobile**
   - **Location:** `src/ediens-web/src/pages/RecipeDetailPage.tsx:448`, `src/ediens-web/src/components/viz/MiniMacroRingTile.tsx:59,104-111`
   - **Details:** On `390px` mobile, `AppShell` `<main>` has `px-4` (`358px` inner width) and the overlapping tile container adds `px-2` + `grid-cols-4 gap-2.5`, leaving **`78px` per tile**. `MiniMacroRingTile` applies `p-3` (`24px` horizontal padding), leaving only **`54px`** for content. The label `"Вуглеводи"` (`text-[9px] uppercase tracking-[0.14em] truncate`) exceeds `54px` and gets truncated (`"ВУГЛЕВ..."`), while 3–4 digit values + unit (`e.g. 124.5 г`) are tightly squeezed.
   - **Recommendation:** Use `gap-1.5 px-0 sm:gap-3 sm:px-4` in `RecipeDetailPage.tsx` and `px-1.5 py-2.5 sm:p-3` + `tracking-[0.04em] sm:tracking-[0.14em]` in `MiniMacroRingTile.tsx`.

2. **[P1] `RecipeHero` top negative margin (`-mt-6`) exceeds `<main>` `pt-4` on `< 640px` mobile**
   - **Location:** `src/ediens-web/src/features/recipes/RecipeHero.tsx:203`, `src/ediens-web/src/components/layout/AppShell.tsx:270`
   - **Details:** `AppShell` `<main>` has `pt-4 sm:pt-5` (`16px` top padding on mobile), whereas `RecipeHero` applies `-mt-6` (`-24px`) on `< sm`. This pulls the hero `8px` above `<main>`'s top edge, clipping the top `8px` of the hero / sliding `8px` behind `topBanner` when active.
   - **Recommendation:** Change `-mt-6` to `-mt-4` on `RecipeHero.tsx:203` so it aligns flush with `pt-4`.

3. **[P1] `AppShell` + `RateLimitBanner`: Sticky `topBanner` (`z-50`) overlaps sticky mobile `<header>` (`z-30`)**
   - **Location:** `src/ediens-web/src/components/layout/AppShell.tsx:105,212`
   - **Details:** Both `{topBanner}` (`sticky top-0 z-50`) and mobile `<header>` (`sticky top-0 z-30`) are pinned to `top-0` in separate flex siblings. When `RateLimitBanner` is visible and the user scrolls on mobile/tablet (`< lg`), the mobile header sticks at `top-0` directly underneath the banner (`z-50` over `z-30`), hiding navigation controls.
   - **Recommendation:** Either render `topBanner` inside the sticky header wrapper (so both stack vertically in flow) or offset mobile `<header>` when `topBanner` is present.

4. **[P1] `AuthPage`: Hardcoded `Олег · Власник` / `Анна · Учасник` DEV quick-fill presets remain in source**
   - **Location:** `src/ediens-web/src/features/auth/AuthPage.tsx:84-90,376-402`
   - **Details:** While gated behind `import.meta.env.DEV` (so omitted from `vite build` production bundles), the login card still renders `"Швидкий вхід (DEV)"` with hardcoded credentials (`oleg@ediens.app` / `EdiensOleg2026!`, `anna@ediens.app` / `EdiensAnna2026!`) during `vite` development runs. Line 327 also uses `"Необов'язково, напр. Олег"` as placeholder text.
   - **Recommendation:** Remove `applyDemoCredentials` and the DEV quick-fill block from `AuthPage.tsx` (or move dev seeding strictly to CLI scripts outside frontend source) to satisfy zero hardcoded demo identities across all environments.

5. **[P1] `CompactItemRow` + `MacroDotSummary`: `truncate` prevents flex-wrap and clips fat (`Ж`) on `390px` mobile**
   - **Location:** `src/ediens-web/src/components/viz/CompactItemRow.tsx:71`, `src/ediens-web/src/features/home/PlannedMealsStrip.tsx:90-100`, `src/ediens-web/src/features/macros/MealHistoryList.tsx:79-91`
   - **Details:** `CompactItemRow` wraps `subtitle` in `<div className="mt-0.5 truncate text-xs text-[#7E8B84]">`. `truncate` sets `white-space: nowrap; overflow: hidden; text-overflow: ellipsis`, overriding `MacroDotSummary`'s `flex-wrap`. Inside `PlannedMealsStrip` on `390px` mobile, only `~190px` remains for the subtitle, clipping the trailing fat (`Ж ...г`) value.
   - **Recommendation:** Replace `truncate` on `CompactItemRow` line 71 with `min-w-0 break-words` when `subtitle` is non-string, or allow `MacroDotSummary` to wrap cleanly onto two compact lines on narrow screens.

---

### P2 — Polish, Dead Code & Minor UX/Copy Findings

1. **[P2] Dead / Unused Component & Sub-exports (`MacroRing.tsx`)**
   - **Location:** `src/ediens-web/src/components/ui/MacroRing.tsx:1-185`, `src/ediens-web/src/components/ui/index.ts:6`, `src/ediens-web/src/components/ui/Card.tsx:54-81`
   - **Details:** `MacroRing` is exported in `components/ui/index.ts` but has **0 usages** across the entire application (superseded by `SegmentedNutritionArc` and `MiniMacroRingTile`). `CardDescription` and `CardFooter` in `Card.tsx` also have 0 external consumers.
   - **Recommendation:** Delete `MacroRing.tsx` and remove its export from `components/ui/index.ts`.

2. **[P2] Residual Domain/Developer Jargon (`FEFO`) & Minor Terminology Inconsistencies**
   - **Location:** `src/ediens-web/src/features/home/ExpiringSpotlightCard.tsx:50`, `src/ediens-web/src/features/macros/MealLogForm.tsx:531`, `src/ediens-web/src/features/macros/MealHistoryList.tsx:57`, `src/ediens-web/src/features/home/HomePage.tsx:170`, `src/ediens-web/src/features/shopping/ShoppingListView.tsx:382`, `src/ediens-web/src/components/layout/AppShell.tsx:127`
   - **Details:**
     - `ExpiringSpotlightCard.tsx:50` displays `"ПОТРЕБУЄ УВАГИ · FEFO"` — `FEFO` is internal supply-chain jargon not meaningful to home cooks.
     - `MealLogForm.tsx:531` (`"Залогувати прийом їжі"`) and `MealHistoryList.tsx:57` (`"залоговано"`) use technical anglicism instead of `"Записати прийом їжі"` / `"записано"`.
     - Mixed `"інвентар"` (`HomePage.tsx:170`, `ShoppingListView.tsx:382`) vs `"запаси"` used elsewhere.
     - `AppShell.tsx:127` displays English `"KITCHEN HUB"` subtitle in the Ukrainian UI.

3. **[P2] Raw Axios Error Message Fallback Risk**
   - **Location:** `src/ediens-web/src/api/errorHandler.ts:166-171`, `src/ediens-web/src/pages/RecipeDetailPage.tsx:116`, `src/ediens-web/src/features/inventory/InventoryDashboard.tsx:76`, `src/ediens-web/src/features/shopping/ShoppingListView.tsx:124`
   - **Details:** If a non-JSON 4xx/5xx or network error occurs without `problem.detail`, `parseProblemDetails` sets `detail = errObj?.message` (e.g. `"Request failed with status code 500"` or `"Network Error"`), which callers surface via `err.problem?.detail || err.message` in toasts.
   - **Recommendation:** Avoid copying raw Axios `Request failed with status code ...` into `problem.detail` in `errorHandler.ts`; map status codes to localized Ukrainian fallback messages instead.

4. **[P2] Sub-44px Touch Targets on Mobile Interactive Controls**
   - **Location:** `RecipeIngredientsSection.tsx:125` (`~20px` quick-add pill `py-0.5 text-[10px]`), `PlannedMealsStrip.tsx:122-136` (`h-7 w-7` = `28px` stepper), `Toast.tsx:69` (`h-6 w-6` = `24px` close button), `DailyNutritionCard.tsx:53` & `MacroSummaryHero.tsx:94` (`py-1` = `~26px` arc mode pills), `AppShell.tsx:219,243` (`h-8 w-8` = `32px` mobile header icons), `CompactItemRow.tsx:115,130` & `ShoppingItemRow.tsx:47,92` (`h-9 w-9` = `36px`).
   - **Details:** Unlike `InventoryItemCard.tsx` (which explicitly uses `h-11 sm:h-9`), several mobile controls fall below the `44px` comfortable touch target threshold.

5. **[P2] Minor CSS/Layout Polish Items**
   - `AuthPage.tsx:172` includes invalid Tailwind v3 classes `h-13 w-13` alongside `h-[52px] w-[52px]`.
   - `src/index.css:43` `.glass-panel` and `tailwind.config.js:39-50` legacy `background`/`surface` aliases are unused anywhere in `src/`.
   - `FoodQuickSearchPanel.tsx:316` packs calories + all 3 macros into `FoodMediaCard`'s `line-clamp-1` metadata (`~125px` inner width at `390px`), causing mid-string truncation on mobile search cards.
   - `HouseholdModal.tsx:502,695,742` renders up to 3 `variant="primary"` gradient buttons simultaneously inside a single modal.

---

## 4. Zero-Slop Sweep Checklist

| Slop Category | Checked Scope | Result |
|---|---|---|
| `PostgreSQL`, `xmin`, `ETag`, `If-Match`, `Idempotency-Key`, `Outbox`, `HybridCache`, `VALIDATION_FAILED` in visible UI | All `.tsx` & `index.html` | **CLEAN (0 visible occurrences)** |
| Raw HTTP codes (`409`, `422`, `429`, `401`, `403`, `500`) in UI copy | All `.tsx` & `index.html` | **CLEAN (0 visible occurrences)** |
| `1-Click Cook` / `QUICK_MEALS` / `BARCODE_PRESETS` / `409 Тест` | All `src/` | **CLEAN (0 occurrences)** |
| `Анна` / `Олег` hardcoded demo logins | `AuthPage.tsx:377-402` | **FLAGGED (P1 — DEV-gated in `AuthPage.tsx`)** |
| Emoji clutter (`[\u{1F300}-\u{1FAFF}\u2600-\u27BF]`) | All `src/` & `index.html` | **CLEAN (0 occurrences)** |
| Dead/unused components | All `components/**` & `lib/**` | **FLAGGED (P2 — `MacroRing.tsx` unused)** |
