# ēdiens Design System — Dark Botanical Obsidian

Canonical visual and component reference for **ēdiens** (`src/ediens-web`). All UI features, mockups, and visual artifacts should follow these tokens and conventions.

Source of truth in code:
- Tailwind tokens: `src/ediens-web/tailwind.config.js`
- CSS variables & utility surfaces: `src/ediens-web/src/index.css`
- Fonts & PWA theme: `src/ediens-web/index.html`

---

## 1. Visual Direction & Principles

- **Theme:** Dark-only (`color-scheme: dark`, `<html class="dark">`), built around deep obsidian-moss surfaces, whisper-thin glass hairlines, and high-contrast botanical lime/mint accents.
- **Atmosphere:** Matte charcoal cards layered over `#0A0D0B` canvas with a subtle top radial olive-emerald ambient glow (`.obsidian-ambient-glow`).
- **Numeric clarity:** Always use `.tabular-nums-clean` (`font-variant-numeric: tabular-nums`) for macros, calories, weights, prices, and expiry counters.
- **Language:** Primary UI copy is Ukrainian (`lang="uk"`), mobile-first PWA (`min-h-[100dvh]`, `viewport-fit=cover`).

---

## 2. Color Tokens

### Surfaces (`obsidian.*` & CSS vars)
| Token | Hex / Value | Usage |
| :--- | :--- | :--- |
| `obsidian.canvas` / `--bg-canvas` | `#0A0D0B` | App canvas, PWA `theme-color`, scrollbar track |
| `obsidian.deep` / `--bg-deep` | `#0D110F` | Deep background layer / ambient fade |
| `obsidian.card` / `--bg-card` | `#141916` | Primary card surface (`.obsidian-surface`) |
| `obsidian.row` | `#151A17` | List/item row surface |
| `obsidian.elevated` / `--bg-elevated` | `#181E1B` | Elevated panels, sheets, inputs |
| `obsidian.track` | `#262D29` | Progress tracks, hover surfaces, scrollbar thumb |

### Botanical Brand & Text (`botanical.*`)
| Token | Hex | Usage |
| :--- | :--- | :--- |
| `botanical.lime` / `--accent-lime` | `#C8F560` | Primary CTA gradient start, active selection (`#C8F560/20`) |
| `botanical.mint` / `--accent-mint` | `#52D6A8` | Primary CTA gradient end, fresh/positive accent |
| `botanical.glow` | `#2C4A38` | Top radial ambient glow tint |
| `botanical.mist` / `--text-mist` | `#F3F6F4` | Primary foreground text |
| `botanical.sage` / `--text-sage` | `#7E8B84` | Secondary/muted text, labels, metadata |

### Borders & Glass
| Token | Value | Usage |
| :--- | :--- | :--- |
| `border.DEFAULT` / `--hairline` | `rgba(255, 255, 255, 0.06)` | Default hairline card & glass border |
| `border.subtle` | `rgba(255, 255, 255, 0.10)` | Focused/subtle dividers |
| `border.bright` | `rgba(255, 255, 255, 0.16)` | Interactive hover / emphasized borders |
| `.obsidian-glass` / `.glass-panel` | `rgba(20, 25, 22, 0.78)` + `blur(22px)` | Floating docks, sticky headers, bottom sheets |

### Nutrition Macros (`macro.*`)
| Token | Hex | Usage |
| :--- | :--- | :--- |
| `macro.calories` | `#B8F068` | Calorie rings & arcs |
| `macro.protein` | `#E85D5D` | Protein indicators |
| `macro.carbs` | `#9B8AFB` | Carbohydrate indicators |
| `macro.fat` | `#9FE870` | Fat indicators |

### Freshness / FEFO Status (`fefo.*`)
| Token | Hex | Usage |
| :--- | :--- | :--- |
| `fefo.fresh` | `#52D6A8` | Fresh / safe expiry window |
| `fefo.warning` | `#EAB34B` | Expiring soon |
| `fefo.critical` | `#E85D5D` | Urgent / expires today |
| `fefo.expired` | `#5A655F` | Expired / muted state |

---

## 3. Typography

- **Sans (`font-sans`):** `Plus Jakarta Sans`, `Inter`, system sans-serif fallback (weights 400–800).
- **Mono (`font-mono`):** `JetBrains Mono`, `ui-monospace` fallback (weights 400–600) for technical values, codes, and aligned metrics.
- **Numbers:** Apply `.tabular-nums-clean` on macro totals, quantities, and timers to prevent layout jitter.

---

## 4. Shape, Surface & Motion

- **Radii:** `rounded-card` (`24px`) for main cards, `rounded-media` (`16px`) for food/recipe photography, `rounded-full` for pills/buttons/scrollbars.
- **Primary CTA (`.btn-botanical-primary`):** Horizontal gradient `#C8F560 → #52D6A8`, dark `#0A0D0B` semibold text, subtle lime hover glow, `scale(0.98)` active press.
- **Motion:** Crisp spring-like easing `cubic-bezier(0.16, 1, 0.3, 1)`:
  - `animate-fade-in` (180ms, subtle scale `0.98 → 1`)
  - `animate-slide-up` (240ms, `14px → 0`, modals & sheets)
  - `animate-slide-down` (200ms, `-10px → 0`, banners & dropdowns)
  - `animate-pulse-subtle` (2s opacity pulse for loading/live states)

---

## 5. Component Inventory (`src/ediens-web/src/components/`)

- **Layout (`layout/`):** `AppShell`, `QuickActionSheet`
- **UI Primitives (`ui/`):** `Badge`, `Button`, `Card`, `Input`, `Modal`, `QuantityStepper`, `Toast`, `MacroRing`, `RateLimitBanner`, `ConflictResolutionModal`
- **Data & Food Visualization (`viz/`):** `SegmentedNutritionArc`, `MiniMacroRingTile`, `MacroDotSummary`, `FoodMediaCard`, `CompactItemRow`
