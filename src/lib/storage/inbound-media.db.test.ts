// Copia de los archivos recibidos, sobre la base real. Meta va simulado y el
// almacén es un Map en memoria.
import { readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from 'pg';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from 'vitest';

import { drainJobs, enqueue } from '@/lib/jobs';
import { receiveDelivery } from '@/lib/whatsapp/webhook-processing-intake';
import {
  admin,
  createChat,
  createCompany,
  dropCompany,
  inboundPayload,
  inRollback,
  must,
  nowSeconds,
  provider,
  type Company,
} from '@/test/db/harness';

import { DELETE_INBOUND_MEDIA_JOB, SAVE_MEDIA_JOB } from './save-inbound-media';

const store = vi.hoisted(() => ({
  objects: new Map<string, Uint8Array>(),
  configured: true,
  limit: 6_000_000_000,
  failPut: false,
  failDelete: false,
  onPut: undefined as (() => Promise<void>) | undefined,
}));
vi.mock('./media-store', () => ({
  mediaLimitBytes: () => store.limit,
  mediaStore: () =>
    store.configured
      ? {
          put: async (path: string, body: Blob) => {
            if (store.failPut) throw new Error('store 500');
            store.objects.set(path, new Uint8Array(await body.arrayBuffer()));
            await store.onPut?.();
          },
          delete: async (path: string) => {
            if (store.failDelete) throw new Error('store 500');
            store.objects.delete(path);
          },
          get: async () => null,
          signedUrl: async () => '',
        }
      : null,
}));

const FILE = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6]);

let a: Company;
let b: Company;
const downloads: string[] = [];
let declared: number | undefined;
let answer: () => Response | Promise<Response>;

beforeAll(async () => {
  a = await createCompany('media-a');
  b = await createCompany('media-b');
  const real = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (new URL(url).hostname !== 'lookaside.fbsbx.com')
      return real(input, init);
    downloads.push(url);
    return answer();
  });
});
afterAll(async () => {
  vi.restoreAllMocks();
  await dropCompany(a);
  await dropCompany(b);
});
beforeEach(async () => {
  provider.reset();
  provider.meta = () =>
    Response.json({
      url: 'https://lookaside.fbsbx.com/file',
      mime_type: 'image/jpeg',
      file_size: declared,
    });
  downloads.length = 0;
  declared = FILE.length;
  answer = () =>
    new Response(FILE, { headers: { 'content-type': 'image/jpeg' } });
  Object.assign(store, {
    configured: true,
    limit: 6_000_000_000,
    failPut: false,
    failDelete: false,
    onPut: undefined,
  });
  store.objects.clear();
  for (const level of ['log', 'info', 'warn', 'error'] as const)
    vi.spyOn(console, level).mockImplementation(() => {});
  const ids = [a.accountId, b.accountId];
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
      .update({ save_inbound_media: true, media_limit_bytes: null })
      .in('id', ids)
      .select('id')
  );
});

let seq = 0;
const mediaId = () => `M${Date.now()}${++seq}`;
const DAY = 24 * 60 * 60_000;

interface Sent {
  sender?: 'customer' | 'agent';
  url?: string | null;
  ageDays?: number;
  conversationId?: string;
}

async function sendMessage(company: Company, options: Sent = {}) {
  const conversationId =
    options.conversationId ?? (await createChat(company)).conversationId;
  const id = mediaId();
  const row = await must(
    admin
      .from('messages')
      .insert({
        conversation_id: conversationId,
        sender_type: options.sender ?? 'customer',
        content_type: options.url === null ? 'text' : 'image',
        content_text: 'x',
        media_url:
          options.url === undefined ? `/api/whatsapp/media/${id}` : options.url,
        ...(options.ageDays && {
          created_at: new Date(
            Date.now() - options.ageDays * DAY
          ).toISOString(),
        }),
      })
      .select('id')
      .single()
  );
  return { messageId: row.id as string, mediaId: id, conversationId };
}

