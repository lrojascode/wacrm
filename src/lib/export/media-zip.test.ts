// El ZIP de una parte: nombres, índice y qué pasa cuando falta un objeto o
// falla el almacén. Lo que hace la base se prueba en media-export.db.test.ts.
import { crc32 } from 'node:zlib';

import { makeZip } from 'client-zip';
import { beforeEach, expect, it, vi } from 'vitest';

import type { MediaStore } from '@/lib/storage/media-store';

const db = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  updates: [] as { values: object; filters: unknown[][] }[],
  filters: [] as unknown[][],
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from(table: string) {
      const filters: unknown[][] = [];
      let values: object | null = null;
      let wanted: string[] | null = null;
      let range = [0, 999];
      const run = () => {
        db.filters.push(...filters);
        if (values) {
          db.updates.push({ values, filters });
          return { data: null, error: null };
        }
        const rows = db.rows.filter(
          (row) => !wanted || wanted.includes(row.message_id as string)
        );
        return { data: rows.slice(range[0], range[1] + 1), error: null };
      };
      const query: object = new Proxy(
        {},
        {
          get(_target, method: string) {
            if (method === 'then') {
              return (yes: (value: unknown) => unknown) =>
                Promise.resolve(run()).then(yes);
            }
            return (...args: unknown[]) => {
              if (method === 'update') values = args[0] as object;
              if (method === 'eq') filters.push([table, ...args]);
              if (method === 'in') wanted = args[1] as string[];
              if (method === 'range') range = args as number[];
              return query;
            };
          },
        }
      );
      return query;
    },
  }),
}));
vi.mock('@/lib/storage/inbound-media-state', () => ({
  accountTimeZone: async () => 'America/Lima',
}));
const warn = vi.hoisted(() => vi.fn());
vi.mock('@/lib/observability/log', () => ({
  log: { warn, error: vi.fn(), info: vi.fn() },
}));
const { mediaParts, safeName } = await import('./media-zip');

const ACCOUNT = '00000000-0000-4000-8000-0000000000aa';
const EXPORT = '00000000-0000-4000-8000-0000000000ee';
const id = (n: number) => `${n}${n}${n}${n}${n}${n}${n}${n}-0000-4000-8000-0`;

function row(
  n: number,
  name: string | null,
  extra: { type?: string; at?: string; text?: string } = {}
) {
  return {
    message_id: id(n),
    content_type: extra.type ?? 'image/jpeg',
    bytes: 3,
    messages: {
      created_at: extra.at ?? `2026-12-24T20:3${n}:00+00:00`,
      content_type: 'image',
      content_text: extra.text ?? null,
      conversation_id: `chat-${n}`,
      conversations: { contacts: { name, phone: '51900000000' } },
    },
  };
}

const gets: string[] = [];
function store(answer: (path: string) => Response | null = () => ok()) {
  return {
    get: async (path: string) => {
      gets.push(path);
      return answer(path);
    },
  } as unknown as MediaStore;
}
const ok = () => new Response('abc', { headers: { 'Content-Length': '3' } });

/** Lector mínimo de un ZIP sin comprimir: nombre y contenido, en orden. */
function unzip(zip: Buffer) {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  expect(end).toBeGreaterThanOrEqual(0);
  let at = zip.readUInt32LE(end + 16);
  return Array.from({ length: zip.readUInt16LE(end + 10) }, () => {
    const size = zip.readUInt32LE(at + 24);
    const nameLength = zip.readUInt16LE(at + 28);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.subarray(at + 46, at + 46 + nameLength).toString('utf8');
    const start =
      local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + size);
    expect(crc32(data)).toBe(zip.readUInt32LE(at + 16));
    at +=
      46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
    return { name, data: data.toString('utf8') };
  });
}

const zipOf = async (of: MediaStore, signal = new AbortController().signal) =>
  unzip(
    Buffer.from(
      await new Response(
        makeZip(mediaParts(ACCOUNT, EXPORT, of, signal))
      ).arrayBuffer()
    )
  );

