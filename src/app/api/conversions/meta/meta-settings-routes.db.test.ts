// Ajustes de Meta del propietario sobre la base real, con Meta simulada.
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { __resetRateLimitForTests } from '@/lib/rate-limit';
import { decrypt, encrypt } from '@/lib/whatsapp/encryption';
import {
  admin,
  createCompany,
  dropCompany,
  must,
  provider,
  type Company,
} from '@/test/db/harness';

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => session.client,
}));
const settings = await import('./settings/route');
const dataset = await import('./dataset/route');
const check = await import('./check/route');

const WABA = '100000000000001';
const TOKEN = 'token-sintetico-valido-0001';
const DATASET = '900000000000001';
let a: Company;
let b: Company;

const call = (method: string, path: string, body?: unknown) =>
  new Request(`http://localhost/api/conversions/meta/${path}`, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const asOwner = (company = a) => {
  session.client = company.members.owner.client;
};
const put = (body: unknown) => {
  asOwner();
  return settings.PUT(call('PUT', 'settings', body));
};
const get = () => {
  asOwner();
  return settings.GET(call('GET', 'settings'));
};
const find = (body: unknown = {}) => {
  asOwner();
  return dataset.POST(call('POST', 'dataset', body));
};
const verify = () => {
  asOwner();
  return check.POST(call('POST', 'check'));
};
const row = async (company = a) =>
  (
    await admin
      .from('meta_conversion_settings')
      .select('*')
      .eq('account_id', company.accountId)
      .maybeSingle()
  ).data;

const metaDataset = (id: string) => () => Response.json({ id });
const metaError = (status: number, code: number) => () =>
  Response.json(
    { error: { type: 'OAuthException', code, fbtrace_id: 'F1' } },
    { status }
  );
const datasetCalls = () =>
  provider.calls.filter((c) => c.url.includes('/dataset'));

beforeAll(async () => {
  a = await createCompany('mset-a');
  b = await createCompany('mset-b');
});
afterAll(async () => {
  await dropCompany(a);
  await dropCompany(b);
});
beforeEach(async () => {
  provider.reset();
  __resetRateLimitForTests();
  for (const company of [a, b]) {
    await admin
      .from('meta_conversion_settings')
      .delete()
      .eq('account_id', company.accountId);
    await must(
      admin
        .from('whatsapp_config')
        .update({ waba_id: WABA, access_token: encrypt('synthetic') })
        .eq('account_id', company.accountId)
        .select('id')
    );
  }
});

describe('lectura', () => {
  it('sin nada guardado, todo está apagado', async () => {
    const { settings: view } = await (await get()).json();
    expect(view).toMatchObject({
      enabled: false,
      dataset_id: null,
      attribution_window_days: 7,
      token_source: 'whatsapp',
      recent: { failed: 0, unknown: 0 },
    });
  });

  it('la respuesta nunca trae el token', async () => {
    provider.meta = metaDataset(DATASET);
    const saved = await (await put({ access_token: TOKEN })).text();
    const read = await (await get()).text();
    for (const text of [saved, read]) {
      expect(text).not.toContain(TOKEN);
      expect(text).not.toContain('access_token_encrypted');
    }
  });
});

describe('token', () => {
  it('un token que Meta acepta se guarda cifrado', async () => {
    provider.meta = metaDataset(DATASET);
    const response = await put({ access_token: TOKEN });
    expect(response.status).toBe(200);
    const stored = await row();
    expect(stored?.access_token_encrypted).not.toBe(TOKEN);
    expect(decrypt(stored?.access_token_encrypted ?? '')).toBe(TOKEN);
    expect((await response.json()).settings.token_source).toBe('own');
  });

  it('un token que Meta rechaza no se guarda', async () => {
    provider.meta = metaError(400, 190);
    const response = await put({ access_token: TOKEN });
    expect(response.status).toBe(422);
    expect((await response.json()).code).toBe('token_invalid');
    expect(await row()).toBeNull();
    provider.meta = metaError(400, 200);
    const denied = await put({ access_token: TOKEN });
    expect(denied.status).toBe(422);
    expect((await denied.json()).code).toBe('permission_denied');
  });

  it('quitar el token vuelve al de WhatsApp', async () => {
    provider.meta = metaDataset(DATASET);
    await put({ access_token: TOKEN });
    const response = await put({ access_token: null });
    expect((await response.json()).settings.token_source).toBe('whatsapp');
    expect((await row())?.access_token_encrypted).toBeNull();
  });
});

describe('conjunto de datos', () => {
  it('buscarlo lo guarda', async () => {
    provider.meta = metaDataset(DATASET);
    const response = await find();
    expect(response.status).toBe(200);
    expect((await response.json()).dataset_id).toBe(DATASET);
    expect((await row())?.dataset_source).toBe('api');
    provider.meta = () => Response.json({ data: [{ id: '900000000000005' }] });
    expect((await (await find()).json()).dataset_id).toBe('900000000000005');
  });

  it('si Meta no devuelve ninguno, ofrece crearlo', async () => {
    provider.meta = metaError(400, 100);
    const response = await find();
    expect(await response.json()).toEqual({
      dataset_id: null,
      can_create: true,
    });
    expect(await row()).toBeNull();
    provider.meta = metaDataset(DATASET);
    const created = await find({ create: true });
    expect((await created.json()).dataset_id).toBe(DATASET);
    expect(datasetCalls().at(-1)?.method).toBe('POST');
  });

  it('sin cuenta de WhatsApp Business no se puede', async () => {
    await admin
      .from('whatsapp_config')
      .update({ waba_id: null })
      .eq('account_id', a.accountId);
    const response = await find();
    expect(response.status).toBe(422);
    expect((await response.json()).code).toBe('waba_missing');
  });

  it('un cuerpo que no vale no llama a Meta', async () => {
    expect((await find({ create: 'si' })).status).toBe(400);
    expect(datasetCalls()).toHaveLength(0);
  });

  it('escribirlo a mano', async () => {
    const response = await put({ dataset_id: '900000000000009' });
    expect(response.status).toBe(200);
    expect((await row())?.dataset_source).toBe('manual');
  });
});

describe('encender y apagar', () => {
  const ready = async () => {
    provider.meta = metaDataset(DATASET);
    await find();
  };

  it('no se enciende sin conjunto de datos', async () => {
    const response = await put({ enabled: true });
    expect(response.status).toBe(422);
    expect((await response.json()).code).toBe('dataset_missing');
    expect((await row())?.enabled ?? false).toBe(false);
  });

  it('no se enciende si Meta nombra otro conjunto de datos', async () => {
    await ready();
    provider.meta = metaDataset('900000000000002');
    const response = await put({ enabled: true });
    expect(response.status).toBe(422);
    expect((await response.json()).code).toBe('dataset_mismatch');
    await put({ dataset_id: DATASET.replace(/1$/, '3') });
    const manual = await put({ enabled: true });
    expect(manual.status).toBe(200);
    const body = await manual.json();
    expect(body.check).toBe('ok_manual_dataset');
    expect(body.meta_dataset_id).toBe('900000000000002');
  });

  it('no se enciende con un token sin permiso', async () => {
    await ready();
    provider.meta = metaError(403, 200);
    const response = await put({ enabled: true });
    expect(response.status).toBe(422);
    expect((await response.json()).code).toBe('permission_denied');
  });

  it('encender deja la hora desde la que cuenta', async () => {
    await ready();
    const response = await put({ enabled: true });
    expect(response.status).toBe(200);
    const stored = await row();
    expect(stored?.enabled).toBe(true);
    expect(Date.now() - Date.parse(stored?.enabled_at ?? '')).toBeLessThan(
      5000
    );
    expect(stored?.last_check_code).toBe('ok');
  });

  it('apagar no llama a Meta', async () => {
    await ready();
    await put({ enabled: true });
    provider.reset();
    const response = await put({ enabled: false });
    expect((await response.json()).settings.enabled).toBe(false);
    expect((await row())?.enabled_at).toBeNull();
    expect(provider.calls).toHaveLength(0);
  });

  it('activar el cliente potencial fija su hora', async () => {
    await put({ qualified_lead_enabled: true });
    expect((await row())?.qualified_lead_enabled_at).not.toBeNull();
    await put({ qualified_lead_enabled: false });
    expect((await row())?.qualified_lead_enabled_at).toBeNull();
  });

  it('un cuerpo que no vale no cambia nada', async () => {
    const response = await put({ attribution_window_days: 99 });
    expect(response.status).toBe(400);
    expect((await response.json()).field).toBe('attribution_window_days');
    expect(await row()).toBeNull();
  });
});

describe('comprobar', () => {
  it('sin conjunto de datos', async () => {
    const response = await verify();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      ok: false,
      code: 'dataset_missing',
    });
  });

  it('con todo bien lo anota', async () => {
    provider.meta = metaDataset(DATASET);
    await find();
    const body = await (await verify()).json();
    expect(body).toMatchObject({ ok: true, code: 'ok' });
    const stored = await row();
    expect(Date.now() - Date.parse(stored?.last_check_at ?? '')).toBeLessThan(
      5000
    );
    expect(stored?.enabled).toBe(false);
  });

  it('con Meta caída', async () => {
    provider.meta = metaDataset(DATASET);
    await find();
    provider.meta = () => Promise.reject(new Error('caída'));
    expect(await (await verify()).json()).toMatchObject({
      ok: false,
      code: 'unreachable',
    });
  });
});

it('otra empresa no cambia', async () => {
  provider.meta = metaDataset(DATASET);
  await put({ access_token: TOKEN });
  await find();
  await put({ qualified_lead_enabled: true });
  await verify();
  expect(await row(b)).toBeNull();
});
