import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  fetchMessageSearch,
  type MessageSearchResponse,
} from '@/lib/inbox/message-search';
import { useThreadSearch } from './use-thread-search';

vi.mock('@/lib/inbox/message-search', async (original) => ({
  ...(await original<typeof import('@/lib/inbox/message-search')>()),
  fetchMessageSearch: vi.fn(),
}));
afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});

it('espera a que dejen de escribir y descarta la respuesta del chat anterior', async () => {
  vi.useFakeTimers();
  const signal: AbortSignal[] = [];
  let first: (response: MessageSearchResponse) => void = () => {};
  const answer = { hits: [], chats: [], has_more: false, next_cursor: null };
  vi.mocked(fetchMessageSearch)
    .mockImplementationOnce((_query, abort) => {
      if (abort) signal.push(abort);
      return new Promise((resolve) => {
        first = resolve;
      });
    })
    .mockResolvedValueOnce(answer);
  const onReady = vi.fn();
  const hook = renderHook(
    ({ chat, query }) => useThreadSearch(chat, query, true, onReady),
    {
      initialProps: { chat: 'uno', query: 'a' },
    }
  );
  expect(hook.result.current.status).toBe('short');
  hook.rerender({ chat: 'uno', query: 'ana' });
  await act(() => vi.advanceTimersByTimeAsync(249));
  expect(fetchMessageSearch).not.toHaveBeenCalled();
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(fetchMessageSearch).toHaveBeenCalledTimes(1);
  hook.rerender({ chat: 'dos', query: 'ana' });
  expect(signal[0].aborted).toBe(true);
  await act(async () => first(answer));
  expect(onReady).not.toHaveBeenCalled();
  await act(() => vi.advanceTimersByTimeAsync(250));
  expect(onReady).toHaveBeenCalledTimes(1);
  expect(hook.result.current.status).toBe('ready');
});
