import { useEffect, useMemo, useState } from 'react';
import { Check, Layers, Sparkles } from 'lucide-react';
import { Modal } from '../../components/ui/Modal';
import { Button } from '../../components/ui/Button';
import { cn } from '../../lib/utils';
import {
  IngredientBlock,
  IngredientSelectionModalProps,
  IngredientSelectionResult,
} from '../../types/modals';

const MODE_CTA_LABEL: Record<IngredientSelectionModalProps['mode'], string> = {
  plan: 'Додати в план',
  prepare: 'Приготувати заготовку',
  eat: 'Далі: Зʼїсти',
};

function computeDefaultOrOptions(
  blocks: IngredientBlock[],
  initial?: Partial<IngredientSelectionResult>
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const block of blocks) {
    if (block.kind !== 'OR' || block.options.length === 0) continue;
    const preset = initial?.selectedOrOptions?.[block.blockId];
    if (preset && block.options.some((o) => o.productId === preset)) {
      result[block.blockId] = preset;
    } else {
      const inStock = block.options.find((o) => o.hasEnough);
      result[block.blockId] = (inStock ?? block.options[0]).productId;
    }
  }
  return result;
}

function computeDefaultOptionals(
  blocks: IngredientBlock[],
  initial?: Partial<IngredientSelectionResult>
): string[] {
  if (initial?.includedOptionalProductIds) {
    return [...initial.includedOptionalProductIds];
  }
  const ids: string[] = [];
  for (const block of blocks) {
    if (block.kind !== 'OPTIONAL') continue;
    for (const opt of block.options) {
      if (opt.hasEnough) {
        ids.push(opt.productId);
      }
    }
  }
  return ids;
}

