import { describe, expect, it } from 'vitest';
import { computeTotals, type TotalsInput } from './totals';

function base(over: Partial<TotalsInput> = {}): TotalsInput {
  return {
    currency: 'USD',
    lines: [],
    discountType: 'none',
    discountValue: '0',
    taxMode: 'hidden',
    taxRate: '0',
    ...over,
  };
}

describe('computeTotals', () => {
  it('multiplica cantidad por precio', () => {
    const t = computeTotals(
      base({ lines: [{ quantity: '2', unitPrice: '19.90' }] })
    );
    expect(t.lineTotals).toEqual(['39.80']);
    expect(t.subtotal).toBe('39.80');
    expect(t.total).toBe('39.80');
  });

  it('redondea la línea al céntimo', () => {
    const t = computeTotals(
      base({ lines: [{ quantity: '0.333', unitPrice: '9.99' }] })
    );
    expect(t.lineTotals).toEqual(['3.33']);
  });

  it('la mitad sube', () => {
    const t = computeTotals(
      base({ lines: [{ quantity: '0.5', unitPrice: '0.01' }] })
    );
    expect(t.lineTotals).toEqual(['0.01']);
  });

  it('un precio con tres decimales no es válido: la línea cuenta 0 y no lanza', () => {
    const t = computeTotals(
      base({
        lines: [
          { quantity: '3', unitPrice: '0.335' },
          { quantity: '1', unitPrice: '5.00' },
        ],
      })
    );
    expect(t.lineTotals).toEqual(['0.00', '5.00']);
    expect(t.subtotal).toBe('5.00');
  });

  it('descuento en porcentaje', () => {
    const t = computeTotals(
      base({
        lines: [{ quantity: '1', unitPrice: '100.00' }],
        discountType: 'percent',
        discountValue: '12.5',
      })
    );
    expect(t.discountTotal).toBe('12.50');
    expect(t.total).toBe('87.50');
  });

  it('el porcentaje también redondea con la mitad hacia arriba', () => {
    const t = computeTotals(
      base({
        lines: [{ quantity: '1', unitPrice: '0.05' }],
        discountType: 'percent',
        discountValue: '50',
      })
    );
    expect(t.discountTotal).toBe('0.03');
    expect(t.total).toBe('0.02');
  });

  it('un importe mayor que el subtotal se queda en el subtotal', () => {
    const t = computeTotals(
      base({
        lines: [{ quantity: '1', unitPrice: '100.00' }],
        discountType: 'amount',
        discountValue: '150',
      })
    );
    expect(t.discountTotal).toBe('100.00');
    expect(t.total).toBe('0.00');
  });

  it('moneda sin decimales: redondea a la unidad', () => {
    const a = computeTotals(
      base({
        currency: 'CLP',
        lines: [{ quantity: '3', unitPrice: '1990' }],
        discountType: 'percent',
        discountValue: '10',
      })
    );
    expect(a.lineTotals).toEqual(['5970.00']);
    expect(a.discountTotal).toBe('597.00');
    const b = computeTotals(
      base({
        currency: 'CLP',
        lines: [{ quantity: '1', unitPrice: '995' }],
        discountType: 'percent',
        discountValue: '50',
      })
    );
    expect(b.discountTotal).toBe('498.00');
    expect(b.total).toBe('497.00');
  });

  it('impuesto incluido: solo informativo', () => {
    const a = computeTotals(
      base({
        lines: [{ quantity: '1', unitPrice: '118.00' }],
        taxMode: 'included',
        taxRate: '18',
      })
    );
    expect(a.taxAmount).toBe('18.00');
    expect(a.total).toBe('118.00');
    const b = computeTotals(
      base({
        lines: [{ quantity: '1', unitPrice: '100.00' }],
        taxMode: 'included',
        taxRate: '18',
      })
    );
    expect(b.taxAmount).toBe('15.25');
  });

  it('con el impuesto oculto no hay importe de impuesto', () => {
    const t = computeTotals(
      base({ lines: [{ quantity: '1', unitPrice: '118.00' }], taxRate: '18' })
    );
    expect(t.taxAmount).toBe('0.00');
  });

  it('sin líneas todo es cero', () => {
    expect(computeTotals(base())).toEqual({
      lineTotals: [],
      subtotal: '0.00',
      discountTotal: '0.00',
      total: '0.00',
      taxAmount: '0.00',
    });
  });

  it('un campo a medio escribir cuenta como cero', () => {
    const t = computeTotals(
      base({ lines: [{ quantity: '', unitPrice: '1,' }] })
    );
    expect(t.lineTotals).toEqual(['0.00']);
  });
});
