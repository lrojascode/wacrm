// Adjuntos de respuestas rápidas: el servidor lee tipo y tamaño de Storage,
// solo acepta archivos de la carpeta propia y suelta los que dejan de usarse.
// Storage va simulado; la base es real.
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';

import { drainJobs } from '@/lib/jobs';
import { DELETE_MEDIA_JOB } from '@/lib/storage/delete-media';
import { supabaseAdmin } from '@/lib/supabase/admin';
import {
  admin,
  createChat,
  createCompany,
  dropCompany,
  must,
  type Company,
} from '@/test/db/harness';

const session = vi.hoisted(() => ({
  client: null as unknown,
  after: [] as Array<() => Promise<void>>,
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => session.client,
}));
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  after: (run: () => Promise<void>) => void session.after.push(run),
}));

const { POST } = await import('./route');
const { PATCH, DELETE } = await import('./[id]/route');

let a: Company;
let b: Company;
const objects = new Map<string, { size: number; contentType: string }>();
const removed: string[] = [];
const info = vi.fn();

beforeAll(async () => {
  a = await createCompany('adjuntos-a');
  b = await createCompany('adjuntos-b');
  vi.spyOn(supabaseAdmin().storage, 'from').mockImplementation(
    () =>
      ({
        info: async (path: string) => {
          info(path);
          return objects.has(path)
            ? { data: objects.get(path), error: null }
            : { data: null, error: new Error('not found') };
        },
        remove: async (paths: string[]) => {
          removed.push(...paths);
          return { data: [], error: null };
        },
      }) as never
  );
});
afterAll(async () => {
  await dropCompany(a);
  await dropCompany(b);
});
beforeEach(async () => {
  objects.clear();
  removed.length = 0;
  info.mockClear();
  session.after = [];
  session.client = a.members.agent.client;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await must(
    admin
      .from('background_jobs')
      .delete()
      .in('account_id', [a.accountId, b.accountId])
      .select('id')
  );
  await must(
    admin
      .from('quick_replies')
      .delete()
      .in('account_id', [a.accountId, b.accountId])
      .select('id')
  );
});

let seq = 0;
const unique = () => `${Date.now()}${++seq}`;
const fileOf = (company: Company, ext = 'pdf') =>
  `account-${company.accountId}/${unique()}.${ext}`;
const store = (path: string, size = 10, contentType = 'application/pdf') => {
  objects.set(path, { size, contentType });
  return path;
};
const pdf = (path: string, filename = 'Lista.pdf') => ({
  path,
  kind: 'document',
  filename,
});
const json = (body: unknown) => JSON.stringify(body);
const create = (body: Record<string, unknown>) =>
  POST(
    new Request('http://localhost/api/quick-replies', {
      method: 'POST',
      body: json({ title: `r${unique()}`, kind: 'text', ...body }),
    })
  );
const at = (id: string) => ({ params: Promise.resolve({ id }) });
const patch = (id: string, body: unknown) =>
  PATCH(
    new Request('http://localhost/api/quick-replies/x', {
      method: 'PATCH',
      body: json(body),
    }),
    at(id)
  );
const remove = (id: string) =>
  DELETE(
    new Request('http://localhost/api/quick-replies/x', { method: 'DELETE' }),
    at(id)
  );
const row = (id: string) =>
  must(
    admin
      .from('quick_replies')
      .select(
        'content_text, kind, attachment_path, attachment_kind, attachment_filename, attachment_mime, attachment_size'
      )
      .eq('id', id)
      .single()
  );
const releases = async () =>
  (
    await must(
      admin
        .from('background_jobs')
        .select('payload')
        .eq('account_id', a.accountId)
        .eq('kind', DELETE_MEDIA_JOB)
    )
  ).map((job) => (job.payload as { paths: string[] }).paths[0]);
