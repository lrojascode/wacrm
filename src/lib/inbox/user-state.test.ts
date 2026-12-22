import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Conversation } from '@/types';
import {
  applyChatStateRow,
  isArchived,
  isMarkedUnread,
  isPinned,
  pinnedCount,
  pinnedFirst,
  readChatStates,
  replaceChatStates,
  withChatState,
  writeChatState,
  type ChatStateRow,
  type ChatStates,
} from './user-state';

const at = (hour: number, minute = 0) =>
  new Date(Date.UTC(2026, 11, 16, hour, minute)).toISOString();
const state = (
  id: string,
  extra: Partial<ChatStateRow> = {}
): ChatStateRow => ({
  conversation_id: id,
  pinned_at: null,
  marked_unread_at: null,
  archived_at: null,
  updated_at: at(12, 0),
  ...extra,
});
const states = (...rows: ChatStateRow[]): ChatStates =>
  new Map(rows.map((item) => [item.conversation_id, item]));
const chat = (id: string) => ({ id }) as Conversation;
const signal = new AbortController().signal;

describe('withChatState', () => {
  it('adds, changes and removes, and returns the same map when nothing changes', () => {
    const pinned = state('A', { pinned_at: at(10) });
    const added = withChatState(states(), pinned);
    expect(added.get('A')).toEqual(pinned);

    const changed = withChatState(
      added,
      state('A', { pinned_at: at(11), updated_at: at(12, 1) })
    );
    expect(changed.get('A')!.pinned_at).toBe(at(11));

    expect(
      withChatState(changed, state('A', { updated_at: at(12, 2) })).has('A')
    ).toBe(false);

    expect(withChatState(added, { ...pinned })).toBe(added);
    expect(withChatState(states(), state('B'))).toEqual(new Map());
  });
});

describe('applyChatStateRow', () => {
  it('ignores a row older than the known one', () => {
    const known = states(
      state('A', { pinned_at: at(10), updated_at: at(12, 5) })
    );
    expect(
      applyChatStateRow(
        known,
        state('A', { pinned_at: at(9), updated_at: at(12, 4) })
      )
    ).toBe(known);
    const newer = applyChatStateRow(
      known,
      state('A', { pinned_at: at(9), updated_at: at(12, 6) })
    );
    expect(newer).not.toBe(known);
    expect(newer.get('A')!.pinned_at).toBe(at(9));
  });
});

describe('replaceChatStates', () => {
  it('keeps what has a change on its way', () => {
    const local = state('X', { marked_unread_at: at(12, 3) });
    const current = states(local);
    expect(replaceChatStates(current, [], new Set(['X'])).get('X')).toBe(local);
    expect(replaceChatStates(current, [], new Set()).has('X')).toBe(false);
    expect(replaceChatStates(current, [local], new Set())).toBe(current);
  });
});

describe('pinnedFirst', () => {
  it('puts the last pinned on top and keeps the order of the rest', () => {
    const map = states(
      state('A', { pinned_at: at(10) }),
      state('B', { pinned_at: at(11) }),
      state('C', { pinned_at: at(9) })
    );
    const { pinned, rest } = pinnedFirst(
      [chat('A'), chat('x'), chat('B'), chat('y'), chat('C')],
      map
    );
    expect(pinned.map((item) => item.id)).toEqual(['B', 'A', 'C']);
    expect(rest.map((item) => item.id)).toEqual(['x', 'y']);

    const rows = [chat('x'), chat('y')];
    expect(pinnedFirst(rows, states()).rest).toBe(rows);

    const tie = states(
      state('b', { pinned_at: at(10) }),
      state('a', { pinned_at: at(10) })
    );
    expect(
      pinnedFirst([chat('b'), chat('a')], tie).pinned.map((item) => item.id)
    ).toEqual(['a', 'b']);
  });
});

describe('pinnedCount, isPinned and isMarkedUnread', () => {
  it('read the map', () => {
    const map = states(
      state('P', { pinned_at: at(10) }),
      state('M', { marked_unread_at: at(10) }),
      state('PM', { pinned_at: at(10), marked_unread_at: at(10) })
    );
    expect(pinnedCount(map)).toBe(2);
    expect([
      isPinned(map, 'P'),
      isPinned(map, 'M'),
      isPinned(map, 'PM'),
      isPinned(map, 'Z'),
    ]).toEqual([true, false, true, false]);
    expect([
      isMarkedUnread(map, 'P'),
      isMarkedUnread(map, 'M'),
      isMarkedUnread(map, 'PM'),
    ]).toEqual([false, true, true]);
  });
});

describe('writeChatState', () => {
  const client = (answer: unknown, calls: unknown[][] = []) =>
    ({
      rpc: async (...args: unknown[]) => {
        calls.push(args);
        return answer;
      },
    }) as unknown as SupabaseClient;

  it('translates the answers', async () => {
    const calls: unknown[][] = [];
    const row = state('A', { pinned_at: at(10) });
    const ok = await writeChatState(
      client({ data: { ok: true, ...row } }, calls),
      'A',
      { pinned: true }
    );
    expect(ok).toEqual({ ok: true, row });
    expect(calls[0]).toEqual([
      'set_conversation_user_state',
      { p_conversation_id: 'A', p_pinned: true, p_marked_unread: null },
    ]);
    await writeChatState(client({ data: { ok: true, ...row } }, calls), 'A', {
      archived: true,
    });
    expect(calls[1]).toEqual([
      'set_conversation_user_state',
      {
        p_conversation_id: 'A',
        p_pinned: null,
        p_marked_unread: null,
        p_archived: true,
      },
    ]);
    expect(
      await writeChatState(
        client({ data: { ok: false, reason: 'pin_limit' } }),
        'A',
        { pinned: true }
      )
    ).toEqual({
      ok: false,
      reason: 'pin_limit',
    });
    expect(
      await writeChatState(client({ error: { code: '42501' } }), 'A', {})
    ).toEqual({
      ok: false,
      reason: 'failed',
    });
    expect(await writeChatState(client({ data: null }), 'A', {})).toEqual({
      ok: false,
      reason: 'failed',
    });
  });
});

describe('readChatStates', () => {
  const client = (answer: unknown) =>
    ({
      rpc: () => ({ abortSignal: async () => answer }),
    }) as unknown as SupabaseClient;

  it('does not invent anything', async () => {
    const row = state('A', { pinned_at: at(10) });
    expect(
      await readChatStates(client({ data: { rows: [row] } }), signal)
    ).toEqual([row]);
    expect(await readChatStates(client({ data: [] }), signal)).toBeNull();
    expect(
      await readChatStates(client({ error: new Error('x') }), signal)
    ).toBeNull();
  });
});

describe('isArchived', () => {
  const talk = (id: string, last: string | null) =>
    ({ id, last_message_at: last }) as Conversation;

  it('archived until a newer message arrives', () => {
    const map = states(state('A', { archived_at: at(10) }));
    expect(isArchived(map, talk('A', at(9)))).toBe(true);
    expect(isArchived(map, talk('A', at(10)))).toBe(true);
    expect(isArchived(map, talk('A', null))).toBe(true);
    expect(isArchived(map, talk('A', at(10, 1)))).toBe(false);
    expect(isArchived(map, talk('B', at(9)))).toBe(false);
    expect(isArchived(states(state('A')), talk('A', at(9)))).toBe(false);
  });

  it('a row that only archives is kept', () => {
    const row = state('A', { archived_at: at(10) });
    expect(withChatState(states(), row).get('A')).toEqual(row);
  });
});
