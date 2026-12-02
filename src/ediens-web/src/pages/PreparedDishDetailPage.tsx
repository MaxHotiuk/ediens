import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  ChefHat,
  Clock,
  Loader2,
  UtensilsCrossed,
} from 'lucide-react';
import {
  EdiensApiError,
  ediensApi,
  getActiveHouseholdId,
} from '../api/client';
import {
  HouseholdMember,
  PreparedDishDto,
  PreparedDishUsedIngredient,
} from '../types/api';
import { EatConfirmPayload, EatTarget } from '../types/modals';
import { useAuth } from '../features/auth';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { MiniMacroRingTile } from '../components/viz';
import { EatModal } from '../features/consumption/EatModal';

export interface PreparedDishDetailPageProps {
  dishId: string;
  initialDish?: PreparedDishDto | null;
  onBack: () => void;
  onShowToast: (
    title: string,
    desc: string,
    variant?: 'info' | 'success' | 'warning' | 'error'
  ) => void;
  onDishChanged?: () => void;
}

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('uk-UA', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function getDaysUntil(isoDate: string): number {
  const target = new Date(isoDate);
  if (Number.isNaN(target.getTime())) return 999;
  const diffMs = target.getTime() - Date.now();
  return Math.ceil(diffMs / (1000 * 60 * 60 * 24));
}

function renderExpiryBadge(expiresAt: string) {
  const days = getDaysUntil(expiresAt);
  if (days < 0) {
    return (
      <Badge variant="fefo-expired" dot className="text-[11px]">
        Прострочено
      </Badge>
    );
  }
  if (days === 0) {
    return (
      <Badge variant="fefo-critical" dot className="text-[11px]">
        Спливає сьогодні
      </Badge>
    );
  }
  if (days <= 2) {
    return (
      <Badge variant="fefo-warning" dot className="text-[11px]">
        {days === 1 ? 'Залишився 1 дн.' : `Залишилось ${days} дн.`}
      </Badge>
    );
  }
  return (
    <Badge variant="fefo-fresh" dot className="text-[11px]">
      Залишилось {days} дн.
    </Badge>
  );
}

function roundMacro(val: number): number {
  return Math.round(val * 10) / 10;
}

export function PreparedDishDetailPage({
  dishId,
  initialDish = null,
  onBack,
  onShowToast,
  onDishChanged,
}: PreparedDishDetailPageProps) {
  const { user } = useAuth();
  const [dish, setDish] = useState<PreparedDishDto | null>(initialDish);
  const [members, setMembers] = useState<HouseholdMember[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(!initialDish);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [macroScope, setMacroScope] = useState<'per-serving' | 'total'>('per-serving');
  const [eatTarget, setEatTarget] = useState<EatTarget | null>(null);
  const [isEating, setIsEating] = useState(false);

  const loadDish = useCallback(async () => {
    const hid = getActiveHouseholdId();
    setIsLoading((prev) => prev || !dish);
    setErrorMsg(null);
    try {
      const [detailRes, membersRes] = await Promise.all([
        ediensApi.preparedDishes.get(dishId, hid),
        ediensApi.households.getMembers(hid).catch(() => [] as HouseholdMember[]),
      ]);
      setDish(detailRes);
      setMembers(Array.isArray(membersRes) ? membersRes : []);
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError
          ? err.problem?.detail || err.message
          : 'Не вдалося завантажити деталі готової страви';
      setErrorMsg(msg);
    } finally {
      setIsLoading(false);
    }
  }, [dishId]);

  useEffect(() => {
    loadDish();
  }, [loadDish]);

  const handleOpenEat = () => {
    if (!dish || dish.remainingServings <= 0) return;
    setEatTarget({
      kind: 'prepared-dish',
      preparedDishId: dish.id,
      title: dish.name,
      availableServings: dish.remainingServings,
      caloriesPerServing: dish.caloriesPerServing,
      proteinPerServing: dish.proteinPerServing,
      fatPerServing: dish.fatPerServing,
      carbsPerServing: dish.carbsPerServing,
    });
  };

  const handleConfirmEat = async (payload: EatConfirmPayload) => {
    if (!dish) return;
    const hid = getActiveHouseholdId();
    setIsEating(true);
    try {
      await ediensApi.meals.eat(hid, {
        sourceType: 'PreparedDish',
        mealType: payload.mealType,
        preparedDishId: dish.id,
        quantity: payload.totalAmount,
        consumers: payload.memberPortions.map((p) => ({
          userId: p.userId,
          amount: p.amount,
        })),
      });

      setEatTarget(null);
      onShowToast(
        'Страву спожито!',
        `«${dish.name}» (${payload.totalAmount} порц.) додано до щоденника.`,
        'success'
      );

      window.dispatchEvent(new CustomEvent('ediens:refresh-data'));
      window.dispatchEvent(new CustomEvent('ediens:macros-updated'));
      window.dispatchEvent(new CustomEvent('ediens:prepared-updated'));
      onDishChanged?.();

      const remainingAfter = dish.remainingServings - payload.totalAmount;
      if (remainingAfter <= 0) {
        onBack();
      } else {
        await loadDish();
      }
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError
          ? err.problem?.detail || err.message
          : 'Не вдалося записати споживання';
      onShowToast('Помилка', msg, 'error');
    } finally {
      setIsEating(false);
    }
  };

  if (isLoading && !dish) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center gap-3 text-[#8D9B93]">
        <Loader2 className="h-6 w-6 animate-spin text-[#52D6A8]" />
        <p className="text-xs font-medium">Завантаження готової страви...</p>
      </div>
    );
  }

  if (errorMsg && !dish) {
    return (
      <div className="max-w-3xl mx-auto py-8 space-y-4">
        <Button
          variant="ghost"
          size="sm"
          icon={<ArrowLeft className="h-4 w-4" />}
          onClick={onBack}
        >
          Назад
        </Button>
        <div className="rounded-[24px] border border-[#E85D5D]/30 bg-[#141916] p-6 text-center space-y-3">
          <p className="text-sm font-semibold text-[#F3A2A2]">{errorMsg}</p>
          <Button variant="secondary" size="sm" onClick={loadDish}>
            Спробувати ще раз
          </Button>
        </div>
      </div>
    );
  }

  if (!dish) return null;

  const multiplier = macroScope === 'total' ? dish.totalServings : 1;
  const calories = Math.round(dish.caloriesPerServing * multiplier);
  const protein = roundMacro(dish.proteinPerServing * multiplier);
  const fat = roundMacro(dish.fatPerServing * multiplier);
  const carbs = roundMacro(dish.carbsPerServing * multiplier);

  const ingredientsToRender: PreparedDishUsedIngredient[] =
    dish.usedIngredients && dish.usedIngredients.length > 0
      ? dish.usedIngredients
      : (dish.chosenIngredients || []).map((c) => ({
          recipeIngredientId: c.recipeIngredientId,
          productId: c.productId,
          productName: c.productName,
          quantity: c.quantity,
          unit: c.unit,
          isOptional: c.isOptional,
          isVariant: Boolean(c.optionGroupKey),
          optionGroupKey: c.optionGroupKey,
        }));

  return (
    <div className="max-w-3xl mx-auto pb-[calc(5.5rem+env(safe-area-inset-bottom))] sm:pb-20 space-y-6 animate-fade-in">
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-3">
        <Button
          variant="ghost"
          size="sm"
          icon={<ArrowLeft className="h-4 w-4" />}
          onClick={onBack}
          className="min-h-[44px] px-3 -ml-2 text-xs"
        >
          Назад
        </Button>

        {renderExpiryBadge(dish.expiresAt)}
      </div>

      {/* Header Card */}
      <section className="rounded-[28px] border border-white/[0.06] bg-[#141916] p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2 min-w-0">
            <div className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-[#52D6A8]">
              <ChefHat className="h-3.5 w-3.5" />
              <span>Готова страва</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#F3F6F4]">
              {dish.name}
            </h1>
          </div>

          <Badge variant="default" className="font-mono text-xs tabular-nums px-3 py-1">
            {dish.remainingServings} / {dish.totalServings} порц.
          </Badge>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <div className="rounded-2xl bg-[#181E1B] border border-white/[0.06] px-4 py-3 flex items-center gap-3">
            <Calendar className="h-4 w-4 text-[#52D6A8] shrink-0" />
            <div>
              <div className="text-[11px] text-[#7E8B84]">Приготовано</div>
              <div className="text-sm font-medium text-[#F3F6F4]">
                {formatDateTime(dish.preparedAt)}
              </div>
            </div>
          </div>

          <div className="rounded-2xl bg-[#181E1B] border border-white/[0.06] px-4 py-3 flex items-center gap-3">
            <Clock className="h-4 w-4 text-[#F5B942] shrink-0" />
            <div>
              <div className="text-[11px] text-[#7E8B84]">Придатне до</div>
              <div className="text-sm font-medium text-[#F3F6F4]">
                {formatDateTime(dish.expiresAt)}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* КБЖВ Section */}
      <section className="rounded-[28px] border border-white/[0.06] bg-[#141916] p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#7E8B84]">
              ПОЖИВНА ЦІННІСТЬ
            </p>
            <h2 className="text-base font-semibold text-[#F3F6F4] mt-0.5">КБЖВ</h2>
          </div>

          <div className="inline-flex rounded-full bg-[#181E1B] border border-white/[0.07] p-1">
            <button
              type="button"
              onClick={() => setMacroScope('per-serving')}
              className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                macroScope === 'per-serving'
                  ? 'bg-[#C8F560] text-[#0A0D0B]'
                  : 'text-[#A8B5AE] hover:text-[#F3F6F4]'
              }`}
            >
              На 1 порцію
            </button>
            <button
              type="button"
              onClick={() => setMacroScope('total')}
              className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                macroScope === 'total'
                  ? 'bg-[#C8F560] text-[#0A0D0B]'
                  : 'text-[#A8B5AE] hover:text-[#F3F6F4]'
              }`}
            >
              Всього ({dish.totalServings} порц.)
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <MiniMacroRingTile
            label="Ккал"
            value={calories}
            percentage={Math.min(100, Math.round((calories / (2000 * multiplier)) * 100))}
            accent="calories"
          />
          <MiniMacroRingTile
            label="Білки"
            value={protein}
            unit="г"
            percentage={Math.min(100, Math.round((protein / (120 * multiplier)) * 100))}
            accent="protein"
          />
          <MiniMacroRingTile
            label="Жири"
            value={fat}
            unit="г"
            percentage={Math.min(100, Math.round((fat / (70 * multiplier)) * 100))}
            accent="fat"
          />
          <MiniMacroRingTile
            label="Вуглеводи"
            value={carbs}
            unit="г"
            percentage={Math.min(100, Math.round((carbs / (250 * multiplier)) * 100))}
            accent="carbs"
          />
        </div>
      </section>

      {/* Used Ingredients Section */}
      <section className="rounded-[28px] border border-white/[0.06] bg-[#141916] p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#7E8B84]">
              СКЛАД ЗАГОТОВКИ
            </p>
            <h2 className="text-base font-semibold text-[#F3F6F4] mt-0.5">
              Використані інгредієнти
            </h2>
          </div>
          <Badge variant="secondary" className="font-mono text-[11px] tabular-nums">
            {ingredientsToRender.length}
          </Badge>
        </div>

        {ingredientsToRender.length === 0 ? (
          <p className="text-xs text-[#7E8B84] py-3">
            Інформація про використані інгредієнти недоступна.
          </p>
        ) : (
          <ul className="divide-y divide-white/[0.06]">
            {ingredientsToRender.map((ing) => (
              <li
                key={`${ing.recipeIngredientId}-${ing.productId}`}
                className="py-3 flex flex-wrap items-center justify-between gap-2"
              >
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span className="text-sm font-medium text-[#F3F6F4]">
                    {ing.productName}
                  </span>
                  {ing.isOptional && (
                    <Badge variant="secondary" className="text-[10px] px-2 py-0.5">
                      Опціонально
                    </Badge>
                  )}
                  {ing.isVariant && (
                    <Badge variant="default" className="text-[10px] px-2 py-0.5">
                      Варіант
                    </Badge>
                  )}
                </div>

                <span className="font-mono text-xs font-semibold text-[#A8B5AE] tabular-nums">
                  {ing.quantity} {ing.unit}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Fixed Bottom Eat CTA */}
      <div className="fixed inset-x-0 bottom-0 z-30 lg:pl-72 px-4 sm:px-6 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 bg-gradient-to-t from-[#0A0D0B] via-[#0A0D0B]/95 to-transparent pointer-events-none">
        <div className="mx-auto max-w-3xl pointer-events-auto rounded-full border border-white/[0.08] bg-[#141916]/95 backdrop-blur-xl p-2 shadow-[0_20px_50px_-10px_rgba(0,0,0,0.65)] flex items-center justify-between gap-3">
          <div className="pl-4 text-xs text-[#A8B5AE]">
            Залишилось:{' '}
            <span className="font-mono font-semibold text-[#F3F6F4] tabular-nums">
              {dish.remainingServings} порц.
            </span>
          </div>

          <Button
            variant="primary"
            size="pill-lg"
            loading={isEating}
            disabled={dish.remainingServings <= 0}
            icon={<UtensilsCrossed className="h-4 w-4" />}
            onClick={handleOpenEat}
          >
            Зʼїсти
          </Button>
        </div>
      </div>

      <EatModal
        isOpen={Boolean(eatTarget)}
        onClose={() => setEatTarget(null)}
        target={eatTarget}
        householdMembers={members}
        currentUserId={user?.id}
        isSubmitting={isEating}
        onConfirm={handleConfirmEat}
      />
    </div>
  );
}
