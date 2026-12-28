import { beforeEach, describe, expect, it, vi } from 'vitest';

import { mediaSpaceNotice } from './inbound-media-state';

const db = vi.hoisted(() => ({
  account: {} as Record<string, unknown>,
  full: [] as unknown[],
  bytes: 0,
  others: 0,
  filters: [] as unknown[][],
}));
vi.mock('./media-store', () => ({
  mediaLimitBytes: () => 1000,
  mediaStore: () => ({}),
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({}),
  supabaseAdminTyped: () => ({
    from: (table: string) => {
      const query: Record<string, unknown> = {
        single: async () => ({ data: db.account, error: null }),
        then: (resolve: (value: unknown) => unknown) =>
          resolve({ data: db.full, error: null }),
      };
      for (const method of ['select', 'eq', 'gt', 'limit'])
        query[method] = (...args: unknown[]) => {
          db.filters.push([table, method, ...args]);
          return query;
        };
      return query;
    },
    rpc: () => ({
      single: async () => ({
        data: { bytes: db.bytes, others_bytes: db.others },
        error: null,
      }),
    }),
  }),
}));

beforeEach(() => {
  db.account = {
    save_inbound_media: true,
    media_limit_bytes: null,
    media_when_full: 'release_exported',
  };
  Object.assign(db, { full: [], bytes: 0, others: 0, filters: [] });
});

describe('aviso de espacio', () => {
  it('avisa si en 7 días algo no cupo, solo de la empresa', async () => {
    db.full = [{ message_id: 'm' }];
    expect(await mediaSpaceNotice('company')).toEqual({ code: 'media_full' });
    expect(db.filters).toEqual(
      expect.arrayContaining([
        ['inbound_media', 'eq', 'account_id', 'company'],
        ['inbound_media', 'eq', 'status', 'full'],
      ])
    );
    const [, , , since] = db.filters.find(([, method]) => method === 'gt')!;
    const days = (Date.now() - Date.parse(since as string)) / 86_400_000;
    expect(days).toBeCloseTo(7, 2);
  });

  it.each([
    [799, 0, null],
    [800, 0, '80'],
    // Lo que ocupan las demás reduce el hueco.
    [400, 500, '80'],
    [1200, 0, '100'],
    [0, 1000, null],
  ])('con %i propios y %i ajenos', async (bytes, others, detail) => {
    db.bytes = bytes;
    db.others = others;
    expect(await mediaSpaceNotice('company')).toEqual(
      detail ? { code: 'media_space_low', detail } : null
    );
  });

  it('borrando siempre lo más antiguo no avisa del porcentaje', async () => {
    db.account.media_when_full = 'release_oldest';
    db.bytes = 1000;
    expect(await mediaSpaceNotice('company')).toBeNull();
  });

  it('apagado no avisa de nada', async () => {
    db.account.save_inbound_media = false;
    db.full = [{ message_id: 'm' }];
    expect(await mediaSpaceNotice('company')).toBeNull();
  });
});