const rows = (company: Company) =>
  must(
    admin
      .from('inbound_media')
      .select('*')
      .eq('account_id', company.accountId)
      .order('created_at')
  );
const rowOf = async (messageId: string) =>
  (
    await admin
      .from('inbound_media')
      .select('*')
      .eq('message_id', messageId)
      .maybeSingle()
  ).data;
const jobs = (company: Company, kind: string) =>
  must(
    admin
      .from('background_jobs')
      .select('status, attempts, payload, dedupe_key')
      .eq('account_id', company.accountId)
      .eq('kind', kind)
      .order('id')
  );
const conversationIds = async (...companies: Company[]) =>
  (
    await must(
      admin
        .from('conversations')
        .select('id')
        .in(
          'account_id',
          companies.map((company) => company.accountId)
        )
    )
  ).map((row: { id: string }) => row.id);
const save = () => drainJobs({ kinds: [SAVE_MEDIA_JOB] });
const erase = () => drainJobs({ kinds: [DELETE_INBOUND_MEDIA_JOB] });
const pathOf = (company: Company, messageId: string) =>
  `account-${company.accountId}/${messageId}`;
const temporaries = async () =>
  (await readdir(tmpdir())).filter((name) => name.startsWith('wacrm-media-'));
/** Lo reservado y guardado en toda la instalación, incluidas otras empresas. */
async function used() {
  const all = await must(
    admin
      .from('inbound_media')
      .select('bytes')
      .in('status', ['pending', 'stored'])
  );
  return (all as Array<{ bytes: number | null }>).reduce(
    (sum, row) => sum + Number(row.bytes ?? 0),
    0
  );
}
const reserve = (
  company: Company,
  messageId: string,
  bytes: number,
  total: number
) =>
  must(
    admin.rpc('reserve_inbound_media', {
      p_account: company.accountId,
      p_message: messageId,
      p_bytes: bytes,
      p_total: total,
    })
  );

