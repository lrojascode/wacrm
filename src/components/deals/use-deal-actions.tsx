'use client';

import { useCallback, useRef, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { useAuth } from '@/hooks/use-auth';
import { postDeal } from '@/lib/deals/client';
import { announceDealChange } from '@/lib/deals/events';
import type { Deal } from '@/types';
import {
  DealTransitionDialog,
  type DealTransition,
} from './deal-transition-dialog';

/** The chat's deal: whose it is and the open one the person is looking at. */
export interface DealTarget {
  contactId: string;
  contactName: string;
  conversationId: string | null;
  /** Null when the contact has no open deal. */
  openDeal: Deal | null;
}

/** Quoting, Won and Lost from the chat. Render `dialogs` once. */
export function useDealActions({ onChanged }: { onChanged: () => void }) {
  const t = useTranslations('Deals');
  const { defaultCurrency } = useAuth();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [transition, setTransition] = useState<DealTransition | null>(null);

  const markQuoting = useCallback(
    async (target: DealTarget) => {
      if (pending.current) return;
      pending.current = true;
      setBusy(true);
      const result = await postDeal('/api/deals/quoting', {
        contact_id: target.contactId,
        expected_deal_id: target.openDeal?.id ?? null,
        conversation_id: target.conversationId,
      });
      pending.current = false;
      setBusy(false);
      if (result.ok) {
        if (result.data.created) toast.success(t('toasts.quotingCreated'));
        else if (result.data.changed) toast.success(t('toasts.quotingDone'));
        else toast.info(t('toasts.alreadyQuoting'));
      } else
        toast.error(
          t(
            result.code === 'quoting_stage_missing'
              ? 'actions.noQuotingStage'
              : result.code === 'no_pipeline'
                ? 'actions.noPipeline'
                : result.code === 'deal_changed'
                  ? 'toasts.changed'
                  : 'toasts.failed'
          )
        );
      if (result.ok || result.code === 'deal_changed') {
        announceDealChange(target.contactId);
        onChanged();
      }
    },
    [onChanged, t]
  );

  const ask = useCallback(
    (action: 'won' | 'lost', target: DealTarget) =>
      setTransition({
        action,
        source: 'chat',
        deal: target.openDeal,
        contact: {
          id: target.contactId,
          name: target.contactName,
          conversationId: target.conversationId,
          currency: defaultCurrency,
        },
      }),
    [defaultCurrency]
  );
  const askWon = useCallback(
    (target: DealTarget) => ask('won', target),
    [ask]
  );
  const askLost = useCallback(
    (target: DealTarget) => ask('lost', target),
    [ask]
  );

  const dialogs: ReactNode = transition && (
    <DealTransitionDialog
      transition={transition}
      stages={[]}
      onClose={() => setTransition(null)}
      onChanged={onChanged}
    />
  );

  return { busy, markQuoting, askWon, askLost, dialogs };
}
