# Wave 1 Audit Report — Inspector 1D: UI Slop, UX & Component Decomposition

**Scope:** `src/ediens-web/src/pages/**`, `src/ediens-web/src/features/**`, `src/ediens-web/src/components/**`, `src/ediens-web/src/App.tsx`, `index.css`, `tailwind.config.js`, `index.html`  
**Mode:** Strictly Read-Only Inspection  
**Total Web Source Inspected:** 44 files, 10,401 lines (386,672 bytes)

---

## Executive Summary

The `ediens-web` frontend exhibits classic **iterative AI-scaffold ("vibecoded") sprawl**:
- **59.4% of the UI code lives in 8 oversized files** (`HomePage.tsx` 929L, `RecipeFormModal.tsx` 722L, `RecipeDetailPage.tsx` 569L, `RecipeCard.tsx` 556L, `InventoryDashboard.tsx` 534L, `AddInventoryModal.tsx` 526L, `App.tsx` 485L, `ShoppingListView.tsx` 478L).
- **Developer/backend internals leak directly into user-facing copy and badges** across 14+ files (`PostgreSQL xmin: OK`, `HybridCache: Ready`, `ETag: W/"xmin"`, `Idempotency-Key`, `VALIDATION_FAILED`, `DELETE з Outbox подією`, `422`, `409`, `1-Click Cook`, `Score = w₁ · ...`).
- **Dead code and unused design tokens** sit alongside active pages: `RecipesPage.tsx` + `RecipeRecommendationView.tsx` (341 lines combined) are orphaned and unreferenced by `App.tsx`, `RecipeCard.tsx`'s 278-line `default` variant is only used by that dead view, `.glass-panel` in `index.css` is unused, and the custom semantic palette in `tailwind.config.js` (`surface`, `macro.*`, `fefo.*`) is never referenced anywhere.
- **High UX friction**: multi-modal confirmation/picker loops on `HomePage.tsx` (7 modal states), missing macro recalculation when changing quantity in `MealLogForm.tsx`, unconfirmed 1-click recipe deletion in `RecipeDetailPage.tsx`, duplicated/inconsistent product search & storage-heuristic code across 4 modals/forms, and a crammed single-row header nav that breaks mobile ergonomics.

---

## 1. Slop Inventory (DELETE vs. CONSOLIDATE vs. DECOMPOSE)

### 1.1 File Size & Bloat Overview

| File | Lines | Bytes | Primary Verdict |
|---|---:|---:|---|
| `src/pages/HomePage.tsx` | 929 | 38,423 | **DECOMPOSE** (split planned strip, recipe grid, and 6 inline modals) |
| `src/features/recipes/RecipeFormModal.tsx` | 722 | 25,781 | **DECOMPOSE** (extract shared `ProductAutocomplete` & quick-create flow) |
| `src/pages/RecipeDetailPage.tsx` | 569 | 22,443 | **DECOMPOSE + FIX** (floating macro tiles, safe delete confirm, remove jargon) |
| `src/features/recipes/RecipeCard.tsx` | 556 | 22,543 | **DELETE variant + DECOMPOSE** (delete unused `default` branch lines 277–554) |
| `src/features/inventory/InventoryDashboard.tsx` | 534 | 24,363 | **DECOMPOSE + PURGE** (delete debug toggle, 4 stat cards, notice bar) |
| `src/features/inventory/AddInventoryModal.tsx` | 526 | 20,629 | **DECOMPOSE + PURGE** (delete `BARCODE_PRESETS`, dedupe heuristics/search) |
| `src/App.tsx` | 485 | 17,425 | **DECOMPOSE + PURGE** (extract shell nav, delete dev footer & fake 409 fallback) |
| `src/features/shopping/ShoppingListView.tsx` | 478 | 18,123 | **DECOMPOSE + PURGE** (unify transfer UX, purge `PostgreSQL` copy) |
| `src/features/macros/MealLogForm.tsx` | 423 | 17,094 | **DECOMPOSE + PURGE** (delete `QUICK_MEALS` & `Idempotency-Key`, fix qty scaling) |
| `src/features/shopping/TransferReviewModal.tsx` | 372 | 12,816 | **CONSOLIDATE** (extract 178-line `getSmartStorageDefaults` to shared util) |
| `src/features/macros/MacroTrackerView.tsx` | 366 | 15,533 | **CONSOLIDATE + PURGE** (merge 4 redundant macro cards with ring hero) |
| `src/features/household/HouseholdModal.tsx` | 336 | 13,386 | **KEEP / REFINE** (align inputs/styles with design system) |
| `src/features/recipes/RecipeRecommendationView.tsx` | 326 | 12,928 | **DELETE** (dead/orphaned view + heavy AI/formula slop) |
| `src/features/inventory/EditInventoryModal.tsx` | 261 | 10,510 | **CONSOLIDATE + PURGE** (delete `ETag` footer, `⚠️`, `(Expires At)`) |
| `src/components/ui/MacroRing.tsx` | 213 | 7,325 | **DECOMPOSE / REPLACE** (evolve into Segmented Radial Arc Gauge + Score Ring) |
| `src/features/household/HouseholdSelector.tsx` | 208 | 8,699 | **PURGE** (merge duplicate footer buttons lines 180–202) |
| `src/features/inventory/InventoryItemCard.tsx` | 206 | 7,571 | **DECOMPOSE + PURGE** (delete `ETag` badge, `409` debug btn, `✕`, 5-btn clutter) |
| `src/components/ui/ConflictResolutionModal.tsx` | 149 | 5,517 | **PURGE JARGON** (hide raw `ETag (xmin)` / `If-Match` code block) |
| `src/features/macros/EditTargetsModal.tsx` | 130 | 4,278 | **PURGE + FIX** (remove `VALIDATION_FAILED`, sync state on prop/open change) |
| `src/features/recipes/MissingIngredientsModal.tsx` | 120 | 4,546 | **PURGE JARGON** (remove `(422)`, `1-Click Cook`, redundant info box) |
| `src/features/macros/MealHistoryList.tsx` | 94 | 4,652 | **FIX COPY** (fix broken empty-state reference to `«Рецепти»` & `1-Click Cook`) |
| `src/features/shopping/ShoppingItemRow.tsx` | 70 | 2,505 | **PURGE FAKE DATA** (remove hardcoded `'user-anna-02' ? 'Анна' : 'Олег'`) |
| `src/pages/RecipesPage.tsx` | 15 | 512 | **DELETE** (dead wrapper page, unreferenced anywhere) |

