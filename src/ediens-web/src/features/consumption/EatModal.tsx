import { useEffect, useMemo, useState } from 'react';
import { Minus, Plus, Users, UtensilsCrossed } from 'lucide-react';
import { HouseholdMember, MealType } from '../../types/api';
import {
  EatConfirmPayload,
  EatModalProps,
  EatTarget,
} from '../../types/modals';
import { getRecipeMacros } from '../../lib/recipeScaling';
import { Modal } from '../../components/ui/Modal';
import { Button } from '../../components/ui/Button';
import { MacroDotSummary } from '../../components/viz/MacroDotSummary';
import { cn } from '../../lib/utils';

const MEAL_TYPE_OPTIONS: ReadonlyArray<{ id: MealType; label: string }> = [
  { id: 'Breakfast', label: 'Сніданок' },
  { id: 'Lunch', label: 'Обід' },
  { id: 'Dinner', label: 'Вечеря' },
  { id: 'Snack', label: 'Перекус' },
];

function getDefaultMealType(): MealType {
  const hour = new Date().getHours();
  if (hour < 11) return 'Breakfast';
  if (hour < 16) return 'Lunch';
  if (hour < 21) return 'Dinner';
  return 'Snack';
}

function isRealConsumerRole(role: string): boolean {
  const normalized = role.trim().toLowerCase();
  return normalized === 'owner' || normalized === 'member';
}

function getMemberDisplayName(member: HouseholdMember, currentUserId?: string): string {
  const baseName = member.email?.includes('@')
    ? member.email.split('@')[0]
    : member.email || 'Учасник';
  if (currentUserId && member.userId === currentUserId) {
    return `Я (${baseName})`;
  }
  return baseName;
}

function isDiscreteServingsTarget(target: EatTarget): boolean {
  return target.kind === 'prepared-dish' || target.kind === 'recipe';
}

function getTargetTitle(target: EatTarget): string {
  switch (target.kind) {
    case 'prepared-dish':
      return target.title;
    case 'recipe':
      return target.recipe.title;
    case 'direct-product':
      return target.productName;
  }
}

function getTargetUnitLabel(target: EatTarget): string {
  if (target.kind === 'direct-product') {
    const unit = (target.unit || 'g').toLowerCase();
    if (unit === 'g') return 'г';
    if (unit === 'kg') return 'кг';
    if (unit === 'ml') return 'мл';
    if (unit === 'l') return 'л';
    if (unit === 'pcs') return 'шт';
    return target.unit;
  }
  return 'порц.';
}

function getDefaultAmountForTarget(target: EatTarget): number {
  if (target.kind === 'prepared-dish') {
    return Math.min(1, Math.max(1, target.availableServings));
  }
  if (target.kind === 'recipe') {
    return Math.max(1, target.initialServings ?? target.plannedItem?.servings ?? 1);
  }
  const unit = (target.unit || 'g').toLowerCase();
  if (unit === 'g' || unit === 'ml') {
    if (typeof target.availableQuantity === 'number' && target.availableQuantity > 0) {
      return Math.min(100, Math.round(target.availableQuantity));
    }
    return 100;
  }
  if (typeof target.availableQuantity === 'number' && target.availableQuantity > 0) {
    return Math.min(1, target.availableQuantity);
  }
  return 1;
}

function getStepForTarget(target: EatTarget): number {
  if (target.kind === 'direct-product') {
    const unit = (target.unit || 'g').toLowerCase();
    if (unit === 'g' || unit === 'ml') return 25;
    if (unit === 'kg' || unit === 'l') return 0.1;
    return 1;
  }
  return 1;
}

function calculateMacrosForAmount(
  target: EatTarget,
  amount: number
): { calories: number; protein: number; fat: number; carbs: number } {
  const safeAmount = Math.max(0, amount);
  if (target.kind === 'prepared-dish') {
    return {
      calories: Math.round(target.caloriesPerServing * safeAmount),
      protein: Math.round(target.proteinPerServing * safeAmount * 10) / 10,
      fat: Math.round(target.fatPerServing * safeAmount * 10) / 10,
      carbs: Math.round(target.carbsPerServing * safeAmount * 10) / 10,
    };
  }
  if (target.kind === 'recipe') {
    const perServing = getRecipeMacros(target.recipe);
    return {
      calories: Math.round(perServing.calories * safeAmount),
      protein: Math.round(perServing.protein * safeAmount * 10) / 10,
      fat: Math.round(perServing.fat * safeAmount * 10) / 10,
      carbs: Math.round(perServing.carbs * safeAmount * 10) / 10,
    };
  }

  // DirectProduct: caloriesPer100g etc.
  const unit = (target.unit || 'g').toLowerCase();
  let factor = safeAmount / 100;
  if (unit === 'kg' || unit === 'l') {
    factor = (safeAmount * 1000) / 100;
  } else if (unit === 'pcs') {
    // Approximate 1 pc = 100g for preview when unit is pcs
    factor = safeAmount;
  }
  return {
    calories: Math.round(target.caloriesPer100g * factor),
    protein: Math.round(target.proteinPer100g * factor * 10) / 10,
    fat: Math.round(target.fatPer100g * factor * 10) / 10,
    carbs: Math.round(target.carbsPer100g * factor * 10) / 10,
  };
}

