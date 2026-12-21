import {
  centsToString,
  currencyDecimals,
  roundTo,
  toCents,
  toMilli,
} from './money';
import type { DiscountType } from './types';

export interface TotalsInput {
  currency: string;
  lines: { quantity: string | number; unitPrice: string | number }[];
  discountType: DiscountType;
  /** Porcentaje (0–100, 2 decimales) o importe. */
  discountValue: string | number;
  taxMode: 'hidden' | 'included';
  /** Porcentaje, 2 decimales. */
  taxRate: string | number;
}

export interface Totals {
  lineTotals: string[];
  subtotal: string;
  discountTotal: string;
  total: string;
  taxAmount: string;
}

/** Un valor a medio escribir cuenta como cero: no se lanza mientras se teclea. */
function safe(fn: () => bigint): bigint {
  try {
    return fn();
  } catch (error) {
    if (error instanceof RangeError) return 0n;
    throw error;
  }
}

/** Imita `recalculate_quote` para pintar mientras se escribe. El servidor manda. */
export function computeTotals(input: TotalsInput): Totals {
  const d = currencyDecimals(input.currency);

  const lineCents = input.lines.map((line) =>
    safe(() =>
      roundTo(toMilli(line.quantity) * toCents(line.unitPrice), 1000n, d)
    )
  );
  const subtotal = lineCents.reduce((sum, cents) => sum + cents, 0n);

  let discount = 0n;
  if (input.discountType === 'percent') {
    discount = safe(() =>
      roundTo(subtotal * toCents(input.discountValue), 10000n, d)
    );
  } else if (input.discountType === 'amount') {
    const amount = safe(() => roundTo(toCents(input.discountValue), 1n, d));
    discount = amount < subtotal ? amount : subtotal;
  }

  const total = subtotal - discount;
  const tax =
    input.taxMode === 'included'
      ? safe(
          () =>
            total - roundTo(total * 10000n, 10000n + toCents(input.taxRate), d)
        )
      : 0n;

  return {
    lineTotals: lineCents.map(centsToString),
    subtotal: centsToString(subtotal),
    discountTotal: centsToString(discount),
    total: centsToString(total),
    taxAmount: centsToString(tax),
  };
}