describe('apuntar la copia', () => {
  test('un archivo de cliente se apunta y se copia, con la cola de entrada apagada', async () => {
    const from = `5193${String(Date.now()).slice(-8)}`;
    const id = mediaId();
    const { accepted, work } = await receiveDelivery(
      inboundPayload(a, {
        id: `wamid.MEDIA${id}`,
        from,
        timestamp: String(nowSeconds()),
        type: 'image',
        image: { id, mime_type: 'image/jpeg' },
      }) as never
    );
    expect(accepted).toBe(true);
    await work();

    // Tras atender el mensaje se vacía la cola: la copia no espera al cron.
    const [row] = await rows(a);
    expect(row).toMatchObject({
      media_id: id,
      status: 'stored',
      bytes: FILE.length,
    });
    expect(await jobs(a, SAVE_MEDIA_JOB)).toMatchObject([
      { status: 'done', dedupe_key: row.message_id },
    ]);
  });

  test.each([
    ['un texto', { url: null }],
    ['un archivo del equipo', { sender: 'agent' as const }],
    ['una dirección externa', { url: 'https://example.com/foto.jpg' }],
  ])('%s no deja fila', async (_label, options) => {
    await sendMessage(a, options);
    expect(await rows(a)).toEqual([]);
    expect(await jobs(a, SAVE_MEDIA_JOB)).toEqual([]);
  });

  test('con el ajuste apagado no apunta nada y el mensaje se guarda', async () => {
    await must(
      admin
        .from('accounts')
        .update({ save_inbound_media: false })
        .eq('id', a.accountId)
        .select('id')
    );
    const { messageId } = await sendMessage(a);
    expect(await rowOf(messageId)).toBeNull();
    expect(
      await must(admin.from('messages').select('id').eq('id', messageId))
    ).toHaveLength(1);
  });

  test('si la cola rechaza el trabajo, el mensaje se guarda igual y no queda fila', async () => {
    const { conversationId } = await createChat(a);
    await inRollback(async (db) => {
      await db.query(`create function public.test_reject_job() returns trigger language plpgsql
        as $$ begin raise exception 'no'; end $$`);
      await db.query(`create trigger test_reject before insert on public.background_jobs
        for each row when (new.kind = 'media.save') execute function public.test_reject_job()`);
      const { rows: inserted } = await db.query(
        `insert into public.messages (conversation_id, sender_type, content_type, media_url)
         values ($1, 'customer', 'image', '/api/whatsapp/media/abc') returning id`,
        [conversationId]
      );
      const { rows: copies } = await db.query(
        'select 1 from public.inbound_media where message_id = $1',
        [inserted[0].id]
      );
      expect(inserted).toHaveLength(1);
      expect(copies).toHaveLength(0);
    });
  });

  test('queue_recent_inbound_media apunta solo lo de menos de 7 días', async () => {
    const setting = (value: boolean) =>
      must(
        admin
          .from('accounts')
          .update({ save_inbound_media: value })
          .in('id', [a.accountId, b.accountId])
          .select('id')
      );
    // Los mensajes que dejaron los casos anteriores.
    await must(
      admin
        .from('messages')
        .delete()
        .like('media_url', '/api/whatsapp/media/%')
        .in('conversation_id', await conversationIds(a, b))
        .select('id')
    );
    await setting(false);
    const recent = await sendMessage(a, { ageDays: 6 });
    const old = await sendMessage(a, { ageDays: 8 });
    const other = await sendMessage(b, { ageDays: 1 });
    await setting(true);
    const queue = (p_account?: string) =>
      must(
        admin.rpc('queue_recent_inbound_media', p_account ? { p_account } : {})
      );

    expect(await queue(a.accountId)).toBe(1);
    expect(await rowOf(recent.messageId)).toMatchObject({ status: 'pending' });
    expect(await rowOf(old.messageId)).toBeNull();
    expect(await rowOf(other.messageId)).toBeNull();
    expect(await queue(a.accountId)).toBe(0);
    await queue();
    expect(await rowOf(other.messageId)).not.toBeNull();
  });
});

