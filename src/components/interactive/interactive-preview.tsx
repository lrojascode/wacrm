'use client';

import { List, Reply } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { MessageText } from '@/components/inbox/message-text';
import { cn } from '@/lib/utils';
import type { InteractiveMessagePayload } from '@/lib/whatsapp/interactive';

/**
 * WhatsApp-style read-only render of an interactive message. Used both
 * in the builder's live preview and by the inbox message bubble so a
 * sent buttons/list message shows the same way it does on the phone.
 *
 * Purely presentational — the buttons/rows are not clickable here (the
 * customer taps them on their own device).
 */
export function InteractivePreview({
  payload,
  className,
  links = false,
}: {
  payload: InteractiveMessagePayload;
  className?: string;
  /** El cuerpo con enlaces pulsables; solo en el hilo. */
  links?: boolean;
}) {
  const t = useTranslations('Interactive');
  return (
    <div
      className={cn(
        'bg-card text-foreground ring-border w-full max-w-[260px] overflow-hidden rounded-lg shadow-sm ring-1',
        className
      )}
    >
      <div className="px-3 py-2">
        {payload.header ? (
          <p className="mb-1 text-sm font-semibold break-words">
            {payload.header}
          </p>
        ) : null}
        <p className="text-sm break-words whitespace-pre-wrap">
          {!payload.body ? (
            <span className="text-muted-foreground">{t('previewBody')}</span>
          ) : links ? (
            <MessageText text={payload.body} inThread />
          ) : (
            payload.body
          )}
        </p>
        {payload.footer ? (
          <p className="text-muted-foreground mt-1 text-[11px] break-words">
            {payload.footer}
          </p>
        ) : null}
      </div>

      {payload.kind === 'buttons' ? (
        <div className="border-border flex flex-col border-t">
          {payload.buttons.map((b, i) => (
            <button
              key={b.id || i}
              type="button"
              disabled
              className="border-border text-primary flex items-center justify-center gap-1.5 border-t py-2 text-sm font-medium first:border-t-0"
            >
              <Reply className="h-3.5 w-3.5" />
              <span className="truncate">{b.title || t('previewButton')}</span>
            </button>
          ))}
        </div>
      ) : (
        <button
          type="button"
          disabled
          className="border-border text-primary flex w-full items-center justify-center gap-1.5 border-t py-2 text-sm font-medium"
        >
          <List className="h-3.5 w-3.5" />
          <span className="truncate">
            {payload.button_label || t('defaultListButton')}
          </span>
        </button>
      )}
    </div>
  );
}
