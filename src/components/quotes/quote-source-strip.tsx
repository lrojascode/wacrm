'use client';

import { useId, useLayoutEffect, useRef, useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { CLOCK } from '@/lib/i18n/date-locale';
import { cn } from '@/lib/utils';
import type { Message } from '@/types';

/** De qué mensajes salió la propuesta; `from` y `to` son instantes ISO. */
export interface QuoteProposal {
  messageIds: string[];
  count: number;
  from: string;
  to: string;
}

type SourceMessage = Pick<Message, 'id' | 'created_at' | 'content_text'>;

interface QuoteSourceStripProps {
  run: SourceMessage[];
  contactName: string;
  proposal: QuoteProposal | null;
  expanded: boolean;
  onToggle: () => void;
  onClear: () => void;
}

/**
 * Franja del paso 1: lo que pidió el cliente, o, con propuesta, el aviso de
 * dónde salió y el botón para quitarla. Sin racha no pinta nada.
 */
export function QuoteSourceStrip({
  run,
  contactName,
  proposal,
  expanded,
  onToggle,
  onClear,
}: QuoteSourceStripProps) {
  const t = useTranslations('Quotes.builder');
  const format = useFormatter();
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const [overflowing, setOverflowing] = useState(false);

  // Se mide plegada: ya desplegada no desborda y el botón tiene que seguir.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (list && !expanded)
      setOverflowing(list.scrollHeight > list.clientHeight);
  }, [run, expanded, proposal]);

  if (run.length === 0) return null;

  const time = (iso: string) => format.dateTime(new Date(iso), CLOCK);

  if (proposal) {
    return (
      <div className="bg-primary-soft flex flex-wrap items-center justify-between gap-2 rounded-lg p-2 text-sm">
        <div role="status" className="min-w-0 flex-1">
          <p className="font-medium">
            {proposal.count === 1
              ? t('proposedFromOne', {
                  name: contactName,
                  time: time(proposal.from),
                })
              : t('proposedFromMany', {
                  count: proposal.count,
                  name: contactName,
                  from: time(proposal.from),
                  to: time(proposal.to),
                })}
          </p>
          <p className="text-muted-foreground text-xs">{t('proposedReview')}</p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onClear}
          className="pointer-coarse:min-h-11"
        >
          {t('clearProposal')}
        </Button>
      </div>
    );
  }

  const title =
    run.length === 1
      ? t('customerAsked', { name: contactName, time: time(run[0].created_at) })
      : t('customerAskedMany', { name: contactName, count: run.length });

  return (
    <div className="bg-muted/60 space-y-1 rounded-lg p-2 text-sm">
      <p className="text-muted-foreground text-xs font-medium">{title}</p>
      <div
        ref={listRef}
        id={listId}
        role="group"
        tabIndex={0}
        aria-label={title}
        className={cn(
          'focus-visible:ring-ring space-y-0.5 overflow-y-auto leading-5 outline-none focus-visible:ring-2',
          !expanded && 'max-h-[3.75rem]'
        )}
      >
        {run.map((message) => (
          <p key={message.id} className="break-words">
            <span className="text-muted-foreground mr-1.5 text-xs tabular-nums">
              {time(message.created_at)}
            </span>
            {message.content_text}
          </p>
        ))}
      </div>
      {(overflowing || expanded) && (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={listId}
          onClick={onToggle}
          className="text-primary text-xs underline underline-offset-2 pointer-coarse:min-h-11"
        >
          {expanded ? t('showLess') : t('showMore')}
        </button>
      )}
    </div>
  );
}