describe('el trabajo', () => {
  test('sube a la carpeta de la empresa y anota tipo y tamaño; repetido no descarga', async () => {
    const before = await temporaries();
    const { messageId } = await sendMessage(a);
    await save();

    expect(store.objects.get(pathOf(a, messageId))).toEqual(FILE);
    expect(await rowOf(messageId)).toMatchObject({
      status: 'stored',
      content_type: 'image/jpeg',
      bytes: FILE.length,
    });
    await enqueue(SAVE_MEDIA_JOB, a.accountId, { message: messageId });
    await save();
    expect(downloads).toHaveLength(1);
    expect(await temporaries()).toEqual(before);
  });

  test.each([
    [
      'Meta',
      () =>
        (provider.meta = () =>
          Response.json({ error: { message: 'caída' } }, { status: 500 })),
    ],
    ['el archivo', () => (answer = () => new Response(null, { status: 500 }))],
    ['el almacén', () => (store.failPut = true)],
  ])(
    'un fallo de %s deja pending y el trabajo por reintentar, sin temporales',
    async (_label, broken) => {
      const before = await temporaries();
      const { messageId } = await sendMessage(a);
      broken();
      await save();

      expect(await rowOf(messageId)).toMatchObject({ status: 'pending' });
      expect(await jobs(a, SAVE_MEDIA_JOB)).toMatchObject([
        { status: 'pending', attempts: 1 },
      ]);
      expect(await temporaries()).toEqual(before);
    }
  );

  test('más de 100 MB declarados quedan too_large sin descargarse', async () => {
    declared = 100 * 1024 * 1024 + 1;
    const { messageId } = await sendMessage(a);
    await save();
    expect(await rowOf(messageId)).toMatchObject({ status: 'too_large' });
    expect(downloads).toEqual([]);
  });

  test('un tamaño distinto del declarado no se sube y se reintenta', async () => {
    declared = FILE.length + 1;
    const { messageId } = await sendMessage(a);
    await save();
    expect(store.objects.size).toBe(0);
    expect(await rowOf(messageId)).toMatchObject({ status: 'pending' });
    expect(await jobs(a, SAVE_MEDIA_JOB)).toMatchObject([
      { status: 'pending', attempts: 1 },
    ]);
  });

  test('sin tamaño declarado reserva con el real', async () => {
    declared = undefined;
    const { messageId } = await sendMessage(a);
    await save();
    expect(await rowOf(messageId)).toMatchObject({
      status: 'stored',
      bytes: FILE.length,
    });
  });

  test('un mensaje de más de 8 días queda expired sin llamar a Meta', async () => {
    const { messageId } = await sendMessage(a, { ageDays: 9 });
    await save();
    expect(await rowOf(messageId)).toMatchObject({
      status: 'expired',
      bytes: null,
    });
    expect(provider.calls).toEqual([]);
    expect(await jobs(a, SAVE_MEDIA_JOB)).toMatchObject([{ status: 'done' }]);
  });

  test('subida sin anotar y vencida: no queda objeto', async () => {
    const { messageId } = await sendMessage(a, { ageDays: 9 });
    store.objects.set(pathOf(a, messageId), FILE);

    store.failDelete = true;
    await save();
    expect(await rowOf(messageId)).toMatchObject({ status: 'pending' });
    expect(await jobs(a, SAVE_MEDIA_JOB)).toMatchObject([
      { status: 'pending', attempts: 1 },
    ]);

    store.failDelete = false;
    await must(
      admin
        .from('background_jobs')
        .update({ run_at: new Date().toISOString() })
        .eq('account_id', a.accountId)
        .eq('kind', SAVE_MEDIA_JOB)
        .select('id')
    );
    await save();
    expect(store.objects.size).toBe(0);
    expect(await rowOf(messageId)).toMatchObject({ status: 'expired' });
  });

  test('sin almacén configurado la fila sigue pending y el trabajo por reintentar', async () => {
    store.configured = false;
    const { messageId } = await sendMessage(a);
    await save();
    expect(await rowOf(messageId)).toMatchObject({ status: 'pending' });
    expect(await jobs(a, SAVE_MEDIA_JOB)).toMatchObject([
      { status: 'pending', attempts: 1 },
    ]);
  });
});

describe('borrado', () => {
  test.each(['messages', 'conversations', 'contacts'])(
    'borrar de %s elimina el archivo',
    async (table) => {
      const chat = await createChat(a);
      const { messageId } = await sendMessage(a, {
        conversationId: chat.conversationId,
      });
      await save();
      expect(store.objects.size).toBe(1);

      const id = {
        messages: messageId,
        conversations: chat.conversationId,
        contacts: chat.contactId,
      }[table]!;
      await must(admin.from(table).delete().eq('id', id).select('id'));

      expect(await jobs(a, DELETE_INBOUND_MEDIA_JOB)).toMatchObject([
        { payload: { message: messageId } },
      ]);
      await erase();
      expect(store.objects.size).toBe(0);
    }
  );

  test('si el chat se borra durante la subida, no queda archivo', async () => {
    const { conversationId } = await sendMessage(a);
    store.onPut = async () => {
      await must(
        admin
          .from('conversations')
          .delete()
          .eq('id', conversationId)
          .select('id')
      );
    };
    await save();
    expect(store.objects.size).toBe(0);
  });
});

