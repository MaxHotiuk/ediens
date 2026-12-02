import { useId, useState, type ReactNode } from 'react';
import { Plus } from 'lucide-react';
import { cn } from '../../lib/utils';

export interface FoodMediaCardProps {
  title: string;
  metadata: string;
  imageUrl?: string | null;
  aspectRatio?: 'square' | '4/3';
  /** Subtle top-left corner availability dot */
  availabilityStatus?: 'ready' | 'partial' | 'missing' | null;
  availabilityLabel?: string;
  /** Floating top-right corner action button */
  actionIcon?: ReactNode;
  actionLabel?: string;
  actionActive?: boolean;
  onAction?: () => void;
  onClick?: () => void;
  className?: string;
}

interface BotanicalTheme {
  baseBg: string;
  glowPrimary: string;
  glowSecondary: string;
  stroke: string;
}

const BOTANICAL_THEMES: readonly BotanicalTheme[] = [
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

const AVAILABILITY_DOT_COLORS: Record<'ready' | 'partial' | 'missing', string> = {
  ready: '#C8F560',
  partial: '#9FE870',
  missing: '#E85D5D',
};

function hashTitle(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function BotanicalCoverArt({ title }: { title: string }) {
  const rawId = useId();
  const safeId = rawId.replace(/:/g, '');
  const hash = hashTitle(title || 'ediens');
  const theme = BOTANICAL_THEMES[hash % BOTANICAL_THEMES.length];
  const motif = (hash >> 3) % 3;
  const rotation = ((hash >> 6) % 5 - 2) * 12;

  return (
    <svg
      viewBox="0 0 240 240"
      preserveAspectRatio="xMidYMid slice"
      className="h-full w-full"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id={`bot-glow-a-${safeId}`} cx="25%" cy="22%" r="68%">
          <stop offset="0%" stopColor={theme.glowPrimary} stopOpacity="0.24" />
          <stop offset="60%" stopColor={theme.glowPrimary} stopOpacity="0.05" />
          <stop offset="100%" stopColor={theme.baseBg} stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`bot-glow-b-${safeId}`} cx="80%" cy="85%" r="60%">
          <stop offset="0%" stopColor={theme.glowSecondary} stopOpacity="0.2" />
          <stop offset="100%" stopColor={theme.baseBg} stopOpacity="0" />
        </radialGradient>
      </defs>

      <rect width="240" height="240" fill={theme.baseBg} />
      <rect width="240" height="240" fill={`url(#bot-glow-a-${safeId})`} />
      <rect width="240" height="240" fill={`url(#bot-glow-b-${safeId})`} />

      <g
        transform={`translate(120 120) rotate(${rotation}) translate(-120 -120)`}
        fill="none"
        stroke={theme.stroke}
      >
        {motif === 0 && (
          <>
            <path
              d="M52 184 C52 112, 108 56, 186 52 C182 130, 128 184, 52 184 Z"
              fill={theme.glowPrimary}
              fillOpacity="0.08"
              strokeOpacity="0.32"
              strokeWidth="1.5"
            />
            <path
              d="M52 184 C96 140, 138 98, 186 52"
              strokeOpacity="0.28"
              strokeWidth="1.25"
            />
            <path
              d="M92 144 C98 118, 114 102, 138 98"
              strokeOpacity="0.2"
              strokeWidth="1.1"
            />
            <circle cx="170" cy="170" r="34" strokeOpacity="0.14" strokeWidth="1" />
          </>
        )}

        {motif === 1 && (
          <>
            <circle cx="120" cy="120" r="72" strokeOpacity="0.14" strokeWidth="1.2" />
            <circle
              cx="120"
              cy="120"
              r="48"
              strokeOpacity="0.26"
              strokeWidth="1.4"
              strokeDasharray="160 140"
            />
            <path
              d="M78 156 C86 106, 124 78, 166 84 C156 128, 124 156, 78 156 Z"
              fill={theme.glowSecondary}
              fillOpacity="0.1"
              strokeOpacity="0.32"
              strokeWidth="1.4"
            />
          </>
        )}

        {motif === 2 && (
          <>
            <path
              d="M44 166 C76 112, 128 84, 196 80"
              strokeOpacity="0.26"
              strokeWidth="1.5"
            />
            <path
              d="M66 196 C94 148, 138 122, 196 118"
              strokeOpacity="0.16"
              strokeWidth="1.2"
            />
            <ellipse
              cx="132"
              cy="104"
              rx="38"
              ry="18"
              transform="rotate(-24 132 104)"
              fill={theme.glowPrimary}
              fillOpacity="0.09"
              strokeOpacity="0.3"
              strokeWidth="1.3"
            />
            <circle cx="82" cy="82" r="14" strokeOpacity="0.22" strokeWidth="1.2" />
          </>
        )}
      </g>
    </svg>
  );
}

/**
 * Visual Dark Botanical grid card with deterministic fallback artwork,
 * single floating corner action button, and clean 2-line footer.
 */
export function FoodMediaCard({
  title,
  metadata,
  imageUrl,
  aspectRatio = '4/3',
  availabilityStatus = null,
  availabilityLabel,
  actionIcon,
  actionLabel = 'Додати',
  actionActive = false,
  onAction,
  onClick,
  className,
}: FoodMediaCardProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showImage = Boolean(imageUrl) && failedUrl !== imageUrl;
  const aspectClass = aspectRatio === 'square' ? 'aspect-square' : 'aspect-[4/3]';

  const cardBody = (
    <>
      <div className={cn('relative w-full overflow-hidden bg-[#181E1B]', aspectClass)}>
        {showImage ? (
          <img
            src={imageUrl ?? undefined}
            alt={title}
            loading="lazy"
            onError={() => setFailedUrl(imageUrl ?? null)}
            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
          />
        ) : (
          <BotanicalCoverArt title={title} />
        )}

        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-[#141916]/80 to-transparent"
          aria-hidden="true"
        />

        {availabilityStatus ? (
          <span
            title={availabilityLabel}
            aria-label={availabilityLabel}
            className="absolute left-3 top-3 flex h-5 w-5 items-center justify-center rounded-full border border-white/10 bg-black/45 backdrop-blur-md"
          >
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: AVAILABILITY_DOT_COLORS[availabilityStatus] }}
            />
          </span>
        ) : null}
      </div>

      <div className="px-4 py-3.5 text-left">
        <h3 className="line-clamp-1 text-sm font-semibold tracking-tight text-[#F3F6F4] sm:text-[15px]">
          {title}
        </h3>
        <p className="mt-0.5 line-clamp-1 text-xs text-[#7E8B84] tabular-nums">
          {metadata}
        </p>
      </div>
    </>
  );

  return (
    <div
      className={cn(
        'group relative overflow-hidden rounded-[24px] border border-white/[0.06] bg-[#141916] transition-colors hover:border-white/[0.12]',
        className
      )}
    >
      {onClick ? (
        <button
          type="button"
          onClick={onClick}
          className="block w-full text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[#C8F560]/60"
        >
          {cardBody}
        </button>
      ) : (
        <div>{cardBody}</div>
      )}

      {onAction ? (
        <button
          type="button"
          onClick={onAction}
          aria-label={actionLabel}
          aria-pressed={actionActive}
          className={cn(
            'absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-full border backdrop-blur-md transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-[#C8F560]/70',
            actionActive
              ? 'border-[#C8F560]/50 bg-[#C8F560]/20 text-[#C8F560]'
              : 'border-white/10 bg-black/45 text-[#F3F6F4] hover:border-white/25 hover:bg-black/65'
          )}
        >
          {actionIcon ?? <Plus className="h-4 w-4" />}
        </button>
      ) : null}
    </div>
  );
}
