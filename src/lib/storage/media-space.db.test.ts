// Qué pasa al llenarse el espacio de los archivos recibidos (migración 115),
// sobre la base real. El almacén es un conjunto en memoria.
//
// El tope es de toda la instalación: se mide lo que ocupan las demás empresas
// y los topes se fijan en relación con eso.
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import { drainJobs } from '@/lib/jobs';
import {
  admin,
  createChat,
  createCompany,
  dropCompany,
  must,
  provider,
  type Company,
  type Role,
} from '@/test/db/harness';

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => session.client,
}));
const store = vi.hoisted(() => ({
  objects: new Set<string>(),
  failDelete: false,
}));
vi.mock('./media-store', () => ({
  mediaLimitBytes: () => 1_000_000_000_000,
  mediaStore: () => ({
    delete: async (path: string) => {
      if (store.failDelete) throw new Error('store 500');
      store.objects.delete(path);
    },
    get: async () => new Response('abc'),
  }),
}));
const { FREE_MEDIA_JOB, SAVE_MEDIA_JOB } = await import('./save-inbound-media');
const settings = await import('@/app/api/account/inbound-media/route');
const { POST: RELEASE } =
  await import('@/app/api/account/inbound-media/release/route');
const { HEAD } = await import('@/app/api/whatsapp/media/[mediaId]/route');
const exports_ = await import('@/app/api/export/media/route');
const download = await import('@/app/api/export/media/[id]/route');
const confirm = await import('@/app/api/export/media/[id]/confirm/route');

const HUGE = 1_000_000_000_000;
const DAY = 24 * 60 * 60_000;
let a: Company;
let b: Company;
const chats = new Map<string, string>();

beforeAll(async () => {
  a = await createCompany('lleno-a');
  b = await createCompany('lleno-b');
  for (const company of [a, b])
    chats.set(company.accountId, (await createChat(company)).conversationId);
});
afterAll(async () => {
  await dropCompany(a);
  await dropCompany(b);
});
beforeEach(async () => {
  store.objects.clear();
  store.failDelete = false;
  provider.reset();
  session.client = a.members.owner.client;
  for (const level of ['log', 'info', 'warn', 'error'] as const)
    vi.spyOn(console, level).mockImplementation(() => {});
  await clear();
});

async function clear() {
  const ids = [a.accountId, b.accountId];
  await must(
    admin.from('media_exports').delete().in('account_id', ids).select('id')
  );
  // Primero las filas: borrarlas encola trabajos, que se limpian después.
  await must(
    admin
      .from('inbound_media')
      .delete()
      .in('account_id', ids)
      .select('message_id')
  );
  await must(
    admin.from('background_jobs').delete().in('account_id', ids).select('id')
  );
  await must(
    admin
      .from('accounts')
      .update({
        save_inbound_media: true,
        media_limit_bytes: null,
        media_when_full: 'release_exported',
      })
      .in('id', ids)
      .select('id')
  );
}

const set = (
  company: Company,
  values: {
    media_limit_bytes?: number;
    media_when_full?: string;
    save_inbound_media?: boolean;
  }
) =>
  must(
    admin
      .from('accounts')
      .update(values)
      .eq('id', company.accountId)
      .select('id')
  );

interface File {
  status?: string;
  /** Orden de llegada del mensaje. */
  minute?: number;
  ageDays?: number;
  exported?: boolean;
  mediaId?: string;
}

