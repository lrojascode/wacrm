'use client';

import { useEffect, useId, useState, type FormEvent } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { MOBILE_DIALOG_SHEET } from '@/components/layout/mobile-sheet';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { fromWallTime, timeZone, toWallTimeInput } from '@/lib/i18n/time-zone';
import { useRouteError } from '@/lib/i18n/use-route-error';
import { useBackToClose } from '@/lib/inbox/back-layers';
import {
  checkScheduledAt,
  MAX_PENDING_PER_CONVERSATION,
  scheduleBounds,
  schedulePresets,
  SCHEDULED_TEXT_MAX,
} from '@/lib/inbox/schedule-window';
import type { ScheduledMessage } from '@/types';

export type ScheduleInitial =
  { mode: 'create'; text: string } | { mode: 'edit'; row: ScheduledMessage };

interface ScheduleMessageDialogProps {
  conversationId: string;
  windowAnchor: string | null;
  initial: ScheduleInitial;
  onClose: () => void;
  onSaved: (row: ScheduledMessage) => void;
}

const unavailable = {
  never: 'unavailableNever',
  expired: 'unavailableExpired',
  closing: 'unavailableClosing',
} as const;
const presetLabels = {
  in1h: 'presetIn1h',
  in3h: 'presetIn3h',
  tomorrow9: 'presetTomorrow9',
} as const;

