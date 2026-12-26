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

const job = {
  accountId: '11111111-1111-4111-8111-111111111111',
  signal: new AbortController().signal,
} as JobContext;
const run = (payload: unknown) =>
  registeredHandlers().get(DELETE_INBOUND_MEDIA_JOB)!.run(payload, job);

beforeEach(() => remove.mockReset());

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
