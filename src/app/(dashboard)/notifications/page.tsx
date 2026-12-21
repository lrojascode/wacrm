'use client';

import { useRememberedState } from '@/hooks/use-remembered-state';
import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import type { Notification } from '@/types';
import {
  AlertTriangle,
  AtSign,
  Bell,
  CalendarCheck,
  CalendarX2,
  CheckCheck,
  Handshake,
  Loader2,
  PhoneMissed,
  UserPlus,
} from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';
import { useLocale, useTranslations } from 'next-intl';
import { dateFnsLocale } from '@/lib/i18n/date-locale';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { noteLink } from '@/lib/inbox/navigation';

// Icon per notification type.
const TYPE_ICON: Record<Notification['type'] | 'missed_call', typeof Bell> = {
  conversation_assigned: UserPlus,
  deal_assigned: Handshake,
  task_due: CalendarCheck,
  ai_handoff: Bell,
  missed_call: PhoneMissed,
  scheduled_message_failed: CalendarX2,
  webhook_failing: Bell,
  conversion_failed: AlertTriangle,
  note_mention: AtSign,
};

// The database writes a title and a body in one language; what is known by
// its type or its data is worded here, in the reader's.
const LOCALIZED_TITLES: Partial<
  Record<
    string,
    'notification.conversation_assigned' | 'notification.deal_assigned'
  >
> = {
  conversation_assigned: 'notification.conversation_assigned',
  deal_assigned: 'notification.deal_assigned',
};

function useNotificationText() {
  const t = useTranslations('Notifications');
  const scheduled = useTranslations('Inbox.scheduled');
  const mobile = useTranslations('Mobile');
  return (n: Notification): { title: string; body?: string } => {
    if (n.type === 'ai_handoff')
      return { title: t('handoffTitle'), body: t('handoffBody') };
    if (n.type === 'conversion_failed')
      return {
        title: t('conversionFailedTitle'),
        body: t('conversionFailedBody'),
      };
    if (n.type === 'missed_call')
      return { title: t('missedCallTitle'), body: t('missedCallBody') };
    if (n.type === 'note_mention') {
      return {
        title: t('mentionTitle'),
        body: t('mentionBody', {
          actor: n.data?.actor_name ?? t('someone'),
          contact: n.data?.contact_name ?? t('aContact'),
        }),
      };
    }
    if (n.type === 'scheduled_message_failed') {
      const reason =
        n.data?.reason && scheduled.has(`reasons.${n.data.reason}`)
          ? n.data.reason
          : 'internal';
      return {
        title: t('scheduledFailedTitle'),
        body: t('scheduledFailedBody', {
          contact: n.data?.contact_name ?? t('aContact'),
          reason: scheduled(`reasons.${reason}`),
        }),
      };
    }
    const title = LOCALIZED_TITLES[n.type]
      ? mobile(LOCALIZED_TITLES[n.type]!)
      : n.title;
    const data = n.data ?? {};
    if (!Object.keys(data).length) return { title, body: n.body };
    const actor = data.actor_name ?? t('someone');
    if (n.type === 'conversation_assigned') {
      return {
        title,
        body: t('conversationAssigned', {
          actor,
          contact: data.contact_name ?? t('aContact'),
        }),
      };
    }
    if (n.type === 'deal_assigned') {
      const deal = t('dealAssigned', {
        actor,
        deal: data.deal_title ?? t('untitledDeal'),
      });
      return {
        title,
        body: data.contact_name ? `${deal} (${data.contact_name})` : deal,
      };
    }
    return { title, body: n.body };
  };
}

export default function NotificationsPage() {
  const { accountId, user } = useAuth();
  return accountId && user ? (
    <NotificationsContent
      key={`${user.id}:${accountId}`}
      accountId={accountId}
    />
  ) : null;
}