const drain = async () => {
  for (const run of session.after) await run();
  await drainJobs({ kinds: [DELETE_MEDIA_JOB] });
};
async function withFile(text = 'Te paso el catálogo') {
  const path = store(fileOf(a));
  const response = await create({ content_text: text, attachment: pdf(path) });
  expect(response.status).toBe(201);
  const { quick_reply } = await response.json();
  return { id: quick_reply.id as string, path };
}

test('guarda el adjunto con el tipo y el tamaño que dice Storage', async () => {
  const path = store(fileOf(a));
  const response = await create({
    content_text: 'Hola',
    attachment: { ...pdf(path), size: 999, mime: 'image/png' },
  });
  expect(response.status).toBe(201);
  const { quick_reply } = await response.json();
  expect(await row(quick_reply.id)).toMatchObject({
    attachment_path: path,
    attachment_kind: 'document',
    attachment_filename: 'Lista.pdf',
    attachment_mime: 'application/pdf',
    attachment_size: 10,
  });
});

test('no acepta un archivo de otra empresa', async () => {
  const response = await create({
    content_text: 'x',
    attachment: pdf(store(fileOf(b))),
  });
  expect(response.status).toBe(400);
  expect((await response.json()).code).toBe('invalid_attachment');
  expect(info).not.toHaveBeenCalled();
});

test.each(['x/y.pdf', '../z.pdf'])(
  'no acepta subcarpetas ni rutas raras (%s)',
  async (name) => {
    const response = await create({
      content_text: 'x',
      attachment: pdf(store(`account-${a.accountId}/${name}`)),
    });
    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe('invalid_attachment');
  }
);

test('no acepta un archivo que no existe', async () => {
  const response = await create({
    content_text: 'x',
    attachment: pdf(fileOf(a)),
  });
  expect(response.status).toBe(400);
  expect((await response.json()).code).toBe('attachment_not_found');
});

test('no acepta un tipo que WhatsApp no envía', async () => {
  const zip = store(fileOf(a, 'zip'), 10, 'application/zip');
  let response = await create({ content_text: 'x', attachment: pdf(zip) });
  expect((await response.json()).code).toBe('attachment_type');
  const document = store(fileOf(a));
  response = await create({
    content_text: 'x',
    attachment: { ...pdf(document), kind: 'image' },
  });
  expect(response.status).toBe(400);
  expect((await response.json()).code).toBe('attachment_type');
});

test('no acepta una imagen de más de 5 MB', async () => {
  const path = store(fileOf(a, 'jpg'), 5 * 1024 * 1024 + 1, 'image/jpeg');
  const response = await create({
    content_text: 'x',
    attachment: { path, kind: 'image', filename: 'foto.jpg' },
  });
  expect(response.status).toBe(400);
  expect((await response.json()).code).toBe('attachment_too_large');
});

test('con archivo el texto es opcional y sin archivo no', async () => {
  expect(
    (await create({ content_text: '', attachment: pdf(store(fileOf(a))) }))
      .status
  ).toBe(201);
  const response = await create({ content_text: '' });
  expect(response.status).toBe(400);
  expect((await response.json()).code).toBe('text_required');
});

test('el pie no pasa de 1024', async () => {
  const response = await create({
    content_text: 'a'.repeat(1025),
    attachment: pdf(store(fileOf(a))),
  });
  expect(response.status).toBe(400);
  expect((await response.json()).code).toBe('caption_too_long');
});

test('quitar el archivo lo suelta', async () => {
  const { id, path } = await withFile();
  expect((await patch(id, { attachment: null })).status).toBe(200);
  expect(await row(id)).toMatchObject({
    attachment_path: null,
    attachment_kind: null,
    attachment_filename: null,
    attachment_mime: null,
    attachment_size: null,
  });
  expect(await releases()).toEqual([path]);
  await drain();
  expect(removed).toEqual([path]);
});

