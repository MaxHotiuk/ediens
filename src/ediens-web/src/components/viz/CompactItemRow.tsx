import { useState, type ReactNode } from 'react';
import { Check, MoreHorizontal, Plus, Sprout } from 'lucide-react';
import { cn } from '../../lib/utils';

export interface CompactItemRowProps {
  title: string;
  subtitle?: ReactNode;
  thumbnailUrl?: string | null;
  icon?: ReactNode;
  iconContainerClassName?: string;
  trailingValue?: ReactNode;
  actionIcon?: ReactNode;
  actionLabel?: string;
  actionActive?: boolean;
  onAction?: () => void;
  overflowIcon?: ReactNode;
  overflowLabel?: string;
  onOverflow?: () => void;
  onClick?: () => void;
  className?: string;
}

/**
 * Sleek Dark Botanical rounded list item row with square icon/thumbnail,
 * crisp title + subtitle (text or MacroDotSummary), and circular action trigger.
 */
export function CompactItemRow({
  title,
  subtitle,
  thumbnailUrl,
  icon,
  iconContainerClassName,
  trailingValue,
  actionIcon,
  actionLabel = 'Дія',
  actionActive = false,
  onAction,
  overflowIcon,
  overflowLabel = 'Більше дій',
  onOverflow,
  onClick,
  className,
}: CompactItemRowProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showThumbnail = Boolean(thumbnailUrl) && failedUrl !== thumbnailUrl;

  const mainContent = (
    <>
      <div
        className={cn(
          'flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-[14px] border border-white/[0.06] bg-[#181E1B] text-[#C8F560]',
          iconContainerClassName
        )}
      >
        {showThumbnail ? (
          <img
            src={thumbnailUrl ?? undefined}
            alt={title}
            loading="lazy"
            onError={() => setFailedUrl(thumbnailUrl ?? null)}
            className="h-full w-full object-cover"
          />
        ) : (
          (icon ?? <Sprout className="h-5 w-5" />)
        )}
      </div>

      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-semibold text-[#F3F6F4]">{title}</div>
        {subtitle ? (
          <div className="mt-0.5 truncate text-xs text-[#7E8B84]">{subtitle}</div>
        ) : null}
      </div>
    </>
  );

  const resolvedActionIcon =
    actionIcon ??
    (actionActive ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />);

  return (
    <div
      className={cn(
        'flex items-center gap-3.5 rounded-[20px] border border-white/[0.06] bg-[#151A17] px-3.5 py-3 transition-colors hover:border-white/[0.11]',
        className
      )}
    >
      {onClick ? (
        <button
          type="button"
          onClick={onClick}
          className="flex min-w-0 flex-1 items-center gap-3.5 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[#C8F560]/60 rounded-[14px]"
        >
          {mainContent}
        </button>
      ) : (
        <div className="flex min-w-0 flex-1 items-center gap-3.5">{mainContent}</div>
      )}

      {(trailingValue || onAction || onOverflow) && (
        <div className="flex shrink-0 items-center gap-2">
          {trailingValue ? (
            <div className="text-right text-xs font-semibold text-[#C2CCC6] tabular-nums">
              {trailingValue}
            </div>
          ) : null}

          {onAction ? (
            <button
              type="button"
              onClick={onAction}
              aria-label={actionLabel}
              aria-pressed={actionActive}
              className={cn(
                'flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#C8F560]/60',
                actionActive
                  ? 'border-[#C8F560]/45 bg-[#C8F560]/15 text-[#C8F560]'
                  : 'border-white/[0.08] bg-[#181E1B] text-[#F3F6F4] hover:border-[#C8F560]/40 hover:text-[#C8F560]'
              )}
            >
              {resolvedActionIcon}
            </button>
          ) : null}

          {onOverflow ? (
            <button
              type="button"
              onClick={onOverflow}
              aria-label={overflowLabel}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-transparent text-[#7E8B84] transition-colors hover:border-white/[0.08] hover:bg-[#181E1B] hover:text-[#F3F6F4] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#C8F560]/60"
            >
              {overflowIcon ?? <MoreHorizontal className="h-4 w-4" />}
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}