/** Un mensaje con su copia. Sin `media_url` en el mensaje: no la apunta solo. */
async function file(
  company: Company,
  bytes: number | null,
  {
    status = 'stored',
    minute = 0,
    ageDays,
    exported,
    mediaId = `M${crypto.randomUUID()}`,
  }: File = {}
) {
  const at =
    ageDays === undefined
      ? Date.UTC(2026, 0, 1, 12, minute)
      : Date.now() - ageDays * DAY;
  const message = await must(
    admin
      .from('messages')
      .insert({
        conversation_id: chats.get(company.accountId),
        sender_type: 'customer',
        content_type: 'image',
        content_text: 'x',
        created_at: new Date(at).toISOString(),
      })
      .select('id')
      .single()
  );
  const id = message.id as string;
  await must(
    admin
      .from('inbound_media')
      .insert({
        message_id: id,
        account_id: company.accountId,
        media_id: mediaId,
        status,
        content_type: 'image/jpeg',
        bytes,
        stored_at: new Date().toISOString(),
        ...(exported && { exported_at: new Date().toISOString() }),
      })
      .select('message_id')
  );
  store.objects.add(`account-${company.accountId}/${id}`);
  return id;
}
const pending = (company: Company, minute = 59) =>
  file(company, null, { status: 'pending', minute });

const reserve = async (
  company: Company,
  message: string,
  bytes: number,
  total = HUGE
) =>
  (await must(
    admin.rpc('reserve_inbound_media', {
      p_account: company.accountId,
      p_message: message,
      p_bytes: bytes,
      p_total: total,
    })
  )) as string;

const rowOf = async (message: string) =>
  must(
    admin
      .from('inbound_media')
      .select('status, bytes, released_at, exported_at')
      .eq('message_id', message)
      .single()
  );
const statuses = async (...messages: string[]) =>
  Promise.all(messages.map(async (id) => (await rowOf(id)).status));
const jobs = (company: Company, kind = FREE_MEDIA_JOB) =>
  must(
    admin
      .from('background_jobs')
      .select('status, attempts, payload')
      .eq('account_id', company.accountId)
      .eq('kind', kind)
  );
const free = () => drainJobs({ kinds: [FREE_MEDIA_JOB] });
const retry = (total = HUGE) =>
  must(admin.rpc('retry_inbound_media', { p_total: total }));
/** Lo que ocupan las empresas que no son de esta prueba. */
async function othersBytes() {
  const rows = await must(
    admin
      .from('inbound_media')
      .select('bytes')
      .in('status', ['pending', 'stored', 'releasing'])
      .not('account_id', 'in', `(${a.accountId},${b.accountId})`)
  );
  return (rows as Array<{ bytes: number | null }>).reduce(
    (sum, row) => sum + Number(row.bytes ?? 0),
    0
  );
}

it('stop: queda full y no se retira nada', async () => {
  await set(a, { media_limit_bytes: 100, media_when_full: 'stop' });
  const old = await file(a, 80, { exported: true });
  const next = await pending(a);

  expect(await reserve(a, next, 30)).toBe('full');
  expect(await statuses(old, next)).toEqual(['stored', 'full']);
  expect(await jobs(a)).toEqual([]);
});

it('release_exported: retira lo confirmado más antiguo, espera y entra', async () => {
  await set(a, { media_limit_bytes: 1000 });
  const unconfirmed = await file(a, 300, { minute: 1 });
  const first = await file(a, 300, { minute: 2, exported: true });
  const second = await file(a, 300, { minute: 3, exported: true });
  const next = await pending(a);

  expect(await reserve(a, next, 200)).toBe('wait');
  expect(await statuses(unconfirmed, first, second)).toEqual([
    'stored',
    'releasing',
    'stored',
  ]);
  // Con el hueco ya pedido no se retira más.
  expect(await reserve(a, next, 200)).toBe('wait');
  expect(await jobs(a)).toMatchObject([{ payload: { message: first } }]);

  await free();
  expect(await rowOf(first)).toMatchObject({ status: 'released', bytes: 300 });
  expect((await rowOf(first)).released_at).not.toBeNull();
  expect(store.objects.has(`account-${a.accountId}/${first}`)).toBe(false);
  expect(await reserve(a, next, 200)).toBe('ok');
});