---

### 1.2 Detailed Per-File Slop Breakdown

#### `src/ediens-web/src/App.tsx` (485 lines, 17,425 bytes)
- **DELETE — Technical Footer (`lines 427–437`):** Displays `ēdiens • React 19 • Vite • FEFO Inventory • RFC 9457 OCC • Offline-First` and `PostgreSQL xmin: OK • HybridCache: Ready`. Pure developer vanity slop.
- **DELETE — Header Status Badge (`lines 345–366`):** `ONLINE` / `OFFLINE` monospace pill (`Wifi`/`WifiOff`) permanently occupying header space even when online. Only show a subtle offline banner when `!isOffline === false`.
- **DELETE / FIX — Fake Global 409 Handler (`lines 65–72, 199–214, 439–466`):** Hardcodes fake fallback quantities (`500`, `400`), generic `'Складський продукт'`, and `onReapplyWithServerQuantity` (`lines 457–464`) does NOT actually retry any API call—it just displays a fabricated success toast (`Запит повторено з If-Match...`).
- **PURGE JARGON — Error Bus Toasts (`lines 192–241`):** Titles expose raw HTTP/backend codes to users: `'429 Rate Limit Exceeded'`, `'409 Conflict Detected'`, `'Nевідповідність ETag (PostgreSQL xmin)'`, `'404 Item Not Found'`, `'422 Insufficient Inventory'`, `'500 Server Error'`.
- **DECOMPOSE — Shell & Modal Coupling (`lines 266–481`):** `App.tsx` mixes navigation shell, household bootstrap/sessionStorage syncing, RFC 9457 error-bus wiring, and global modals. Extract `AppShell` (mobile floating dock + desktop rail) and `useGlobalNotifications` / `useHouseholdContext`.

#### `src/ediens-web/src/pages/HomePage.tsx` (929 lines, 38,423 bytes)
- **DELETE — Redundant Catalog Picker Modal (`lines 60–63, 612–676`):** `isPickerOpen` opens a full modal listing `catalogRecipes` with a search box and servings number input—duplicating the "Всі рецепти" searchable grid visible directly below on the same page.
- **DELETE / CONSOLIDATE — Add-to-Plan Servings Prompt Modal (`lines 73–74, 832–899`):** Clicking `У план` on a recipe card opens a modal just to pick `1..20` servings (even though default is 1 and planned cards already have an inline `- / +` stepper!). Replace with 1-tap add (default `householdMembersCount` or `1`) + inline stepper on planned items.
- **DECOMPOSE — 6 Inline Modals + Helper Duplication (`lines 612–926`):** `HomePage.tsx` directly renders 6 `<Modal>` / sub-modal trees (`isPickerOpen`, `isClearConfirmOpen`, `removeConfirmItem`, `consumeModalItem`, `addToPlanModalRecipe`, `missingModalData`, plus `RecipeFormModal`), plus duplicates `handleAddMissingToShopping` (`lines 294–319`) identically with `RecipeDetailPage.tsx:207–237`.
- **FIX COPY — Empty State Mismatch (`line 586`):** References button `«+ Новий рецепт»`, whereas the actual button at `line 558` is labeled `Додати рецепт`.
- **CONSOLIDATE — Planned Card Interaction (`lines 452–530`):** Clickable `<div>` card wraps nested `onClick={(e) => e.stopPropagation()}` zones for `Спожити`, `Trash2`, and `- / +` servings stepper.

