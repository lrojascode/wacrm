// La descarga por partes sobre la base real: qué entra en cada parte, cuándo
// consta como entregada y confirmada, y que nada cruza de empresa.
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import {
  admin,
  createChat,
  createCompany,
  dropCompany,
  must,
  type Company,
} from '@/test/db/harness';

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => session.client,
}));
const store = vi.hoisted(() => ({ missing: new Set<string>() }));
vi.mock('@/lib/storage/media-store', () => ({
  mediaLimitBytes: () => 1_000_000_000_000,
  mediaStore: () => ({
    get: async (path: string) =>
      store.missing.has(path.split('/')[1]) ? null : new Response('abc'),
  }),
}));
const { POST } = await import('./route');
const { GET } = await import('./[id]/route');
const { POST: CONFIRM } = await import('./[id]/confirm/route');
const state = await import('../../account/inbound-media/route');

let company: Company;
let other: Company;
let conversationId: string;

beforeAll(async () => {
  company = await createCompany('partes');
  other = await createCompany('partes-otra');
  ({ conversationId } = await createChat(company));
});
afterAll(async () => {
  await dropCompany(company);
  await dropCompany(other);
});
beforeEach(async () => {
  store.missing.clear();
  session.client = company.members.owner.client;
  const ids = [company.accountId, other.accountId];
  await must(
    admin.from('media_exports').delete().in('account_id', ids).select('id')
  );
  await must(
    admin
      .from('inbound_media')
      .delete()
      .in('account_id', ids)
      .select('message_id')
  );
});

/** Un archivo guardado; `minutes` ordena su mensaje. */
async function file(bytes: number, minutes: number, of = company) {
  const chat =
    of === company ? conversationId : (await createChat(of)).conversationId;
  const message = await must(
    admin
      .from('messages')
      .insert({
        conversation_id: chat,
        sender_type: 'customer',
        content_type: 'image',
        content_text: 'x',
        created_at: new Date(Date.UTC(2026, 0, 1, 12, minutes)).toISOString(),
      })
      .select('id')
      .single()
  );
  await must(
    admin
      .from('inbound_media')
      .insert({
        message_id: message.id,
        account_id: of.accountId,
        media_id: `M${crypto.randomUUID()}`,
        status: 'stored',
        content_type: 'image/jpeg',
        bytes,
        stored_at: new Date().toISOString(),
      })
      .select('message_id')
  );
  return message.id as string;
}

const open = async (maxBytes = 500_000_000, of = company) =>
  (await must(
    admin.rpc('open_media_export', {
      p_account: of.accountId,
      p_actor: of.ownerId,
      p_max_bytes: maxBytes,
    })
  )) as string | null;

const filesOf = async (exportId: string) =>
  (
    await must(
      admin.from('inbound_media').select('message_id').eq('export_id', exportId)
    )
  )
    .map((row) => row.message_id as string)
    .sort();

const exportRow = (id: string) =>
  must(
    admin
      .from('media_exports')
      .select('delivered_at, confirmed_at')
      .eq('id', id)
      .single()
  );

const params = (id: string) => ({ params: Promise.resolve({ id }) });
const download = async (id: string) =>
  GET(new Request(`http://localhost/api/export/media/${id}`), params(id));
const confirm = (id: string) =>
  CONFIRM(
    new Request(`http://localhost/api/export/media/${id}/confirm`, {
      method: 'POST',
    }),
    params(id)
  );

it('respeta el tamaño y el orden, y un archivo mayor va solo', async () => {
  const late = await file(10, 30);
  const first = await file(100, 10);
  const second = await file(10, 20);
  const id = (await open(50))!;
  expect(await filesOf(id)).toEqual([first]);

  await must(admin.from('media_exports').delete().eq('id', id).select('id'));
  const bigger = (await open(110))!;
  expect(await filesOf(bigger)).toEqual([first, second].sort());
  expect(await filesOf(bigger)).not.toContain(late);
});

