import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MetaTimeoutError } from '@/lib/whatsapp/meta-api-request';
import { createDataset, findDataset, postMetaEvents } from './client';
import type { MetaEventsBody } from './payload';

const TOKEN = 'token-sintetico';
const body: MetaEventsBody = {
  data: [
    {
      event_name: 'Purchase',
      event_time: 1,
      event_id: 'e',
      action_source: 'business_messaging',
      messaging_channel: 'whatsapp',
      user_data: { whatsapp_business_account_id: '1', ctwa_clid: 'c' },
    },
  ],
};
const json = (status: number, payload: unknown) =>
  new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const lastCall = () => fetchMock.mock.calls[0] as [string, RequestInit];

describe('postMetaEvents', () => {
  it('envía un evento al conjunto de datos, con la versión fijada', async () => {
    fetchMock.mockResolvedValue(json(200, { events_received: 1 }));
    await postMetaEvents({
      datasetId: '900000000000001',
      accessToken: TOKEN,
      body,
    });
    const [url, init] = lastCall();
    expect(url).toBe('https://graph.facebook.com/v27.0/900000000000001/events');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
    });
    expect(init.body).toBe(JSON.stringify(body));
  });

  it('el token no viaja en la dirección ni en el cuerpo', async () => {
    fetchMock.mockResolvedValue(json(200, {}));
    await postMetaEvents({
      datasetId: '900000000000001',
      accessToken: TOKEN,
      body,
    });
    const [url, init] = lastCall();
    expect(url).not.toContain(TOKEN);
    expect(String(init.body)).not.toContain(TOKEN);
  });

  it('una respuesta se devuelve sin interpretar', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { events_received: 1 }));
    expect(
      await postMetaEvents({ datasetId: '1', accessToken: TOKEN, body })
    ).toEqual({
      kind: 'response',
      status: 200,
      body: { events_received: 1 },
    });
    fetchMock.mockResolvedValueOnce(
      new Response('error interno', { status: 500 })
    );
    expect(
      await postMetaEvents({ datasetId: '1', accessToken: TOKEN, body })
    ).toEqual({
      kind: 'response',
      status: 500,
      body: null,
    });
  });

  it('si no se pudo conectar, no salió nada', async () => {
    fetchMock.mockRejectedValue(
      Object.assign(new TypeError('fetch failed'), {
        cause: { code: 'ECONNREFUSED' },
      })
    );
    expect(
      await postMetaEvents({ datasetId: '1', accessToken: TOKEN, body })
    ).toEqual({
      kind: 'no_response',
      sent: 'no',
      cause: 'ECONNREFUSED',
    });
  });

  it('si se agota el tiempo, pudo salir', async () => {
    fetchMock.mockRejectedValue(new MetaTimeoutError('send', 15));
    expect(
      await postMetaEvents({ datasetId: '1', accessToken: TOKEN, body })
    ).toEqual({
      kind: 'no_response',
      sent: 'maybe',
      cause: 'timeout',
    });
  });

  it('una conexión cortada a medias pudo salir', async () => {
    fetchMock.mockRejectedValue(
      Object.assign(new TypeError('fetch failed'), {
        cause: { code: 'ECONNRESET' },
      })
    );
    expect(
      await postMetaEvents({ datasetId: '1', accessToken: TOKEN, body })
    ).toMatchObject({
      sent: 'maybe',
      cause: 'ECONNRESET',
    });
  });

  it('un rechazo sin código no filtra el mensaje', async () => {
    fetchMock.mockRejectedValue(
      new Error('https://graph.facebook.com/secreto')
    );
    const result = await postMetaEvents({
      datasetId: '1',
      accessToken: TOKEN,
      body,
    });
    expect(result).toEqual({
      kind: 'no_response',
      sent: 'maybe',
      cause: 'Error',
    });
  });
});

describe('findDataset', () => {
  const args = { wabaId: '100000000000001', accessToken: TOKEN };
  const err = (code: number) => json(400, { error: { code, message: 'x' } });

  it('lee con GET y el token en la cabecera', async () => {
    fetchMock.mockResolvedValue(json(200, { id: '900000000000001' }));
    await findDataset(args);
    const [url, init] = lastCall();
    expect(url).toBe(
      'https://graph.facebook.com/v27.0/100000000000001/dataset'
    );
    expect(init.method ?? 'GET').toBe('GET');
    expect(init.headers).toEqual({ Authorization: `Bearer ${TOKEN}` });
  });

  it.each([
    [
      'id texto',
      json(200, { id: '900000000000001' }),
      { ok: true, datasetId: '900000000000001' },
    ],
    [
      'id número',
      json(200, { id: 900000000000001 }),
      { ok: true, datasetId: '900000000000001' },
    ],
    [
      'lista',
      json(200, { data: [{ id: '900000000000001' }] }),
      { ok: true, datasetId: '900000000000001' },
    ],
    ['vacío', json(200, {}), { ok: false, code: 'not_found' }],
    ['lista vacía', json(200, { data: [] }), { ok: false, code: 'not_found' }],
    ['190', err(190), { ok: false, code: 'token_invalid', metaCode: 190 }],
    ['200', err(200), { ok: false, code: 'permission_denied' }],
    ['100', err(100), { ok: false, code: 'not_found' }],
    ['2', err(2), { ok: false, code: 'unreachable' }],
  ])('%s', async (_n, response, expected) => {
    fetchMock.mockResolvedValue(response);
    expect(await findDataset(args)).toMatchObject(expected);
  });

  it('un rechazo de red es unreachable', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    expect(await findDataset(args)).toMatchObject({
      ok: false,
      code: 'unreachable',
    });
  });

  it('un identificador raro no rompe la dirección', async () => {
    fetchMock.mockResolvedValue(json(200, {}));
    await findDataset({ ...args, wabaId: 'a/b?c' });
    expect(lastCall()[0]).toContain('a%2Fb%3Fc');
  });
});

describe('createDataset', () => {
  const args = { wabaId: '100000000000001', accessToken: TOKEN };

  it('crea con POST', async () => {
    fetchMock.mockResolvedValue(json(200, { id: '900000000000001' }));
    expect(await createDataset(args)).toEqual({
      ok: true,
      datasetId: '900000000000001',
    });
    expect(lastCall()[1].method).toBe('POST');
  });
  it('error 100 es rejected', async () => {
    fetchMock.mockResolvedValue(
      json(400, { error: { code: 100, message: 'x' } })
    );
    expect(await createDataset(args)).toMatchObject({
      ok: false,
      code: 'rejected',
    });
  });
  it('200 sin id es rejected', async () => {
    fetchMock.mockResolvedValue(json(200, {}));
    expect(await createDataset(args)).toMatchObject({
      ok: false,
      code: 'rejected',
    });
  });
});

describe('versión de la API', () => {
  it('está en un solo sitio', () => {
    const root = join(__dirname, '..');
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (full.endsWith('.ts') && !/\.(test|db\.test)\.ts$/.test(full))
          files.push(full);
      }
    };
    walk(root);
    const withVersion = files.filter((f) =>
      /\bv\d{2}\.\d\b/.test(readFileSync(f, 'utf8'))
    );
    expect(withVersion.map((f) => f.slice(root.length + 1))).toEqual([
      join('meta', 'client.ts'),
    ]);
  });
});
