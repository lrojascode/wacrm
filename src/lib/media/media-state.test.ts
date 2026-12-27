import { afterEach, describe, expect, it, vi } from 'vitest';

import { mediaState } from './media-state';

const URL_OF_FILE = '/api/whatsapp/media/abc';
const request = vi.fn<typeof fetch>();
const answer = (status: number, state?: string) =>
  request.mockResolvedValue(
    new Response(null, {
      status,
      headers: state ? { 'X-Media-State': state } : {},
    })
  );

vi.stubGlobal('fetch', request);
afterEach(() => request.mockReset());

describe('mediaState', () => {
  it.each(['released', 'not_saved'] as const)('lee %s', async (state) => {
    answer(410, state);
    expect(await mediaState(URL_OF_FILE)).toBe(state);
    expect(request).toHaveBeenCalledWith(URL_OF_FILE, { method: 'HEAD' });
  });

  it.each([
    [200, undefined],
    [500, undefined],
    [410, 'otra cosa'],
  ])('con %i y %s no dice nada', async (status, state) => {
    answer(status, state);
    expect(await mediaState(URL_OF_FILE)).toBeNull();
  });

  it('sin respuesta no dice nada', async () => {
    request.mockRejectedValue(new Error('offline'));
    expect(await mediaState(URL_OF_FILE)).toBeNull();
  });

  it('no pregunta por una dirección que no es de esta aplicación', async () => {
    expect(await mediaState('https://example.com/foto.jpg')).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });
});
