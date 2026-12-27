// Uso y ajuste de los archivos de clientes, sobre la base real.
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import {
  admin,
  createChat,
  createCompany,
  dropCompany,
  must,
  type Company,
  type Role,
} from '@/test/db/harness';

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => session.client,
}));
const store = vi.hoisted(() => ({
  configured: true,
  limit: 1_000_000_000_000,
}));
vi.mock('@/lib/storage/media-store', () => ({
  mediaLimitBytes: () => store.limit,
  mediaStore: () => (store.configured ? {} : null),
}));
const { GET, PUT } = await import('./route');

const DAY = 24 * 60 * 60_000;
let company: Company;
let other: Company;

beforeAll(async () => {
  company = await createCompany('espacio');
  other = await createCompany('espacio-otra');
});
afterAll(async () => {
  await dropCompany(company);
  await dropCompany(other);
});
beforeEach(async () => {
  Object.assign(store, { configured: true, limit: 1_000_000_000_000 });
  const ids = [company.accountId, other.accountId];
  await must(
    admin
      .from('inbound_media')
      .delete()
      .in('account_id', ids)
      .select('message_id')
  );
  await must(
    admin
      .from('accounts')
      .update({ save_inbound_media: true, media_limit_bytes: null })
      .in('id', ids)
      .select('id')
  );
});

const read = (role: Role = 'owner') => {
  session.client = company.members[role].client;
  return GET();
};
const save = (role: Role, body: unknown) => {
  session.client = company.members[role].client;
  return PUT(
    new Request('http://localhost/api/account/inbound-media', {
      method: 'PUT',
      body: JSON.stringify(body),
    })
  );
};
const enabled = async (of = company) =>
  (
    await must(
      admin
        .from('accounts')
        .select('save_inbound_media')
        .eq('id', of.accountId)
        .single()
    )
  ).save_inbound_media;

/** Un mensaje del cliente. Sin `mediaUrl` no se apunta ninguna copia. */
async function message(of: Company, mediaUrl?: string, ageDays = 0) {
  const { conversationId } = await createChat(of);
  const row = await must(
    admin
      .from('messages')
      .insert({
        conversation_id: conversationId,
        sender_type: 'customer',
        content_type: 'image',
        content_text: 'x',
        media_url: mediaUrl ?? null,
        created_at: new Date(Date.now() - ageDays * DAY).toISOString(),
      })
      .select('id')
      .single()
  );
  return row.id as string;
}

async function copy(of: Company, status: string, bytes: number | null) {
  await must(
    admin
      .from('inbound_media')
      .insert({
        message_id: await message(of),
        account_id: of.accountId,
        media_id: `M${crypto.randomUUID()}`,
        status,
        bytes,
        ...(status === 'stored' && {
          content_type: 'image/jpeg',
          stored_at: new Date().toISOString(),
        }),
      })
      .select('message_id')
  );
}

const copyOf = async (messageId: string) =>
  (
    await admin
      .from('inbound_media')
      .select('status')
      .eq('message_id', messageId)
      .maybeSingle()
  ).data;

it('cuenta solo lo propio', async () => {
  await copy(company, 'stored', 300);
  await copy(company, 'pending', 200);
  await copy(company, 'full', null);
  await copy(other, 'stored', 7_000);
  await copy(other, 'full', null);

  const response = await read();
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toMatchObject({
    configured: true,
    enabled: true,
    files: 1,
    bytes: 500,
    notSaved: 1,
  });
});

it('el límite resta lo de las demás empresas y nunca es negativo', async () => {
  await copy(other, 'stored', 7_000);
  const [usage] = await must(
    admin.rpc('inbound_media_usage', { p_account: company.accountId })
  );
  const others = Number(usage.others_bytes);

  store.limit = others + 1_000;
  expect((await (await read()).json()).limitBytes).toBe(1_000);

  // La parte propia manda si es menor que el hueco.
  await must(
    admin
      .from('accounts')
      .update({ media_limit_bytes: 400 })
      .eq('id', company.accountId)
      .select('id')
  );
  expect((await (await read()).json()).limitBytes).toBe(400);

  store.limit = others - 1;
  expect((await (await read()).json()).limitBytes).toBe(0);
});

it('sin almacén lo dice', async () => {
  store.configured = false;
  expect((await (await read()).json()).configured).toBe(false);
});

it.each(['admin', 'supervisor', 'agent', 'viewer'] as const)(
  '%s no puede ni ver ni cambiar',
  async (role) => {
    expect((await read(role)).status).toBe(403);
    expect((await save(role, { enabled: false })).status).toBe(403);
    expect(await enabled()).toBe(true);
  }
);

it.each([null, {}, { enabled: 'false' }, { enabled: 0 }, { enabled: null }])(
  'rechaza un valor que no es válido: %j',
  async (body) => {
    expect((await save('owner', body)).status).toBe(400);
    expect(await enabled()).toBe(true);
  }
);

it('apagar no borra, y encender apunta lo reciente de su empresa', async () => {
  await copy(company, 'stored', 300);
  const off = await save('owner', { enabled: false });
  expect(off.status).toBe(200);
  expect(await off.json()).toMatchObject({
    enabled: false,
    files: 1,
    bytes: 300,
  });
  expect(await enabled()).toBe(false);
  expect(await enabled(other)).toBe(true);

  await must(
    admin
      .from('accounts')
      .update({ save_inbound_media: false })
      .eq('id', other.accountId)
      .select('id')
  );
  const recent = await message(company, '/api/whatsapp/media/reciente', 6);
  const old = await message(company, '/api/whatsapp/media/antiguo', 8);
  const foreign = await message(other, '/api/whatsapp/media/ajeno', 1);
  await must(
    admin
      .from('accounts')
      .update({ save_inbound_media: true })
      .eq('id', other.accountId)
      .select('id')
  );
  expect(await copyOf(recent)).toBeNull();

  const on = await save('owner', { enabled: true });
  expect(on.status).toBe(200);
  expect((await on.json()).enabled).toBe(true);
  expect(await copyOf(recent)).toMatchObject({ status: 'pending' });
  expect(await copyOf(old)).toBeNull();
  expect(await copyOf(foreign)).toBeNull();
});
