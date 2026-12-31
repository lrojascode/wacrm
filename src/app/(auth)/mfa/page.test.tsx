import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { expect, it, vi } from 'vitest';

import messages from '../../../../messages/es.json';
import MfaPage from './page';

const { signOut, push } = vi.hoisted(() => ({
  signOut: vi.fn(async () => ({ error: null })),
  push: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    auth: {
      signOut,
      mfa: {
        listFactors: async () => ({
          data: { totp: [{ id: 'f1', status: 'verified' }] },
          error: null,
        }),
      },
    },
  }),
}));

it('cerrar sesión desde el segundo factor cierra solo la de este dispositivo', async () => {
  render(
    <NextIntlClientProvider locale="es" messages={messages}>
      <MfaPage />
    </NextIntlClientProvider>
  );

  fireEvent.click(
    await screen.findByRole('button', { name: messages.LoginPage.mfa.signOut })
  );

  await waitFor(() => expect(push).toHaveBeenCalledWith('/login'));
  expect(signOut).toHaveBeenCalledWith({ scope: 'local' });
});
