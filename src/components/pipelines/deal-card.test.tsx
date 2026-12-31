import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import es from '../../../messages/es.json';
import type { Deal } from '@/types';
import { DealCard } from './deal-card';

// 02:00 del 11 en UTC: en Lima todavía es el día 10.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-11T02:00:00Z'));
});
afterEach(() => vi.useRealTimers());

function show(deal: Partial<Deal>) {
  render(
    <NextIntlClientProvider locale="es" messages={es} timeZone="America/Lima">
      <DealCard
        deal={
          {
            id: 'd1',
            title: 'Pedido',
            value: 10,
            currency: 'PEN',
            ...deal,
          } as Deal
        }
        stage={null}
        onEdit={() => {}}
      />
    </NextIntlClientProvider>
  );
}

it('un negocio abierto con la fecha pasada dice que venció', () => {
  show({ status: 'open', expected_close_date: '2026-12-09' });
  expect(screen.getByText(/^Venció el 9 dic/)).toBeInTheDocument();
});

it('el día del cierre, según la empresa, aún no ha vencido', () => {
  show({ status: 'open', expected_close_date: '2026-12-10' });
  expect(screen.queryByText(/Venció/)).toBeNull();
});

it('uno ya cerrado no avisa', () => {
  show({ status: 'won', expected_close_date: '2026-12-01' });
  expect(screen.queryByText(/Venció/)).toBeNull();
});