beforeEach(() => {
  db.rows = [];
  db.updates = [];
  db.filters = [];
  gets.length = 0;
  warn.mockClear();
});

it.each([
  ['José Núñez', 'José Núñez'],
  ['a/b\\c:d*e?f"g<h>i|j', 'abcdefghij'],
  ['línea\n\u0000rota', 'línearota'],
  ['acabado. . ', 'acabado'],
  ['CON', 'otro'],
  ['com1.txt', 'otro'],
  ['Conrado', 'Conrado'],
  ['..', 'otro'],
  ['  ', 'otro'],
  ['', 'otro'],
  ['x'.repeat(80), 'x'.repeat(60)],
])('safeName(%j)', (text, expected) => {
  expect(safeName(text, 'otro')).toBe(expected);
});

it('nombra por mes, contacto, hora local e id, y acaba con el índice', async () => {
  db.rows = [
    row(2, null, { type: 'audio/ogg; codecs=opus' }),
    row(1, 'José/Núñez', {
      at: '2026-12-01T03:05:00+00:00',
      text: '=HYPERLINK("x")',
    }),
    row(3, 'CON', { type: 'application/x-raro' }),
  ];
  const files = await zipOf(store());

  expect(files.map((file) => file.name)).toEqual([
    '2026-11/JoséNúñez/2026-11-30 2205 11111111.jpg',
    '2026-12/51900000000/2026-12-24 1532 22222222.ogg',
    '2026-12/51900000000/2026-12-24 1533 33333333.bin',
    'indice.csv',
  ]);
  expect(files[0].data).toBe('abc');
  expect(gets).toEqual([1, 2, 3].map((n) => `account-${ACCOUNT}/${id(n)}`));
  const csv = files[3].data;
  expect(csv.startsWith('\uFEFF"archivo","fecha","contacto"')).toBe(true);
  expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
  expect(csv).toContain(
    '"2026-11/JoséNúñez/2026-11-30 2205 11111111.jpg","2026-11-30 22:05","José/Núñez","51900000000","chat-1"'
  );
  expect(db.filters).toContainEqual(['inbound_media', 'account_id', ACCOUNT]);
  expect(db.filters).toContainEqual(['inbound_media', 'export_id', EXPORT]);
});

it('un objeto que no existe queda como vencido y no entra', async () => {
  db.rows = [row(1, 'Ana'), row(2, 'Beto')];
  const files = await zipOf(
    store((path) => (path.endsWith(id(1)) ? null : ok()))
  );

  expect(files.map((file) => file.name)).toHaveLength(2);
  expect(files[1].data).not.toContain('Ana');
  expect(db.updates).toHaveLength(1);
  expect(db.updates[0].values).toEqual({
    status: 'expired',
    bytes: null,
    export_id: null,
  });
  expect(db.updates[0].filters).toContainEqual([
    'inbound_media',
    'account_id',
    ACCOUNT,
  ]);
  expect(warn).toHaveBeenCalledWith('media.object_missing', {
    accountId: ACCOUNT,
    messageId: id(1),
  });
});

it('un fallo del almacén corta el archivo', async () => {
  db.rows = [row(1, 'Ana')];
  await expect(
    zipOf(
      store(() => {
        throw new Error('almacén caído');
      })
    )
  ).rejects.toThrow('almacén caído');
});

it('pide cada objeto al consumirse y deja de pedir al cancelar', async () => {
  db.rows = [row(1, 'Ana'), row(2, 'Beto'), row(3, 'Caro')];
  const abort = new AbortController();
  const reader = makeZip(
    mediaParts(ACCOUNT, EXPORT, store(), abort.signal)
  ).getReader();
  await reader.read();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(gets).toHaveLength(1);
  abort.abort();
  // El cierre rechaza con el motivo de la cancelación.
  await reader.cancel().catch(() => {});
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(gets).toHaveLength(1);
});