export function IngredientSelectionModal({
  isOpen,
  onClose,
  recipeTitle,
  servings,
  mode,
  blocks,
  initialSelection,
  isSubmitting = false,
  onConfirm,
}: IngredientSelectionModalProps) {
  const [selectedOrOptions, setSelectedOrOptions] = useState<Record<string, string>>(() =>
    computeDefaultOrOptions(blocks, initialSelection)
  );
  const [includedOptionalIds, setIncludedOptionalIds] = useState<string[]>(() =>
    computeDefaultOptionals(blocks, initialSelection)
  );

  useEffect(() => {
    if (!isOpen) return;
    setSelectedOrOptions(computeDefaultOrOptions(blocks, initialSelection));
    setIncludedOptionalIds(computeDefaultOptionals(blocks, initialSelection));
  }, [isOpen, blocks, initialSelection]);

  const orBlocks = useMemo(() => blocks.filter((b) => b.kind === 'OR'), [blocks]);
  const optionalBlocks = useMemo(
    () => blocks.filter((b) => b.kind === 'OPTIONAL'),
    [blocks]
  );
  const andBlocks = useMemo(() => blocks.filter((b) => b.kind === 'AND'), [blocks]);

  const toggleOptional = (productId: string) => {
    setIncludedOptionalIds((prev) =>
      prev.includes(productId)
        ? prev.filter((id) => id !== productId)
        : [...prev, productId]
    );
  };

  const handleConfirm = async () => {
    await onConfirm({
      selectedOrOptions,
      includedOptionalProductIds: includedOptionalIds,
    });
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="lg"
      title={
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#C8F560]/30 bg-[#C8F560]/10 text-[#C8F560]">
            <Layers className="h-4 w-4" />
          </span>
          <span>Оберіть інгредієнти</span>
        </div>
      }
      description={`${recipeTitle} · ${servings} порц.`}
      footer={
        <div className="flex w-full items-center gap-2.5">
          <Button
            type="button"
            variant="ghost"
            size="pill-lg"
            onClick={onClose}
            disabled={isSubmitting}
            className="flex-1"
          >
            Скасувати
          </Button>
          <Button
            type="button"
            variant="primary"
            size="pill-lg"
            loading={isSubmitting}
            onClick={handleConfirm}
            className="flex-[2]"
          >
            {MODE_CTA_LABEL[mode]}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {/* OR Choice Groups */}
        {orBlocks.map((block) => {
          const chosenId = selectedOrOptions[block.blockId];
          return (
            <div
              key={block.blockId}
              className="rounded-[20px] border border-white/[0.08] bg-[#181E1B]/60 p-3.5 space-y-2.5"
            >
              <div className="text-xs font-semibold text-[#F3F6F4]">
                Оберіть 1 із ({block.label || block.blockId})
              </div>

              <div className="space-y-2">
                {block.options.map((opt) => {
                  const isSelected = chosenId === opt.productId;
                  const dotColor = opt.hasEnough ? '#52D6A8' : '#E85D5D';

                  return (
                    <button
                      key={opt.productId}
                      type="button"
                      onClick={() =>
                        setSelectedOrOptions((prev) => ({
                          ...prev,
                          [block.blockId]: opt.productId,
                        }))
                      }
                      aria-pressed={isSelected}
                      className={cn(
                        'flex w-full items-center justify-between gap-3 rounded-2xl border px-3.5 py-2.5 text-left transition-colors',
                        isSelected
                          ? 'border-[#C8F560]/50 bg-[#C8F560]/12'
                          : 'border-white/[0.06] bg-[#141916] hover:border-white/[0.15]'
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          className={cn(
                            'flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
                            isSelected
                              ? 'border-[#C8F560] bg-[#C8F560] text-[#0A0D0B]'
                              : 'border-white/25 bg-transparent'
                          )}
                        >
                          {isSelected && <span className="h-1.5 w-1.5 rounded-full bg-[#0A0D0B]" />}
                        </span>
                        <div className="min-w-0">
                          <div className="truncate text-xs font-semibold text-[#F3F6F4]">
                            {opt.productName}
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[#8D9B93] tabular-nums">
                            <span
                              className="h-1.5 w-1.5 shrink-0 rounded-full"
                              style={{ backgroundColor: dotColor }}
                              aria-hidden="true"
                            />
                            <span>
                              Є: {opt.availableQuantity} {opt.unit}
                            </span>
                          </div>
                        </div>
                      </div>

                      <span className="shrink-0 text-xs font-semibold text-[#D7DFDA] tabular-nums">
                        {opt.requiredQuantity} {opt.unit}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}

        {/* Optional Blocks */}
        {optionalBlocks.map((block) => (
          <div
            key={block.blockId}
            className="rounded-[20px] border border-white/[0.08] bg-[#181E1B]/60 p-3.5 space-y-2.5"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-[#F3F6F4]">
              <Sparkles className="h-3.5 w-3.5 text-[#52D6A8]" />
              <span>{block.label || 'Додатково (опційно)'}</span>
            </div>

            <div className="space-y-2">
              {block.options.map((opt) => {
                const isIncluded = includedOptionalIds.includes(opt.productId);
                const dotColor = opt.hasEnough ? '#52D6A8' : '#E85D5D';

                return (
                  <button
                    key={opt.productId}
                    type="button"
                    onClick={() => toggleOptional(opt.productId)}
                    aria-pressed={isIncluded}
                    className={cn(
                      'flex w-full items-center justify-between gap-3 rounded-2xl border px-3.5 py-2.5 text-left transition-colors',
                      isIncluded
                        ? 'border-[#52D6A8]/45 bg-[#52D6A8]/10'
                        : 'border-white/[0.06] bg-[#141916] hover:border-white/[0.15]'
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className={cn(
                          'flex h-4 w-4 shrink-0 items-center justify-center rounded-md border',
                          isIncluded
                            ? 'border-[#52D6A8] bg-[#52D6A8] text-[#0A0D0B]'
                            : 'border-white/25 bg-transparent'
                        )}
                      >
                        {isIncluded && <Check className="h-3 w-3 stroke-[3]" />}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-[#F3F6F4]">
                          {opt.productName}
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[#8D9B93] tabular-nums">
                          <span
                            className="h-1.5 w-1.5 shrink-0 rounded-full"
                            style={{ backgroundColor: dotColor }}
                            aria-hidden="true"
                          />
                          <span>
                            Є: {opt.availableQuantity} {opt.unit}
                          </span>
                        </div>
                      </div>
                    </div>

                    <span className="shrink-0 text-xs font-semibold text-[#D7DFDA] tabular-nums">
                      {opt.requiredQuantity} {opt.unit}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}

        {/* Required AND Summary (compact read-only context) */}
        {andBlocks.map((block) => (
          <div
            key={block.blockId}
            className="rounded-[20px] border border-white/[0.06] bg-[#141916] p-3.5 space-y-2"
          >
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#7E8B84]">
              {block.label || 'Обовʼязкові інгредієнти'}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {block.options.map((opt) => (
                <span
                  key={opt.productId}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium tabular-nums',
                    opt.hasEnough
                      ? 'border-white/[0.07] bg-[#181E1B] text-[#C2CCC6]'
                      : 'border-[#E85D5D]/30 bg-[#E85D5D]/10 text-[#F3A2A2]'
                  )}
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ backgroundColor: opt.hasEnough ? '#52D6A8' : '#E85D5D' }}
                    aria-hidden="true"
                  />
                  <span>
                    {opt.productName} ({opt.requiredQuantity} {opt.unit})
                  </span>
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Modal>
  );
}
