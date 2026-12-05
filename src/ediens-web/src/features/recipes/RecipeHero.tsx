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

const ACTION_BTN =
  'inline-flex min-h-[44px] sm:min-h-0 sm:h-10 items-center justify-center gap-2 rounded-full border border-white/[0.08] bg-[#141916] px-3.5 text-xs font-medium text-[#D7DFDA] transition-colors hover:border-white/20 hover:bg-[#181E1B] hover:text-[#F3F6F4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8F560]/60 disabled:opacity-50';

const ICON_BTN =
  'flex h-10 w-10 items-center justify-center rounded-full border border-white/[0.08] bg-[#141916] text-[#D7DFDA] transition-colors hover:border-white/20 hover:bg-[#181E1B] hover:text-[#F3F6F4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8F560]/60 disabled:opacity-50';

export interface RecipeHeroProps {
  title?: string;
  canModify: boolean;
  canDelete?: boolean;
  isPlanned: boolean;
  isPlanBusy: boolean;
  expiringIngredientsCount?: number;
  onBack: () => void;
  onTogglePlan: () => void;
  onEdit: () => void;
  onDelete: () => void;
}

/**
 * Compact top navigation & action bar for RecipeDetailPage (no image placeholder).
 */
export function RecipeHero({
  canModify,
  canDelete,
  isPlanned,
  isPlanBusy,
  expiringIngredientsCount = 0,
  onBack,
  onTogglePlan,
  onEdit,
  onDelete,
}: RecipeHeroProps) {
  const showUrgent = expiringIngredientsCount > 0 && !isPlanned;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          aria-label="Назад до рецептів"
          className={ACTION_BTN}
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Назад до рецептів</span>
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onTogglePlan}
            disabled={isPlanBusy}
            aria-label={isPlanned ? 'У плані' : 'Додати в план'}
            aria-pressed={isPlanned}
            className={cn(
              ACTION_BTN,
              isPlanned &&
                'border-[#C8F560]/45 bg-[#C8F560]/15 text-[#C8F560] hover:border-[#C8F560]/65 hover:bg-[#C8F560]/25 hover:text-[#C8F560]'
            )}
          >
            {isPlanBusy ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : isPlanned ? (
              <CalendarCheck className="h-4 w-4" />
            ) : (
              <CalendarPlus className="h-4 w-4" />
            )}
            <span>{isPlanned ? 'У плані' : 'Додати в план'}</span>
          </button>

          {canModify && (
            <button
              type="button"
              onClick={onEdit}
              aria-label="Редагувати рецепт"
              title="Редагувати рецепт"
              className={ICON_BTN}
            >
              <Pencil className="h-4 w-4" />
            </button>
          )}
          {(canDelete ?? canModify) && (
            <button
              type="button"
              onClick={onDelete}
              aria-label="Видалити рецепт"
              title="Видалити рецепт"
              className={cn(
                ICON_BTN,
                'hover:border-[#E85D5D]/50 hover:bg-[#E85D5D]/15 hover:text-[#F3A2A2]'
              )}
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {showUrgent && (
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#C8F560]/30 bg-[#C8F560]/10 px-3 py-1 text-xs font-medium text-[#C8F560]">
            <Sparkles className="h-3.5 w-3.5 shrink-0" />
            <span>Продукти скоро псуються ({expiringIngredientsCount})</span>
          </span>
        </div>
      )}
    </div>
  );
}
