import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  rows: new Map<string, { phone_number_id: string; access_token: string }>(),
  filters: [] as [string, unknown][],
}));
const mocks = vi.hoisted(() => ({
  decrypt: vi.fn<(value: string) => string>(),
  fetchPhoneHealth: vi.fn(),
}));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: () => {
      let account = '';
      const query = {
        select: () => query,
        eq: (column: string, value: string) => {
          db.filters.push([column, value]);
          account = value;
          return query;
        },
        maybeSingle: async () => ({
          data: db.rows.get(account) ?? null,
          error: null,
        }),
      };
      return query;
    },
  }),
}));
vi.mock('./encryption', () => ({ decrypt: mocks.decrypt }));
vi.mock('./meta-api', () => ({ fetchPhoneHealth: mocks.fetchPhoneHealth }));

import { MetaApiError } from './meta-api-request';
import {
  __resetPhoneHealthForTests,
  getPhoneHealth,
} from './phone-health-server';

const MINUTE = 60_000;
const answer = {
  display_phone_number: '+1 555 0100',
  quality_rating: 'GREEN',
  status: 'CONNECTED',
  whatsapp_business_manager_messaging_limit: 'TIER_2K',
};
const later = (ms: number) => vi.advanceTimersByTime(ms);

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-01-01T00:00:00Z') });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  __resetPhoneHealthForTests();
  db.rows.clear();
  db.filters.length = 0;
  db.rows.set('acc-1', { phone_number_id: 'line-1', access_token: 'cifrado' });
  mocks.decrypt.mockReset().mockReturnValue('token-secreto');
  mocks.fetchPhoneHealth.mockReset().mockResolvedValue(answer);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('salud del número', () => {
  it('filtra por empresa y traduce la respuesta', async () => {
    await expect(getPhoneHealth('acc-1')).resolves.toEqual({
      state: 'ok',
      displayPhoneNumber: '+1 555 0100',
      quality: 'GREEN',
      limit: { kind: 'tier', perDay: 2000 },
      line: 'connected',
      checkedAt: '2026-01-01T00:00:00.000Z',
      stale: false,
    });
    expect(db.filters).toEqual([['account_id', 'acc-1']]);
    expect(mocks.fetchPhoneHealth).toHaveBeenCalledWith({
      phoneNumberId: 'line-1',
      accessToken: 'token-secreto',
    });
  });

  it('sin configuración no llama a Meta', async () => {
    await expect(getPhoneHealth('acc-2')).resolves.toEqual({
      state: 'not_connected',
    });
    expect(mocks.fetchPhoneHealth).not.toHaveBeenCalled();
  });

  it('una sola llamada a la vez y 5 minutos de caché', async () => {
    await Promise.all([getPhoneHealth('acc-1'), getPhoneHealth('acc-1')]);
    expect(mocks.fetchPhoneHealth).toHaveBeenCalledTimes(1);
    later(4 * MINUTE);
    await getPhoneHealth('acc-1');
    expect(mocks.fetchPhoneHealth).toHaveBeenCalledTimes(1);
    later(2 * MINUTE);
    await getPhoneHealth('acc-1');
    expect(mocks.fetchPhoneHealth).toHaveBeenCalledTimes(2);
  });

  it('un fallo se reintenta pasado 1 minuto', async () => {
    mocks.fetchPhoneHealth.mockRejectedValue(new Error('sin red'));
    const failed = { state: 'unavailable', reason: 'meta' };
    await expect(getPhoneHealth('acc-1')).resolves.toEqual(failed);
    later(30_000);
    await getPhoneHealth('acc-1');
    expect(mocks.fetchPhoneHealth).toHaveBeenCalledTimes(1);
    later(31_000);
    await getPhoneHealth('acc-1');
    expect(mocks.fetchPhoneHealth).toHaveBeenCalledTimes(2);
  });

  it('si falla, da el dato anterior hasta las 24 horas', async () => {
    await getPhoneHealth('acc-1');
    mocks.fetchPhoneHealth.mockRejectedValue(new Error('sin red'));
    later(6 * MINUTE);
    await expect(getPhoneHealth('acc-1')).resolves.toMatchObject({
      state: 'ok',
      stale: true,
      checkedAt: '2026-01-01T00:00:00.000Z',
    });
    later(24 * 60 * MINUTE);
    await expect(getPhoneHealth('acc-1')).resolves.toEqual({
      state: 'unavailable',
      reason: 'meta',
    });
  });

  it('un token sin acceso se dice aunque haya dato anterior', async () => {
    await getPhoneHealth('acc-1');
    mocks.fetchPhoneHealth.mockRejectedValue(
      new MetaApiError('Error validating access token', { code: 190 })
    );
    later(6 * MINUTE);
    await expect(getPhoneHealth('acc-1')).resolves.toEqual({
      state: 'unavailable',
      reason: 'access',
    });
  });

  it('un token que no se puede descifrar es falta de acceso', async () => {
    mocks.decrypt.mockImplementation(() => {
      throw new Error('clave distinta');
    });
    await expect(getPhoneHealth('acc-1')).resolves.toEqual({
      state: 'unavailable',
      reason: 'access',
    });
    expect(mocks.fetchPhoneHealth).not.toHaveBeenCalled();
  });

  it('otro número u otra empresa no reciben el dato guardado', async () => {
    await getPhoneHealth('acc-1');
    mocks.fetchPhoneHealth.mockRejectedValue(new Error('sin red'));

    db.rows.set('acc-2', { phone_number_id: 'line-1', access_token: 'otro' });
    await expect(getPhoneHealth('acc-2')).resolves.toMatchObject({
      state: 'unavailable',
    });
    db.rows.set('acc-1', { phone_number_id: 'line-9', access_token: 'otro' });
    await expect(getPhoneHealth('acc-1')).resolves.toMatchObject({
      state: 'unavailable',
    });
    expect(mocks.fetchPhoneHealth).toHaveBeenCalledTimes(3);
  });

  it('no devuelve el token ni el mensaje de Meta', async () => {
    const first = await getPhoneHealth('acc-1');
    mocks.fetchPhoneHealth.mockRejectedValue(
      new MetaApiError('mensaje interno de Meta', { code: 1 })
    );
    later(6 * MINUTE);
    const second = await getPhoneHealth('acc-1');
    const text = JSON.stringify([first, second]);
    expect(text).not.toMatch(/token-secreto|cifrado|line-1|mensaje interno/);
  });

  it('la caché no crece sin fin', async () => {
    for (let n = 0; n <= 500; n++) {
      db.rows.set(`many-${n}`, { phone_number_id: 'x', access_token: 'c' });
      await getPhoneHealth(`many-${n}`);
    }
    expect(mocks.fetchPhoneHealth).toHaveBeenCalledTimes(501);
    // La más antigua salió al llenarse; las demás siguen.
    await getPhoneHealth('many-500');
    expect(mocks.fetchPhoneHealth).toHaveBeenCalledTimes(501);
    await getPhoneHealth('many-0');
    expect(mocks.fetchPhoneHealth).toHaveBeenCalledTimes(502);
  });
});
