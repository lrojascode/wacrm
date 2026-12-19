'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchMessageSearch,
  MessageSearchError,
  normalizeSearchQuery,
  searchQueryProblem,
  type MessageSearchErrorCode,
  type MessageSearchHit,
} from '@/lib/inbox/message-search';
import { SEARCH_PAUSE_MS } from '@/lib/inbox/store';

export type ThreadSearchStatus =
  'idle' | 'short' | 'loading' | 'ready' | 'error';
export interface ThreadSearch {
  status: ThreadSearchStatus;
  /** Only with status 'error'. */
  errorCode: MessageSearchErrorCode | null;
  /** Newest first. Empty while loading. */
  hits: MessageSearchHit[];
  /** There are more than CHAT_SEARCH_LIMIT. */
  capped: boolean;
  retry: () => void;
}

interface Answer {
  key: string;
  hits: MessageSearchHit[];
  capped: boolean;
  errorCode: MessageSearchErrorCode | null;
}
/** Same array every time: the thread memoises on it. */
const NONE: MessageSearchHit[] = [];

/** Matches of what was typed inside one chat, asked for after a pause. */
export function useThreadSearch(
  conversationId: string | undefined,
  query: string,
  enabled: boolean,
  /** Called once per answer, outside render. */
  onReady?: (hits: MessageSearchHit[]) => void
): ThreadSearch {
  const text = normalizeSearchQuery(query);
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const asking =
    enabled && !!conversationId && searchQueryProblem(text, 'chat') === null;
  const key = asking ? `${conversationId}\n${text}\n${attempt}` : null;

  const [previousKey, setPreviousKey] = useState(key);
  if (key !== previousKey) {
    setPreviousKey(key);
    setAnswer(null);
  }

  const latest = useRef(onReady);
  useEffect(() => {
    latest.current = onReady;
  });

  useEffect(() => {
    if (!key || !conversationId) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetchMessageSearch(
        { q: text, conversation: conversationId },
        controller.signal
      ).then(
        (response) => {
          if (controller.signal.aborted) return;
          setAnswer({
            key,
            hits: response.hits,
            capped: response.has_more,
            errorCode: null,
          });
          latest.current?.(response.hits);
        },
        (reason) => {
          if (controller.signal.aborted) return;
          setAnswer({
            key,
            hits: NONE,
            capped: false,
            errorCode:
              reason instanceof MessageSearchError ? reason.code : 'failed',
          });
        }
      );
    }, SEARCH_PAUSE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key, conversationId, text]);

  const retry = useCallback(() => setAttempt((count) => count + 1), []);
  const current = answer && answer.key === key ? answer : null;
  const status: ThreadSearchStatus =
    !enabled || !conversationId || text === ''
      ? 'idle'
      : !key
        ? 'short'
        : !current
          ? 'loading'
          : current.errorCode
            ? 'error'
            : 'ready';
  return {
    status,
    errorCode: current?.errorCode ?? null,
    hits: current?.hits ?? NONE,
    capped: current?.capped ?? false,
    retry,
  };
}
