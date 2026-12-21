import { fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../messages/es.json';

const NOTE = '3f2a9c10-1b2c-4d3e-8f40-5a6b7c8d9e0f';
const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  rows: [] as unknown[],
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({ accountId: 'acc', user: { id: 'yo' } }),
}));
vi.mock('@/hooks/use-remembered-state', async () => {
  const { useState } = await import('react');
  return {
    useRememberedState: <T,>(_key: string, initial: T) => {
      const [value, setValue] = useState(initial);
      return [value, setValue, false] as const;
    },
  };
});
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => {
    const query = {
      select: () => query,
      eq: () => query,
      order: () => query,
      limit: async () => ({ data: mocks.rows, error: null }),
      // Al pulsar un aviso se marca como leído.
      update: () => query,
      is: async () => ({ data: null, error: null }),
    };
    const channel = { on: () => channel, subscribe: () => channel };
    return {
      from: () => query,
      channel: () => channel,
      removeChannel: () => {},
    };
  },
}));

const { default: NotificationsPage } = await import('./page');

const row = (overrides: Record<string, unknown> = {}) => ({
  id: 'x1',
  account_id: 'acc',
  user_id: 'yo',
  type: 'note_mention',
  conversation_id: 'conv-1',
  title: 'titulo',
  data: { actor_name: 'Ana', contact_name: 'Rosa', note_id: NOTE },
  created_at: new Date().toISOString(),
  ...overrides,
});
const view = () =>
  render(
    <NextIntlClientProvider locale="es" messages={messages} timeZone="UTC">
      <NotificationsPage />
    </NextIntlClientProvider>
  );

beforeEach(() => mocks.push.mockReset());

it('el aviso se redacta en el idioma de quien lee', async () => {
  mocks.rows = [row()];
  view();
  expect(await screen.findByText('Te mencionaron en una nota')).toBeVisible();
  expect(
    screen.getByText('Ana te mencionó en una nota sobre Rosa')
  ).toBeVisible();
});

it('sin datos, usa los genéricos', async () => {
  mocks.rows = [row({ data: {} })];
  view();
  expect(
    await screen.findByText('Alguien te mencionó en una nota sobre un contacto')
  ).toBeVisible();
});

it('al pulsarlo lleva a la nota', async () => {
  mocks.rows = [row()];
  view();
  fireEvent.click(await screen.findByText('Te mencionaron en una nota'));
  expect(mocks.push).toHaveBeenCalledWith(`/inbox/conv-1?note=${NOTE}`);
});

it('un aviso de otro tipo sigue yendo al chat', async () => {
  mocks.rows = [
    row({ type: 'conversation_assigned', data: {}, title: 'Chat asignado' }),
  ];
  view();
  fireEvent.click(await screen.findByText('Nueva conversación asignada'));
  expect(mocks.push).toHaveBeenCalledWith('/inbox/conv-1');
});