#### `src/ediens-web/src/features/recipes/RecipeCard.tsx` (556 lines, 22,543 bytes)
- **DELETE — Dead `default` Variant (`lines 277–554`, 278 lines):** Never rendered in the active app (`HomePage.tsx:598` exclusively passes `variant="compact"`). Contains heavy clutter: top availability badge, prep time pill, edit/delete icon buttons, status badge, servings stepper, 4-button meal-type switcher, 4-column macro ribbon, full expanded ingredients checklist, collapsible instructions, AND 2 footer buttons (`+ У план` + `Приготувати (1-Click Cook)`).
- **DECOMPOSE — `compact` Variant (`lines 156–275`):** Even the `compact` variant embeds an expandable ingredients accordion (`lines 207–255`) inside a `role="button"` card (`line 164`), creating nested interactive controls inside a clickable container. For the 2-column visual card redesign, strip the inline accordion and move full ingredient inspection to `RecipeDetailPage`.
- **PURGE JARGON (`line 549`):** `'Приготувати (1-Click Cook)'`.

#### `src/ediens-web/src/features/recipes/RecipeFormModal.tsx` (722 lines, 25,781 bytes)
- **DECOMPOSE — Nested Sub-Form Inside Autocomplete (`lines 51–325`):** `IngredientProductField` (275 lines) combines debounced product search, a floating dropdown, AND an inline 5-field "create product" mini-form (`showCreateForm`, `lines 254–322`) inside each ingredient row inside a scrollable `max-h-[72vh]` modal. Extract a reusable `ProductSearchInput` component and move quick-product creation to a clean secondary step or dedicated lightweight popover/drawer.
- **CONSOLIDATE — Nutrition Hydration & Macro Preview (`lines 364–428, 675–707`):** Fires N parallel `searchProducts` calls on edit open (`lines 368–381`) and approximates `pcs` as `100g` (`line 418`: `row.unit === 'pcs' ? qty : qty / 100`), diverging from `MealLogForm.tsx`'s `getPieceRatio()`.
- **FIX COPY (`line 570`, `line 617`):** `1-Click Cook` jargon (`line 570`) and typo `Додати інгредінт` (`line 617`, missing `є`).

#### `src/ediens-web/src/pages/RecipeDetailPage.tsx` (569 lines, 22,443 bytes)
- **PURGE JARGON (`lines 177, 199, 465`):** `'1-Click Cook виконано!'`, `'Помилка виконання 1-Click Cook'`, `'Спожити зараз (1-Click Cook)'`.
- **FIX UX / SAFETY (`lines 239–257, 342–351`):** `handleDelete` immediately deletes the recipe on click with **zero confirmation modal**, unlike `HomePage` which confirms removing a planned item.
- **DECOMPOSE (`lines 355–539`):** Monolithic header card mixes urgent badge, title, servings stepper, 4-tile КБЖВ grid, and primary action buttons; needs decomposition into Hero + floating overlapping Macro Ring tiles + compact action bar + 2-col ingredients/steps.
- **CONSOLIDATE (`lines 299–320`):** `computedIngredients` logic is copy-pasted identically from `RecipeCard.tsx:86–107`, and `handleAddMissingToShoppingList` (`lines 207–237`) is duplicated from `HomePage.tsx:294–319`.

#### `src/ediens-web/src/features/inventory/InventoryDashboard.tsx` (534 lines, 24,363 bytes)
- **DELETE — Production Debug Toggle (`lines 36, 229–239, 446–447`):** Exposes `'409 Тест'` / `'Тест-панель: Увімкнено'` button in the main user toolbar and `handleSimulateConflict` (`lines 173–205`) sending hardcoded `'W/"stale_xmin_token_99999"'`.
- **DELETE — Decorative Notice Banner (`lines 383–399`):** Repeats the active sort dropdown choice in a full-width banner and displays raw `ETag: W/"xmin"`.
- **CONSOLIDATE — 4 Large Stat/Filter Cards (`lines 262–330`):** 4 multi-line cards (`Всього партій`, `Критичні (<24 год)`, `Спливають (1–3 дні)`, `Свіжі (>3 днів)`) with filler status lines (`● Активний фільтр`, `Потребують споживання`, `Безпечний запас`) push actual inventory items below the fold on mobile. Collapse into compact segmented filter pills with count badges.
- **PURGE JARGON (`lines 223–225`):** `Облік партій продуктів (First Expired, First Out) з оптимістичним контролем версій (PostgreSQL xmin OCC).`
- **FIX BUG (`lines 3, 54`):** Imports and passes `DEFAULT_HOUSEHOLD_ID` instead of `getActiveHouseholdId()`.

