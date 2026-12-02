import { cn } from '../../lib/utils';

export interface MacroDotSummaryProps {
  protein: number;
  carbs: number;
  fat: number;
  calories?: number;
  /** 'uk' renders Б / В / Ж; 'en' renders P / C / F */
  locale?: 'uk' | 'en';
  unit?: string;
  caloriesUnit?: string;
  showCaloriesDot?: boolean;
  size?: 'sm' | 'md';
  className?: string;
}

/**
 * Single-line semantic dot macro summary with optional calorie prefix.
 */
export function MacroDotSummary({
  protein,
  carbs,
  fat,
  calories,
  locale = 'uk',
  unit = 'г',
  caloriesUnit = 'ккал',
  showCaloriesDot = false,
  size = 'sm',
  className,
}: MacroDotSummaryProps) {
  const labels =
    locale === 'en'
      ? { protein: 'P', carbs: 'C', fat: 'F' }
      : { protein: 'Б', carbs: 'В', fat: 'Ж' };

  const items = [
    {
      key: 'protein',
      label: labels.protein,
      value: Math.round(protein),
      color: '#E85D5D',
    },
    {
      key: 'carbs',
      label: labels.carbs,
      value: Math.round(carbs),
      color: '#9B8AFB',
    },
    {
      key: 'fat',
      label: labels.fat,
      value: Math.round(fat),
      color: '#9FE870',
    },
  ];

  const textSize = size === 'md' ? 'text-[13px]' : 'text-xs';
  const dotSize = size === 'md' ? 'h-2 w-2' : 'h-1.5 w-1.5';

  return (
    <div
      className={cn(
        'inline-flex max-w-full flex-wrap items-center gap-x-2.5 gap-y-0.5 tabular-nums text-[#9BA7A0]',
        textSize,
        className
      )}
    >
      {typeof calories === 'number' && (
        <span className="inline-flex items-center gap-1.5 font-medium text-[#F3F6F4]">
          {showCaloriesDot ? (
            <span className={cn('shrink-0 rounded-full bg-[#B8F068]', dotSize)} />
          ) : null}
          <span>
            {Math.round(calories).toLocaleString('uk-UA')} {caloriesUnit}
          </span>
        </span>
      )}

      {items.map((item) => (
        <span key={item.key} className="inline-flex items-center gap-1 whitespace-nowrap">
          <span
            className={cn('shrink-0 rounded-full', dotSize)}
            style={{ backgroundColor: item.color }}
            aria-hidden="true"
          />
          <span className="text-[#7E8B84]">{item.label}</span>
          <span className="font-medium text-[#DDE4E0]">
            {item.value}
            {unit}
          </span>
        </span>
      ))}
    </div>
  );
}
