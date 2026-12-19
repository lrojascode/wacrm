'use client';

import { useFormatter, useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { useMessageSearch } from '@/hooks/use-message-search';
import {
  normalizeSearchQuery,
  type MessageJump,
  type MessageSearchHit,
} from '@/lib/inbox/message-search';
import { HighlightedText } from './highlighted-text';

export function MessageSearchResults({
  query,
  activeConversationId,
  onOpen,
}: {
  query: string;
  activeConversationId: string | null;
  onOpen: (jump: MessageJump) => void;
}) {
  const t = useTranslations('Inbox.search');
  const list = useTranslations('Inbox.conversationList');
  const format = useFormatter();
  const result = useMessageSearch(query, true);
  const groups = new Map<string, MessageSearchHit[]>();
  for (const hit of result.hits) {
    const group = groups.get(hit.conversation_id);
    if (group) group.push(hit);
    else groups.set(hit.conversation_id, [hit]);
  }
  const open = (hit: MessageSearchHit) =>
    onOpen({
      conversationId: hit.conversation_id,
      messageId: hit.id,
      createdAt: hit.created_at,
      query: normalizeSearchQuery(query),
    });

  return (
    <div
      role="region"
      aria-label={t('resultsLabel')}
      className="min-h-0 flex-1 overflow-y-auto"
    >
      {result.status === 'short' && (
        <p className="p-4 text-sm">{t('tooShortAll')}</p>
      )}
      {result.status === 'loading' && (
        <p role="status" className="p-4 text-sm">
          {t('searching')}
        </p>
      )}
      {result.status === 'error' && (
        <div role="alert" className="p-4 text-sm">
          {t(
            result.errorCode === 'timeout'
              ? 'timeout'
              : result.errorCode === 'rate_limited'
                ? 'rateLimited'
                : 'errorPlain'
          )}
          {result.errorCode !== 'rate_limited' && (
            <Button variant="ghost" onClick={result.retry}>
              {list('retry')}
            </Button>
          )}
        </div>
      )}
      {result.status === 'ready' && !result.hits.length && (
        <p className="p-4 text-sm">{t('noMessageResults', { query })}</p>
      )}
      {result.status === 'ready' && result.hits.length > 0 && (
        <p role="status" className="sr-only">
          {t('resultCount', { count: result.hits.length })}
        </p>
      )}
      {[...groups].map(([id, hits]) => (
        <section
          key={id}
          className={`border-border border-b py-2 ${id === activeConversationId ? 'bg-muted/40' : ''}`}
        >
          <h3 className="truncate px-3 text-sm font-semibold">
            {result.chats.get(id)?.name ||
              result.chats.get(id)?.phone ||
              list('unknown')}
          </h3>
          {hits.slice(0, 3).map((hit) => (
            <button
              key={hit.id}
              type="button"
              onClick={() => open(hit)}
              className="hover:bg-muted flex w-full flex-col gap-1 px-3 py-2 text-left text-sm"
            >
              <time
                dateTime={hit.created_at}
                className="text-muted-foreground text-xs"
              >
                {t(
                  hit.sender_type === 'customer' ? 'fromCustomer' : 'fromTeam'
                )}{' '}
                ·{' '}
                {format.dateTime(new Date(hit.created_at), {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                })}
              </time>
              <span className="line-clamp-2 break-words">
                <HighlightedText text={hit.snippet} query={query} />
              </span>
            </button>
          ))}
          {hits.length > 3 && (
            <Button variant="ghost" size="sm" onClick={() => open(hits[3])}>
              {t('moreInChat')}
            </Button>
          )}
        </section>
      ))}
      {result.moreFailed ? (
        <div role="alert" className="p-3">
          {t('errorPlain')}{' '}
          <Button variant="ghost" onClick={result.loadMore}>
            {list('retry')}
          </Button>
        </div>
      ) : (
        result.hasMore && (
          <Button
            className="m-3"
            variant="outline"
            disabled={result.loadingMore}
            onClick={result.loadMore}
          >
            {t(result.loadingMore ? 'searching' : 'loadMore')}
          </Button>
        )
      )}
    </div>
  );
}
