import { AlertCircle, ShoppingCart } from 'lucide-react';
import { Modal } from '../../components/ui/Modal';
import { Button } from '../../components/ui/Button';
import { InsufficientInventoryExtensions } from '../../types/api';

export interface MissingIngredientsModalProps {
  isOpen: boolean;
  onClose: () => void;
  recipeTitle?: string;
  missingIngredients: InsufficientInventoryExtensions['missingIngredients'];
  onAddToShoppingList: (items: InsufficientInventoryExtensions['missingIngredients']) => void;
  onNavigateToShoppingList?: () => void;
}

export function MissingIngredientsModal({
  isOpen,
  onClose,
  recipeTitle = 'Обраний рецепт',
  missingIngredients,
  onAddToShoppingList,
  onNavigateToShoppingList,
}: MissingIngredientsModalProps) {
  const handleAddAndClose = () => {
    onAddToShoppingList(missingIngredients);
    onClose();
  };

  const handleAddAndNavigate = () => {
    onAddToShoppingList(missingIngredients);
    onClose();
    onNavigateToShoppingList?.();
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="lg"
      title={
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#E85D5D]/25 bg-[#E85D5D]/12 text-[#E85D5D]">
            <AlertCircle className="h-4 w-4" />
          </span>
          <span className="text-[#F3F6F4]">Бракує інгредієнтів</span>
        </div>
      }
      description={
        <span>
          Для приготування страви <strong className="text-[#F3F6F4]">«{recipeTitle}»</strong> у
          холодильнику не вистачає продуктів.
        </span>
      }
      footer={
        <div className="flex w-full flex-col gap-2">
          <Button
            type="button"
            variant="primary"
            size="pill-lg"
            icon={<ShoppingCart className="h-4 w-4" />}
            onClick={onNavigateToShoppingList ? handleAddAndNavigate : handleAddAndClose}
            className="w-full"
          >
            {onNavigateToShoppingList
              ? 'Додати та перейти до списку'
              : 'Додати до списку покупок'}
          </Button>

          {onNavigateToShoppingList && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleAddAndClose}
              className="w-full text-[#A8B5AE]"
            >
              Додати в список і залишитись тут
            </Button>
          )}
        </div>
      }
    >
      <div className="space-y-2.5">
        <div className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#7E8B84]">
          Потрібно докупити
        </div>

        <div className="space-y-2">
          {missingIngredients.map((ing, idx) => {
            const shortage =
              ing.shortfall ??
              Math.max(
                0,
                Math.round((ing.requiredQuantity - (ing.availableQuantity || 0)) * 100) / 100
              );

            return (
              <div
                key={`${ing.productName}-${idx}`}
                className="flex items-center justify-between gap-3 rounded-[18px] border border-white/[0.06] bg-[#151A17] px-3.5 py-3"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="truncate text-sm font-semibold text-[#F3F6F4]">
                    {ing.productName}
                  </div>
                  <div className="text-xs text-[#7E8B84] tabular-nums">
                    Потрібно: {ing.requiredQuantity} {ing.unit} • Є: {ing.availableQuantity || 0}{' '}
                    {ing.unit}
                  </div>
                </div>

                <span className="shrink-0 rounded-full border border-[#E85D5D]/25 bg-[#E85D5D]/12 px-2.5 py-1 text-xs font-semibold text-[#F3A2A2] tabular-nums">
                  -{shortage} {ing.unit}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </Modal>
  );
}
