import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { fakeDb, renderEs, type DbCall } from '@/components/contacts/testing';
import { QuoteReportCard } from './quote-report-card';

const db = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => (db.current as { client: unknown }).client,
}));

type Row = {
  user_id: string | null;
  currency: string;
  sent: number;
  sent_amount: number;
  accepted: number;
  accepted_amount: number;
};
const answer = { rows: [] as Row[], fail: false };

function setup() {
  db.current = fakeDb((call: DbCall) => {
    if (call.op === 'rpc') {
      return answer.fail
        ? { data: null, error: { message: 'boom' } }
        : { data: answer.rows };
    }
    if (call.table === 'profiles') {
      return {
        data: [
          { user_id: 'u1', full_name: 'Ana' },
          { user_id: 'u2', full_name: 'Beto' },
        ],
      };
    }
    return undefined;
  });
  return db.current as ReturnType<typeof fakeDb>;
}

const rpcCalls = () =>
  (db.current as ReturnType<typeof fakeDb>).calls.filter((c) => c.op === 'rpc');

beforeEach(() => {
  answer.rows = [];
  answer.fail = false;
  setup();
});

it('pinta una fila por vendedor y moneda con el porcentaje', async () => {
  answer.rows = [
    {
      user_id: 'u1',
      currency: 'PEN',
      sent: 4,
      sent_amount: 400,
      accepted: 1,
      accepted_amount: 100,
    },
    {
      user_id: 'u1',
      currency: 'USD',
      sent: 3,
      sent_amount: 90,
      accepted: 2,
      accepted_amount: 60,
    },
    {
      user_id: 'u2',
      currency: 'PEN',
      sent: 3,
      sent_amount: 300,
      accepted: 1,
      accepted_amount: 100,
    },
  ];
  renderEs(<QuoteReportCard />);
  await screen.findAllByText('Ana');
  expect(screen.getAllByText('Ana')).toHaveLength(2);
  expect(screen.getByText('Beto')).toBeTruthy();
  expect(screen.getByText('25%')).toBeTruthy();
  expect(screen.getByText('67%')).toBeTruthy();
  expect(screen.getByText('33%')).toBeTruthy();
});

it('sin enviadas el porcentaje es una raya', async () => {
  answer.rows = [
    {
      user_id: 'u1',
      currency: 'PEN',
      sent: 0,
      sent_amount: 0,
      accepted: 1,
      accepted_amount: 50,
    },
  ];
  renderEs(<QuoteReportCard />);
  await screen.findByText('Ana');
  expect(screen.getByText('—')).toBeTruthy();
});

it('cambiar el rango vuelve a pedir', async () => {
  answer.rows = [
    {
      user_id: 'u1',
      currency: 'PEN',
      sent: 1,
      sent_amount: 10,
      accepted: 0,
      accepted_amount: 0,
    },
  ];
  renderEs(<QuoteReportCard />);
  await screen.findByText('Ana');
  expect(rpcCalls()).toHaveLength(1);
  const first = rpcCalls()[0].payload as { p_from: string; p_to: string };
  const days = (a: string, b: string) =>
    (Date.parse(b) - Date.parse(a)) / 86_400_000;
  expect(days(first.p_from, first.p_to)).toBe(29);
  fireEvent.click(screen.getByRole('button', { name: 'Últimos 7 días' }));
  await waitFor(() => expect(rpcCalls()).toHaveLength(2));
  const second = rpcCalls()[1].payload as { p_from: string; p_to: string };
  expect(days(second.p_from, second.p_to)).toBe(6);
});

it('vacío y error', async () => {
  renderEs(<QuoteReportCard />);
  expect(
    await screen.findByText('No hay cotizaciones enviadas en este periodo.')
  ).toBeTruthy();
});

it('si falla, lo dice', async () => {
  answer.fail = true;
  renderEs(<QuoteReportCard />);
  expect(await screen.findByText('No se pudo cargar el informe.')).toBeTruthy();
});
