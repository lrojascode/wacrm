// El negocio del contacto tal como lo ve el chat.
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { fakeDb } from '@/components/contacts/testing';
import { announceDealChange } from '@/lib/deals/events';

const mocks = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => mocks.client }));
const { useContactDeal } = await import('./use-contact-deal');

const stages = [
  { id: 'nuevo', pipeline_id: 'p', name: 'Nuevo', position: 0, role: null },
  {
    id: 'cotizando',
    pipeline_id: 'p',
    name: 'Cotizando',
    position: 1,
    role: 'quoting',
  },
  {
    id: 'ganados',
    pipeline_id: 'p',
    name: 'Ganados',
    position: 2,
    role: 'won',
  },
  {
    id: 'perdidos',
    pipeline_id: 'p',
    name: 'Perdidos',
    position: 3,
    role: 'lost',
  },
];
type Row = {
  id: string;
  pipeline_id: string;
  stage_id: string;
  status: string;
  updated_at: string;
  closed_at?: string;
};
let rows: Row[];
let db: ReturnType<typeof fakeDb>;
const row = (
  id: string,
  stage_id: string,
  status: string,
  at: string
): Row => ({
  id,
  pipeline_id: 'p',
  stage_id,
  status,
  updated_at: at,
  ...(status !== 'open' && { closed_at: at }),
});
beforeEach(() => {
  rows = [];
  db = fakeDb((call) => {
    if (call.table === 'pipeline_stages') return { data: stages };
    if (call.op === 'update') return { data: { id: 'x' } };
    return {
      data: rows.map((deal) => ({
        ...deal,
        stage: stages.find(({ id }) => id === deal.stage_id),
      })),
    };
  });
  mocks.client = db.client;
});
const load = async (contactId = 'ana') => {
  const hook = renderHook(({ id }) => useContactDeal(id, true), {
    initialProps: { id: contactId },
  });
  await waitFor(() => expect(hook.result.current.loaded).toBe(true));
  return hook;
};
const reads = () =>
  db.calls.filter((call) => call.table === 'deals' && call.op === 'select')
    .length;

it('con un negocio abierto en Cotizando el estado es quoting', async () => {
  rows = [row('a', 'cotizando', 'open', '2026-12-01T10:00:00Z')];
  expect((await load()).result.current.state).toBe('quoting');
});

it('con un negocio abierto en otra etapa el estado es open', async () => {
  rows = [row('a', 'nuevo', 'open', '2026-12-01T10:00:00Z')];
  expect((await load()).result.current.state).toBe('open');
});

it('sin abiertos, el último cerrado da won o lost', async () => {
  rows = [
    row('a', 'ganados', 'won', '2026-12-01T10:00:00Z'),
    row('b', 'perdidos', 'lost', '2026-12-02T10:00:00Z'),
  ];
  expect((await load()).result.current.state).toBe('lost');
  rows = [
    row('a', 'ganados', 'won', '2026-12-03T10:00:00Z'),
    row('b', 'perdidos', 'lost', '2026-12-02T10:00:00Z'),
  ];
  expect((await load('otro')).result.current.state).toBe('won');
});

it('sin negocios, none', async () => {
  const { result } = await load();
  expect(result.current).toMatchObject({
    state: 'none',
    deal: null,
    current: null,
    stages: [],
  });
});

it('deal es solo el abierto', async () => {
  rows = [row('a', 'ganados', 'won', '2026-12-01T10:00:00Z')];
  const { result } = await load();
  expect(result.current.deal).toBeNull();
  expect(result.current.current?.id).toBe('a');
});

it('no mueve a una etapa de cierre', async () => {
  rows = [row('a', 'nuevo', 'open', '2026-12-01T10:00:00Z')];
  const { result } = await load();
  let moved = true;
  await act(async () => {
    moved = await result.current.moveTo('ganados');
  });
  expect(moved).toBe(false);
  await act(async () => {
    moved = await result.current.moveTo('perdidos');
  });
  expect(moved).toBe(false);
  expect(db.calls.some((call) => call.op === 'update')).toBe(false);
  await act(async () => {
    moved = await result.current.moveTo('cotizando');
  });
  expect(moved).toBe(true);
  expect(result.current.state).toBe('quoting');
});

it('se recarga cuando se anuncia un cambio de su contacto y no con el de otro', async () => {
  await load();
  const before = reads();
  act(() => announceDealChange('otro'));
  await act(async () => {});
  expect(reads()).toBe(before);
  act(() => announceDealChange('ana'));
  await waitFor(() => expect(reads()).toBe(before + 1));
  act(() => announceDealChange(null));
  await waitFor(() => expect(reads()).toBe(before + 2));
});
