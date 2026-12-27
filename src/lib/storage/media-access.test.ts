import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const storage = vi.hoisted(() => ({
  signed: [] as Array<{ bucket: string; path: string; seconds: number }>,
  answer: null as null | (() => Promise<unknown>),
  /** `user_id/account_id` de las personas. */
  people: new Set<string>(),
  peopleError: null as null | { message: string },
}));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: () => {
      const filters: Record<string, string> = {};
      const query = {
        select: () => query,
        eq: (column: string, value: string) => {
          filters[column] = value;
          return query;
        },
        maybeSingle: async () => ({
          data: storage.people.has(`${filters.user_id}/${filters.account_id}`)
            ? { user_id: filters.user_id }
            : null,
          error: storage.peopleError,
        }),
      };
      return query;
    },
    storage: {
      from: (bucket: string) => ({
        createSignedUrl: async (path: string, seconds: number) => {
          storage.signed.push({ bucket, path, seconds });
          if (storage.answer) return storage.answer();
          return {
            data: { signedUrl: `https://signed/${storage.signed.length}` },
            error: null,
          };
        },
      }),
    },
  }),
}));

import {
  MediaUnavailableError,
  metaLink,
  ownsMedia,
  signMedia,
} from './media-access';

const BASE = 'http://127.0.0.1:54321';
const url = (path: string, bucket = 'chat-media') =>
  `${BASE}/storage/v1/object/public/${bucket}/${path}`;
const MEMBER = '11111111-1111-4111-8111-111111111111';
const OUTSIDER = '22222222-2222-4222-8222-222222222222';

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', BASE);
  storage.signed = [];
  storage.answer = null;
  storage.peopleError = null;
  storage.people = new Set([`${MEMBER}/a`]);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('ownsMedia', () => {
  const owns = (bucket: 'chat-media' | 'flow-media', path: string) =>
    ownsMedia({ bucket, path }, 'a');

  it('es suya la carpeta de la empresa y no la de otra', async () => {
    expect(await owns('chat-media', 'account-a/x')).toBe(true);
    expect(await owns('flow-media', 'account-a/x')).toBe(true);
    expect(await owns('chat-media', 'account-b/x')).toBe(false);
  });

  it('en flow-media es suya la carpeta personal de alguien de la empresa', async () => {
    expect(await owns('flow-media', `${MEMBER}/x`)).toBe(true);
    expect(await owns('flow-media', `${OUTSIDER}/x`)).toBe(false);
    expect(await owns('chat-media', `${MEMBER}/x`)).toBe(false);
    expect(
      await ownsMedia({ bucket: 'flow-media', path: `${MEMBER}/x` }, 'b')
    ).toBe(false);
  });

  it('si la base no contesta, no se da por ajeno', async () => {
    storage.peopleError = { message: 'down' };
    await expect(owns('flow-media', `${MEMBER}/x`)).rejects.toBeInstanceOf(
      MediaUnavailableError
    );
  });
});

describe('metaLink', () => {
  it('deja intacto un enlace externo', async () => {
    const external = 'https://example.com/a.png';
    expect(await metaLink(external, 'a')).toBe(external);
    expect(storage.signed).toEqual([]);
  });

  it('firma 24 h lo propio', async () => {
    expect(await metaLink(url('account-a/uno.png'), 'a')).toBe(
      'https://signed/1'
    );
    expect(storage.signed).toEqual([
      { bucket: 'chat-media', path: 'account-a/uno.png', seconds: 86_400 },
    ]);
  });

  it('no firma lo de otra empresa', async () => {
    await expect(metaLink(url('account-b/x.png'), 'a')).rejects.toThrow(
      'Media file not found'
    );
    expect(storage.signed).toEqual([]);
  });

  it('reutiliza el enlace mientras le quede más de la mitad de la vida', async () => {
    vi.useFakeTimers();
    const file = url('account-a/reuso.png');
    const first = await metaLink(file, 'a', 100);
    vi.advanceTimersByTime(49_000);
    expect(await metaLink(file, 'a', 100)).toBe(first);
    vi.advanceTimersByTime(2_000);
    expect(await metaLink(file, 'a', 100)).not.toBe(first);
    expect(storage.signed).toHaveLength(2);
  });

  it('no comparte enlaces entre empresas, buckets ni duraciones', async () => {
    const path = `${MEMBER}/compartido.png`;
    storage.people.add(`${MEMBER}/b`);
    await metaLink(url(path, 'flow-media'), 'a');
    await metaLink(url(path, 'flow-media'), 'b');
    await metaLink(url(path, 'flow-media'), 'a', 60);
    await metaLink(url('account-a/compartido.png'), 'a');
    await metaLink(url('account-a/compartido.png', 'flow-media'), 'a');
    expect(storage.signed).toHaveLength(5);
  });

  it('guarda como mucho 500 enlaces', async () => {
    const file = (n: number) => url(`account-a/lleno-${n}.png`);
    for (let n = 0; n <= 500; n++) await metaLink(file(n), 'a');
    storage.signed = [];
    await metaLink(file(500), 'a');
    expect(storage.signed).toHaveLength(0);
    await metaLink(file(0), 'a');
    expect(storage.signed).toHaveLength(1);
  });

  it('un archivo que no existe no se envía', async () => {
    storage.answer = async () => ({
      data: null,
      error: { status: 400, statusCode: '404', message: 'Object not found' },
    });
    await expect(metaLink(url('account-a/no-esta.png'), 'a')).rejects.toThrow(
      'Media file not found'
    );
  });

  it.each([
    [
      'contesta un error',
      async () => ({ data: null, error: { status: 503, statusCode: '503' } }),
    ],
    [
      'no contesta',
      async () => {
        throw new TypeError('fetch failed');
      },
    ],
  ])(
    'si Storage %s, el envío no ha salido y no se guarda',
    async (_n, fail) => {
      const file = url(`account-a/caido-${_n}.png`);
      storage.answer = fail;
      const error = await metaLink(file, 'a').catch((e: unknown) => e);
      expect(error).toBeInstanceOf(MediaUnavailableError);
      expect(error).toMatchObject({ notSent: true });
      storage.answer = null;
      expect(await metaLink(file, 'a')).toMatch(/^https:\/\/signed\//);
    }
  );
});

describe('signMedia', () => {
  it('pide a Storage exactamente el archivo que nombra la ruta', async () => {
    await signMedia(
      { bucket: 'chat-media', path: 'account-a/%2e%2e/año ¿1? #2.png' },
      60
    );
    expect(storage.signed[0].path).toBe(
      'account-a/%252e%252e/año%20¿1%3F%20%232.png'
    );
  });
});