#### `src/ediens-web/src/features/inventory/InventoryItemCard.tsx` (206 lines, 7,571 bytes)
- **DELETE — Raw `ETag` Badge (`lines 89–91`):** Renders `ETag: {item.etag}` on every single inventory card.
- **DELETE — Debug `409` Action (`lines 180–191`):** Renders a `409` button on cards when debug toggle is active.
- **PURGE JARGON & SYMBOL CLUTTER (`lines 136, 174`):** Literal `'✕'` button (`line 136`) instead of `<X />` icon; tooltip `'Списати як зіпсоване (DELETE з Outbox подією)'` (`line 174`).
- **DECOMPOSE — Overloaded Card Footer (`lines 141–202`):** 5 separate buttons/actions (`Спожити` + inline drawer, `Pencil`, `Зіпсовано`, `409`, `Trash2`) crammed into a 1/4-width grid card. Replace with compact action row + overflow (`...`) menu for Edit / Mark Spoiled / Delete.

#### `src/ediens-web/src/features/inventory/AddInventoryModal.tsx` (526 lines, 20,629 bytes)
- **DELETE — Hardcoded Demo Presets (`lines 15–21, 289–307`):** `BARCODE_PRESETS` (`Швидкий EAN: Молоко 2.5%, Куряче філе...`) are seeded demo shortcuts masquerading as product UI.
- **PURGE JARGON & SYMBOLS (`lines 130, 173, 201, 248, 251`):** Literal `'✓'` prefix in messages (`lines 130, 173`), raw `'VALIDATION_FAILED'` in user error (`line 201`), `(FEFO)` in title & description (`lines 248, 251`).
- **CONSOLIDATE — Duplicated Heuristics & Product Search (`lines 54–186`):** Duplicates the exact 22-line `if/else` keyword-matching block (`молоко`, `крупа`, `філе`, `яйця`) in both `handleSelectProduct` (`lines 105–128`) and `handleBarcodeLookup` (`lines 148–171`), and duplicates product autocomplete UI from `MealLogForm.tsx` and `RecipeFormModal.tsx`.
- **FIX BUG (`lines 6, 214`):** Uses `DEFAULT_HOUSEHOLD_ID` instead of `getActiveHouseholdId()`.

#### `src/ediens-web/src/features/inventory/EditInventoryModal.tsx` (261 lines, 10,510 bytes)
- **DELETE — `ETag` Footer (`lines 133–136`):** Displays `ETag: {item.etag}` in the modal footer.
- **PURGE EMOJI & JARGON (`lines 129, 216, 224`):** `'⚠️'` emoji (`line 216`), `'з оптимістичним контролем версій'` (`line 129`), `'Термін придатності (Expires At)'` (`line 224`).

#### `src/ediens-web/src/features/macros/MacroTrackerView.tsx` (366 lines, 15,533 bytes)
- **CONSOLIDATE — 4 Redundant Macro Breakdown Cards (`lines 204–348`, 145 lines):** Four nearly identical copy-pasted `<Card>` blocks (`Калорії (Energy)`, `Білки (Protein)`, `Жири (Fat)`, `Вуглеводи (Carbs)`) repeating data already displayed by `MacroRing`, with English parenthetical labels. Replace with a single data-driven Segmented Radial Arc Gauge / Score Ring Card + compact 4-item bar list.
- **DELETE — Filler Text (`lines 180, 143`):** `'Динамічне концентричне макро-кільце'`.
- **PURGE JARGON (`line 111`):** `'Залишок перераховано атомарно.'`

#### `src/ediens-web/src/features/macros/MealLogForm.tsx` (423 lines, 17,094 bytes)
- **DELETE — Developer Badge (`lines 210–213`):** `Idempotency-Key: {idempotencyKey.slice(0, 8)}...` pill in card header.
- **DELETE — Hardcoded `QUICK_MEALS` Demo Pills (`lines 23–29, 217–235`):** Static 5-item preset list (`Вівсянка з бананом та медом`, etc.) clutters the logging card.
- **PURGE JARGON (`line 178`):** `'(VALIDATION_FAILED: quantity > 0, calories >= 0)'`.
- **CONSOLIDATE (`lines 31–41, 71–149, 268–355`):** Duplicates product search dropdown (`lines 292–327`) and embeds a 10-line `getPieceRatio` heuristic.

