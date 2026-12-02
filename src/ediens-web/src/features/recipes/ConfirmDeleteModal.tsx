import { AlertTriangle } from 'lucide-react';
import { Modal } from '../../components/ui/Modal';
import { Button } from '../../components/ui/Button';

export interface ConfirmDeleteModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title?: string;
  description?: string;
  confirmLabel?: string;
  isDeleting?: boolean;
}

export function ConfirmDeleteModal({
  isOpen,
  onClose,
  onConfirm,
  title = 'Видалити рецепт?',
  description = 'Цю дію неможливо скасувати. Рецепт буде назавжди видалено з вашого домогосподарства.',
  confirmLabel = 'Видалити',
  isDeleting = false,
}: ConfirmDeleteModalProps) {
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="sm"
      closeOnBackdropClick={!isDeleting}
      title={
        <div className="flex items-center gap-2.5 text-[#F3A2A2]">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#E85D5D]/25 bg-[#E85D5D]/12 text-[#E85D5D]">
            <AlertTriangle className="h-4 w-4" />
          </span>
          <span className="text-[#F3F6F4]">{title}</span>
        </div>
      }
      description={description}
      footer={
        <div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:items-center">
          <Button
            type="button"
            variant="secondary"
            size="pill-lg"
            onClick={onClose}
            disabled={isDeleting}
            className="w-full sm:flex-1"
          >
            Скасувати
          </Button>
          <Button
            type="button"
            variant="danger"
            size="pill-lg"
            loading={isDeleting}
            onClick={onConfirm}
            className="w-full sm:flex-1"
          >
            {confirmLabel}
          </Button>
        </div>
      }
    >
      <p className="text-xs leading-relaxed text-[#7E8B84]">
        Підтвердьте видалення, щоб назавжди прибрати цей рецепт.
      </p>
    </Modal>
  );
}
