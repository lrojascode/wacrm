import { fireEvent, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { renderEs } from '@/components/contacts/testing';
import { formatCurrency, formatTotals } from '@/lib/currency';
import type { LossReport } from '@/lib/reports/loss-math';
import { LossKpis } from './loss-kpis';
import { makeReport } from './testing';

// Intl separa moneda e importe con un espacio duro; el buscador normaliza el texto de la página.
const plain = (text: string) => text.replace(/\s+/g, ' ');

const show = (report: LossReport, onOpenAll = vi.fn()) => {
  renderEs(<LossKpis report={report} currency="PEN" onOpenAll={onOpenAll} />);
  return onOpenAll;
};

it('las cinco cifras', () => {
  show(makeReport());
  expect(screen.getByRole('button', { name: '42' })).toBeTruthy();
  expect(screen.getByText('70 %')).toBeTruthy();
  expect(
    screen.getByText(
      plain(formatTotals([{ currency: 'PEN', value: 12500 }], 'PEN'))
    )
  ).toBeTruthy();
  expect(screen.getByText('2,1 días')).toBeTruthy();
  expect(screen.getByText('9')).toBeTruthy();
});

it('sin cerrados la tasa es n/d, no 0 %', () => {
  show(
    makeReport({
      current: {
        lost: 0,
        won: 0,
        without_reason: 0,
        timed: 0,
        avg_hours: null,
        median_hours: null,
      },
      previous: {
        lost: 0,
        won: 0,
        without_reason: 0,
        timed: 0,
        avg_hours: null,
        median_hours: null,
      },
    })
  );
  expect(screen.getAllByText('n/d').length).toBeGreaterThan(0);
  expect(screen.queryByText('0 %')).toBeNull();
});

it('el monto no suma monedas', () => {
  show(
    makeReport({
      lost_value: [
        { currency: 'PEN', value: 1200, deals: 3 },
        { currency: 'USD', value: 300, deals: 1 },
      ],
    })
  );
  expect(
    screen.getByText(
      plain(`${formatCurrency(1200, 'PEN')} · ${formatCurrency(300, 'USD')}`)
    )
  ).toBeTruthy();
});

it('la variación lleva signo', () => {
  show(makeReport());
  expect(screen.getByText('+20 %')).toBeTruthy();
});

it('el número de perdidos abre la lista completa', () => {
  const onOpenAll = show(makeReport());
  fireEvent.click(screen.getByRole('button', { name: '42' }));
  expect(onOpenAll).toHaveBeenCalledTimes(1);
});