export function ScheduleMessageDialog({
  conversationId,
  windowAnchor,
  initial,
  onClose,
  onSaved,
}: ScheduleMessageDialogProps) {
  const t = useTranslations('Inbox.scheduled');
  const errors = useTranslations('Ui.errors');
  const format = useFormatter();
  const routeError = useRouteError();
  const zone = timeZone();
  const id = useId();
  const [now, setNow] = useState(() => Date.now());
  const [text, setText] = useState(
    initial.mode === 'edit' ? initial.row.content_text : initial.text
  );
  const [cancelOnReply, setCancelOnReply] = useState(
    initial.mode === 'edit' ? initial.row.cancel_on_reply : true
  );
  const bounds = scheduleBounds(windowAnchor, now);
  const presets =
    bounds.state === 'open' ? schedulePresets(bounds, now, zone) : [];
  const originalAt =
    initial.mode === 'edit' ? Date.parse(initial.row.scheduled_at) : null;
  const originalValue =
    originalAt === null ? null : toWallTimeInput(new Date(originalAt), zone);
  const [value, setValue] = useState(
    () =>
      originalValue ??
      (presets[0] ? toWallTimeInput(new Date(presets[0].at), zone) : '')
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dateLabel = (at: number) =>
    format.dateTime(new Date(at), {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: zone,
    });

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const close = () => {
    if (!busy) onClose();
  };
  useBackToClose(true, close);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = text.trim();
    if (busy || !body || bounds.state !== 'open') return;
    const sameTime = originalAt !== null && value === originalValue;
    const at = sameTime ? originalAt : fromWallTime(value, zone).getTime();
    const check = checkScheduledAt(at, windowAnchor, Date.now(), {
      skipLead: sameTime,
    });
    if (check === 'never' || check === 'expired' || check === 'closing') {
      setNow(Date.now());
      setError(t(unavailable[check]));
      return;
    }
    if (check === 'invalid' || toWallTimeInput(new Date(at), zone) !== value) {
      setError(t('errorInvalidDate'));
      return;
    }
    if (check === 'too_soon')
      return setError(t('errorTooSoon', { minutes: 2 }));
    if (check === 'too_late')
      return setError(t('errorTooLate', { date: dateLabel(bounds.latest) }));
    if (body.length > SCHEDULED_TEXT_MAX)
      return setError(t('errorTextTooLong', { max: SCHEDULED_TEXT_MAX }));
    setError(null);
    setBusy(true);
    try {
      const editing = initial.mode === 'edit';
      const response = await fetch(
        editing
          ? `/api/scheduled-messages/${initial.row.id}`
          : '/api/scheduled-messages',
        {
          method: editing ? 'PATCH' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...(!editing && { conversation_id: conversationId }),
            content_text: body,
            scheduled_at: new Date(at).toISOString(),
            cancel_on_reply: cancelOnReply,
          }),
        }
      );
      const data = await response.json().catch(() => null);
      if (response.ok && data?.scheduled) {
        toast.success(
          editing
            ? t('toastUpdated')
            : t('toastCreated', { date: dateLabel(at) })
        );
        onSaved(data.scheduled);
        onClose();
        return;
      }
      switch (data?.code) {
        case 'too_soon':
          setError(t('errorTooSoon', { minutes: 2 }));
          break;
        case 'too_late': {
          const latest = Date.parse(data.latest);
          setError(
            t('errorTooLate', {
              date: dateLabel(Number.isFinite(latest) ? latest : bounds.latest),
            })
          );
          break;
        }
        case 'no_customer_message':
          setError(t('unavailableNever'));
          break;
        case 'window_closed':
          setError(t('unavailableExpired'));
          break;
        case 'window_closing':
          setError(t('unavailableClosing'));
          break;
        case 'text_too_long':
          setError(t('errorTextTooLong', { max: SCHEDULED_TEXT_MAX }));
          break;
        case 'limit_conversation':
          setError(
            t('errorLimitConversation', { max: MAX_PENDING_PER_CONVERSATION })
          );
          break;
        case 'limit_account':
          setError(t('errorLimitAccount'));
          break;
        case 'scheduler_unavailable':
          setError(t('errorSchedulerUnavailable'));
          break;
        case 'already_sending':
          setError(t('errorAlreadySending'));
          break;
        default:
          setError(routeError(response, data));
      }
      setNow(Date.now());
    } catch {
      setError(errors('network'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className={MOBILE_DIALOG_SHEET}>
        <DialogHeader>
          <DialogTitle>
            {t(initial.mode === 'edit' ? 'editTitle' : 'createTitle')}
          </DialogTitle>
          <DialogDescription>{t('description')}</DialogDescription>
        </DialogHeader>
        {bounds.state !== 'open' ? (
          <>
            <p>{t(unavailable[bounds.state])}</p>
            <DialogFooter>
              <Button onClick={close} disabled={busy}>
                {t('close')}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <form onSubmit={save} noValidate className="space-y-3">
            <label className="block space-y-1 text-sm" htmlFor={`${id}-text`}>
              <span>{t('messageLabel')}</span>
              <Textarea
                id={`${id}-text`}
                rows={3}
                value={text}
                placeholder={t('messagePlaceholder')}
                onChange={(event) => setText(event.target.value)}
                maxLength={SCHEDULED_TEXT_MAX}
                required
                disabled={busy}
              />
            </label>
            <div
              role="group"
              aria-label={t('presetsLabel')}
              className="flex flex-wrap gap-2"
            >
              {presets.map(({ key, at }) => {
                const wallTime = toWallTimeInput(new Date(at), zone);
                return (
                  <Button
                    key={key}
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    aria-pressed={value === wallTime}
                    onClick={() => {
                      setValue(wallTime);
                      setError(null);
                    }}
                  >
                    {key === 'latest'
                      ? t('presetLatest', {
                          time: format.dateTime(new Date(at), {
                            weekday: 'short',
                            hour: 'numeric',
                            minute: '2-digit',
                            timeZone: zone,
                          }),
                        })
                      : t(presetLabels[key])}
                  </Button>
                );
              })}
            </div>
            <label className="block space-y-1 text-sm" htmlFor={`${id}-when`}>
              <span>{t('whenLabel')}</span>
              <Input
                id={`${id}-when`}
                aria-describedby={`${id}-latest`}
                type="datetime-local"
                value={value}
                min={toWallTimeInput(new Date(bounds.earliest), zone)}
                max={toWallTimeInput(new Date(bounds.latest), zone)}
                required
                disabled={busy}
                onChange={(event) => {
                  setValue(event.target.value);
                  setError(null);
                }}
              />
            </label>
            <p id={`${id}-latest`} className="text-muted-foreground text-sm">
              {t('latestHint', { date: dateLabel(bounds.latest) })}
            </p>
            {error && (
              <p role="alert" className="text-destructive text-sm">
                {error}
              </p>
            )}
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={cancelOnReply}
                disabled={busy}
                onCheckedChange={(checked) =>
                  setCancelOnReply(checked === true)
                }
              />
              {t('cancelOnReply')}
            </label>
            <p className="text-muted-foreground text-xs">
              {t('cancelOnReplyHint')}
            </p>
            <DialogFooter>
              <Button type="submit" disabled={busy || !text.trim() || !value}>
                {t(initial.mode === 'edit' ? 'save' : 'confirm')}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
