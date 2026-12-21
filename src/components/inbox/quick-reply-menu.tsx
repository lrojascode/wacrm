'use client';
import { MessageSquare, Zap, Paperclip } from 'lucide-react';
import { attachmentOf } from '@/lib/quick-replies/attachment';
import { useTranslations } from 'next-intl';
import type { QuickReply } from '@/types';
import { SuggestionMenu, suggestionOptionId } from './suggestion-menu';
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
  suggestionOptionId(menuId, replyId);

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
  return (
    <SuggestionMenu
      id={id}
      label={t('slashMenuLabel')}
      view={view}
      message={
        view === 'loading'
          ? t('slashLoading')
          : view === 'error'
            ? t('slashError')
            : t('quickRepliesEmpty')
      }
      items={items}
      itemKey={(qr) => qr.id}
      activeIndex={activeIndex}
      onActiveChange={onActiveChange}
      onPick={onPick}
      renderItem={(qr) => (
        <>
          {attachmentOf(qr) ? (
            <Paperclip aria-hidden className="text-primary size-4 shrink-0" />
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
        </>
      )}
      footer={
        view === 'options' && (
          <>
            {total > items.length && (
              <p className="border-border text-muted-foreground border-t px-3 py-1.5 text-[11px]">
                {t('slashMore', { count: total - items.length })}
              </p>
            )}
            <p className="border-border text-muted-foreground border-t px-3 py-1.5 text-[11px] pointer-coarse:hidden">
              {t('slashHint')}
            </p>
          </>
        )
      }
    />
  );
}
