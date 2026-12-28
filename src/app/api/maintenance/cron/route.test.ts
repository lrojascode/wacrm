import { beforeEach, describe, expect, it, vi } from 'vitest';

import { GET } from './route';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/observability/cron', () => ({
  withCron: (_name: string, run: () => Promise<object>) => run,
}));
vi.mock('@/lib/observability/retention', () => ({
  purgeTechnicalRecords: async () => ({ processed: 0 }),
}));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ rpc }) }));
vi.mock('@/lib/storage/media-store', () => ({ mediaLimitBytes: () => 123 }));

const run = GET as unknown as () => Promise<Record<string, number>>;

beforeEach(() => {
  rpc.mockReset().mockResolvedValue({ data: 2, error: null });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('tarea diaria de los archivos recibidos', () => {
  it('apunta lo reciente y después reintenta con el tope', async () => {
    expect(await run()).toMatchObject({
      media_queued: 2,
      media_retried: 2,
      failed: 0,
    });
    expect(rpc.mock.calls).toEqual([
      ['queue_recent_inbound_media'],
      ['retry_inbound_media', { p_total: 123 }],
    ]);
  });

  it('un fallo del reintento cuenta y no corta lo demás', async () => {
    rpc.mockImplementation(async (name: string) =>
      name === 'retry_inbound_media'
        ? { data: null, error: new Error('db') }
        : { data: 1, error: null }
    );
    expect(await run()).toMatchObject({
      media_queued: 1,
      media_retried: 0,
      failed: 1,
    });
  });
});
