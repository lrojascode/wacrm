import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MediaStoreError, mediaLimitBytes, mediaStore } from './media-store';

const ENDPOINT = 'https://acct.r2.cloudflarestorage.com';
const PATH =
  'account-11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222';
const ENV = {
  MEDIA_S3_ENDPOINT: ENDPOINT,
  MEDIA_S3_BUCKET: 'files',
  MEDIA_S3_ACCESS_KEY_ID: 'key-id-synthetic',
  MEDIA_S3_SECRET_ACCESS_KEY: 'secret-synthetic',
};
const fetchMock = vi.fn<(request: Request) => Promise<Response>>();

beforeEach(() => {
  for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
  vi.stubEnv('MEDIA_S3_REGION', '');
  vi.stubEnv('MEDIA_LIMIT_GB', '');
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => new Response(null));
  vi.stubGlobal('fetch', (input: string, init: RequestInit) =>
    fetchMock(new Request(input, init))
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const sent = () => fetchMock.mock.calls[0][0];
const store = () => mediaStore()!;
const signal = () => new AbortController().signal;

describe('almacén de archivos', () => {
  it.each(Object.keys(ENV))('no hay almacén sin %s', (name) => {
    vi.stubEnv(name, '');
    expect(mediaStore()).toBeNull();
  });

  it('sube como bytes opacos a <endpoint>/<bucket>/<ruta>', async () => {
    await store().put(PATH, new Blob(['abc'], { type: 'text/html' }), signal());

    expect(sent().url).toBe(`${ENDPOINT}/files/${PATH}`);
    expect(sent().method).toBe('PUT');
    expect(sent().headers.get('Content-Type')).toBe('application/octet-stream');
    expect(sent().headers.get('X-Amz-Content-Sha256')).toBe('UNSIGNED-PAYLOAD');
    expect(sent().headers.get('Authorization')).toContain(
      '/auto/s3/aws4_request'
    );
    expect(await sent().text()).toBe('abc');
  });

  it('usa la región que se le indique', async () => {
    vi.stubEnv('MEDIA_S3_REGION', 'eu-test-1');
    await store().delete(PATH, signal());
    expect(sent().headers.get('Authorization')).toContain(
      '/eu-test-1/s3/aws4_request'
    );
  });

  it('hace una sola petición ante un 503: los reintentos son de la cola', async () => {
    fetchMock.mockImplementation(
      async () => new Response('<Code>SlowDown</Code>', { status: 503 })
    );

    await expect(
      store().put(PATH, new Blob(['a']), signal())
    ).rejects.toMatchObject({
      status: 503,
      code: 'SlowDown',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('un objeto que no existe es null al leer y correcto al borrar', async () => {
    fetchMock.mockImplementation(
      async () => new Response('<Code>NoSuchKey</Code>', { status: 404 })
    );

    expect(await store().get(PATH, null, signal())).toBeNull();
    await expect(store().delete(PATH, signal())).resolves.toBeUndefined();
    await expect(
      store().put(PATH, new Blob(['a']), signal())
    ).rejects.toBeInstanceOf(MediaStoreError);
  });

  it('pide solo la parte', async () => {
    fetchMock.mockImplementation(
      async () => new Response('bc', { status: 206 })
    );

    const response = await store().get(PATH, { start: 1, end: 2 }, signal());

    expect(sent().headers.get('Range')).toBe('bytes=1-2');
    expect(response?.status).toBe(206);
    expect(await response!.text()).toBe('bc');
  });

  it.each([
    [
      'subir',
      (abort: AbortSignal) => store().put(PATH, new Blob(['a']), abort),
    ],
    ['borrar', (abort: AbortSignal) => store().delete(PATH, abort)],
  ])(
    'la petición de %s lleva la señal y se corta al abortarla',
    async (_label, call) => {
      fetchMock.mockImplementation(
        (request) =>
          new Promise((_resolve, reject) => {
            request.signal.addEventListener('abort', () =>
              reject(request.signal.reason)
            );
          })
      );
      const stop = new AbortController();
      const pending = expect(call(stop.signal)).rejects.toThrow(
        'tiempo agotado'
      );
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
      stop.abort(new Error('tiempo agotado'));

      await pending;
      expect(sent().signal.aborted).toBe(true);
    }
  );

  it('sin parte no manda Range', async () => {
    await store().get(PATH, null, signal());
    expect(sent().headers.has('Range')).toBe(false);
  });

  it.each(['../x', 'account-1/2', `${PATH}/extra`, `${PATH}?acl`, ''])(
    'rechaza la ruta %j sin pedir nada',
    async (path) => {
      await expect(
        store().put(path, new Blob(['a']), signal())
      ).rejects.toThrow();
      await expect(store().get(path, null, signal())).rejects.toThrow();
      await expect(store().delete(path, signal())).rejects.toThrow();
      await expect(store().signedUrl(path)).rejects.toThrow();
      expect(fetchMock).not.toHaveBeenCalled();
    }
  );

  it('el error no lleva la clave ni la firma', async () => {
    fetchMock.mockImplementation(
      async () => new Response('<Code>AccessDenied</Code>', { status: 403 })
    );

    const error = await store()
      .delete(PATH, signal())
      .then(
        () => null,
        (failure: Error) => failure
      );

    const text = `${error!.message} ${JSON.stringify(error)} ${error!.stack}`;
    expect(text).toContain('AccessDenied');
    for (const secret of [
      'key-id-synthetic',
      'secret-synthetic',
      'Signature',
      'X-Amz',
    ]) {
      expect(text).not.toContain(secret);
    }
  });

  it('la dirección firmada caduca en 60 segundos y no hace peticiones', async () => {
    const url = new URL(await store().signedUrl(PATH));

    expect(url.origin + url.pathname).toBe(`${ENDPOINT}/files/${PATH}`);
    expect(url.searchParams.get('X-Amz-Expires')).toBe('60');
    expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
    expect(url.href).not.toContain('secret-synthetic');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('tope de la instalación', () => {
  it.each([
    ['', 5_000_000_000],
    ['0.5', 500_000_000],
    ['9', 9_000_000_000],
    ['0', 5_000_000_000],
    ['-1', 5_000_000_000],
    ['mucho', 5_000_000_000],
    ['Infinity', 5_000_000_000],
  ])('MEDIA_LIMIT_GB=%j son %d bytes', (value, bytes) => {
    vi.stubEnv('MEDIA_LIMIT_GB', value);
    expect(mediaLimitBytes()).toBe(bytes);
  });
});
