'use client';
import { useEffect } from 'react';
import { MessageSquare, Zap, Paperclip } from 'lucide-react';
import { attachmentOf } from '@/lib/quick-replies/attachment';
import { useTranslations } from 'next-intl';
import type { QuickReply } from '@/types';
import { cn } from '@/lib/utils';
import { interactivePayloadPreviewText } from '@/lib/whatsapp/interactive';

interface QuickReplyMenuProps {
  /** id del listbox; las opciones son `${id}-${qr.id}`. */
  id: string;
  view: 'loading' | 'error' | 'empty' | 'options';
  items: QuickReply[];
  /** Coincidencias totales (puede ser mayor que items.length). */
  total: number;
  activeIndex: number;
  onActiveChange: (index: number) => void;
  onPick: (qr: QuickReply) => void;
}

export const quickReplyOptionId = (menuId: string, replyId: string) =>
  `${menuId}-${replyId}`;

export function QuickReplyMenu({
  id,
  view,
  items,
  total,
  activeIndex,
  onActiveChange,
  onPick,
}: QuickReplyMenuProps) {
  const t = useTranslations('Inbox.composer');
  const activeId = items[activeIndex]?.id;
  useEffect(() => {
    if (activeId)
      document
        .getElementById(quickReplyOptionId(id, activeId))
        ?.scrollIntoView?.({ block: 'nearest' });
  }, [id, activeId]);
  return (
    <div className="absolute inset-x-0 bottom-full z-30 mb-2">
      <div className="border-border bg-popover text-popover-foreground overflow-hidden rounded-xl border shadow-lg">
        {view === 'options' ? (
          <>
            <ul
              id={id}
              role="listbox"
              aria-label={t('slashMenuLabel')}
              className="max-h-[min(20rem,45dvh)] overflow-y-auto p-1"
            >
              {items.map((qr, index) => (
                <li
                  key={qr.id}
                  id={quickReplyOptionId(id, qr.id)}
                  role="option"
                  aria-selected={index === activeIndex}
                  onMouseDown={(event) => event.preventDefault()} // el foco no sale de la caja
                  onMouseMove={() => {
                    if (index !== activeIndex) onActiveChange(index);
                  }}
                  onClick={() => onPick(qr)}
                  className={cn(
                    'flex min-h-10 cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm pointer-coarse:min-h-11',
                    index === activeIndex && 'bg-muted'
                  )}
                >
                  {attachmentOf(qr) ? (
                    <Paperclip
                      aria-hidden
                      className="text-primary size-4 shrink-0"
                    />
                  ) : qr.kind === 'interactive' ? (
                    <Zap aria-hidden className="text-primary size-4 shrink-0" />
                  ) : (
                    <MessageSquare
                      aria-hidden
                      className="text-muted-foreground size-4 shrink-0"
                    />
                  )}
                  {qr.shortcut && (
                    <span className="text-primary shrink-0 font-mono text-xs">
                      /{qr.shortcut}
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    {qr.title !== qr.shortcut && (
                      <span className="text-foreground block truncate font-medium">
                        {qr.title}
                      </span>
                    )}
                    <span className="text-muted-foreground block truncate text-xs">
                      {qr.kind === 'interactive' && qr.interactive_payload
                        ? interactivePayloadPreviewText(qr.interactive_payload)
                        : qr.content_text || attachmentOf(qr)?.filename}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
            {total > items.length && (
              <p className="border-border text-muted-foreground border-t px-3 py-1.5 text-[11px]">
                {t('slashMore', { count: total - items.length })}
              </p>
            )}
            <p className="border-border text-muted-foreground border-t px-3 py-1.5 text-[11px] pointer-coarse:hidden">
              {t('slashHint')}
            </p>
          </>
        ) : (
          <p id={id} className="text-muted-foreground px-3 py-2.5 text-sm">
            {view === 'loading'
              ? t('slashLoading')
              : view === 'error'
                ? t('slashError')
                : t('quickRepliesEmpty')}
          </p>
        )}
      </div>
    </div>
  );
}
