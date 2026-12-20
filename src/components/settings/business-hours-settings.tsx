'use client';

import { useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/hooks/use-auth';
import {
  AWAY_MESSAGE_MAX,
  describeOpening,
  renderAwayMessage,
} from '@/lib/business-hours/away-message';
import { validateBusinessHours } from '@/lib/business-hours/input';
import {
  businessStatus,
  MAX_SLOTS_PER_DAY,
  WEEKDAYS,
  type Weekday,
  type WeeklySchedule,
} from '@/lib/business-hours/schedule';
import { statusErrorKey } from '@/lib/i18n/errors';
import { fromWallTime } from '@/lib/i18n/time-zone';
import { SettingsPanelHead } from './settings-panel-head';

interface Hours {
  configured: boolean;
  time_zone: string;
  away_enabled: boolean;
  schedule: WeeklySchedule;
  away_message: string;
  pause: { from: string; until: string } | null;
  suggested_from_calls: boolean;
  ai_auto_reply: boolean;
  auto_responder: { name: string } | null;
}

export function BusinessHoursSettings({
  onOpenTimeZone,
}: {
  onOpenTimeZone: () => void;
}) {
  const t = useTranslations('Settings.hours');
  const ui = useTranslations('Ui');
  const { canEditSettings, accountId } = useAuth();
  const [loaded, setLoaded] = useState<{
    accountId: typeof accountId;
    data: Hours | null;
  }>();
  useEffect(() => {
    if (!accountId) return;
    const controller = new AbortController();
    void fetch('/api/business-hours', {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (response) =>
        response.ok ? ((await response.json()) as Hours) : null
      )
      .catch(() => null)
      .then((data) => {
        if (!controller.signal.aborted) setLoaded({ accountId, data });
      });
    return () => controller.abort();
  }, [accountId]);

  return (
    <section className="max-w-3xl space-y-4">
      <SettingsPanelHead title={t('title')} description={t('description')} />
      {loaded?.accountId !== accountId || !loaded ? (
        <p role="status">{ui('loading')}</p>
      ) : loaded.data ? (
        <HoursEditor
          key={accountId}
          data={loaded.data}
          onSaved={(data) =>
            setLoaded((previous) =>
              previous?.accountId === accountId ? { accountId, data } : previous
            )
          }
          canEdit={canEditSettings}
          onOpenTimeZone={onOpenTimeZone}
        />
      ) : (
        <p role="alert" className="text-destructive">
          {t('loadFailed')}
        </p>
      )}
    </section>
  );
}

function HoursEditor({
  data,
  canEdit,
  onOpenTimeZone,
  onSaved,
}: {
  data: Hours;
  canEdit: boolean;
  onOpenTimeZone: () => void;
  onSaved: (data: Hours) => void;
}) {
  const t = useTranslations('Settings.hours');
  const errors = useTranslations('Ui.errors');
  const locale = useLocale();
  const [schedule, setSchedule] = useState(data.schedule);
  const [enabled, setEnabled] = useState(data.away_enabled);
  const [message, setMessage] = useState(
    data.away_message ||
      t('defaultMessage', { nextOpening: '{{proxima_apertura}}' })
  );
  const [simulated, setSimulated] = useState('');
  const [now, setNow] = useState(() => new Date());
  const [saving, setSaving] = useState(false);
  const textarea = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(timer);
  }, []);
  const disabled = !canEdit || saving;
  const body = { schedule, away_enabled: enabled, away_message: message };
  const validation = validateBusinessHours(body);
  const hours = {
    schedule,
    timeZone: data.time_zone,
    pause: data.pause
      ? { from: new Date(data.pause.from), until: new Date(data.pause.until) }
      : null,
  };
  const current = businessStatus(hours, now);
  const paused =
    !!hours.pause && now >= hours.pause.from && now < hours.pause.until;
  const at = simulated
    ? fromWallTime(simulated, data.time_zone)
    : current.open
      ? current.closesAt
      : now;
  const preview =
    at && Number.isFinite(at.getTime()) ? businessStatus(hours, at) : null;
  const opening = (date: Date | null, since: Date) =>
    describeOpening(date, since, data.time_zone, locale);
  const changed =
    !data.configured ||
    data.away_enabled !== enabled ||
    data.away_message !== message ||
    JSON.stringify(data.schedule) !== JSON.stringify(schedule);
  const changeDay = (day: Weekday, slots: WeeklySchedule[Weekday]) =>
    setSchedule((previous) => ({ ...previous, [day]: slots }));
  const allDay = (slots: WeeklySchedule[Weekday]) =>
    slots.length === 1 && slots[0].from === '00:00' && slots[0].to === '24:00';

  async function save() {
    if (disabled || !validation.ok) return;
    setSaving(true);
    try {
      const response = await fetch('/api/business-hours', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error();
      const saved: Hours = await response.json();
      onSaved(saved);
      setSchedule(saved.schedule);
      setMessage(saved.away_message);
      toast.success(t('saved'));
    } catch {
      toast.error(errors('network'));
    } finally {
      setSaving(false);
    }
  }

  function insert(token: string) {
    const input = textarea.current;
    const start = input?.selectionStart ?? message.length;
    setMessage(
      message.slice(0, start) +
        token +
        message.slice(input?.selectionEnd ?? start)
    );
    requestAnimationFrame(() => {
      input?.focus();
      input?.setSelectionRange(start + token.length, start + token.length);
    });
  }

  return (
    <>
      <p role="status">
        {paused
          ? t('statusPaused', { when: opening(current.opensAt, now) })
          : current.open
            ? current.closesAt
              ? t('statusOpenUntil', { when: opening(current.closesAt, now) })
              : t('statusOpen')
            : current.opensAt
              ? t('statusClosedUntil', { when: opening(current.opensAt, now) })
              : t('statusClosed')}
      </p>
      <p className="text-muted-foreground text-sm">
        {t('timeZone', { zone: data.time_zone.replaceAll('_', ' ') })}{' '}
        <button type="button" className="underline" onClick={onOpenTimeZone}>
          {t('changeTimeZone')}
        </button>
      </p>
      {data.suggested_from_calls && <p>{t('noteCalls')}</p>}
      <fieldset
        disabled={disabled}
        className="border-border space-y-3 rounded-lg border p-4"
      >
        <legend className="font-medium">{t('scheduleTitle')}</legend>
        <p className="text-muted-foreground text-sm">
          {t('scheduleDescription')}
        </p>
        {WEEKDAYS.map((day) => {
          const name = new Intl.DateTimeFormat(locale, {
            weekday: 'long',
            timeZone: 'UTC',
          }).format(new Date(Date.UTC(2026, 0, 4 + Number(day))));
          const slots = schedule[day];
          const mode = !slots.length
            ? 'closed'
            : allDay(slots)
              ? 'all_day'
              : 'open';
          return (
            <div key={day} className="border-border space-y-2 border-b pb-3">
              <label className="flex items-center justify-between gap-2 capitalize">
                {name}
                <select
                  aria-label={t('dayMode', { day: name })}
                  className="bg-background rounded border p-1"
                  value={mode}
                  onChange={(e) =>
                    changeDay(
                      day,
                      e.target.value === 'closed'
                        ? []
                        : e.target.value === 'all_day'
                          ? [{ from: '00:00', to: '24:00' }]
                          : [{ from: '09:00', to: '18:00' }]
                    )
                  }
                >
                  <option value="closed">{t('dayClosed')}</option>
                  <option value="open">{t('dayOpen')}</option>
                  <option value="all_day">{t('dayAllDay')}</option>
                </select>
              </label>
              {mode === 'open' && (
                <>
                  {slots.map((slot, index) => (
                    <div
                      key={index}
                      className="flex flex-wrap items-center gap-2"
                    >
                      {(['from', 'to'] as const).map((edge) => (
                        <Input
                          key={edge}
                          className="w-auto"
                          type="time"
                          value={slot[edge]}
                          aria-label={`${name} ${t(edge)}`}
                          onChange={(e) =>
                            changeDay(
                              day,
                              slots.map((item, n) =>
                                n === index
                                  ? { ...item, [edge]: e.target.value }
                                  : item
                              )
                            )
                          }
                        />
                      ))}
                      {slot.to && slot.from && slot.to < slot.from && (
                        <span className="text-muted-foreground text-xs">
                          {t('nextDay')}
                        </span>
                      )}
                      {slots.length > 1 && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            changeDay(
                              day,
                              slots.filter((_, n) => n !== index)
                            )
                          }
                        >
                          {t('removeSlot')}
                        </Button>
                      )}
                    </div>
                  ))}
                  <div className="flex flex-wrap gap-2">
                    {slots.length < MAX_SLOTS_PER_DAY && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          changeDay(day, [...slots, { from: '', to: '' }])
                        }
                      >
                        {t('addSlot')}
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setSchedule((previous) => {
                          const next = { ...previous };
                          for (const other of WEEKDAYS)
                            if (
                              other !== day &&
                              next[other].length &&
                              !allDay(next[other])
                            )
                              next[other] = slots;
                          return next;
                        })
                      }
                    >
                      {t('copyDay')}
                    </Button>
                  </div>
                  {slots.some((slot) => !slot.from || !slot.to) ? (
                    <p role="alert">{t('errorIncomplete')}</p>
                  ) : slots.some((slot) => slot.from === slot.to) ? (
                    <p role="alert">{t('errorSame')}</p>
                  ) : !validation.ok &&
                    'day' in validation &&
                    validation.day === day ? (
                    <p role="alert">{t('errorOverlap')}</p>
                  ) : null}
                </>
              )}
            </div>
          );
        })}
      </fieldset>
      <div className="border-border space-y-3 rounded-lg border p-4">
        <h2 className="font-medium">{t('messageTitle')}</h2>
        <p className="text-muted-foreground text-sm">
          {t('messageDescription')}
        </p>
        <label className="flex items-center gap-2">
          <Switch
            checked={enabled}
            onCheckedChange={setEnabled}
            disabled={disabled}
          />
          {t('enable')}
        </label>
        <label className="block space-y-1">
          {t('messageLabel')}
          <Textarea
            ref={textarea}
            rows={4}
            value={message}
            maxLength={AWAY_MESSAGE_MAX}
            disabled={disabled}
            onChange={(e) => setMessage(e.target.value)}
          />
        </label>
        <p className="text-muted-foreground text-xs">
          {t('counter', { count: message.length, max: AWAY_MESSAGE_MAX })}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={disabled}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => insert('{{nombre}}')}
          >
            {t('variableName')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={disabled}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => insert('{{proxima_apertura}}')}
          >
            {t('variableNextOpening')}
          </Button>
        </div>
        {!validation.ok && validation.code === 'unknown_variable' && (
          <p role="alert">
            {t('errorUnknownVariable', {
              name: (validation.names ?? []).join(', '),
            })}
          </p>
        )}
        {!validation.ok && validation.code === 'message_required' && (
          <p role="alert">{t('errorMessageRequired')}</p>
        )}
        {data.ai_auto_reply && <p>{t('noteAi')}</p>}
        {data.auto_responder && (
          <p>{t('noteAutomation', { name: data.auto_responder.name })}</p>
        )}
        <h3 className="font-medium">{t('previewTitle')}</h3>
        <p className="text-muted-foreground text-xs">
          {t('previewHint', { name: t('sampleName') })}
        </p>
        <label>
          {t('simulateLabel')}
          <Input
            type="datetime-local"
            value={simulated}
            onChange={(e) => setSimulated(e.target.value)}
          />
        </label>
        <p role="status">
          {preview
            ? t(preview.open ? 'simulateOpen' : 'simulateClosed')
            : t('alwaysOpen')}
        </p>
        {preview && !preview.open && at && (
          <p className="bg-primary text-primary-foreground max-w-sm rounded-2xl p-3 whitespace-pre-wrap">
            {renderAwayMessage(message, {
              nombre: t('sampleName'),
              proxima_apertura: opening(preview.opensAt, at),
            })}
          </p>
        )}
        <h3>{t('rulesTitle')}</h3>
        <ul className="text-muted-foreground list-disc pl-5 text-sm">
          {(['ruleOnce', 'ruleAgent', 'ruleBots'] as const).map((rule) => (
            <li key={rule}>{t(rule)}</li>
          ))}
        </ul>
      </div>
      {canEdit ? (
        <Button
          disabled={saving || !changed || !validation.ok}
          onClick={() => void save()}
        >
          {t('save')}
        </Button>
      ) : (
        <p>{t('adminOnly')}</p>
      )}
      {data.configured && (
        <PauseCard data={data} canEdit={canEdit} onSaved={onSaved} />
      )}
    </>
  );
}

