import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { fetchMessageSearch } from '@/lib/inbox/message-search';
import { useMessageSearch } from './use-message-search';

vi.mock('@/lib/inbox/message-search', async (original) => ({
  ...(await original<typeof import('@/lib/inbox/message-search')>()),
  fetchMessageSearch: vi.fn(),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

it('espera la escritura y pide la siguiente página con su cursor', async () => {
  vi.useFakeTimers();
  const cursor = { at: '2026-01-01T00:00:00Z', id: 'uno' };
  const first = { hits: [], chats: [], has_more: true, next_cursor: cursor };
  vi.mocked(fetchMessageSearch)
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce({ ...first, has_more: false, next_cursor: null });
  const view = renderHook(({ text }) => useMessageSearch(text, true), {
    initialProps: { text: 'ab' },
  });
  expect(view.result.current.status).toBe('short');
  view.rerender({ text: 'ana' });
  await act(() => vi.advanceTimersByTimeAsync(249));
  expect(fetchMessageSearch).not.toHaveBeenCalled();
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(fetchMessageSearch).toHaveBeenCalledWith(
    { q: 'ana' },
    expect.anything()
  );
  await act(async () => view.result.current.loadMore());
  expect(fetchMessageSearch).toHaveBeenLastCalledWith(
    { q: 'ana', cursor },
    expect.anything()
  );
  expect(view.result.current.hasMore).toBe(false);
});
