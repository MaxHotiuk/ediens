import { useEffect, useState } from 'react';
import { Modal } from './Modal';
import { Button } from './Button';
import { Input, FormField, FormLabel } from './Input';
import { AlertTriangle, Check, RefreshCw } from 'lucide-react';
import { MeasurementUnit } from '../../types/api';

export interface ConflictResolutionModalProps {
  isOpen: boolean;
  onClose: () => void;
  itemName: string;
  attemptedQuantity: number;
  currentServerQuantity: number;
  unit: MeasurementUnit | string;
  currentETag?: string;
  modifiedBy?: string;
  onAcceptServer: () => void;
  onReapplyWithServerQuantity: (newQuantity: number, newETag?: string) => void;
  onCancel?: () => void;
}

export function ConflictResolutionModal({
  isOpen,
  onClose,
  itemName,
  attemptedQuantity,
  currentServerQuantity,
  unit,
  currentETag,
  modifiedBy = 'іншим учасником домогосподарства',
  onAcceptServer,
  onReapplyWithServerQuantity,
  onCancel,
}: ConflictResolutionModalProps) {
  const [adjustedQuantity, setAdjustedQuantity] = useState<number>(() =>
    Math.max(0, currentServerQuantity)
  );

  useEffect(() => {
    if (isOpen) {
      setAdjustedQuantity(Math.max(0, currentServerQuantity));
    }
  }, [isOpen, currentServerQuantity]);

  const handleCancel = () => {
    onCancel?.();
    onClose();
  };

  const handleAcceptServer = () => {
    onAcceptServer();
    onClose();
  };

  const handleApplyAdjusted = () => {
    onReapplyWithServerQuantity(adjustedQuantity, currentETag);
    onClose();
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleCancel}
      maxWidth="lg"
      title={
        <div className="flex items-center gap-2.5 text-[#EAB34B]">
          <span className="h-8 w-8 rounded-full bg-[#EAB34B]/[0.12] border border-[#EAB34B]/25 flex items-center justify-center shrink-0">
            <AlertTriangle className="h-4 w-4 text-[#EAB34B]" />
          </span>
          <span className="text-[#F3F6F4]">Продукт щойно оновили</span>
        </div>
      }
      description={
        <span>
          Дані продукту <strong className="text-[#D7DFDA]">«{itemName}»</strong> змінилися{' '}
          {modifiedBy}, поки ви переглядали сторінку.
        </span>
      }
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2.5 w-full">
          <Button variant="ghost" size="sm" onClick={handleCancel}>
            Скасувати
          </Button>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={handleAcceptServer}>
              Прийняти поточний залишок
            </Button>
            <Button
              variant="default"
              size="sm"
              icon={<Check className="h-4 w-4" />}
              onClick={handleApplyAdjusted}
            >
              Зберегти нову кількість
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4 pt-1">
        <div className="grid grid-cols-2 gap-3 p-4 rounded-2xl bg-[#181E1B] border border-white/[0.07]">
          <div className="space-y-1">
            <div className="text-[11px] font-medium text-[#8D9B93] uppercase tracking-[0.06em]">
              Ваша попередня спроба
            </div>
            <div className="text-xl font-bold font-mono text-[#D7DFDA]">
              {attemptedQuantity}{' '}
              <span className="text-sm font-normal text-[#7E8B84]">{unit}</span>
            </div>
            <div className="text-[11px] text-[#7E8B84]">Дані застаріли</div>
          </div>

          <div className="space-y-1 border-l border-white/[0.07] pl-4">
            <div className="text-[11px] font-medium text-[#EAB34B] uppercase tracking-[0.06em]">
              Актуально зараз
            </div>
            <div className="text-xl font-bold font-mono text-[#EAB34B]">
              {currentServerQuantity}{' '}
              <span className="text-sm font-normal text-[#EAB34B]/75">{unit}</span>
            </div>
            <div className="text-[11px] text-[#8D9B93]">Оновлено щойно</div>
          </div>
        </div>

        <div className="space-y-3 p-4 rounded-2xl bg-[#111613] border border-white/[0.07]">
          <div className="flex items-center gap-2 text-xs font-medium text-[#D7DFDA]">
            <RefreshCw className="h-3.5 w-3.5 text-[#52D6A8]" />
            <span>Скоригувати новий залишок:</span>
          </div>

          <FormField>
            <FormLabel htmlFor="adjusted-quantity">Нова кількість після вашої зміни:</FormLabel>
            <Input
              id="adjusted-quantity"
              type="number"
              min="0"
              max={currentServerQuantity}
              step="any"
              value={adjustedQuantity}
              onChange={(e) => setAdjustedQuantity(parseFloat(e.target.value) || 0)}
              suffix={unit}
            />
          </FormField>
        </div>
      </div>
    </Modal>
  );
}
