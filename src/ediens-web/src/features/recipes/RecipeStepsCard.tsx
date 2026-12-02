import { Clock } from 'lucide-react';

export interface RecipeStepsCardProps {
  instructions?: string | null;
  prepTimeMinutes?: number;
}

function parseInstructionSteps(instructions?: string | null): string[] {
  if (!instructions || !instructions.trim()) return [];
  return instructions
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.replace(/^\d+[.)]\s*|^[-•]\s*/, '').trim())
    .filter(Boolean);
}

/**
 * Dark Botanical card displaying numbered preparation steps.
 */
export function RecipeStepsCard({
  instructions,
  prepTimeMinutes = 0,
}: RecipeStepsCardProps) {
  const steps = parseInstructionSteps(instructions);

  return (
    <section className="rounded-[24px] border border-white/[0.06] bg-[#141916] p-5 sm:p-6 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold tracking-tight text-[#F3F6F4]">
          Приготування
        </h2>

        {prepTimeMinutes > 0 && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.07] bg-[#181E1B] px-3 py-1 text-xs font-medium text-[#C2CCC6] tabular-nums">
            <Clock className="h-3.5 w-3.5 text-[#52D6A8]" />
            <span>{prepTimeMinutes} хв</span>
          </span>
        )}
      </div>

      {steps.length === 0 ? (
        <p className="text-sm leading-relaxed text-[#7E8B84]">
          Інструкція приготування не вказана.
        </p>
      ) : (
        <ol className="space-y-3.5">
          {steps.map((step, index) => (
            <li key={index} className="flex items-start gap-3.5">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-white/[0.08] bg-[#181E1B] text-xs font-semibold text-[#C8F560] tabular-nums">
                {index + 1}
              </span>
              <p className="text-sm leading-relaxed text-[#D7DFDA]">{step}</p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
