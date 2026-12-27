import { beforeEach, describe, expect, it, vi } from 'vitest';

import { GET } from './route';

const state = vi.hoisted(() => ({
  store: true,
  notice: vi.fn(),
}));
vi.mock('@/lib/auth/guard', () => ({
  withRoute: (_access: unknown, run: (ctx: unknown) => unknown) => () =>
    run({
      accountId: 'company',
      supabase: {
        from: () => {
          const query = {
            select: () => query,
            eq: () => query,
            neq: async () => ({
              data: [{ last_synced_at: '2020-01-01T00:00:00Z' }],
              error: null,
            }),
          };
          return query;
        },
      },
    }),
}));
vi.mock('@/lib/observability/health', () => ({ getHealth: vi.fn() }));
vi.mock('@/lib/storage/media-store', () => ({
  mediaStore: () => (state.store ? {} : null),
}));
vi.mock('@/lib/storage/inbound-media-state', () => ({
  mediaSpaceNotice: state.notice,
}));

const notices = async () =>
  (await (await (GET as unknown as () => Promise<Response>)()).json()).notices;

beforeEach(() => {
  state.store = true;
  state.notice.mockReset().mockResolvedValue(null);
});

describe('avisos sobre el espacio de los archivos', () => {
  it('añade el que toque', async () => {
    state.notice.mockResolvedValue({ code: 'media_space_low', detail: '85' });
    expect(await notices()).toEqual([
      { code: 'ads_sync_stale' },
      { code: 'media_space_low', detail: '85' },
    ]);
    expect(state.notice).toHaveBeenCalledWith('company');
  });

  it('sin almacén no pregunta', async () => {
    state.store = false;
    expect(await notices()).toEqual([{ code: 'ads_sync_stale' }]);
    expect(state.notice).not.toHaveBeenCalled();
  });

  it('si la consulta falla, salen los demás', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    state.notice.mockRejectedValue(new Error('db'));
    expect(await notices()).toEqual([{ code: 'ads_sync_stale' }]);
  });
});
