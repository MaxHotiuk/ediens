import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Calculator,
  CheckCircle2,
  Flame,
  Loader2,
  Package,
  Pencil,
  Plus,
  Save,
  ScanBarcode,
  Search,
} from 'lucide-react';
import { Modal } from '../../components/ui/Modal';
import { Button } from '../../components/ui/Button';
import { FormError, FormField, FormLabel, Input } from '../../components/ui/Input';
import { ediensApi, EdiensApiError } from '../../api/client';
import { ProductCatalogItem } from '../../types/api';

export interface ProductFormModalProps {
  isOpen: boolean;
  product?: ProductCatalogItem | null;
  initialName?: string;
  onClose: () => void;
  onSaved: (product: ProductCatalogItem, mode: 'create' | 'edit') => void;
}

function formatNumberInput(value?: number | null): string {
  if (value === undefined || value === null || Number.isNaN(value)) return '';
  return String(Number(value.toFixed(1)));
}

export function ProductFormModal({
  isOpen,
  product,
  initialName,
  onClose,
  onSaved,
}: ProductFormModalProps) {
  const isEdit = Boolean(product);

  const [name, setName] = useState('');
  const [brand, setBrand] = useState('');
  const [barcode, setBarcode] = useState('');
  const [calories, setCalories] = useState('');
  const [protein, setProtein] = useState('');
  const [fat, setFat] = useState('');
  const [carbs, setCarbs] = useState('');

  const [isLookingUpBarcode, setIsLookingUpBarcode] = useState(false);
  const [barcodeNotice, setBarcodeNotice] = useState<{ text: string; isError: boolean } | null>(null);

  const [errorName, setErrorName] = useState<string | null>(null);
  const [errorBarcode, setErrorBarcode] = useState<string | null>(null);
  const [errorMacros, setErrorMacros] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;

    if (product) {
      setName(product.name);
      setBrand(product.brand || '');
      setBarcode(product.barcode || '');
      setCalories(formatNumberInput(product.caloriesPer100g));
      setProtein(formatNumberInput(product.proteinPer100g));
      setFat(formatNumberInput(product.fatPer100g));
      setCarbs(formatNumberInput(product.carbsPer100g));
    } else {
      setName(initialName?.trim() || '');
      setBrand('');
      setBarcode('');
      setCalories('');
      setProtein('');
      setFat('');
      setCarbs('');
    }

    setBarcodeNotice(null);
    setErrorName(null);
    setErrorBarcode(null);
    setErrorMacros(null);
    setSubmitError(null);
  }, [isOpen, product, initialName]);

  const parsedProtein = parseFloat(protein);
  const parsedFat = parseFloat(fat);
  const parsedCarbs = parseFloat(carbs);

  const safePro = !Number.isNaN(parsedProtein) && parsedProtein > 0 ? parsedProtein : 0;
  const safeFat = !Number.isNaN(parsedFat) && parsedFat > 0 ? parsedFat : 0;
  const safeCarbs = !Number.isNaN(parsedCarbs) && parsedCarbs > 0 ? parsedCarbs : 0;

  const proteinKcal = safePro * 4;
  const fatKcal = safeFat * 9;
  const carbsKcal = safeCarbs * 4;
  const totalMacroKcal = proteinKcal + fatKcal + carbsKcal;
  const estimatedKcal = totalMacroKcal > 0 ? Math.round(totalMacroKcal) : null;

  const proPct = totalMacroKcal > 0 ? Math.round((proteinKcal / totalMacroKcal) * 100) : 0;
  const fatPct = totalMacroKcal > 0 ? Math.round((fatKcal / totalMacroKcal) * 100) : 0;
  const carbsPct = totalMacroKcal > 0 ? Math.max(0, 100 - proPct - fatPct) : 0;

  const handleBarcodeLookup = async () => {
    const clean = barcode.trim();
    if (!clean) return;

    setIsLookingUpBarcode(true);
    setBarcodeNotice(null);
    setErrorBarcode(null);

    try {
      const found = await ediensApi.products.getByBarcode(clean);
      if (!name.trim()) setName(found.name);
      if (!brand.trim() && found.brand) setBrand(found.brand);
      setCalories(formatNumberInput(found.caloriesPer100g));
      setProtein(formatNumberInput(found.proteinPer100g));
      setFat(formatNumberInput(found.fatPer100g));
      setCarbs(formatNumberInput(found.carbsPer100g));
      setBarcodeNotice({
        text: `Заповнено за штрих-кодом: «${found.name}» (${found.caloriesPer100g} ккал/100г)`,
        isError: false,
      });
    } catch (err: unknown) {
      const msg =
        err instanceof EdiensApiError
          ? err.problem?.detail || err.message
          : 'Штрих-код не знайдено. Введіть КБЖВ вручну.';
      setBarcodeNotice({ text: msg, isError: true });
    } finally {
      setIsLookingUpBarcode(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    let hasError = false;

    const cleanName = name.trim();
    const cleanBrand = brand.trim();
    const cleanBarcode = barcode.trim();

    if (!cleanName) {
      setErrorName('Вкажіть назву продукту');
      hasError = true;
    } else if (cleanName.length > 255) {
      setErrorName('Назва не може перевищувати 255 символів');
      hasError = true;
    } else {
      setErrorName(null);
    }

    if (cleanBarcode && !/^\d{8,13}$/.test(cleanBarcode)) {
      setErrorBarcode('Штрих-код має містити від 8 до 13 цифр');
      hasError = true;
    } else {
      setErrorBarcode(null);
    }

    const cal = calories.trim() === '' ? 0 : parseFloat(calories);
    const pro = protein.trim() === '' ? 0 : parseFloat(protein);
    const f = fat.trim() === '' ? 0 : parseFloat(fat);
    const crb = carbs.trim() === '' ? 0 : parseFloat(carbs);

    if (
      Number.isNaN(cal) ||
      cal < 0 ||
      cal > 1000 ||
      Number.isNaN(pro) ||
      pro < 0 ||
      pro > 100 ||
      Number.isNaN(f) ||
      f < 0 ||
      f > 100 ||
      Number.isNaN(crb) ||
      crb < 0 ||
      crb > 100
    ) {
      setErrorMacros('Калорії: 0–1000 ккал; білки, жири та вуглеводи: 0–100 г на 100 г.');
      hasError = true;
    } else {
      setErrorMacros(null);
    }

    if (hasError) return;

    setIsSubmitting(true);
    try {
      const payload = {
        name: cleanName,
        brand: cleanBrand || null,
        barcode: cleanBarcode || null,
        caloriesPer100g: cal,
        proteinPer100g: pro,
        fatPer100g: f,
        carbsPer100g: crb,
      };

      const saved = product
        ? await ediensApi.products.update(product.id, payload)
        : await ediensApi.products.create(payload);

      window.dispatchEvent(new CustomEvent('ediens:products-updated'));
      window.dispatchEvent(new CustomEvent('ediens:refresh-data'));
      onSaved(saved, product ? 'edit' : 'create');
      onClose();
    } catch (err: unknown) {
      if (err instanceof EdiensApiError) {
        const fieldErrors =
          (err.problem?.errors as Record<string, string[]> | undefined) ||
          (err.problem?.extensions?.errors as Record<string, string[]> | undefined);

        if (fieldErrors && typeof fieldErrors === 'object' && !Array.isArray(fieldErrors)) {
          if (fieldErrors.name?.[0]) setErrorName(fieldErrors.name[0]);
          if (fieldErrors.barcode?.[0]) setErrorBarcode(fieldErrors.barcode[0]);
          const macroMsgs = [
            ...(fieldErrors.caloriesPer100g || []),
            ...(fieldErrors.proteinPer100g || []),
            ...(fieldErrors.fatPer100g || []),
            ...(fieldErrors.carbsPer100g || []),
          ];
          if (macroMsgs.length > 0) setErrorMacros(macroMsgs.join(' '));
          const otherMsgs = Object.entries(fieldErrors)
            .filter(
              ([k]) =>
                ![
                  'name',
                  'barcode',
                  'caloriesPer100g',
                  'proteinPer100g',
                  'fatPer100g',
                  'carbsPer100g',
                ].includes(k)
            )
            .flatMap(([, msgs]) => msgs);
          if (otherMsgs.length > 0) {
            setSubmitError(otherMsgs.join(' '));
          } else if (
            !fieldErrors.name?.[0] &&
            !fieldErrors.barcode?.[0] &&
            macroMsgs.length === 0
          ) {
            setSubmitError(err.problem?.detail || err.message);
          }
        } else {
          setSubmitError(err.problem?.detail || err.message || 'Не вдалося зберегти продукт');
        }
      } else {
        setSubmitError('Не вдалося зберегти продукт. Перевірте зʼєднання.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="lg"
      title={
        <div className="flex items-center gap-2.5">
          <span className="h-8 w-8 rounded-full bg-[#C8F560]/15 border border-[#C8F560]/30 flex items-center justify-center shrink-0">
            {isEdit ? (
              <Pencil className="h-4 w-4 text-[#C8F560]" />
            ) : (
              <Plus className="h-4 w-4 text-[#C8F560]" />
            )}
          </span>
          <span>{isEdit ? 'Редагувати продукт' : 'Новий продукт'}</span>
        </div>
      }
      description={
        isEdit
          ? 'Оновіть назву, бренд, штрих-код або харчову цінність (КБЖВ на 100 г).'
          : 'Додайте продукт до каталогу з точними макросами на 100 г.'
      }
      footer={
        <div className="flex w-full items-center justify-end gap-2.5">
          <Button
            type="button"
            variant="ghost"
            size="md"
            onClick={onClose}
            disabled={isSubmitting}
          >
            Скасувати
          </Button>
          <Button
            type="submit"
            form="product-form"
            variant="primary"
            size="pill-lg"
            loading={isSubmitting}
            icon={isEdit ? <Save className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
            className="flex-1 sm:flex-initial"
          >
            {isSubmitting
              ? 'Збереження...'
              : isEdit
                ? 'Зберегти зміни'
                : 'Створити продукт'}
          </Button>
        </div>
      }
    >
      <form id="product-form" onSubmit={handleSubmit} className="space-y-4 pt-1">
        {/* Name & Brand */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <FormField>
            <FormLabel htmlFor="prod-name" required>
              Назва продукту
            </FormLabel>
            <Input
              id="prod-name"
              pill
              placeholder="Наприклад: Грецький йогурт 2%"
              prefixIcon={<Package className="h-4 w-4 text-[#7E8B84]" />}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (errorName) setErrorName(null);
                if (submitError) setSubmitError(null);
              }}
              error={Boolean(errorName)}
              className="text-base sm:text-sm"
            />
            <FormError message={errorName} />
          </FormField>

          <FormField>
            <FormLabel htmlFor="prod-brand">Бренд / Виробник</FormLabel>
            <Input
              id="prod-brand"
              pill
              placeholder="Необовʼязково"
              value={brand}
              onChange={(e) => {
                setBrand(e.target.value);
                if (submitError) setSubmitError(null);
              }}
              className="text-base sm:text-sm"
            />
          </FormField>
        </div>

        {/* Barcode with Optional Lookup */}
        <div className="p-3.5 rounded-2xl bg-[#111613] border border-white/[0.06] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <FormLabel htmlFor="prod-barcode" className="flex items-center gap-1.5">
              <ScanBarcode className="h-4 w-4 text-[#52D6A8]" />
              <span>Штрих-код (EAN-8 / EAN-13)</span>
            </FormLabel>
            <span className="text-[11px] text-[#7E8B84]">Необовʼязково</span>
          </div>

          <div className="flex items-center gap-2">
            <Input
              id="prod-barcode"
              pill
              inputMode="numeric"
              placeholder="Наприклад: 4820001234567"
              value={barcode}
              onChange={(e) => {
                setBarcode(e.target.value);
                if (errorBarcode) setErrorBarcode(null);
                if (submitError) setSubmitError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleBarcodeLookup();
                }
              }}
              error={Boolean(errorBarcode)}
              className="font-mono text-base sm:text-xs"
            />
            <Button
              type="button"
              variant="secondary"
              size="md"
              onClick={() => void handleBarcodeLookup()}
              disabled={isLookingUpBarcode || !barcode.trim()}
              icon={
                isLookingUpBarcode ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Search className="h-3.5 w-3.5" />
                )
              }
              className="shrink-0"
            >
              Знайти
            </Button>
          </div>

          <FormError message={errorBarcode} />

          {barcodeNotice && (
            <div
              className={`text-xs px-3 py-2 rounded-2xl border flex items-center gap-2 animate-fade-in ${
                barcodeNotice.isError
                  ? 'bg-[#E85D5D]/[0.10] border-[#E85D5D]/25 text-[#F3A2A2]'
                  : 'bg-[#52D6A8]/[0.10] border-[#52D6A8]/25 text-[#52D6A8]'
              }`}
            >
              {barcodeNotice.isError ? (
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              )}
              <span>{barcodeNotice.text}</span>
            </div>
          )}
        </div>

        {/* Macros per 100g */}
        <div className="p-4 rounded-2xl bg-[#111613] border border-white/[0.06] space-y-3.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <Flame className="h-4 w-4 text-[#C8F560]" />
              <span className="text-xs font-semibold text-[#F3F6F4]">
                Харчова цінність на 100 г
              </span>
            </div>

            {estimatedKcal !== null && (
              <button
                type="button"
                onClick={() => {
                  setCalories(String(estimatedKcal));
                  setErrorMacros(null);
                }}
                title="Підставити калорії за формулою 4·Б + 9·Ж + 4·В"
                className="inline-flex items-center gap-1.5 rounded-full border border-[#C8F560]/30 bg-[#C8F560]/10 px-2.5 py-1 text-[11px] font-mono font-medium text-[#C8F560] hover:bg-[#C8F560]/15 transition-colors"
              >
                <Calculator className="h-3 w-3" />
                <span>Авто: {estimatedKcal} ккал</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <FormField>
              <FormLabel htmlFor="prod-calories" className="text-[11px] text-[#A8B5AE]">
                <span className="h-2 w-2 rounded-full bg-[#C8F560]" aria-hidden="true" />
                Калорії
              </FormLabel>
              <Input
                id="prod-calories"
                type="number"
                inputMode="decimal"
                step="any"
                min="0"
                max="1000"
                placeholder="0"
                suffix="ккал"
                value={calories}
                onChange={(e) => {
                  setCalories(e.target.value);
                  if (errorMacros) setErrorMacros(null);
                }}
                className="font-mono text-base sm:text-sm"
              />
            </FormField>

            <FormField>
              <FormLabel htmlFor="prod-protein" className="text-[11px] text-[#A8B5AE]">
                <span className="h-2 w-2 rounded-full bg-[#E85D5D]" aria-hidden="true" />
                Білки
              </FormLabel>
              <Input
                id="prod-protein"
                type="number"
                inputMode="decimal"
                step="any"
                min="0"
                max="100"
                placeholder="0"
                suffix="г"
                value={protein}
                onChange={(e) => {
                  setProtein(e.target.value);
                  if (errorMacros) setErrorMacros(null);
                }}
                className="font-mono text-base sm:text-sm"
              />
            </FormField>

            <FormField>
              <FormLabel htmlFor="prod-fat" className="text-[11px] text-[#A8B5AE]">
                <span className="h-2 w-2 rounded-full bg-[#9FE870]" aria-hidden="true" />
                Жири
              </FormLabel>
              <Input
                id="prod-fat"
                type="number"
                inputMode="decimal"
                step="any"
                min="0"
                max="100"
                placeholder="0"
                suffix="г"
                value={fat}
                onChange={(e) => {
                  setFat(e.target.value);
                  if (errorMacros) setErrorMacros(null);
                }}
                className="font-mono text-base sm:text-sm"
              />
            </FormField>

            <FormField>
              <FormLabel htmlFor="prod-carbs" className="text-[11px] text-[#A8B5AE]">
                <span className="h-2 w-2 rounded-full bg-[#9B8AFB]" aria-hidden="true" />
                Вуглеводи
              </FormLabel>
              <Input
                id="prod-carbs"
                type="number"
                inputMode="decimal"
                step="any"
                min="0"
                max="100"
                placeholder="0"
                suffix="г"
                value={carbs}
                onChange={(e) => {
                  setCarbs(e.target.value);
                  if (errorMacros) setErrorMacros(null);
                }}
                className="font-mono text-base sm:text-sm"
              />
            </FormField>
          </div>

          {/* Live Macro Energy Distribution Bar */}
          {totalMacroKcal > 0 && (
            <div className="pt-1 space-y-1.5">
              <div className="h-1.5 w-full rounded-full bg-[#1C231F] overflow-hidden flex gap-0.5">
                {proPct > 0 && (
                  <div
                    className="h-full bg-[#E85D5D] transition-all duration-300"
                    style={{ width: `${proPct}%` }}
                  />
                )}
                {fatPct > 0 && (
                  <div
                    className="h-full bg-[#9FE870] transition-all duration-300"
                    style={{ width: `${fatPct}%` }}
                  />
                )}
                {carbsPct > 0 && (
                  <div
                    className="h-full bg-[#9B8AFB] transition-all duration-300"
                    style={{ width: `${carbsPct}%` }}
                  />
                )}
              </div>
              <div className="flex items-center justify-between text-[10px] font-mono text-[#7E8B84] tabular-nums">
                <span>Б {proPct}%</span>
                <span>Ж {fatPct}%</span>
                <span>В {carbsPct}%</span>
              </div>
            </div>
          )}

          <FormError message={errorMacros} />
        </div>

        {submitError && (
          <div
            role="alert"
            className="text-xs px-3.5 py-2.5 rounded-2xl border bg-[#E85D5D]/[0.10] border-[#E85D5D]/25 text-[#F3A2A2] flex items-center gap-2"
          >
            <AlertCircle className="h-4 w-4 text-[#E85D5D] shrink-0" />
            <span>{submitError}</span>
          </div>
        )}
      </form>
    </Modal>
  );
}
