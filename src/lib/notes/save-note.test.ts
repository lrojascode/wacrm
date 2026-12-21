import { afterEach, describe, expect, it, vi } from 'vitest';
import { saveContactNote } from './save-note';

const note = { id: 'n1', note_text: 'hola' };
const respond = (status: number, body?: unknown) =>
  vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  });

afterEach(() => vi.unstubAllGlobals());

describe('saveContactNote', () => {
  it('envía el texto a la ruta del contacto', async () => {
    const fetchMock = respond(201, { note });
    vi.stubGlobal('fetch', fetchMock);
    await saveContactNote('c1', 'hola');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/contacts/c1/notes');
    expect(init.method).toBe('POST');
    expect(init.body).toBe(JSON.stringify({ text: 'hola' }));
  });

  it('traduce la respuesta', async () => {
    vi.stubGlobal(
      'fetch',
      respond(201, {
        note,
        mentions: { notified: ['a'], skipped: ['b'], failed: true },
      })
    );
    expect(await saveContactNote('c1', 'hola')).toEqual({
      ok: true,
      note,
      notified: ['a'],
      skipped: ['b'],
      mentionsFailed: true,
    });
  });

  it('dice cuando hay demasiadas menciones', async () => {
    vi.stubGlobal('fetch', respond(422, {}));
    expect(await saveContactNote('c1', 'x')).toEqual({
      ok: false,
      reason: 'too_many_mentions',
    });
  });

  it.each([500, 403])('cualquier otro fallo (%s)', async (status) => {
    vi.stubGlobal('fetch', respond(status, {}));
    expect(await saveContactNote('c1', 'x')).toEqual({
      ok: false,
      reason: 'failed',
    });
  });

  it('si fetch rechaza', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('red')));
    expect(await saveContactNote('c1', 'x')).toEqual({
      ok: false,
      reason: 'failed',
    });
  });
});
