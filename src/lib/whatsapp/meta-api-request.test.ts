import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { metaDownload } from './meta-api-request';

const AUTH = { Authorization: 'Bearer tok' };
const FILE = 'https://lookaside.fbsbx.com/file';
const fetchMock = vi.fn();

const redirect = (location: string, status = 302) =>
  new Response('se cancela', { status, headers: { location } });
const text = async (body: ReadableStream<Uint8Array>) =>
  new Response(body).text();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('descarga de un archivo de Meta', () => {
  it('no pide nada a un servidor que no es de Meta', async () => {
    await expect(
      metaDownload('https://example.com/file?secreto=1', AUTH)
    ).rejects.toThrow(/not on a Meta file server/);
    expect(fetchMock).not.toHaveBeenCalled();
    const logged = vi.mocked(console.warn).mock.calls.join(' ');
    expect(logged).toContain('example.com');
    expect(logged).not.toContain('secreto');
    expect(logged).not.toContain('tok');
  });

  it.each([301, 302, 303, 307, 308])(
    'sigue una redirección %s a Meta y conserva Range',
    async (status) => {
      fetchMock
        .mockResolvedValueOnce(
          redirect('https://scontent.fbcdn.net/otro', status)
        )
        .mockResolvedValueOnce(new Response('archivo'));

      const { body } = await metaDownload(FILE, AUTH, {
        range: 'bytes=0-1',
        total: 7,
      });

      expect(await text(body)).toBe('ar');
      expect(fetchMock).toHaveBeenCalledTimes(2);
      const [url, init] = fetchMock.mock.calls[1];
      expect(String(url)).toBe('https://scontent.fbcdn.net/otro');
      expect(init).toMatchObject({
        redirect: 'manual',
        headers: { ...AUTH, Range: 'bytes=0-1' },
      });
      expect(fetchMock.mock.calls[0][1]).toMatchObject({ redirect: 'manual' });
    }
  );

  it('rechaza la redirección a otro servidor sin pedirlo', async () => {
    fetchMock.mockResolvedValueOnce(redirect('https://example.com/otro'));

    await expect(metaDownload(FILE, AUTH)).rejects.toThrow(
      /not on a Meta file server/
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('sigue como máximo tres redirecciones', async () => {
    fetchMock.mockImplementation(async () => redirect(FILE));

    await expect(metaDownload(FILE, AUTH)).rejects.toThrow(
      /Media download failed: 302/
    );
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});
