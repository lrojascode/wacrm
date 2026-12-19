import { afterEach, expect, it, vi } from 'vitest';
import {
  invalidateQuickReplies,
  loadQuickReplies,
  resetQuickRepliesStore,
} from './store';

afterEach(() => {
  resetQuickRepliesStore();
  vi.unstubAllGlobals();
});
it('comparte una carga por empresa y refresca tras cambiar las respuestas', async () => {
  const fetch = vi.fn(async () => Response.json({ quick_replies: [] }));
  vi.stubGlobal('fetch', fetch);
  const first = loadQuickReplies('empresa-a');
  expect(loadQuickReplies('empresa-a')).toBe(first);
  await first;
  await loadQuickReplies('empresa-a');
  expect(fetch).toHaveBeenCalledTimes(1);

  invalidateQuickReplies();
  await loadQuickReplies('empresa-a');
  expect(fetch).toHaveBeenCalledTimes(2);
});
it('conserva la petición nueva si se vuelve a una empresa con una petición anterior activa', async () => {
  let resolve!: (value: Response) => void;
  const fetch = vi
    .fn()
    .mockReturnValueOnce(
      new Promise<Response>((done) => {
        resolve = done;
      })
    )
    .mockResolvedValueOnce(Response.json({ quick_replies: [] }))
    .mockResolvedValueOnce(Response.json({ quick_replies: [] }));
  vi.stubGlobal('fetch', fetch);

  const old = loadQuickReplies('empresa-a');
  await loadQuickReplies('empresa-b');
  await loadQuickReplies('empresa-a');
  resolve(Response.json({ quick_replies: [] }, { status: 500 }));
  await old;

  await loadQuickReplies('empresa-a');
  expect(fetch).toHaveBeenCalledTimes(3);
});
