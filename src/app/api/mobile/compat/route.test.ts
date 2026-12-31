import { expect, it, vi } from 'vitest';

import { GET } from './route';

const { createClient } = vi.hoisted(() => ({ createClient: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createClient }));

it('dice la versión mínima de la app sin sesión, sin Supabase y sin guardarse', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);

  const response = GET();

  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toEqual({ min_version: '0.1.0' });
  expect(createClient).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});
