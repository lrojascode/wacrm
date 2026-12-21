import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import {
  loadMentionMembers,
  resetMentionMembers,
  useMentionMembers,
  type MentionMember,
} from './mention-members';

const ana: MentionMember = {
  user_id: 'a',
  full_name: 'Ana',
  avatar_url: null,
  mentionable: true,
};
const ok = () =>
  vi
    .fn()
    .mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ members: [ana] }),
    });

beforeEach(() => {
  vi.useFakeTimers();
  resetMentionMembers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('loadMentionMembers', () => {
  it('carga y publica', async () => {
    vi.stubGlobal('fetch', ok());
    const { result } = renderHook(() => useMentionMembers());
    await act(async () => loadMentionMembers('u:a'));
    expect(result.current.status).toBe('ready');
    expect(result.current.items).toEqual([ana]);
  });

  it('dos peticiones a la vez son una', async () => {
    const fetchMock = ok();
    vi.stubGlobal('fetch', fetchMock);
    await act(async () => {
      await Promise.all([loadMentionMembers('u:a'), loadMentionMembers('u:a')]);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('no vuelve a pedir antes de un minuto', async () => {
    const fetchMock = ok();
    vi.stubGlobal('fetch', fetchMock);
    await act(async () => loadMentionMembers('u:a'));
    await act(async () => loadMentionMembers('u:a'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 61_000);
    await act(async () => loadMentionMembers('u:a'));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('un fallo se dice', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue({ ok: false, status: 500, json: async () => ({}) })
    );
    const { result } = renderHook(() => useMentionMembers());
    await act(async () => loadMentionMembers('u:a'));
    expect(result.current.status).toBe('error');
  });

  it('otra persona empieza de cero', async () => {
    vi.stubGlobal('fetch', ok());
    const { result } = renderHook(() => useMentionMembers());
    await act(async () => loadMentionMembers('u:a'));
    let pending: Promise<void> = Promise.resolve();
    act(() => {
      pending = loadMentionMembers('otro:a');
    });
    expect(result.current.status).toBe('loading');
    expect(result.current.items).toEqual([]);
    expect(result.current.key).toBe('otro:a');
    await act(async () => pending);
  });
});
