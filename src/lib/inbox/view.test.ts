import { describe, expect, it } from 'vitest';
import type { Conversation } from '@/types';
import type { InboxView } from './store';
import type { ChatStateRow, ChatStates } from './user-state';
import { matchesView } from './view';

const view = (filter: InboxView['filter']) =>
  ({
    filter,
    queue: 'all',
    oldestFirst: false,
    unreplied: false,
    search: '',
    selectedTagIds: [],
    selectedCompany: null,
  }) as unknown as InboxView;
const chat = (unread_count: number, status = 'open') =>
  ({
    id: 'A',
    status,
    unread_count,
    contact: { id: 'c', name: 'A' },
  }) as unknown as Conversation;
const states = (extra: Partial<ChatStateRow>): ChatStates =>
  new Map([
    [
      'A',
      {
        conversation_id: 'A',
        pinned_at: null,
        marked_unread_at: null,
        updated_at: '2026-12-16T12:00:00Z',
        ...extra,
      },
    ],
  ]);
const mark = states({ marked_unread_at: '2026-12-16T12:00:00Z' });

describe('matchesView with what this person marked', () => {
  it('counts a mark as unread in the unread filter', () => {
    expect(matchesView(chat(0), view('unread'), { hasAi: false })).toBe(false);
    expect(
      matchesView(chat(0), view('unread'), { hasAi: false, chatStates: mark })
    ).toBe(true);
  });

  it('does not count a pinned chat without a mark', () => {
    const pinned = states({ pinned_at: '2026-12-16T12:00:00Z' });
    expect(
      matchesView(chat(0), view('unread'), { hasAi: false, chatStates: pinned })
    ).toBe(false);
  });

  it('works as before without states', () => {
    expect(matchesView(chat(2), view('unread'), { hasAi: false })).toBe(true);
  });

  it('leaves the other filters alone', () => {
    for (const filter of ['all', 'closed'] as const) {
      const row = chat(0, 'closed');
      expect(
        matchesView(row, view(filter), { hasAi: false, chatStates: mark })
      ).toBe(matchesView(row, view(filter), { hasAi: false }));
    }
  });
});
