'use client';

import { useEffect, useRef, useState } from 'react';
import {
  fetchMessageSearch,
  MessageSearchError,
  normalizeSearchQuery,
  searchQueryProblem,
  type MessageSearchChat,
  type MessageSearchCursor,
  type MessageSearchErrorCode,
  type MessageSearchHit,
} from '@/lib/inbox/message-search';
import { SEARCH_PAUSE_MS } from '@/lib/inbox/store';

export type MessageSearchStatus = 'short' | 'loading' | 'ready' | 'error';
export interface MessageSearchState {
  status: MessageSearchStatus;
  errorCode: MessageSearchErrorCode | null;
  /** Newest first, every page read so far. */
  hits: MessageSearchHit[];
  /** By conversation id. */
  chats: ReadonlyMap<string, MessageSearchChat>;
  hasMore: boolean;
  loadingMore: boolean;
  /** The next page failed; what was read stays. */
  moreFailed: boolean;
  loadMore: () => void;
  retry: () => void;
}

interface Answer {
  key: string;
  hits: MessageSearchHit[];
  chats: Map<string, MessageSearchChat>;
  cursor: MessageSearchCursor | null;
  errorCode: MessageSearchErrorCode | null;
  loadingMore: boolean;
  moreFailed: boolean;
}
const NONE: MessageSearchHit[] = [];
const NO_CHATS: ReadonlyMap<string, MessageSearchChat> = new Map();
const codeOf = (reason: unknown): MessageSearchErrorCode =>
  reason instanceof MessageSearchError ? reason.code : 'failed';

/** Messages of every chat that contain what was typed, a page at a time. */
export function useMessageSearch(
  query: string,
  enabled: boolean
): MessageSearchState {
  const text = normalizeSearchQuery(query);
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const key =
    enabled && searchQueryProblem(text, 'all') === null
      ? `${text}\n${attempt}`
      : null;
  const more = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetchMessageSearch({ q: text }, controller.signal).then(
        (response) => {
          if (controller.signal.aborted) return;
          setAnswer({
            key,
            hits: response.hits,
            chats: new Map(response.chats.map((chat) => [chat.id, chat])),
            cursor: response.next_cursor,
            errorCode: null,
            loadingMore: false,
            moreFailed: false,
          });
        },
        (reason) => {
          if (controller.signal.aborted) return;
          setAnswer({
            key,
            hits: NONE,
            chats: new Map(),
            cursor: null,
            errorCode: codeOf(reason),
            loadingMore: false,
            moreFailed: false,
          });
        }
      );
    }, SEARCH_PAUSE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
      // The next page of the previous text is of no use either.
      more.current?.abort();
      more.current = null;
    };
  }, [key, text]);

  const current = answer && answer.key === key ? answer : null;

  const loadMore = () => {
    if (!current || current.errorCode || !current.cursor || current.loadingMore)
      return;
    const controller = new AbortController();
    if (more.current) return;
    more.current = controller;
    const asked = current.key;
    setAnswer((value) =>
      value?.key === asked
        ? { ...value, loadingMore: true, moreFailed: false }
        : value
    );
    fetchMessageSearch(
      { q: text, cursor: current.cursor },
      controller.signal
    ).then(
      (response) => {
        if (controller.signal.aborted) return;
        more.current = null;
        setAnswer((value) => {
          if (value?.key !== asked) return value;
          const known = new Set(value.hits.map((hit) => hit.id));
          const chats = new Map(value.chats);
          for (const chat of response.chats) chats.set(chat.id, chat);
          return {
            ...value,
            hits: [
              ...value.hits,
              ...response.hits.filter((hit) => !known.has(hit.id)),
            ],
            chats,
            cursor: response.next_cursor,
            loadingMore: false,
          };
        });
      },
      () => {
        if (controller.signal.aborted) return;
        more.current = null;
        setAnswer((value) =>
          value?.key === asked
            ? { ...value, loadingMore: false, moreFailed: true }
            : value
        );
      }
    );
  };

  const retry = () => setAttempt((count) => count + 1);
  return {
    status: !key
      ? 'short'
      : !current
        ? 'loading'
        : current.errorCode
          ? 'error'
          : 'ready',
    errorCode: current?.errorCode ?? null,
    hits: current?.hits ?? NONE,
    chats: current?.chats ?? NO_CHATS,
    hasMore: !!current?.cursor,
    loadingMore: current?.loadingMore ?? false,
    moreFailed: current?.moreFailed ?? false,
    loadMore,
    retry,
  };
}
