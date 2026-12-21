'use client';

import { Minus, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Input } from '@/components/ui/input';
import { formatDocMoney } from '@/lib/quotes/money';
import { MAX_NAME } from '@/lib/quotes/limits';
import { cn } from '@/lib/utils';
import {
  bumpQuantity,
  normalizedPrice,
  normalizedQuantity,
  effectivePrice,
  type BuilderLine,
} from './line-model';

interface QuoteLinesProps {
  lines: BuilderLine[];
  canEditPrices: boolean;
  currency: string;
  /** Importe de cada línea, salido de `computeTotals`, en el mismo orden. */
  lineTotals: string[];
  onChange: (key: string, patch: Partial<BuilderLine>) => void;
  onRemove: (key: string) => void;
}

const STEP_BUTTON =
  'border-border hover:bg-muted focus-visible:ring-ring flex size-8 shrink-0 items-center justify-center rounded-md border outline-none focus-visible:ring-2 disabled:opacity-50 pointer-coarse:size-11';

function money(value: string, currency: string): string {
  try {
    return formatDocMoney(value, currency);
  } catch {
    return value;
  }
}

export function QuoteLines({
  lines,
  canEditPrices,
  currency,
  lineTotals,
  onChange,
  onRemove,
}: QuoteLinesProps) {
  const t = useTranslations('Quotes.builder');
  return (
    <div role="group" aria-label={t('lines')} className="space-y-2">
      {lines.length === 0 && (
        <p className="text-muted-foreground rounded-lg border border-dashed p-4 text-center text-sm">
          {t('emptyLines')}
        </p>
      )}
      {lines.map((line, index) => {
        const quantityOk = normalizedQuantity(line) !== null;
        const priceOk = normalizedPrice(line) !== null;
        const editablePrice = canEditPrices || line.custom;
        return (
          <div
            key={line.key}
            className="border-border space-y-2 rounded-lg border p-3 text-sm"
          >
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                {line.custom ? (
                  <Input
                    type="text"
                    aria-label={t('customName')}
                    placeholder={t('customName')}
                    maxLength={MAX_NAME}
                    value={line.name}
                    aria-invalid={line.name.trim().length < 1}
                    onChange={(event) =>
                      onChange(line.key, { name: event.target.value })
                    }
                  />
                ) : (
                  <>
                    <p className="truncate font-medium">{line.name}</p>
                    {line.sku && (
                      <p className="text-muted-foreground truncate text-xs">
                        {line.sku}
                      </p>
                    )}
                  </>
                )}
                {line.archived && (
                  <p className="text-warning mt-1 text-xs">
                    {t('archivedLine')}
                  </p>
                )}
                {line.proposed && (
                  <span className="bg-primary/10 text-primary mt-1 inline-block rounded px-1.5 py-0.5 text-xs">
                    {t('proposedBadge')}
                  </span>
                )}
              </div>
              <button
                type="button"
                aria-label={t('remove', { name: line.name || t('customName') })}
                title={t('remove', { name: line.name || t('customName') })}
                onClick={() => onRemove(line.key)}
                className={cn(STEP_BUTTON, 'text-muted-foreground')}
              >
                <Trash2 className="size-4" aria-hidden />
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label={t('decrease', { name: line.name })}
                  onClick={() =>
                    onChange(line.key, {
                      quantity: bumpQuantity(line.quantity, -1),
                      proposed: false,
                    })
                  }
                  className={STEP_BUTTON}
                >
                  <Minus className="size-4" aria-hidden />
                </button>
                <Input
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  aria-label={`${t('quantity')} ${line.name}`.trim()}
                  aria-invalid={!quantityOk}
                  value={line.quantity}
                  onChange={(event) =>
                    onChange(line.key, {
                      quantity: event.target.value,
                      proposed: false,
                    })
                  }
                  className="w-16 text-center"
                />
                <button
                  type="button"
                  aria-label={t('increase', { name: line.name })}
                  onClick={() =>
                    onChange(line.key, {
                      quantity: bumpQuantity(line.quantity, 1),
                      proposed: false,
                    })
                  }
                  className={STEP_BUTTON}
                >
                  <Plus className="size-4" aria-hidden />
                </button>
              </div>
              {editablePrice ? (
                <Input
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  aria-label={
                    line.custom
                      ? `${t('customPrice')} ${index + 1}`
                      : `${t('unitPrice')} ${line.name}`
                  }
                  aria-invalid={!priceOk}
                  value={effectivePrice(line)}
                  onChange={(event) =>
                    onChange(line.key, {
                      unit_price: event.target.value,
                      proposed: false,
                    })
                  }
                  className="w-24 text-right"
                />
              ) : (
                <span className="text-muted-foreground tabular-nums">
                  {priceOk ? money(effectivePrice(line), currency) : '—'}
                </span>
              )}
              <span className="ml-auto font-medium tabular-nums">
                {money(lineTotals[index] ?? '0.00', currency)}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
