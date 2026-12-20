// @vitest-environment jsdom
import { screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { fakeDb, renderEs } from './testing';

const mocks = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => mocks.client }));

const { AdOrigin } = await import('./ad-origin');

function show(answer: Parameters<typeof fakeDb>[0]) {
  const db = fakeDb(answer);
  mocks.client = db.client;
  const view = renderEs(<AdOrigin contactId="contact" />);
  return { db, view };
}

it('con titular dice el anuncio y la fecha', async () => {
  show(() => ({
    data: [
      {
        id: 'a',
        headline: 'Promo sintética',
        occurred_at: '2026-06-10T12:00:00Z',
      },
    ],
  }));
  const text = await screen.findByText(/Vino del anuncio: Promo sintética · /);
  expect(text.textContent).toMatch(/2026/);
});

it('sin titular dice solo que vino de un anuncio', async () => {
  show(() => ({
    data: [{ id: 'a', headline: null, occurred_at: '2026-06-10T12:00:00Z' }],
  }));
  expect(await screen.findByText(/Vino de un anuncio · /)).toBeTruthy();
});

it('sin anuncios no pinta nada', async () => {
  const { db, view } = show(() => ({ data: [] }));
  await waitFor(() => expect(db.calls).toHaveLength(1));
  expect(view.container.textContent).toBe('');
});

it('si la lectura falla no pinta nada', async () => {
  const { db, view } = show(() => ({ data: null, error: { message: 'down' } }));
  await waitFor(() => expect(db.calls).toHaveLength(1));
  expect(view.container.textContent).toBe('');
});

it('pide solo lo que enseña', async () => {
  const { db } = show(() => ({ data: [] }));
  await waitFor(() => expect(db.calls).toHaveLength(1));
  const call = db.calls[0];
  expect(call.table).toBe('attribution_events');
  expect(call.columns).toBe('id, headline, occurred_at');
  expect(call.filters).toContainEqual(['eq', 'source', 'meta_ads']);
  expect(call.filters).toContainEqual(['eq', 'contact_id', 'contact']);
});