it('release_exported sin nada confirmado: full', async () => {
  await set(a, { media_limit_bytes: 1000 });
  const old = await file(a, 900);
  const next = await pending(a);

  expect(await reserve(a, next, 200)).toBe('full');
  expect(await statuses(old, next)).toEqual(['stored', 'full']);
});

it('release_oldest: retira por antigüedad', async () => {
  await set(a, { media_limit_bytes: 1000, media_when_full: 'release_oldest' });
  const newer = await file(a, 400, { minute: 2 });
  const older = await file(a, 400, { minute: 1 });
  const next = await pending(a);

  expect(await reserve(a, next, 300)).toBe('wait');
  expect(await statuses(older, newer)).toEqual(['releasing', 'stored']);
});

it('release_oldest: si ni retirándolo todo cabría, no retira nada', async () => {
  await set(a, { media_limit_bytes: 1000, media_when_full: 'release_oldest' });
  const old = await file(a, 400);
  const next = await pending(a);

  expect(await reserve(a, next, 1100)).toBe('full');
  expect(await statuses(old, next)).toEqual(['stored', 'full']);
  expect(await jobs(a)).toEqual([]);
});

it('releasing sigue ocupando hasta que el objeto se borra', async () => {
  await set(a, { media_when_full: 'stop' });
  const leaving = await file(a, 800, { status: 'releasing' });
  const total = (await othersBytes()) + 1000;
  const mine = await pending(a);
  const theirs = await pending(b);

  expect(await reserve(a, mine, 300, total)).toBe('wait');
  expect(await reserve(b, theirs, 300, total)).toBe('full');
  const [usage] = await must(
    admin.rpc('inbound_media_usage', { p_account: a.accountId })
  );
  expect(usage).toMatchObject({ files: 0, bytes: 800 });

  await retry();
  await free();
  expect(await statuses(leaving)).toEqual(['released']);
  expect(await reserve(a, mine, 300, total)).toBe('ok');
});

it('tres archivos esperando no retiran más de lo necesario y el 5 %', async () => {
  await set(a, { media_limit_bytes: 1000 });
  const old: string[] = [];
  for (let i = 0; i < 10; i += 1)
    old.push(await file(a, 100, { minute: i, exported: true }));
  const next = [await pending(a), await pending(a), await pending(a)];
  const released = async () =>
    (await statuses(...old)).filter((status) => status !== 'stored').length;

  for (const id of next) expect(await reserve(a, id, 50)).toBe('wait');
  expect(await released()).toBe(1);

  await free();
  for (const id of next) {
    if ((await reserve(a, id, 50)) === 'wait') {
      await free();
      expect(await reserve(a, id, 50)).toBe('ok');
    }
  }
  // 150 pedidos y 50 de margen.
  expect((await released()) * 100).toBeLessThanOrEqual(200);
});

it('una empresa nunca retira archivos de otra', async () => {
  await set(a, { media_when_full: 'release_oldest' });
  const theirs = await file(b, 900, { minute: 1, exported: true });
  const mine = await file(a, 100, { minute: 2 });
  const total = (await othersBytes()) + 1000;

  const small = await pending(a);
  expect(await reserve(a, small, 100, total)).toBe('wait');
  expect(await statuses(theirs, mine)).toEqual(['stored', 'releasing']);
  const big = await pending(a);
  expect(await reserve(a, big, 500, total)).toBe('full');
  expect(await statuses(theirs)).toEqual(['stored']);
  expect(await jobs(b)).toEqual([]);
});

it('si el almacén falla se repite, y la tarea diaria recupera los sueltos', async () => {
  const old = await file(a, 100, { exported: true });
  await must(
    admin
      .rpc('free_inbound_media', {
        p_account: a.accountId,
        p_bytes: null,
        p_only_exported: true,
      })
      .single()
  );
  store.failDelete = true;
  await free();
  expect(await statuses(old)).toEqual(['releasing']);
  expect(await jobs(a)).toMatchObject([{ status: 'pending', attempts: 1 }]);

  // Con su trabajo en cola no se añade otro.
  await retry();
  expect(await jobs(a)).toHaveLength(1);

  await must(
    admin
      .from('background_jobs')
      .delete()
      .eq('account_id', a.accountId)
      .select('id')
  );
  await retry();
  expect(await jobs(a)).toMatchObject([{ payload: { message: old } }]);
  store.failDelete = false;
  await free();
  expect(await statuses(old)).toEqual(['released']);
});

