import { beforeEach, describe, expect, it, vi } from 'vitest';

const ACCOUNT = '11111111-1111-4111-8111-111111111111';
const MEMBER = '22222222-2222-4222-8222-222222222222';

const state = vi.hoisted(() => ({
  guard: null as null | (() => never),
  key: null as null | (() => never),
  objects: new Set<string>(),
  down: false,
  signed: [] as Array<{ bucket: string; path: string; seconds: number }>,
}));

vi.mock('@/lib/auth/account', async (original) => ({
  ...(await original<typeof import('@/lib/auth/account')>()),
  requireRole: async () => {
    state.guard?.();
    return { accountId: ACCOUNT, userId: MEMBER, role: 'viewer' };
  },
}));
vi.mock('@/lib/auth/api-context', async (original) => ({
  ...(await original<typeof import('@/lib/auth/api-context')>()),
  requireApiKey: async (_request: Request, scope: string) => {
    expect(scope).toBe('messages:read');
    state.key?.();
    return { accountId: ACCOUNT };
  },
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
          data:
            filters.user_id === MEMBER && filters.account_id === ACCOUNT
              ? { user_id: MEMBER }
              : null,
          error: null,
        }),
      };
      return query;
    },
    storage: {
      from: (bucket: string) => {
        const answer = (path: string, data: object) => {
          if (state.down)
            return { data: null, error: { status: 500, statusCode: '500' } };
          if (!state.objects.has(`${bucket}/${decodeURIComponent(path)}`))
            return { data: null, error: { status: 400, statusCode: '404' } };
          return { data, error: null };
        };
        return {
          createSignedUrl: async (path: string, seconds: number) => {
            state.signed.push({ bucket, path, seconds });
            return answer(path, {
              signedUrl: `https://store.test/${bucket}/${path}?token=t`,
            });
          },
          info: async (path: string) =>
            answer(path, { size: 12, contentType: 'application/pdf' }),
        };
      },
    },
  }),
}));

import { ForbiddenError, UnauthorizedError } from '@/lib/auth/account';
import { forbidden, unauthorized } from '@/lib/api/v1/respond';
import { GET as PUBLIC_GET } from '../../../v1/media/[bucket]/[...path]/route';
import { GET, HEAD } from './route';

const OWN = `chat-media/account-${ACCOUNT}/1-foto ñ.png`;
const encoded = (file: string) =>
  file.split('/').map(encodeURIComponent).join('/');
const ask = (
  handler: typeof GET,
  file: string,
  { prefix = '/api/media/', query = '', method = 'GET' } = {}
) =>
  handler(new Request(`https://app.test${prefix}${file}${query}`, { method }));
const snapshot = async (response: Response) => ({
  status: response.status,
  headers: Object.fromEntries(response.headers),
  body: await response.text(),
});

const ROUTES = [
  ['session', GET, '/api/media/'],
  ['public', PUBLIC_GET as typeof GET, '/api/v1/media/'],
] as const;

beforeEach(() => {
  state.guard = null;
  state.key = null;
  state.down = false;
  state.signed = [];
  state.objects = new Set([
    OWN,
    `flow-media/${MEMBER}/old.pdf`,
    'chat-media/account-other/1-foto.png',
  ]);
});

describe.each(ROUTES)('the %s media route', (_name, handler, prefix) => {
  it('redirects an own file to a link of 15 minutes', async () => {
    const response = await ask(handler, encoded(OWN), { prefix });
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toContain('https://store.test/');
    expect(response.headers.get('cache-control')).toBe('private, max-age=300');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(state.signed).toEqual([
      expect.objectContaining({ bucket: 'chat-media', seconds: 900 }),
    ]);
  });

  it('asks for a download when the address does', async () => {
    const response = await ask(handler, encoded(OWN), {
      prefix,
      query: `?download=${encodeURIComponent('cotización 1.pdf')}`,
    });
    const target = new URL(response.headers.get('location')!);
    expect(target.searchParams.get('download')).toBe('cotización 1.pdf');
    expect(target.searchParams.get('token')).toBe('t');
  });

  it("serves a file in a person's old folder", async () => {
    const response = await ask(handler, `flow-media/${MEMBER}/old.pdf`, {
      prefix,
    });
    expect(response.status).toBe(302);
  });

  it('answers the same 404 for anything that is not an own file', async () => {
    const answers = await Promise.all(
      [
        'chat-media/account-other/1-foto.png',
        `chat-media/account-${ACCOUNT}/missing.png`,
        `avatars/account-${ACCOUNT}/1-foto.png`,
        `chat-media/account-${ACCOUNT}`,
        `chat-media/account-${ACCOUNT}/a%2Fb`,
        `chat-media/account-${ACCOUNT}/%E0%A4%A`,
        `chat-media/account-${ACCOUNT}/%252e%252e`,
      ].map(async (file) => snapshot(await ask(handler, file, { prefix })))
    );
    expect(answers[0].status).toBe(404);
    expect(answers[0].headers['cache-control']).toBe('private, no-store');
    for (const answer of answers) expect(answer).toEqual(answers[0]);
  });

  it('answers 503, not cached, when Storage is down', async () => {
    state.down = true;
    const response = await ask(handler, encoded(OWN), { prefix });
    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });
});

describe('who may call', () => {
  it('needs a session', async () => {
    state.guard = () => {
      throw new UnauthorizedError();
    };
    const response = await ask(GET, encoded(OWN));
    expect(response.status).toBe(401);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });

  it('needs a member', async () => {
    state.guard = () => {
      throw new ForbiddenError();
    };
    expect((await ask(GET, encoded(OWN))).status).toBe(403);
  });

  it.each([
    [401, unauthorized()],
    [403, forbidden('missing scope')],
  ])(
    'answers %s in the public API shape, not cached',
    async (status, error) => {
      state.key = () => {
        throw error;
      };
      const response = await ask(PUBLIC_GET as typeof GET, encoded(OWN), {
        prefix: '/api/v1/media/',
      });
      expect(response.status).toBe(status);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(await response.json()).toMatchObject({
        error: { code: error.code },
      });
    }
  );
});

describe('HEAD', () => {
  it('describes the file without redirecting', async () => {
    const response = await ask(HEAD, encoded(OWN), { method: 'HEAD' });
    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
    expect(response.headers.get('content-type')).toBe('application/pdf');
    expect(response.headers.get('content-length')).toBe('12');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(state.signed).toEqual([]);
  });

  it('is 404 for a file of another company and 503 when Storage is down', async () => {
    const other = 'chat-media/account-other/1-foto.png';
    expect((await ask(HEAD, other, { method: 'HEAD' })).status).toBe(404);
    state.down = true;
    const response = await ask(HEAD, encoded(OWN), { method: 'HEAD' });
    expect(response.status).toBe(503);
  });
});