test('cambiar el archivo suelta el anterior y no el nuevo', async () => {
  const { id, path } = await withFile();
  const next = store(fileOf(a));
  expect((await patch(id, { attachment: pdf(next) })).status).toBe(200);
  expect((await row(id)).attachment_path).toBe(next);
  await drain();
  expect(removed).toEqual([path]);
});

test('pasar a interactiva suelta el archivo', async () => {
  const { id, path } = await withFile();
  const response = await patch(id, {
    kind: 'interactive',
    interactive_payload: {
      kind: 'buttons',
      body: '¿Confirmas?',
      buttons: [{ id: 'si', title: 'Sí' }],
    },
  });
  expect(response.status).toBe(200);
  expect(await row(id)).toMatchObject({
    kind: 'interactive',
    attachment_path: null,
  });
  await drain();
  expect(removed).toEqual([path]);
});

test('editar solo el texto de una respuesta con archivo respeta el límite del pie', async () => {
  const { id } = await withFile();
  const before = await row(id);
  const response = await patch(id, { content_text: 'a'.repeat(1025) });
  expect(response.status).toBe(400);
  expect((await response.json()).code).toBe('caption_too_long');
  expect(await row(id)).toEqual(before);
});

test('editar solo el nombre no toca el archivo', async () => {
  const { id, path } = await withFile();
  expect((await patch(id, { title: 'Otro' })).status).toBe(200);
  expect((await row(id)).attachment_path).toBe(path);
  expect(await releases()).toEqual([]);
});

test('borrar la respuesta suelta el archivo', async () => {
  const { id, path } = await withFile();
  expect((await remove(id)).status).toBe(200);
  expect(await releases()).toEqual([path]);
  await drain();
  expect(removed).toEqual([path]);
});

test('un archivo ya enviado a un cliente no se borra', async () => {
  const { id, path } = await withFile();
  const chat = await createChat(a);
  await must(
    admin
      .from('messages')
      .insert({
        conversation_id: chat.conversationId,
        sender_type: 'agent',
        content_type: 'document',
        content_text: 'Lista.pdf',
        media_url: `http://x.test/storage/v1/object/public/chat-media/${path}`,
      })
      .select('id')
  );
  expect((await remove(id)).status).toBe(200);
  await drain();
  expect(removed).toEqual([]);
});

test('borrar una respuesta de otra empresa no hace nada', async () => {
  const { id, path } = await withFile();
  session.client = b.members.agent.client;
  expect((await remove(id)).status).toBe(200);
  expect((await row(id)).attachment_path).toBe(path);
  expect(await releases()).toEqual([]);
});

test('la base lo exige también con la sesión de la persona', async () => {
  const { id } = await withFile();
  const client = a.members.agent.client;
  const full = (path: string, extra: Record<string, unknown> = {}) => ({
    attachment_path: path,
    attachment_kind: 'document',
    attachment_filename: 'a.pdf',
    attachment_mime: 'application/pdf',
    attachment_size: 1,
    ...extra,
  });
  const cases: Record<string, unknown>[] = [
    full(fileOf(b)),
    { attachment_path: fileOf(a), attachment_kind: null },
    full(`account-${a.accountId}/x/y.pdf`),
    full(fileOf(a), { attachment_kind: 'audio' }),
    full(fileOf(a), { content_text: 'a'.repeat(1025) }),
    full(fileOf(a), {
      kind: 'interactive',
      content_text: null,
      interactive_payload: {
        kind: 'buttons',
        body: 'x',
        buttons: [{ id: 'a', title: 'A' }],
      },
    }),
  ];
  for (const update of cases) {
    const { error } = await client
      .from('quick_replies')
      .update(update)
      .eq('id', id);
    expect(error?.code).toBe('23514');
  }
});

test('el adjunto de una respuesta cuenta como archivo en uso', async () => {
  const { path } = await withFile();
  const other = fileOf(a);
  const free = await must(
    admin.rpc('unused_chat_media', {
      p_account: a.accountId,
      p_paths: [path, other],
    })
  );
  expect(free).toEqual([other]);
});