it('pedir otra devuelve la abierta, también a la vez', async () => {
  await file(10, 1);
  await file(10, 2);
  const [one, two] = await Promise.all([open(10), open(10)]);
  expect(one).not.toBeNull();
  expect(two).toBe(one);
  expect(await open()).toBe(one);
  const rows = await must(
    admin.from('media_exports').select('id').eq('account_id', company.accountId)
  );
  expect(rows).toHaveLength(1);
});

it('sin archivos no hay parte', async () => {
  await file(10, 1, other);
  expect(await open()).toBeNull();
  expect(await (await POST()).json()).toEqual({ export: null });
});

it('descargar entrega, confirmar marca y repetir da lo mismo', async () => {
  const first = await file(3, 1);
  await file(3, 2);
  const foreign = await file(3, 1, other);
  const { export: part } = await (await POST()).json();
  expect(part).toMatchObject({ files: 2, bytes: 6, delivered: false });

  expect((await confirm(part.id)).status).toBe(409);

  const response = await download(part.id);
  expect(response.status).toBe(200);
  expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(0);
  expect((await exportRow(part.id)).delivered_at).not.toBeNull();

  expect(await (await confirm(part.id)).json()).toEqual({ files: 2 });
  const stamps = () =>
    must(
      admin
        .from('inbound_media')
        .select('message_id, exported_at')
        .in('message_id', [first, foreign])
        .order('message_id')
    );
  const marked = await stamps();
  expect(
    marked.find((row) => row.message_id === first)!.exported_at
  ).not.toBeNull();
  expect(
    marked.find((row) => row.message_id === foreign)!.exported_at
  ).toBeNull();
  expect(await (await confirm(part.id)).json()).toEqual({ files: 2 });
  expect(await stamps()).toEqual(marked);

  const usage = await (await state.GET()).json();
  expect(usage).toMatchObject({
    exportable: { files: 0, bytes: 0 },
    exported: { files: 2, bytes: 6 },
    open: null,
  });
  expect(await open()).toBeNull();

  const audit = await must(
    admin
      .from('audit_log')
      .select('action')
      .eq('account_id', company.accountId)
      .in('action', ['media.exported', 'media.export_confirmed'])
  );
  expect(audit.map((row) => row.action)).toContain('media.exported');
  expect(audit.map((row) => row.action)).toContain('media.export_confirmed');
});

it('un objeto que no existe no entra ni se confirma', async () => {
  const gone = await file(3, 1);
  await file(3, 2);
  store.missing.add(gone);
  const id = (await open())!;
  await (await download(id)).arrayBuffer();
  expect(await (await confirm(id)).json()).toEqual({ files: 1 });
  expect(
    await must(
      admin
        .from('inbound_media')
        .select('status, bytes, export_id, exported_at')
        .eq('message_id', gone)
        .single()
    )
  ).toEqual({
    status: 'expired',
    bytes: null,
    export_id: null,
    exported_at: null,
  });
});

it('una parte cuyos chats se borraron se sustituye', async () => {
  const gone = await file(3, 1);
  const id = (await open())!;
  await must(admin.from('messages').delete().eq('id', gone).select('id'));
  const kept = await file(3, 2);
  const next = (await open())!;
  expect(next).not.toBe(id);
  expect(await filesOf(next)).toEqual([kept]);
});

it('nada de otra empresa', async () => {
  await file(3, 1, other);
  const foreign = (await open(500, other))!;
  expect((await download(foreign)).status).toBe(404);
  expect((await confirm(foreign)).status).toBe(404);
  expect(
    await must(
      admin.rpc('confirm_media_export', {
        p_account: company.accountId,
        p_export: foreign,
      })
    )
  ).toBeNull();
  expect(await exportRow(foreign)).toEqual({
    delivered_at: null,
    confirmed_at: null,
  });
});