function PauseCard({
  data,
  canEdit,
  onSaved,
}: {
  data: Hours;
  canEdit: boolean;
  onSaved: (data: Hours) => void;
}) {
  const t = useTranslations('Settings.hours');
  const errors = useTranslations('Ui.errors');
  const locale = useLocale();
  const [until, setUntil] = useState('');
  const [saving, setSaving] = useState(false);
  const disabled = !canEdit || saving;

  async function change(value: string | null) {
    setSaving(true);
    let response: Response | null = null;
    try {
      response = await fetch('/api/business-hours/pause', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ until: value }),
      });
      if (response.ok) {
        onSaved((await response.json()) as Hours);
        setUntil('');
        toast.success(t('pauseSaved'));
        return;
      }
      const code = await response
        .json()
        .then((body: { code?: string }) => body.code)
        .catch(() => undefined);
      toast.error(
        code === 'invalid_until'
          ? t('pauseInvalid')
          : response.status === 409
            ? t('pauseNeedsSchedule')
            : errors(statusErrorKey(response.status))
      );
    } catch {
      toast.error(errors(statusErrorKey(response?.status)));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="border-border space-y-3 rounded-lg border p-4">
      <h2 className="font-medium">{t('pauseTitle')}</h2>
      <p className="text-muted-foreground text-sm">{t('pauseDescription')}</p>
      {data.pause ? (
        <>
          <p role="status">
            {t('pauseActive', {
              when: new Intl.DateTimeFormat(locale, {
                dateStyle: 'full',
                timeStyle: 'short',
                timeZone: data.time_zone,
              }).format(new Date(data.pause.until)),
            })}
          </p>
          <Button
            variant="outline"
            disabled={disabled}
            onClick={() => void change(null)}
          >
            {t('pauseEnd')}
          </Button>
        </>
      ) : (
        <>
          <label className="block space-y-1">
            {t('pauseUntil')}
            <Input
              type="datetime-local"
              value={until}
              disabled={disabled}
              onChange={(e) => setUntil(e.target.value)}
            />
          </label>
          <Button
            variant="outline"
            disabled={disabled || !until}
            onClick={() => {
              const end = fromWallTime(until, data.time_zone);
              if (Number.isNaN(end.getTime())) {
                toast.error(t('pauseInvalid'));
                return;
              }
              void change(end.toISOString());
            }}
          >
            {t('pauseStart')}
          </Button>
        </>
      )}
    </div>
  );
}