function formatAmount(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1).replace(/\.0$/, '');
}

export function EatModal({
  isOpen,
  onClose,
  target,
  householdMembers,
  currentUserId,
  defaultMealType,
  isSubmitting = false,
  onConfirm,
}: EatModalProps) {
  const [mealType, setMealType] = useState<MealType>(defaultMealType ?? getDefaultMealType);
  const [portionsByUser, setPortionsByUser] = useState<Record<string, number>>({});

  // Only real household members (Owner / Member). Never Guest, never free-text guests.
  const eligibleMembers = useMemo(() => {
    const filtered = householdMembers.filter((m) => isRealConsumerRole(m.role));
    if (filtered.length > 0) {
      // Put currentUserId first for convenience
      return [...filtered].sort((a, b) => {
        if (a.userId === currentUserId) return -1;
        if (b.userId === currentUserId) return 1;
        return 0;
      });
    }
    if (currentUserId) {
      return [
        {
          userId: currentUserId,
          email: 'Я',
          role: 'Owner',
          joinedAt: '',
        },
      ];
    }
    return [];
  }, [householdMembers, currentUserId]);

  useEffect(() => {
    if (!isOpen || !target) return;

    setMealType(defaultMealType ?? getDefaultMealType());
    const defaultAmount = getDefaultAmountForTarget(target);
    const defaultUser =
      eligibleMembers.find((m) => m.userId === currentUserId) ?? eligibleMembers[0];

    if (defaultUser) {
      setPortionsByUser({ [defaultUser.userId]: defaultAmount });
    } else {
      setPortionsByUser({});
    }
  }, [isOpen, target, defaultMealType, currentUserId, eligibleMembers]);

  if (!target) return null;

  const title = getTargetTitle(target);
  const unitLabel = getTargetUnitLabel(target);
  const step = getStepForTarget(target);
  const isDiscrete = isDiscreteServingsTarget(target);

  const selectedPortions = eligibleMembers
    .map((m) => ({
      userId: m.userId,
      amount: portionsByUser[m.userId] ?? 0,
    }))
    .filter((p) => p.amount > 0);

  const totalAmount =
    Math.round(selectedPortions.reduce((sum, p) => sum + p.amount, 0) * 100) / 100;

  const maxAvailable =
    target.kind === 'prepared-dish' ? target.availableServings : undefined;

  const exceedsPreparedMax =
    target.kind === 'prepared-dish' && totalAmount > target.availableServings;

  const isValid =
    totalAmount > 0 && selectedPortions.length > 0 && !exceedsPreparedMax;

  const totalMacros = calculateMacrosForAmount(target, totalAmount);

  const updateUserAmount = (userId: string, nextRaw: number) => {
    const clamped = isDiscrete ? Math.max(0, Math.round(nextRaw)) : Math.max(0, Math.round(nextRaw * 100) / 100);
    setPortionsByUser((prev) => {
      if (clamped <= 0) {
        const copy = { ...prev };
        delete copy[userId];
        return copy;
      }
      return { ...prev, [userId]: clamped };
    });
  };

  const toggleMember = (userId: string) => {
    setPortionsByUser((prev) => {
      const current = prev[userId] ?? 0;
      if (current > 0) {
        const copy = { ...prev };
        delete copy[userId];
        return copy;
      }
      const addAmount = target.kind === 'direct-product' ? getDefaultAmountForTarget(target) : 1;
      return { ...prev, [userId]: addAmount };
    });
  };

  const handleConfirm = async () => {
    if (!isValid || isSubmitting) return;
    const payload: EatConfirmPayload = {
      target,
      mealType,
      memberPortions: selectedPortions,
      totalAmount,
    };
    await onConfirm(payload);
  };

  // Single-member fast path
  const singleMember = eligibleMembers.length <= 1 ? eligibleMembers[0] : null;
  const singleAmount = singleMember ? portionsByUser[singleMember.userId] ?? 0 : 0;

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => {
        if (!isSubmitting) onClose();
      }}
      maxWidth="md"
      title="Зʼїсти страву"
      description={title}
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button
            variant="ghost"
            size="sm"
            disabled={isSubmitting}
            onClick={onClose}
          >
            Скасувати
          </Button>
          <Button
            variant="primary"
            size="sm"
            loading={isSubmitting}
            disabled={!isValid}
            icon={<UtensilsCrossed className="h-3.5 w-3.5" />}
            onClick={handleConfirm}
          >
            Зʼїсти ({formatAmount(totalAmount)} {unitLabel})
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Meal Type Selector (lives ONLY inside EatModal / manual MealLogForm) */}
        <div className="space-y-2">
          <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#7E8B84]">
            Прийом їжі
          </span>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            {MEAL_TYPE_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                disabled={isSubmitting}
                onClick={() => setMealType(option.id)}
                className={cn(
                  'py-2 px-2.5 text-xs font-medium rounded-full border transition-all',
                  mealType === option.id
                    ? 'bg-[#C8F560]/15 text-[#C8F560] border-[#C8F560]/35'
                    : 'bg-[#151A17] border-white/[0.07] text-[#8D9B93] hover:text-[#F3F6F4] hover:border-white/[0.12]'
                )}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        {/* Portion / Quantity Control: Clean Single-Member vs Multi-Member "Хто їв?" */}
        {singleMember ? (
          <div className="flex items-center justify-between gap-3 p-3.5 rounded-[18px] bg-[#151A17] border border-white/[0.07]">
            <div className="min-w-0">
              <div className="text-xs font-medium text-[#F3F6F4]">
                {isDiscrete ? 'Кількість порцій' : `Кількість (${unitLabel})`}
              </div>
              {maxAvailable !== undefined && (
                <div className="text-[11px] text-[#7E8B84] mt-0.5">
                  Доступно: {maxAvailable} {unitLabel}
                </div>
              )}
              {target.kind === 'direct-product' && target.availableQuantity !== undefined && (
                <div className="text-[11px] text-[#7E8B84] mt-0.5">
                  У запасах: {target.availableQuantity} {unitLabel}
                </div>
              )}
            </div>

            <div className="flex items-center gap-1 rounded-full bg-[#0D110F] border border-white/[0.07] p-1 shrink-0">
              <button
                type="button"
                onClick={() => updateUserAmount(singleMember.userId, Math.max(step, singleAmount - step))}
                disabled={isSubmitting || singleAmount <= (isDiscrete ? 1 : step)}
                aria-label="Зменшити кількість"
                className="h-7 w-7 rounded-full flex items-center justify-center text-[#A8B5AE] hover:text-[#F3F6F4] hover:bg-[#181E1B] disabled:opacity-30 transition-colors"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <input
                type="number"
                min={isDiscrete ? 1 : 0.1}
                step={isDiscrete ? 1 : 'any'}
                max={maxAvailable}
                value={singleAmount || ''}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  updateUserAmount(singleMember.userId, Number.isNaN(val) ? 0 : val);
                }}
                disabled={isSubmitting}
                aria-label="Кількість"
                className="w-14 bg-transparent text-center font-mono font-bold text-sm text-[#F3F6F4] tabular-nums focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
              />
              <button
                type="button"
                onClick={() => updateUserAmount(singleMember.userId, singleAmount + step)}
                disabled={
                  isSubmitting ||
                  (maxAvailable !== undefined && singleAmount >= maxAvailable)
                }
                aria-label="Збільшити кількість"
                className="h-7 w-7 rounded-full flex items-center justify-center text-[#A8B5AE] hover:text-[#F3F6F4] hover:bg-[#181E1B] disabled:opacity-30 transition-colors"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-[#7E8B84]">
                <Users className="h-3.5 w-3.5 text-[#52D6A8]" />
                Хто їв?
              </span>
              {maxAvailable !== undefined && (
                <span className="text-[11px] font-mono text-[#7E8B84] tabular-nums">
                  Доступно: {maxAvailable} {unitLabel}
                </span>
              )}
            </div>

            <div className="space-y-2">
              {eligibleMembers.map((member) => {
                const amount = portionsByUser[member.userId] ?? 0;
                const isSelected = amount > 0;
                const memberMacros = isSelected
                  ? calculateMacrosForAmount(target, amount)
                  : null;
                const displayName = getMemberDisplayName(member, currentUserId);

                return (
                  <div
                    key={member.userId}
                    className={cn(
                      'rounded-[18px] border p-3 transition-colors space-y-2',
                      isSelected
                        ? 'bg-[#151A17] border-[#52D6A8]/30'
                        : 'bg-[#111513] border-white/[0.06]'
                    )}
                  >
                    <div className="flex items-center justify-between gap-2.5">
                      <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={() => toggleMember(member.userId)}
                        className="flex items-center gap-2.5 min-w-0 text-left flex-1"
                      >
                        <span
                          className={cn(
                            'h-4 w-4 rounded-md border flex items-center justify-center shrink-0 transition-colors',
                            isSelected
                              ? 'bg-[#C8F560] border-[#C8F560] text-[#0A0D0B]'
                              : 'border-white/20 bg-transparent'
                          )}
                        >
                          {isSelected && (
                            <svg
                              viewBox="0 0 12 12"
                              className="h-3 w-3"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                            >
                              <path d="M2.5 6.2L5 8.7L9.5 3.5" />
                            </svg>
                          )}
                        </span>
                        <span
                          className={cn(
                            'text-xs font-medium truncate',
                            isSelected ? 'text-[#F3F6F4]' : 'text-[#8D9B93]'
                          )}
                        >
                          {displayName}
                        </span>
                      </button>

                      {isSelected && (
                        <div className="flex items-center gap-1 rounded-full bg-[#0D110F] border border-white/[0.07] p-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => updateUserAmount(member.userId, amount - step)}
                            disabled={isSubmitting}
                            aria-label={`Зменшити кількість для ${displayName}`}
                            className="h-6 w-6 rounded-full flex items-center justify-center text-[#A8B5AE] hover:text-[#F3F6F4] hover:bg-[#181E1B] transition-colors"
                          >
                            <Minus className="h-3 w-3" />
                          </button>
                          <input
                            type="number"
                            min={0}
                            step={isDiscrete ? 1 : 'any'}
                            value={amount}
                            onChange={(e) => {
                              const val = parseFloat(e.target.value);
                              updateUserAmount(member.userId, Number.isNaN(val) ? 0 : val);
                            }}
                            disabled={isSubmitting}
                            aria-label={`Кількість для ${displayName}`}
                            className="w-12 bg-transparent text-center font-mono font-semibold text-xs text-[#F3F6F4] tabular-nums focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                          />
                          <span className="text-[10px] text-[#7E8B84] pr-1">{unitLabel}</span>
                          <button
                            type="button"
                            onClick={() => updateUserAmount(member.userId, amount + step)}
                            disabled={
                              isSubmitting ||
                              (maxAvailable !== undefined && totalAmount >= maxAvailable)
                            }
                            aria-label={`Збільшити кількість для ${displayName}`}
                            className="h-6 w-6 rounded-full flex items-center justify-center text-[#A8B5AE] hover:text-[#F3F6F4] hover:bg-[#181E1B] disabled:opacity-30 transition-colors"
                          >
                            <Plus className="h-3 w-3" />
                          </button>
                        </div>
                      )}
                    </div>

                    {isSelected && memberMacros && memberMacros.calories > 0 && (
                      <div className="pl-6">
                        <MacroDotSummary
                          calories={memberMacros.calories}
                          protein={memberMacros.protein}
                          carbs={memberMacros.carbs}
                          fat={memberMacros.fat}
                          size="sm"
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {exceedsPreparedMax && (
          <div className="rounded-xl border border-[#E85D5D]/30 bg-[#E85D5D]/10 px-3 py-2 text-xs text-[#F3A2A2]">
            Перевищено залишок готової страви: доступно лише {target.availableServings}{' '}
            {unitLabel}.
          </div>
        )}

        {totalAmount <= 0 && (
          <div className="rounded-xl border border-[#EAB34B]/30 bg-[#EAB34B]/10 px-3 py-2 text-xs text-[#F3D18A]">
            Оберіть хоча б одного учасника та вкажіть кількість більше 0.
          </div>
        )}

        {totalMacros.calories > 0 && (
          <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl bg-[#151A17] border border-white/[0.06]">
            <span className="text-[11px] font-medium text-[#8D9B93]">Разом</span>
            <MacroDotSummary
              calories={totalMacros.calories}
              protein={totalMacros.protein}
              carbs={totalMacros.carbs}
              fat={totalMacros.fat}
              showCaloriesDot
              size="md"
            />
          </div>
        )}

        <p className="text-[11px] text-[#7E8B84] leading-relaxed">
          {target.kind === 'prepared-dish'
            ? 'Порції будуть списані з готової страви, а макроси додані до щоденника кожного обраного учасника.'
            : target.kind === 'recipe'
              ? 'Інгредієнти будуть списані із запасів за FEFO, а макроси додані до щоденника.'
              : 'Кількість буде списана із запасів, а макроси додані до щоденника.'}
        </p>
      </div>
    </Modal>
  );
}