it('un trabajo de una fila que ya no existe termina sin error', async () => {
  const old = await file(a, 100, { exported: true });
  await must(
    admin
      .rpc('free_inbound_media', {
        p_account: a.accountId,
        p_bytes: null,
        p_only_exported: true,
      })
      .single()
  );
  await must(admin.from('messages').delete().eq('id', old).select('id'));

  await free();
  expect(await jobs(a)).toMatchObject([{ status: 'done' }]);
});

it('subir el tope recupera los full de menos de 7 días, no los demás', async () => {
  await set(a, { media_limit_bytes: 1000 });
  await file(a, 950);
  const recent = await file(a, null, { status: 'full', ageDays: 1 });
  const old = await file(a, null, { status: 'full', ageDays: 8 });

  await retry();
  expect(await statuses(recent, old)).toEqual(['full', 'full']);

  await set(a, { media_limit_bytes: 2000 });
  await retry();
  expect(await statuses(recent, old)).toEqual(['pending', 'full']);
  expect(await jobs(a, SAVE_MEDIA_JOB)).toMatchObject([
    { payload: { message: recent } },
  ]);
});

it.each([
  ['releasing', 'released'],
  ['released', 'released'],
  ['full', 'not_saved'],
  ['expired', 'not_saved'],
  ['too_large', 'not_saved'],
])(
  'la ruta: %s responde 410 %s después de 7 días; antes, Meta',
  async (status, state) => {
    provider.meta = () =>
      Response.json({
        url: 'https://lookaside.fbsbx.com/file',
        mime_type: 'image/jpeg',
        file_size: 3,
      });
    const ask = async (ageDays: number) => {
      const mediaId = `R${crypto.randomUUID()}`;
      const message = await file(a, 3, { status, ageDays, mediaId });
      await must(
        admin
          .from('messages')
          .update({ media_url: `/api/whatsapp/media/${mediaId}` })
          .eq('id', message)
          .select('id')
      );
      return HEAD(
        new Request(`http://localhost/api/whatsapp/media/${mediaId}`, {
          method: 'HEAD',
        }),
        { params: Promise.resolve({ mediaId }) }
      );
    };

    const late = await ask(8);
    expect(late.status).toBe(410);
    expect(late.headers.get('X-Media-State')).toBe(state);
    expect(provider.calls).toEqual([]);

    const early = await ask(6);
    expect(early.status).toBe(200);
    expect(early.headers.has('X-Media-State')).toBe(false);
  }
);

it.each(['stop', 'release_exported', 'release_oldest'])(
  'con %s la suma nunca pasa del tope tras 200 llegadas',
  async (mode) => {
    const total = (await othersBytes()) + 10_000;
    await set(a, { media_when_full: mode });
    await set(b, { media_when_full: mode });
    let seed = 7;
    const random = (below: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % below;
    };
    const used = async () => {
      const rows = await must(
        admin
          .from('inbound_media')
          .select('bytes')
          .in('account_id', [a.accountId, b.accountId])
          .in('status', ['pending', 'stored', 'releasing'])
      );
      return (rows as Array<{ bytes: number | null }>).reduce(
        (sum, row) => sum + Number(row.bytes ?? 0),
        0
      );
    };

    for (let i = 0; i < 200; i += 1) {
      const company = random(2) ? a : b;
      const bytes = 1 + random(900);
      const message = await pending(company, i % 60);
      let answer = await reserve(company, message, bytes, total);
      expect(await used()).toBeLessThanOrEqual(10_000);
      if (answer === 'wait') {
        await free();
        answer = await reserve(company, message, bytes, total);
      }
      expect(['ok', 'full', 'wait']).toContain(answer);
      if (answer === 'ok') {
        await must(
          admin
            .from('inbound_media')
            .update({
              status: 'stored',
              ...(random(2) && { exported_at: new Date().toISOString() }),
            })
            .eq('message_id', message)
            .select('message_id')
        );
      }
      expect(await used()).toBeLessThanOrEqual(10_000);
    }
  },
  120_000
);