function NotificationsContent({ accountId }: { accountId: string }) {
  const textOf = useNotificationText();
  const mobile = useTranslations('Mobile');
  const t = useTranslations('Notifications');
  const ui = useTranslations('Ui');
  // Without this, the relative timestamps below stay English ("about 2
  // hours ago") in the middle of otherwise-translated copy — date-fns
  // has no idea what locale next-intl resolved.
  const locale = dateFnsLocale(useLocale());
  const router = useRouter();
  const [notifications, setNotifications, known] = useRememberedState<
    Notification[] | null
  >('notifications', null);
  const [error, setError] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);

  const load = useCallback(async () => {
    const supabase = createClient();
    const { data, error: fetchErr } = await supabase
      .from('notifications')
      .select('*')
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
      .limit(100);
    if (fetchErr) {
      setError(t('loadFailed'));
      if (known) toast.error(t('loadFailed'), { id: 'notifications-load' });
      return;
    }
    setError(null);
    setNotifications((data ?? []) as Notification[]);
  }, [accountId, known, setNotifications, t]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  // Realtime — new assignments appear without a refresh, and a
  // "mark all read" fired from another tab/device stays in sync here.
  useEffect(() => {
    const supabase = createClient();
    const channel = supabase
      .channel(`notifications-page:${accountId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'notifications',
          filter: `account_id=eq.${accountId}`,
        },
        (payload) => {
          if (payload.eventType === 'INSERT') {
            const row = payload.new as Notification;
            setNotifications((prev) => {
              if (!prev) return [row];
              if (prev.some((n) => n.id === row.id)) return prev;
              return [row, ...prev];
            });
          } else if (payload.eventType === 'UPDATE') {
            const row = payload.new as Notification;
            setNotifications(
              (prev) =>
                prev?.map((n) => (n.id === row.id ? { ...n, ...row } : n)) ??
                prev
            );
          } else if (payload.eventType === 'DELETE') {
            const oldRow = payload.old as Partial<Notification>;
            setNotifications(
              (prev) => prev?.filter((n) => n.id !== oldRow.id) ?? prev
            );
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [accountId, setNotifications]);

  const markRead = useCallback(
    async (id: string) => {
      // Optimistic — the row is already visually "read" by the time the
      // request lands, so the UI doesn't wait on the round-trip.
      setNotifications(
        (prev) =>
          prev?.map((n) =>
            n.id === id && !n.read_at
              ? { ...n, read_at: new Date().toISOString() }
              : n
          ) ?? prev
      );
      const supabase = createClient();
      const { error: updateErr } = await supabase
        .from('notifications')
        .update({ read_at: new Date().toISOString() })
        .eq('id', id)
        .eq('account_id', accountId)
        .is('read_at', null);
      if (updateErr) {
        toast.error(t('toastMarkReadFailed'));
        load();
      }
    },
    [accountId, load, t, setNotifications]
  );

  const handleClick = useCallback(
    (n: Notification) => {
      if (!n.read_at) markRead(n.id);
      if (n.type === 'conversion_failed') {
        router.push('/settings?tab=conversions');
        return;
      }
      if (n.conversation_id) {
        router.push(
          n.type === 'note_mention' && n.data?.note_id
            ? noteLink(n.conversation_id, n.data.note_id)
            : `/inbox/${n.conversation_id}`
        );
      }
    },
    [markRead, router]
  );

  const unreadIds =
    notifications?.filter((n) => !n.read_at).map((n) => n.id) ?? [];

  const markAllRead = useCallback(async () => {
    if (unreadIds.length === 0) return;
    setMarkingAll(true);
    const now = new Date().toISOString();
    setNotifications(
      (prev) =>
        prev?.map((n) => (n.read_at ? n : { ...n, read_at: now })) ?? prev
    );
    const supabase = createClient();
    const { error: updateErr } = await supabase
      .from('notifications')
      .update({ read_at: now })
      .eq('account_id', accountId)
      .is('read_at', null);
    setMarkingAll(false);
    if (updateErr) {
      toast.error(t('toastMarkAllFailed'));
      load();
    }
  }, [accountId, unreadIds.length, load, t, setNotifications]);

  if (error && notifications === null) {
    return (
      <div className="flex h-64 flex-col items-center justify-center gap-2">
        <p className="text-destructive text-sm">{error}</p>
        <Button variant="outline" onClick={() => window.location.reload()}>
          {t('retry')}
        </Button>
      </div>
    );
  }

  if (notifications === null) {
    return (
      <div className="motion-late flex h-64 items-center justify-center">
        <Loader2
          role="status"
          aria-label={ui('loading')}
          className="text-primary h-6 w-6 animate-spin"
        />
      </div>
    );
  }

  return (
    <div className="space-y-1 lg:space-y-6">
      <div className="flex items-center justify-between">
        <div className="hidden lg:block">
          <h1 className="text-foreground text-2xl font-bold">{t('title')}</h1>
          <p className="text-muted-foreground mt-1 text-sm">{t('subtitle')}</p>
        </div>
        <span className="text-muted-foreground text-xs font-semibold uppercase lg:hidden">
          {mobile('recent')}
        </span>
        <button
          type="button"
          disabled={unreadIds.length === 0 || markingAll}
          onClick={markAllRead}
          className="text-primary -my-2 min-h-11 text-xs font-medium disabled:opacity-40 lg:hidden"
        >
          {mobile('markRead')}
        </button>
        <Button
          variant="outline"
          size="sm"
          disabled={unreadIds.length === 0 || markingAll}
          onClick={markAllRead}
          className="max-lg:hidden"
        >
          {markingAll ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <CheckCheck className="h-4 w-4" />
          )}
          {t('markAllRead')}
        </Button>
      </div>

      {notifications.length === 0 ? (
        <div className="border-border bg-muted/40 flex h-48 flex-col items-center justify-center rounded-xl border border-dashed">
          <div className="bg-primary/10 flex h-12 w-12 items-center justify-center rounded-xl">
            <Bell className="text-primary h-6 w-6" />
          </div>
          <p className="text-foreground mt-3 text-sm font-medium">
            {t('emptyTitle')}
          </p>
          <p className="text-muted-foreground mt-1 text-xs">{t('emptyHint')}</p>
        </div>
      ) : (
        <ul className="divide-y lg:space-y-2 lg:divide-y-0">
          {notifications.map((n) => {
            const Icon = TYPE_ICON[n.type] ?? Bell;
            const text = textOf(n);
            const isUnread = !n.read_at;
            return (
              <li key={n.id}>
                <button
                  type="button"
                  onClick={() => handleClick(n)}
                  className={cn(
                    'flex w-full items-start gap-3 py-3 text-left transition-colors max-lg:items-center lg:rounded-xl lg:border lg:p-4',
                    isUnread
                      ? 'border-primary/30 lg:bg-primary/5 hover:border-primary/50'
                      : 'border-border lg:bg-card hover:border-border/70'
                  )}
                >
                  <div
                    className={cn(
                      'flex flex-shrink-0 items-center justify-center rounded-lg lg:h-10 lg:w-10',
                      isUnread ? 'lg:bg-primary/15' : 'lg:bg-muted'
                    )}
                    aria-hidden
                  >
                    <Icon
                      className={cn(
                        'h-5 w-5',
                        isUnread ? 'text-primary' : 'text-muted-foreground'
                      )}
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span
                        className={cn(
                          'truncate text-sm font-semibold',
                          isUnread ? 'text-foreground' : 'text-muted-foreground'
                        )}
                      >
                        {text.title}
                      </span>
                      {isUnread && (
                        <span
                          role="img"
                          aria-label={t('unread')}
                          className="bg-primary h-2 w-2 flex-shrink-0 rounded-full max-lg:ml-auto"
                        />
                      )}
                    </div>
                    {text.body && (
                      <p className="text-muted-foreground mt-0.5 truncate text-xs">
                        {text.body}
                      </p>
                    )}
                    <p className="text-muted-foreground mt-1 text-[11px]">
                      {formatDistanceToNow(new Date(n.created_at), {
                        addSuffix: true,
                        locale,
                      })}
                    </p>
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
