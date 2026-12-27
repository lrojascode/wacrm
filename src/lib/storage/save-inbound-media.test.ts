import { beforeEach, describe, expect, it, vi } from 'vitest';

import { PermanentJobError } from '@/lib/jobs';
import { registeredHandlers } from '@/lib/jobs/registry';
import type { JobContext } from '@/lib/jobs/types';

import { DELETE_INBOUND_MEDIA_JOB, SAVE_MEDIA_JOB } from './save-inbound-media';

const remove = vi.hoisted(() => vi.fn());
vi.mock('./media-store', () => ({
  mediaStore: () => ({ delete: remove }),
  mediaLimitBytes: () => 1,
}));
/** Each query takes the next answer; what it was asked is written down. */
const db = vi.hoisted(() => ({
  answers: [] as unknown[],
  calls: [] as unknown[][],
  rpc: vi.fn(),
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    rpc: db.rpc,
    from: (table: string) => {
      const query: Record<string, unknown> = {
        then: (resolve: (value: unknown) => unknown) =>
          resolve(db.answers.shift()),
      };
      for (const method of ['select', 'update', 'eq', 'maybeSingle'])
        query[method] = (...args: unknown[]) => {
          db.calls.push([table, method, ...args]);
          return query;
        };
      return query;
    },
  }),
}));
vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: () => 'token' }));
vi.mock('@/lib/whatsapp/meta-api', () => ({
  getMediaUrl: async () => ({ size: 10, url: 'u', mimeType: 'image/jpeg' }),
  downloadMedia: vi.fn(),
}));

const job = {
  accountId: '11111111-1111-4111-8111-111111111111',
  signal: new AbortController().signal,
} as JobContext;
const run = (payload: unknown) =>
  registeredHandlers().get(DELETE_INBOUND_MEDIA_JOB)!.run(payload, job);

beforeEach(() => {
  remove.mockReset();
  db.rpc.mockReset();
  db.answers = [];
  db.calls = [];
});

describe('trabajos de los archivos recibidos', () => {
  it('registra los dos tipos con sus límites', () => {
    expect([SAVE_MEDIA_JOB, DELETE_INBOUND_MEDIA_JOB]).toEqual([
      'media.save',
      'media.delete',
    ]);
    expect(registeredHandlers().get(SAVE_MEDIA_JOB)).toMatchObject({
      concurrency: 2,
      perAccount: 1,
      timeoutMs: 180_000,
      maxAttempts: 40,
      backoffMs: [60_000, 300_000, 1_800_000, 7_200_000, 21_600_000],
    });
    expect(registeredHandlers().get(DELETE_INBOUND_MEDIA_JOB)).toMatchObject({
      concurrency: 4,
      perAccount: 2,
      maxAttempts: 12,
      backoffMs: [60_000, 300_000, 1_800_000, 7_200_000, 21_600_000],
    });
  });

  it('borra el objeto de la carpeta de la empresa del trabajo', async () => {
    const message = '22222222-2222-4222-8222-222222222222';
    await run({ message });
    expect(remove).toHaveBeenCalledWith(
      `account-${job.accountId}/${message}`,
      job.signal
    );
  });

  it.each([{ message: '../otra' }, { message: 'x' }, {}, null])(
    'rechaza %j sin tocar el almacén',
    async (payload) => {
      await expect(run(payload)).rejects.toBeInstanceOf(PermanentJobError);
      expect(remove).not.toHaveBeenCalled();
    }
  );
});

describe('hacer sitio', () => {
  const message = '22222222-2222-4222-8222-222222222222';
  const free = (payload: unknown) =>
    registeredHandlers().get('media.free')!.run(payload, job);
  const updates = () => db.calls.filter(([, method]) => method === 'update');

  it('tiene los mismos límites que el borrado', () => {
    expect(registeredHandlers().get('media.free')).toMatchObject({
      concurrency: 4,
      perAccount: 2,
      maxAttempts: 12,
      backoffMs: [60_000, 300_000, 1_800_000, 7_200_000, 21_600_000],
    });
  });

  it('borra el objeto y después lo anota, filtrando por empresa', async () => {
    db.answers = [{ data: { status: 'releasing' } }, { error: null }];
    remove.mockImplementation(async () => expect(updates()).toEqual([]));
    await free({ message });

    expect(remove).toHaveBeenCalledWith(
      `account-${job.accountId}/${message}`,
      job.signal
    );
    expect(updates()).toEqual([
      [
        'inbound_media',
        'update',
        { status: 'released', released_at: expect.any(String) },
      ],
    ]);
    const after = db.calls.slice(db.calls.indexOf(updates()[0]));
    expect(after).toEqual(
      expect.arrayContaining([
        ['inbound_media', 'eq', 'account_id', job.accountId],
        ['inbound_media', 'eq', 'message_id', message],
        ['inbound_media', 'eq', 'status', 'releasing'],
      ])
    );
  });

  it('si el almacén falla, no anota nada', async () => {
    db.answers = [{ data: { status: 'releasing' } }];
    remove.mockRejectedValue(new Error('store 500'));
    await expect(free({ message })).rejects.toThrow('store 500');
    expect(updates()).toEqual([]);
  });

  it.each([null, { status: 'stored' }, { status: 'released' }])(
    'con la fila %j termina sin tocar nada',
    async (data) => {
      db.answers = [{ data }];
      await free({ message });
      expect(remove).not.toHaveBeenCalled();
      expect(updates()).toEqual([]);
    }
  );

  it.each([{ message: 'x' }, null])('rechaza %j', async (payload) => {
    await expect(free(payload)).rejects.toBeInstanceOf(PermanentJobError);
    expect(remove).not.toHaveBeenCalled();
  });

  it('una copia espera y reintenta mientras se hace sitio', async () => {
    db.answers = [
      {
        data: {
          media_id: 'M1',
          status: 'pending',
          message: { created_at: new Date().toISOString() },
        },
      },
      { data: { access_token: 'x' } },
    ];
    db.rpc.mockResolvedValue({ data: 'wait', error: null });
    await expect(
      registeredHandlers().get(SAVE_MEDIA_JOB)!.run({ message }, job)
    ).rejects.toThrow('Media space is being freed');
  });
});
