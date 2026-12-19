'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { subscribeInboxChannel } from '@/lib/inbox/realtime';
import { SCHEDULED_COLUMNS } from '@/lib/scheduled-messages/types';
import { createClient } from '@/lib/supabase/client';
import type { ScheduledMessage } from '@/types';

export function useScheduledMessages(
  accountId: string | null | undefined,
  resyncToken: number
) {
  const [state, setState] = useState<{
    accountId: string;
    rows: ScheduledMessage[];
  }>();
  const [changes, setChanges] = useState(0);
  const refresh = useCallback(() => setChanges((count) => count + 1), []);

  useEffect(() => {
    if (!accountId) return;
    return subscribeInboxChannel(
      createClient(),
      `scheduled:${accountId}`,
      (channel) =>
        channel.on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'scheduled_messages',
            filter: `account_id=eq.${accountId}`,
          },
          refresh
        ),
      undefined,
      refresh
    );
  }, [accountId, refresh]);

  useEffect(() => {
    if (!accountId) return;
    const controller = new AbortController();
    const since = new Date(Date.now() - 24 * 3_600_000).toISOString();
    void createClient()
      .from('scheduled_messages')
      .select(SCHEDULED_COLUMNS)
      .eq('account_id', accountId)
      .or(
        `status.in.(pending,sending),and(status.in.(cancelled,failed),dismissed_at.is.null,finished_at.gte.${since})`
      )
      .order('scheduled_at')
      .limit(500)
      .abortSignal(controller.signal)
      .then(({ data, error }) => {
        if (controller.signal.aborted) return;
        if (error) console.error('Failed to fetch scheduled messages:', error);
        else
          setState({
            accountId,
            rows: data.filter((row: ScheduledMessage) => row.reason !== 'user'),
          });
      });

    return () => controller.abort();
  }, [accountId, resyncToken, changes]);

  return useMemo(() => {
    const byConversation = new Map<string, ScheduledMessage[]>();
    const nextPendingAt = new Map<string, string>();
    if (state && state.accountId === accountId) {
      for (const row of state.rows) {
        const rows = byConversation.get(row.conversation_id);
        if (rows) rows.push(row);
        else byConversation.set(row.conversation_id, [row]);
        if (
          row.status === 'pending' &&
          !nextPendingAt.has(row.conversation_id)
        ) {
          nextPendingAt.set(row.conversation_id, row.scheduled_at);
        }
      }
    }
    return { byConversation, nextPendingAt, refresh };
  }, [accountId, state, refresh]);
}