test('con sesión no se lee la tabla ni se ejecutan sus funciones', async () => {
  const { messageId } = await sendMessage(a);
  const client = a.members.owner.client;
  const calls = [
    client.from('inbound_media').select('*'),
    client.rpc('queue_inbound_media', {
      p_message: messageId,
      p_account: a.accountId,
      p_media_url: 'x',
    }),
    client.rpc('queue_recent_inbound_media'),
    client.rpc('inbound_media_usage', { p_account: a.accountId }),
    client.rpc('reserve_inbound_media', {
      p_account: a.accountId,
      p_message: messageId,
      p_bytes: 1,
      p_total: 1,
    }),
  ];
  for (const call of calls) expect((await call).error?.code).toBe('42501');
});

describe('tope de espacio', () => {
  test('lo que no cabe queda full sin descargarse; lo que cabe justo se guarda', async () => {
    store.limit = (await used()) + FILE.length;
    declared = FILE.length + 1;
    const big = await sendMessage(a);
    await save();
    expect(await rowOf(big.messageId)).toMatchObject({
      status: 'full',
      bytes: null,
    });
    expect(downloads).toEqual([]);

    declared = FILE.length;
    const fits = await sendMessage(a);
    await save();
    expect(await rowOf(fits.messageId)).toMatchObject({ status: 'stored' });
    const [usage] = await must(
      admin.rpc('inbound_media_usage', { p_account: a.accountId })
    );
    expect(usage).toMatchObject({ files: 1, bytes: FILE.length, not_saved: 1 });
  });

  test('dos reservas simultáneas que juntas no caben: entra una sola', async () => {
    const first = await sendMessage(a);
    const second = await sendMessage(a);
    const total = (await used()) + 10;
    const connect = async () => {
      const db = new Client({ connectionString: process.env.TEST_DB_URL });
      await db.connect();
      return db;
    };
    const [one, two] = [await connect(), await connect()];
    const sql = 'select public.reserve_inbound_media($1, $2, 8, $3) as result';
    try {
      await one.query('begin');
      expect(
        (await one.query(sql, [a.accountId, first.messageId, total])).rows[0]
          .result
      ).toBe('ok');
      const waiting = two.query(sql, [a.accountId, second.messageId, total]);
      await new Promise((resolve) => setTimeout(resolve, 200));
      await one.query('commit');
      expect((await waiting).rows[0].result).toBe('full');
    } finally {
      await one.end();
      await two.end();
    }
  });

  test('el límite de una empresa la detiene a ella y no a otra', async () => {
    await must(
      admin
        .from('accounts')
        .update({ media_limit_bytes: 5 })
        .eq('id', a.accountId)
        .select('id')
    );
    const mine = await sendMessage(a);
    const theirs = await sendMessage(b);
    expect(await reserve(a, mine.messageId, 6, 6_000_000_000)).toBe('full');
    expect(await reserve(b, theirs.messageId, 6, 6_000_000_000)).toBe('ok');
  });

  test('repetir la reserva de un mensaje no suma dos veces', async () => {
    const { messageId } = await sendMessage(a);
    const total = (await used()) + 10;
    expect(await reserve(a, messageId, 10, total)).toBe('ok');
    expect(await reserve(a, messageId, 10, total)).toBe('ok');
    expect(await rowOf(messageId)).toMatchObject({ bytes: 10 });
  });

  test('una empresa nueva nace con 1 GB; una anterior a la migración, sin límite propio', async () => {
    const fresh = await createCompany('media-nueva');
    try {
      const row = await must(
        admin
          .from('accounts')
          .select('media_limit_bytes')
          .eq('id', fresh.accountId)
          .single()
      );
      expect(Number(row.media_limit_bytes)).toBe(1_000_000_000);
    } finally {
      await dropCompany(fresh);
    }
    const migration = await readFile(
      join(process.cwd(), 'supabase/migrations/111_inbound_media.sql'),
      'utf8'
    );
    await inRollback(async (db) => {
      await db.query(
        'alter table public.accounts drop column media_limit_bytes'
      );
      await db.query(migration);
      const { rows: limited } = await db.query(
        'select count(*)::int as n from public.accounts where media_limit_bytes is not null'
      );
      expect(limited[0].n).toBe(0);
    });
  });
});
