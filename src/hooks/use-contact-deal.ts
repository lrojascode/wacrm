'use client';

import { useCallback, useEffect, useState } from 'react';
import { isClosingStage } from '@/components/pipelines/stages';
import {
  dealChatState,
  pickCurrentDeal,
  type DealChatState,
} from '@/lib/deals/state';
import { subscribeDealChanges } from '@/lib/deals/events';
import { createClient } from '@/lib/supabase/client';
import type { Deal, PipelineStage } from '@/types';

interface ContactDeal {
  contactId: string;
  /** Latest open deal; null when the contact has none. */
  deal: Deal | null;
  /** The one that rules the chat: `deal`, or the latest closed one. */
  current: Deal | null;
  /** Stages of `current`'s pipeline, by position. */
  stages: PipelineStage[];
}

/** The contact's deal as the chat shows it: open, quoting, won or lost. */
export function useContactDeal(
  contactId: string | undefined,
  enabled: boolean
) {
  const [state, setState] = useState<ContactDeal | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!contactId || !enabled) return;
    let cancelled = false;
    void (async () => {
      const db = createClient();
      const { data: rows, error } = await db
        .from('deals')
        .select('*, stage:pipeline_stages(*)')
        .eq('contact_id', contactId)
        .order('updated_at', { ascending: false })
        .limit(50);
      if (cancelled) return;
      if (error) {
        console.error("Failed to load the contact's deal:", error.message);
        return;
      }
      const { open, current } = pickCurrentDeal((rows ?? []) as Deal[]);
      const { data: stages } = current
        ? await db
            .from('pipeline_stages')
            .select('*')
            .eq('pipeline_id', current.pipeline_id)
            .order('position')
        : { data: [] };
      if (!cancelled) {
        setState({
          contactId,
          deal: open,
          current,
          stages: (stages ?? []) as PipelineStage[],
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [contactId, enabled, version]);

  /** Read it again: it was created, edited or closed somewhere else. */
  const reload = useCallback(() => setVersion((n) => n + 1), []);

  useEffect(() => {
    if (!contactId || !enabled) return;
    return subscribeDealChanges((id) => {
      if (id === null || id === contactId) reload();
    });
  }, [contactId, enabled, reload]);

  const loaded = state && state.contactId === contactId ? state : null;
  const moveTo = useCallback(
    async (stageId: string): Promise<boolean> => {
      // Won and Lost are entered through their buttons, which close the deal on the server.
      if (!loaded?.deal || isClosingStage(stageId, loaded.stages)) return false;
      const { data, error } = await createClient()
        .from('deals')
        .update({ stage_id: stageId })
        .eq('id', loaded.deal.id)
        .select('id')
        .maybeSingle();
      if (error || !data) return false;
      const stage = loaded.stages.find((item) => item.id === stageId);
      const deal = { ...loaded.deal, stage_id: stageId, stage };
      setState({ ...loaded, deal, current: deal });
      return true;
    },
    [loaded]
  );

  const current = loaded?.current ?? null;
  const chatState: DealChatState = dealChatState(current, current?.stage);
  return {
    loaded: loaded !== null,
    deal: loaded?.deal ?? null,
    current,
    state: chatState,
    stages: loaded?.stages ?? [],
    moveTo,
    reload,
  };
}