const as = (role: Role) => {
  session.client = a.members[role].client;
};
const audit = async (action: string) =>
  must(
    admin
      .from('audit_log')
      .select('action')
      .eq('account_id', a.accountId)
      .eq('action', action)
  );
const save = (body: unknown) =>
  settings.PUT(
    new Request('http://localhost/api/account/inbound-media', {
      method: 'PUT',
      body: JSON.stringify(body),
    })
  );

it('el propietario cambia qué pasa al llenarse, y queda en la auditoría', async () => {
  as('admin');
  expect((await save({ whenFull: 'stop' })).status).toBe(403);
  as('owner');
  for (const body of [
    {},
    { whenFull: 'x' },
    { enabled: false, whenFull: 'x' },
    { enabled: 'no', whenFull: 'stop' },
  ])
    expect((await save(body)).status).toBe(400);
  expect(await (await settings.GET()).json()).toMatchObject({
    enabled: true,
    whenFull: 'release_exported',
  });

  const response = await save({ enabled: false, whenFull: 'release_oldest' });
  expect(await response.json()).toMatchObject({
    enabled: false,
    whenFull: 'release_oldest',
  });
  expect(await audit('media.when_full')).not.toEqual([]);
});

it('borrar de la nube retira solo lo confirmado de la empresa', async () => {
  const confirmed = await file(a, 100, { exported: true });
  const unconfirmed = await file(a, 100);
  const theirs = await file(b, 100, { exported: true });

  as('admin');
  expect((await RELEASE()).status).toBe(403);
  as('owner');
  const response = await RELEASE();
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    bytes: 200,
    exported: { files: 0, bytes: 0 },
  });
  expect(await statuses(confirmed, unconfirmed, theirs)).toEqual([
    'releasing',
    'stored',
    'stored',
  ]);
  expect(await audit('media.released')).not.toEqual([]);
});

it('un archivo que se retira con su parte abierta no corta la descarga', async () => {
  const leaving = await file(a, 3, { minute: 1 });
  await file(a, 3, { minute: 2 });
  const { export: part } = await (await exports_.POST()).json();
  await must(
    admin
      .from('inbound_media')
      .update({ status: 'releasing' })
      .eq('message_id', leaving)
      .select('message_id')
  );
  const url = `http://localhost/api/export/media/${part.id}`;
  const params = { params: Promise.resolve({ id: part.id as string }) };

  const zip = await download.GET(new Request(url), params);
  expect(zip.status).toBe(200);
  await zip.arrayBuffer();
  const confirmed = await confirm.POST(
    new Request(`${url}/confirm`, { method: 'POST' }),
    params
  );
  expect(await confirmed.json()).toEqual({ files: 1 });
  expect(await rowOf(leaving)).toMatchObject({
    status: 'releasing',
    exported_at: null,
  });
});

it('con sesión no se ejecutan las funciones nuevas', async () => {
  const client = a.members.owner.client;
  const calls = [
    client.rpc('free_inbound_media', {
      p_account: a.accountId,
      p_bytes: null,
      p_only_exported: true,
    }),
    client.rpc('retry_inbound_media', { p_total: 1 }),
  ];
  for (const call of calls) expect((await call).error?.code).toBe('42501');
  const change = await client
    .from('accounts')
    .update({ media_when_full: 'release_oldest' })
    .eq('id', a.accountId);
  expect(change.error?.code).toBe('42501');
});
