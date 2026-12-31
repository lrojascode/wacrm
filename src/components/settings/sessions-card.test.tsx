import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';

import messages from '../../../messages/es.json';
import { SessionsCard } from './sessions-card';

const { signOut } = vi.hoisted(() => ({
  signOut: vi.fn(async () => ({ error: null })),
}));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: { signOut } }),
}));

afterEach(() => vi.unstubAllGlobals());

it('cerrar sesión en todos los dispositivos sigue siendo global', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response())
  );
  // jsdom no navega.
  vi.stubGlobal('location', { ...window.location, href: '' });
  render(
    <NextIntlClientProvider locale="es" messages={messages}>
      <SessionsCard />
    </NextIntlClientProvider>
  );

  const t = messages.Settings.profile;
  fireEvent.click(screen.getByRole('button', { name: t.signOutAll }));
  fireEvent.click(
    await screen.findByRole('button', { name: t.signOutEverywhere })
  );

  await waitFor(() =>
    expect(signOut).toHaveBeenCalledWith({ scope: 'global' })
  );
});
