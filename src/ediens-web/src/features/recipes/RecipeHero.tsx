import { useId, useState } from 'react';
import {
  ArrowLeft,
  CalendarCheck,
  CalendarPlus,
  Loader2,
  Pencil,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { cn } from '../../lib/utils';

interface HeroBotanicalTheme {
  baseBg: string;
  glowPrimary: string;
  glowSecondary: string;
  stroke: string;
}

const HERO_THEMES: readonly HeroBotanicalTheme[] = [
  {
    baseBg: '#121D16',
    glowPrimary: '#C8F560',
    glowSecondary: '#52D6A8',
    stroke: '#9FE870',
  },
  {
    baseBg: '#101C1A',
    glowPrimary: '#52D6A8',
    glowSecondary: '#B8F068',
    stroke: '#52D6A8',
  },
  {
    baseBg: '#161E14',
    glowPrimary: '#B8F068',
    glowSecondary: '#9FE870',
    stroke: '#C8F560',
  },
  {
    baseBg: '#131A1D',
    glowPrimary: '#9FE870',
    glowSecondary: '#9B8AFB',
    stroke: '#7E8B84',
  },
];

function hashTitle(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function HeroBotanicalBackdrop({ title }: { title: string }) {
  const rawId = useId();
  const safeId = rawId.replace(/:/g, '');
  const hash = hashTitle(title || 'ediens');
  const theme = HERO_THEMES[hash % HERO_THEMES.length];
  const motif = (hash >> 3) % 3;
  const rotation = ((hash >> 6) % 5 - 2) * 10;

  return (
    <svg
      viewBox="0 0 640 360"
      preserveAspectRatio="xMidYMid slice"
      className="h-full w-full"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id={`hero-glow-a-${safeId}`} cx="24%" cy="22%" r="65%">
          <stop offset="0%" stopColor={theme.glowPrimary} stopOpacity="0.28" />
          <stop offset="55%" stopColor={theme.glowPrimary} stopOpacity="0.06" />
          <stop offset="100%" stopColor={theme.baseBg} stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`hero-glow-b-${safeId}`} cx="82%" cy="78%" r="60%">
          <stop offset="0%" stopColor={theme.glowSecondary} stopOpacity="0.24" />
          <stop offset="100%" stopColor={theme.baseBg} stopOpacity="0" />
        </radialGradient>
      </defs>

      <rect width="640" height="360" fill={theme.baseBg} />
      <rect width="640" height="360" fill={`url(#hero-glow-a-${safeId})`} />
      <rect width="640" height="360" fill={`url(#hero-glow-b-${safeId})`} />

      <g
        transform={`translate(320 180) rotate(${rotation}) translate(-320 -180)`}
        fill="none"
        stroke={theme.stroke}
      >
        {motif === 0 && (
          <>
            <path
              d="M170 290 C170 170, 275 76, 465 72 C458 198, 355 290, 170 290 Z"
              fill={theme.glowPrimary}
              fillOpacity="0.08"
              strokeOpacity="0.3"
              strokeWidth="1.8"
            />
            <path
              d="M170 290 C268 214, 366 144, 465 72"
              strokeOpacity="0.26"
              strokeWidth="1.4"
            />
            <path
              d="M255 224 C272 178, 305 148, 354 142"
              strokeOpacity="0.18"
              strokeWidth="1.2"
            />
            <circle cx="482" cy="252" r="54" strokeOpacity="0.14" strokeWidth="1.1" />
          </>
        )}

        {motif === 1 && (
          <>
            <circle cx="320" cy="176" r="118" strokeOpacity="0.14" strokeWidth="1.4" />
            <circle
              cx="320"
              cy="176"
              r="82"
              strokeOpacity="0.26"
              strokeWidth="1.6"
              strokeDasharray="240 190"
            />
            <path
              d="M236 232 C250 144, 324 98, 404 112 C384 186, 326 232, 236 232 Z"
              fill={theme.glowSecondary}
              fillOpacity="0.1"
              strokeOpacity="0.3"
              strokeWidth="1.6"
            />
          </>
        )}

        {motif === 2 && (
          <>
            <path
              d="M140 256 C215 162, 336 112, 504 106"
              strokeOpacity="0.26"
              strokeWidth="1.8"
            />
            <path
              d="M188 308 C252 222, 356 176, 504 170"
              strokeOpacity="0.16"
              strokeWidth="1.3"
            />
            <ellipse
              cx="350"
              cy="148"
              rx="68"
              ry="30"
              transform="rotate(-22 350 148)"
              fill={theme.glowPrimary}
              fillOpacity="0.09"
              strokeOpacity="0.28"
              strokeWidth="1.5"
            />
            <circle cx="222" cy="112" r="24" strokeOpacity="0.2" strokeWidth="1.3" />
          </>
        )}
      </g>
    </svg>
  );
}

const FLOATING_ICON_BTN =
  'flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-black/45 text-[#F3F6F4] backdrop-blur-md transition-all hover:border-white/25 hover:bg-black/65 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8F560]/60 disabled:opacity-50';

export interface RecipeHeroProps {
  title: string;
  imageUrl?: string | null;
  canModify: boolean;
  isPlanned: boolean;
  isPlanBusy: boolean;
  expiringIngredientsCount?: number;
  onBack: () => void;
  onTogglePlan: () => void;
  onEdit: () => void;
  onDelete: () => void;
}

/**
 * Full-bleed rounded Dark Botanical hero canvas with floating glass controls.
 */
export function RecipeHero({
  title,
  imageUrl,
  canModify,
  isPlanned,
  isPlanBusy,
  expiringIngredientsCount = 0,
  onBack,
  onTogglePlan,
  onEdit,
  onDelete,
}: RecipeHeroProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showImage = Boolean(imageUrl) && failedUrl !== imageUrl;
  const showUrgent = expiringIngredientsCount > 0 && !isPlanned;

  return (
    <div className="relative -mx-4 -mt-6 h-60 overflow-hidden rounded-b-[32px] border-b border-white/[0.06] bg-[#121D16] sm:mx-0 sm:mt-0 sm:h-72 sm:rounded-[32px] sm:border">
      {showImage ? (
        <img
          src={imageUrl ?? undefined}
          alt={title}
          onError={() => setFailedUrl(imageUrl ?? null)}
          className="h-full w-full object-cover"
        />
      ) : (
        <HeroBotanicalBackdrop title={title} />
      )}

      {/* Atmospheric vignette fading into obsidian canvas */}
      <div
        className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/30 via-transparent to-[#0A0D0B]/90"
        aria-hidden="true"
      />

      {/* Top Floating Controls */}
      <div className="absolute inset-x-4 top-4 flex items-center justify-between gap-3 sm:inset-x-5 sm:top-5">
        <button
          type="button"
          onClick={onBack}
          aria-label="Назад до рецептів"
          className={FLOATING_ICON_BTN}
        >
          <ArrowLeft className="h-4 w-4" />
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onTogglePlan}
            disabled={isPlanBusy}
            aria-label={isPlanned ? 'Видалити з плану' : 'Додати в план'}
            aria-pressed={isPlanned}
            title={isPlanned ? 'У плані (натисніть, щоб прибрати)' : 'Додати в план'}
            className={cn(
              FLOATING_ICON_BTN,
              isPlanned &&
                'border-[#C8F560]/50 bg-[#C8F560]/20 text-[#C8F560] hover:border-[#C8F560]/70 hover:bg-[#C8F560]/30'
            )}
          >
            {isPlanBusy ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : isPlanned ? (
              <CalendarCheck className="h-4 w-4" />
            ) : (
              <CalendarPlus className="h-4 w-4" />
            )}
          </button>

          {canModify && (
            <>
              <button
                type="button"
                onClick={onEdit}
                aria-label="Редагувати рецепт"
                title="Редагувати рецепт"
                className={FLOATING_ICON_BTN}
              >
                <Pencil className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={onDelete}
                aria-label="Видалити рецепт"
                title="Видалити рецепт"
                className={cn(
                  FLOATING_ICON_BTN,
                  'hover:border-[#E85D5D]/50 hover:bg-[#E85D5D]/20 hover:text-[#F3A2A2]'
                )}
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Urgent expiring indicator */}
      {showUrgent && (
        <div className="absolute bottom-14 left-4 right-4 flex sm:left-6 sm:right-6">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#C8F560]/30 bg-black/50 px-3 py-1 text-xs font-medium text-[#C8F560] backdrop-blur-md">
            <Sparkles className="h-3.5 w-3.5 shrink-0" />
            <span>Продукти скоро псуються ({expiringIngredientsCount})</span>
          </span>
        </div>
      )}
    </div>
  );
}
