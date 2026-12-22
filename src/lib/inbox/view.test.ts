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
const chat = (
  unread_count: number,
  status = 'open',
  last_message_at = '2026-12-16T11:00:00Z'
) =>
  ({
    id: 'A',
    status,
    unread_count,
    last_message_at,
    last_message_text: 'Pedido 7731',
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
        archived_at: null,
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

describe('matchesView with archived chats', () => {
  const archived = states({ archived_at: '2026-12-16T12:00:00Z' });
  const viewer = { hasAi: false, chatStates: archived };

  it('hides it from every list but «Archivados»', () => {
    for (const filter of ['all', 'open', 'unread'] as const)
      expect(matchesView(chat(3), view(filter), viewer)).toBe(false);
    expect(matchesView(chat(3), view('archived'), viewer)).toBe(true);
  });

  it('«Archivados» only has what this person archived', () => {
    expect(matchesView(chat(0), view('archived'), { hasAi: false })).toBe(
      false
    );
  });

  it('a newer message brings it back', () => {
    const later = chat(1, 'open', '2026-12-16T12:00:01Z');
    expect(matchesView(later, view('all'), viewer)).toBe(true);
    expect(matchesView(later, view('archived'), viewer)).toBe(false);
  });

  it('a search in «Todas» finds it too', () => {
    const search = { ...view('all'), search: '7731' } as InboxView;
    expect(matchesView(chat(0), search, viewer)).toBe(true);
    const open = { ...view('open'), search: '7731' } as InboxView;
    expect(matchesView(chat(0), open, viewer)).toBe(false);
  });
});