#### `src/ediens-web/src/features/macros/MealHistoryList.tsx` (94 lines, 4,652 bytes) & `EditTargetsModal.tsx` (130 lines, 4,278 bytes)
- **FIX COPY (`MealHistoryList.tsx:44`):** References `форму вище` (on desktop it's beside it) and `через 1-Click Cook на вкладці «Рецепти»` (dead tab name + jargon).
- **PURGE JARGON (`EditTargetsModal.tsx:30`):** `'(VALIDATION_FAILED)'`.
- **FIX BUG (`EditTargetsModal.tsx:16–19`):** `useState` only reads `targets` on initial mount; opening the modal after `loadData()` updates `targets` shows stale initial defaults (`2200/160/65/240`).

#### `src/ediens-web/src/features/shopping/ShoppingListView.tsx` (478 lines, 18,123 bytes), `ShoppingItemRow.tsx` (70 lines), `TransferReviewModal.tsx` (372 lines)
- **PURGE JARGON (`ShoppingListView.tsx:124, 229, 248, 262, 289, 425`):** Mentions `PostgreSQL` 5 times to end users and `Перенести в 1-клік` (`line 425`).
- **DELETE — Fake Sync Pill (`ShoppingListView.tsx:294–299`):** Decorative `Автосинхронізація` badge with `<Database />` icon.
- **DELETE — Fake User Attribution (`ShoppingItemRow.tsx:51`):** `{item.addedByUserId === 'user-anna-02' ? 'Анна' : 'Олег'}` hardcodes two names for any user ID!
- **CONSOLIDATE (`TransferReviewModal.tsx:18–195`):** 178-line `getSmartStorageDefaults` keyword table duplicates `AddInventoryModal`'s heuristics and is re-executed on every render at `line 313` even after user edits zone.

#### `src/ediens-web/src/features/household/HouseholdSelector.tsx` (208 lines) & `HouseholdModal.tsx` (336 lines)
- **CONSOLIDATE (`HouseholdSelector.tsx:180–202`):** Footer renders two separate buttons (`Керування сім'єю та учасники` and `Приєднатися за кодом запрошення`) that invoke the exact same handler (`onOpenManageModal()`).
- **CLEANUP (`HouseholdModal.tsx`):** Solid modal structure, though `166–168` exposes raw English role (`Owner`/`Member`) without Ukrainian localization (also in `HouseholdSelector.tsx:100, 160`).

#### Dead Files, Dead Styles, & Technical Copy in Shared UI / Root Files
- **DELETE — Dead Pages/Features:**
  - `src/ediens-web/src/pages/RecipesPage.tsx` (15L / 512B) — completely unreferenced.
  - `src/ediens-web/src/features/recipes/RecipeRecommendationView.tsx` (326L / 12,928B) — only imported by dead `RecipesPage.tsx`; contains AI formula slop (`lines 230–246`: `Score = w₁ · ExpiringStockMatch + w₂ · MacroBudgetFit - w₃ · MissingIngredientsCount`) and `Транзакційне списання FEFO` badge (`lines 214–217`).
- **DELETE — Dead CSS & Unused Tokens:**
  - `src/ediens-web/src/index.css:16`: Comment `/* Custom scrollbars for ElevenLabs aesthetic */` (prompt artifact).
  - `src/ediens-web/src/index.css:36–41`: `.glass-panel` class has 0 usages in `src/`.
  - `src/ediens-web/tailwind.config.js:12–49`: `surface`, `border`, `macro.*`, `fefo.*` custom colors have 0 usages (`bg-surface`, `text-macro-*`, `text-fefo-*` all unused).
  - `src/ediens-web/index.html:5, 8`: Default `/vite.svg` favicon and nonsense/jargon meta description (`за FEFO, ... оптимістичне блокування замовлень`).
- **PURGE JARGON — Shared UI Components:**
  - `ConflictResolutionModal.tsx:63, 113–118, 142–144`: `(409 Conflict)`, `ETag (xmin)`, `If-Match: ...`.
  - `MissingIngredientsModal.tsx:42, 110–116`: `(422)`, `1-Click Cook`, and decorative blue info box repeating the button label.
  - `RateLimitBanner.tsx:16`: `(429 Rate Limit Exceeded)`.
  - `Badge.tsx:100`: `< 24 год!` + `animate-pulse-subtle` + `animate-ping` (two simultaneous animations on `fefo-critical` badges).
  - `Card.tsx:40–66`: `CardDescription` and `CardFooter` are exported but unused; `MacroRing.tsx:164–210` `showLegend` block is unused (`MacroTrackerView` passes `showLegend={false}`).

---

## 2. UX Friction Audit

### 2.1 Click-Count & Journey Friction on Core Tasks

| Core Task | Current Flow & Clicks | Friction & Bugs Observed |
|---|---|---|
| **Log a Meal** | 1. Switch to `Макроси` tab -> 2. Type product -> 3. Click dropdown -> 4. Adjust quantity -> **BUG: macros don't recalculate!** -> 5. Manually edit КБЖВ -> 6. Submit. | **Broken scaling (`MealLogForm.tsx:138–149`):** Changing `quantity` or `unit` after selecting a catalog product leaves `calories/protein/fat/carbs` frozen at the initial default quantity. No quick `+` log action from `Home` or `App` shell. `MacroTrackerView` does not listen to `ediens:macros-updated`. |
| **Add Inventory Item** | 1. Switch to `Холодильник` -> 2. Click `Додати продукт` -> 3. Search/barcode -> 4. Pick preset expiry (`+1..+90` days only) -> 5. Submit. | **No custom date picker** in `AddInventoryModal.tsx:476–512` (unlike `EditInventoryModal.tsx:226` which has `<input type="date">` + different presets). Uses `DEFAULT_HOUSEHOLD_ID` (`line 214`) instead of `getActiveHouseholdId()`. Cannot create a missing catalog product here (unlike `RecipeFormModal`). |
| **Cook / Plan a Recipe** | **Plan from Home:** Click `У план` -> Modal opens -> Adjust servings -> Click `У план` (3 clicks) OR click `Додати в план` -> Modal lists all recipes -> Click `Обрати` (duplicates grid below). **Cook:** Open detail -> Click `Спожити зараз` (hardcoded `Dinner`). **Delete:** 1 click on `Видалити` -> **instant unconfirmed deletion!** | `HomePage` uses 2 different modals to add to plan; `mealType: 'Dinner'` is hardcoded in `HomePage.tsx:226` and `RecipeDetailPage.tsx:169`; `RecipeDetailPage.tsx:239–257` deletes recipes without confirmation while `HomePage` requires confirmation just to unplan. |
| **Transfer Shopping Items** | 1. Check item -> 2. Transient banner appears (`Перенести в 1-клік`, hardcoded defaults) -> OR click `Перенести куплені в інвентар (N)` -> Review modal -> Confirm. | **Split transfer model:** Checking a 2nd item overwrites `justPurchasedItem` (`ShoppingListView.tsx:158`). Quick-add bar (`lines 305–344`) has **no product catalog autocomplete**, creating plain-text names disconnected from `productId`. |

### 2.2 Broken Mobile Ergonomics

1. **Crammed Single-Row Sticky Header (`App.tsx:267–368`):** Logo + `HouseholdSelector` + 4 horizontal `<nav>` buttons (`Головна`, `Холодильник`, `Макроси`, `Покупки`) + badges all compete inside one `h-16` bar. On 360px–430px viewports, the nav overflows horizontally and `HouseholdSelector` collides with nav tabs.
2. **Oversized Touch Targets vs. Micro Controls:** `HomePage.tsx:505–527` and `RecipeDetailPage.tsx:384–406` use `h-6 w-6` / `h-7 w-7` (24–28px) stepper buttons (below the 44px mobile touch minimum), while `InventoryItemCard.tsx:141–202` packs 5 distinct buttons into one narrow row.
3. **Nested Scrollable Modals (`RecipeFormModal.tsx:572`):** Inside `max-h-[72vh] overflow-y-auto`, each ingredient row can open an absolute autocomplete dropdown (`lines 203–252`) or expand a 5-input inline product-creation form (`lines 255–322`), causing clipped dropdowns and scroll-within-scroll traps on mobile.
4. **Toast Collision (`Toast.tsx:109`):** `fixed bottom-4 right-4` will collide with any bottom navigation dock unless offset (`bottom-24 sm:bottom-6`).

### 2.3 Inconsistent Forms, Empty States & Loading States

- **Form Primitives Bypassed:** `Input` (`components/ui/Input.tsx`) is ignored in favor of raw `<input>` / `<select>` / `<textarea>` in `HomePage.tsx:632`, `RecipeFormModal.tsx:597,636,646`, `InventoryItemCard.tsx:112`, `InventoryDashboard.tsx:360`, `AddInventoryModal.tsx:462`, `MealLogForm.tsx:343,363–402`, `ShoppingListView.tsx:315,324`, and `TransferReviewModal.tsx:340,358`—producing inconsistent padding, focus rings, and font sizes.
- **Loading State Gaps:**
  - `HomePage.tsx:572` & `RecipeDetailPage.tsx:265`: Plain centered text (no skeleton/spinner).
  - `InventoryDashboard.tsx:402`: Spinner + verbose DB message.
  - `MacroTrackerView.tsx` & `ShoppingListView.tsx`: **No loading skeleton or empty/loading state** on initial fetch (`ShoppingListView` only changes badge text `Синхронізація...` and flashes the empty card while loading!).
- **Broken Empty States:** `HomePage.tsx:586` (`«+ Новий рецепт»` button doesn't exist) and `MealHistoryList.tsx:44` (`форму вище`, `вкладці «Рецепти»`, `1-Click Cook`).

---

## 3. Information Architecture & Decomposition Proposal (Dark Botanical Obsidian)

### 3.1 Target Navigation Shell & Global Primitives
- **Mobile:** Floating bottom glass dock (`4` core destinations: `Головна`, `Запаси`, `Макроси`, `Покупки`) split around a **center `+` Quick-Action FAB** (opens lightweight action sheet: *Залогувати прийом їжі*, *Додати в холодильник*, *Створити рецепт*, *Додати до покупок*).
- **Desktop (`lg+`):** Minimal left vertical rail (brand mark `ē`, 4 icon+label nav items, `+` quick-action trigger, household pill at bottom) + clean top context bar (page title + household switcher).
- **Delete:** Footer bar (`App.tsx:427–437`), permanent `ONLINE`/`OFFLINE` header badge (`lines 347–365`), and dead `RecipesPage.tsx` / `RecipeRecommendationView.tsx`.

### 3.2 Page-by-Page Component Hierarchy

| Route / View | Proposed Component Tree | Visual / UX Pattern |
|---|---|---|
| **Shell (`App.tsx` -> `layout/AppShell.tsx`)** | `AppShell` -> `DesktopRail` + `MobileBottomDock` + `QuickActionSheet` + `HouseholdModal` + `ToastContainer` | Dark Botanical Obsidian tokens (`#0B0D0C` canvas, `#121614` elevated, `#1C221E` borders, botanical sage/emerald `#34D399` / `#6EE7B7` & warm amber accents). |
| **Home (`HomePage.tsx`)** | `HomePage` -> `TodayMacroSummaryStrip` (compact ring/score link to Macros) + `PlannedMealsStrip` (compact action rows with inline `- / +`, Cook, Remove) + `RecipeCatalogSection` (search + filter chips + **2-col visual `RecipeCard`** grid) | 2-col visual recipe cards: clean image/botanical header gradient, availability dot pill, prep time, title, compact 1-line КБЖВ, single `+` Plan icon button. Zero inline ingredient accordions or modal pickers. |
| **Recipe Detail (`RecipeDetailPage.tsx`)** | `RecipeDetailPage` -> `RecipeHeroHeader` (back, edit, confirmed delete) + **Floating Overlapping `MacroRingTile` Strip** (4 compact ring tiles overlapping hero bottom edge) + `ServingsAndActionsBar` (stepper, meal-type pill, `Приготувати`, `У план`) + `IngredientsChecklist` + `PreparationSteps` | Translucent floating macro ring tiles (`Calories`, `Protein`, `Fat`, `Carbs`) overlapping the hero card; safe delete confirmation modal; shared `scaleIngredients()` helper. |
| **Macros (`MacroTrackerView.tsx`)** | `MacroTrackerView` -> `MacroHeroCard` (**Segmented Radial Arc Gauge** + **Score Ring Card** with target editor trigger) + `QuickMealLogCard` (live product search + reactive scaling on qty/unit change) + `MealHistoryList` | Consolidates `MacroRing` + 4 redundant macro cards into one Segmented Radial Arc Gauge with inline macro progress rows. |
| **Inventory (`InventoryDashboard.tsx`)** | `InventoryDashboard` -> `InventoryToolbar` (Location pills + Freshness filter chips with inline counts + Search + Sort) + `InventoryActionRowList` / compact cards (single primary `Спожити` action + `...` overflow menu for Edit / Spoiled / Delete) | Deletes the 4 giant stat cards, debug `409 Тест` button, notice ribbon, and `ETag` badges. |
| **Shopping (`ShoppingListView.tsx`)** | `ShoppingListView` -> `ShoppingQuickAdd` (with optional product catalog autocomplete) + `FilterPills` + `ShoppingActionRows` (clean check/uncheck, quantity, delete) + `PurchasedTray` (single unified `Перенести на склад` trigger -> `TransferReviewModal`) | Removes `PostgreSQL` copy, fake `Автосинхронізація` badge, fake `Анна/Олег` attribution, and split 1-click banner. |

---

### 3.3 Phased Execution Plan

#### Wave 3: Slop Purge & Logic Fixes (No Visual Overhaul Yet)
1. **Dead Code & Slop Purge:**
   - Delete `src/ediens-web/src/pages/RecipesPage.tsx` and `src/ediens-web/src/features/recipes/RecipeRecommendationView.tsx`.
   - Remove `default` variant from `RecipeCard.tsx` (`lines 277–554`), reducing it from 556L to ~175L.
   - Purge all developer jargon (`PostgreSQL`, `xmin`, `ETag`, `Idempotency-Key`, `VALIDATION_FAILED`, `1-Click Cook`, `409`/`422`/`429` codes, `HybridCache`, `Outbox`) across `App.tsx`, `InventoryDashboard.tsx`, `InventoryItemCard.tsx`, `AddInventoryModal.tsx`, `EditInventoryModal.tsx`, `MealLogForm.tsx`, `EditTargetsModal.tsx`, `ShoppingListView.tsx`, `MissingIngredientsModal.tsx`, `ConflictResolutionModal.tsx`, `RecipeDetailPage.tsx`, `index.html`.
   - Delete `App.tsx` dev footer (`lines 427–437`), `ONLINE/OFFLINE` header badge (`lines 347–365`), `InventoryDashboard.tsx` `409 Тест` debug mode & notice banner (`lines 229–239, 383–399`), `AddInventoryModal.tsx` `BARCODE_PRESETS`, `MealLogForm.tsx` `QUICK_MEALS`, `ShoppingItemRow.tsx` hardcoded `Анна/Олег` (`line 51`), and `.glass-panel` (`index.css:36–41`).
2. **Logic & Safety Fixes:**
   - Fix `InventoryDashboard.tsx` and `AddInventoryModal.tsx` to use `getActiveHouseholdId()` instead of `DEFAULT_HOUSEHOLD_ID`.
   - Fix `MealLogForm.tsx` to store selected product's per-100g macros and dynamically recalculate `calories/protein/fat/carbs` whenever `quantity` or `unit` changes.
   - Fix `EditTargetsModal.tsx` with `useEffect` syncing state when `targets` or `isOpen` changes.
   - Add delete confirmation modal to `RecipeDetailPage.tsx:handleDelete` and allow choosing `mealType` when cooking.
   - Fix `HomePage.tsx` empty state copy (`line 586`) and `MealHistoryList.tsx` empty state copy (`line 44`).
   - Extract shared helpers: `src/lib/storageHeuristics.ts` (deduping `TransferReviewModal` + `AddInventoryModal`), `src/lib/recipeScaling.ts` (deduping `RecipeCard` + `RecipeDetailPage`), and `src/features/shopping/addMissingToShopping.ts` (deduping `HomePage` + `RecipeDetailPage`).

#### Wave 4–5: Design System & Dark Botanical Obsidian Redesign
1. **Design Tokens & Shared Primitives (`tailwind.config.js`, `index.css`, `components/ui/**`):**
   - Replace unused `surface`/`macro`/`fefo` tokens in `tailwind.config.js` with active Dark Botanical Obsidian tokens and enforce them across all UI primitives (`Button`, `Card`, `Badge`, `Input`, `Select`, `Textarea`, `Modal`, `ConfirmModal`).
   - Build shared `ProductAutocomplete` primitive (replacing 3 separate implementations in `AddInventoryModal`, `MealLogForm`, `RecipeFormModal`), plus `ServingsStepper` primitive (replacing 4 separate implementations in `HomePage`, `RecipeDetailPage`, `RecipeCard`).
   - Build `SegmentedRadialArcGauge` and `ScoreRingCard` to replace `MacroRing.tsx` + `MacroTrackerView.tsx`'s 4 redundant cards.
2. **Shell & Page Decomposition:**
   - Extract `AppShell` (`DesktopRail` + `MobileBottomDock` with center `+` Quick-Action sheet) out of `App.tsx`, moving `ToastContainer` above the mobile dock.
   - Split `HomePage.tsx` (929L -> `<220L`) into `PlannedMealsStrip`, `RecipeCatalogGrid` (2-col visual `RecipeCard`), and shared `ConfirmModal`; eliminate `isPickerOpen` and `addToPlanModalRecipe`.
   - Split `RecipeFormModal.tsx` (722L -> `<280L`) by extracting `IngredientRowEditor` + `QuickCreateProductPopover` outside the autocomplete dropdown.
   - Redesign `RecipeDetailPage.tsx` with overlapping floating Macro Ring tiles and compact action rows.
   - Redesign `InventoryDashboard.tsx` + `InventoryItemCard.tsx` (compact filter pills + compact action row with overflow menu + unified `InventoryItemModal` with both presets and `<input type="date">`).
   - Streamline `ShoppingListView.tsx` into compact action rows with a unified `TransferReviewModal` flow.
