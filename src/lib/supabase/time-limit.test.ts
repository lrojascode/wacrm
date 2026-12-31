import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AUTH_LIMIT_MS,
  DATA_LIMIT_MS,
  fetchForSession,
  fetchWithin,
} from './time-limit';

const BASE = 'http://127.0.0.1:54321';

/** Supabase sin contestar: solo termina si alguien corta la petición. */
const sinRespuesta = vi.fn(
  (_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      if (signal?.aborted) reject(signal.reason);
      signal?.addEventListener('abort', () => reject(signal.reason));
    })
);

/** Cómo va una petición: pendiente, o el nombre del error con el que terminó. */
function seguir(promesa: Promise<unknown>) {
  const estado = { valor: 'pendiente' };
  promesa.then(
    () => (estado.valor = 'contestada'),
    (error: Error) => (estado.valor = error.name)
  );
  return estado;
}

beforeEach(() => {
  vi.useFakeTimers();
  sinRespuesta.mockClear();
  vi.stubGlobal('fetch', sinRespuesta);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('fetchForSession: toda petición termina', () => {
  it.each([
    ['datos', '/rest/v1/conversations?select=*', DATA_LIMIT_MS],
    ['función', '/rest/v1/rpc/pipeline_board', DATA_LIMIT_MS],
    ['sesión', '/auth/v1/token?grant_type=refresh_token', AUTH_LIMIT_MS],
    [
      'datos con un filtro que nombra un archivo',
      '/rest/v1/messages?url=eq./storage/v1/a',
      DATA_LIMIT_MS,
    ],
  ])(
    '%s: acaba en AbortError al cumplirse su plazo',
    async (_nombre, ruta, plazo) => {
      const estado = seguir(fetchForSession(BASE + ruta));
      await vi.advanceTimersByTimeAsync(plazo - 1);
      expect(estado.valor).toBe('pendiente');
      await vi.advanceTimersByTimeAsync(1);
      // Por el nombre: supabase-js repite cualquier otro fallo de lectura.
      expect(estado.valor).toBe('AbortError');
    }
  );

  it('la subida de un archivo no tiene plazo', async () => {
    const estado = seguir(
      fetchForSession(`${BASE}/storage/v1/object/media/a.mp4`, {
        method: 'POST',
      })
    );
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(estado.valor).toBe('pendiente');
  });
});

describe('fetchWithin', () => {
  it('respeta la cancelación de quien llama, antes y durante la petición', async () => {
    const quien = new AbortController();
    const durante = seguir(fetchWithin(1000, BASE, { signal: quien.signal }));
    quien.abort(new DOMException('cancelada', 'AbortError'));
    const despues = seguir(fetchWithin(1000, BASE, { signal: quien.signal }));
    await vi.advanceTimersByTimeAsync(0);
    expect([durante.valor, despues.valor]).toEqual([
      'AbortError',
      'AbortError',
    ]);
  });

  it('devuelve la respuesta que llega a tiempo', async () => {
    vi.stubGlobal('fetch', async () => new Response('hola'));
    await expect((await fetchWithin(1000, BASE)).text()).resolves.toBe('hola');
  });
});
