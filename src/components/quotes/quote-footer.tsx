'use client';

import type { ReactNode } from 'react';
import { Loader2, Save } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { formatDocMoney } from '@/lib/quotes/money';

interface QuoteFooterProps {
  currency: string;
  subtotal: string;
  discountTotal: string;
  total: string;
  /** Impuesto incluido, si los ajustes lo muestran. */
  tax: { label: string; rate: string; amount: string } | null;
  /** Móvil a media altura: solo el total y los botones. */
  compact: boolean;
  /** Móvil: el borrador se guarda con solo el icono. */
  iconSave: boolean;
  busy: boolean;
  saveDisabled: boolean;
  onSaveDraft: () => void;
  /** Botón principal del paso; sin él solo queda guardar. */
  primary?: { label: string; disabled: boolean; onClick: () => void };
  /** Botón secundario del paso, junto al principal (el paso 3: Editar). */
  secondary?: { label: string; disabled?: boolean; onClick: () => void };
  /** Lo que sustituye al pie (confirmación de descartar). */
  replacement?: ReactNode;
}

function money(value: string, currency: string): string {
  try {
    return formatDocMoney(value, currency);
  } catch {
    return value;
  }
}

/** Totales y botones, fijos abajo en todos los pasos. */
export function QuoteFooter({
  currency,
  subtotal,
  discountTotal,
  total,
  tax,
  compact,
  iconSave,
  busy,
  saveDisabled,
  onSaveDraft,
  primary,
  secondary,
  replacement,
}: QuoteFooterProps) {
  const t = useTranslations('Quotes.builder');
  if (replacement) {
    return <div className="border-t pt-3">{replacement}</div>;
  }
  const hasDiscount = discountTotal !== '0.00' && discountTotal !== '0';
  return (
    <div className="flex items-end justify-between gap-3 border-t pt-3">
      <div aria-live="polite" className="min-w-0">
        <p className="text-muted-foreground text-xs">{t('total')}</p>
        <p className="text-xl font-semibold tabular-nums">
          {money(total, currency)}
        </p>
        {!compact && (
          <div className="text-muted-foreground mt-0.5 space-y-0.5 text-xs tabular-nums">
            <p>
              {t('subtotal')}: {money(subtotal, currency)}
            </p>
            {hasDiscount && (
              <p>
                {t('discountRow')}: −{money(discountTotal, currency)}
              </p>
            )}
            {tax && (
              <p>
                {t('taxIncluded', { label: tax.label, rate: tax.rate })}:{' '}
                {money(tax.amount, currency)}
              </p>
            )}
          </div>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={busy || saveDisabled}
          onClick={onSaveDraft}
          aria-label={iconSave ? t('saveDraft') : undefined}
          title={iconSave ? t('saveDraft') : undefined}
          className="pointer-coarse:min-h-11"
        >
          {busy && !primary ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <Save className="size-4" aria-hidden />
          )}
          {!iconSave && t('saveDraft')}
        </Button>
        {secondary && (
          <Button
            type="button"
            variant="outline"
            disabled={busy || secondary.disabled}
            onClick={secondary.onClick}
            className="pointer-coarse:min-h-11"
          >
            {secondary.label}
          </Button>
        )}
        {primary && (
          <Button
            type="button"
            disabled={busy || primary.disabled}
            onClick={primary.onClick}
            className="pointer-coarse:min-h-11"
          >
            {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {primary.label}
          </Button>
        )}
      </div>
    </div>
  );
}
