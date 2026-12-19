'use client';

import { useState } from 'react';
import { CalendarClock, CalendarX2, Loader2, MoreVertical } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useRouteError } from '@/lib/i18n/use-route-error';
import { timeZone } from '@/lib/i18n/time-zone';
import type { ScheduledMessage } from '@/types';

interface ScheduledMessagesStripProps {
  rows: ScheduledMessage[];
  windowAnchor: string | null;
  currentUserId?: string;
  canWrite: boolean;
  canManageAll: boolean;
  assignedAgentId?: string | null;
  authorName: (userId: string) => string | undefined;
  onEdit: (row: ScheduledMessage) => void;
  onUseText: (text: string) => void;
  onChanged?: () => void;
}

export function ScheduledMessagesStrip({
  rows,
  windowAnchor,
  currentUserId,
  canWrite,
  canManageAll,
  assignedAgentId,
  authorName,
  onEdit,
  onUseText,
  onChanged,
}: ScheduledMessagesStripProps) {
  const t = useTranslations('Inbox.scheduled');
  const errors = useTranslations('Ui.errors');
  const format = useFormatter();
  const routeError = useRouteError();
  const [busyId, setBusyId] = useState<string | null>(null);

  const reasonLabel = (reason: unknown) =>
    t(
      typeof reason === 'string' && t.has(`reasons.${reason}`)
        ? `reasons.${reason}`
        : 'reasons.internal'
    );
  async function act(
    row: ScheduledMessage,
    action: 'send' | 'cancel' | 'dismiss'
  ) {
    if (busyId) return;
    setBusyId(row.id);
    try {
      const send = action === 'send';
      const response = await fetch(
        `/api/scheduled-messages/${row.id}${send ? '/send-now' : ''}`,
        {
          method: send ? 'POST' : 'DELETE',
        }
      );
      const data = await response.json().catch(() => null);
      if (response.ok) {
        if (send) toast.success(t('toastSentNow'));
        else if (action === 'cancel') toast.success(t('toastCancelled'));
      } else if (response.status === 409) toast.error(t('errorAlreadySending'));
      else if (send && response.status === 422)
        toast.error(t('toastNotSent', { reason: reasonLabel(data?.code) }));
      else if (send && response.status === 502)
        toast.error(t('toastSendNowFailed'));
      else toast.error(routeError(response, data));
    } catch {
      toast.error(errors('network'));
    } finally {
      setBusyId(null);
      onChanged?.();
    }
  }

  if (!rows.length) return null;
  return (
    <section
      aria-label={t('stripLabel')}
      className="border-border bg-card short:landscape:max-lg:hidden max-h-36 shrink-0 space-y-1 overflow-auto border-t px-3 py-2"
    >
      {rows.map((row) => {
        const manage =
          canWrite &&
          !!currentUserId &&
          (row.created_by === currentUserId ||
            canManageAll ||
            assignedAgentId === currentUserId);
        const pending = row.status === 'pending';
        const sending = row.status === 'sending';
        const author =
          pending && row.created_by && row.created_by !== currentUserId
            ? authorName(row.created_by)
            : null;
        const willCancel =
          pending &&
          row.cancel_on_reply &&
          windowAnchor &&
          Date.parse(windowAnchor) > Date.parse(row.anchor_customer_at);
        const Icon = pending ? CalendarClock : sending ? Loader2 : CalendarX2;
        return (
          <div key={row.id} className="flex items-start gap-2 text-sm">
            <Icon
              aria-hidden
              className={`mt-0.5 size-4 shrink-0 ${sending ? 'animate-spin' : pending ? 'text-muted-foreground' : 'text-destructive'}`}
            />
            <div className="min-w-0 flex-1">
              <p className="font-medium">
                {pending
                  ? t('scheduledFor', {
                      date: format.dateTime(new Date(row.scheduled_at), {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                        timeZone: timeZone(),
                      }),
                    })
                  : sending
                    ? t('sending')
                    : t('notSent', { reason: reasonLabel(row.reason) })}
                {author && (
                  <span className="text-muted-foreground font-normal">
                    {' '}
                    · {t('byAuthor', { name: author })}
                  </span>
                )}
              </p>
              <p className="text-muted-foreground truncate">
                {row.content_text}
              </p>
              {willCancel && (
                <p className="text-warning text-xs">{t('willCancel')}</p>
              )}
            </div>
            {manage && pending && (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={<Button variant="ghost" size="icon" />}
                  aria-label={t('actions')}
                  disabled={!!busyId}
                >
                  <MoreVertical aria-hidden className="size-4" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onClick={() => onEdit(row)}>
                    {t('edit')}
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => void act(row, 'send')}>
                    {t('sendNow')}
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => void act(row, 'cancel')}>
                    {t('cancel')}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {manage && !pending && !sending && (
              <div className="flex flex-wrap justify-end">
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!!busyId}
                  onClick={() => onUseText(row.content_text)}
                >
                  {t('useText')}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!!busyId}
                  onClick={() => void act(row, 'dismiss')}
                >
                  {t('dismiss')}
                </Button>
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}
