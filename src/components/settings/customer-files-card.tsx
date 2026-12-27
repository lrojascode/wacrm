'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import { Download, HardDrive } from 'lucide-react';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { routeErrorKey, statusErrorKey } from '@/lib/i18n/errors';
import { formatSize } from '@/lib/media/format-size';
import { WHEN_FULL, type WhenFull } from '@/lib/media/media-state';
import type {
  InboundMediaState,
  OpenMediaExport,
} from '@/lib/storage/inbound-media-state';

const ENDPOINT = '/api/account/inbound-media';
const EXPORTS = '/api/export/media';
/** How often, and for how long, a download in progress is asked about. */
const POLL_MS = 5_000;
const POLL_LIMIT_MS = 30 * 60_000;

/** What the owner can change. */
type Change = Partial<Pick<InboundMediaState, 'enabled' | 'whenFull'>>;

/** `next` is null when there is no answer to show. */
async function request(init: RequestInit, url = ENDPOINT) {
  const response = await fetch(url, init).catch(() => null);
  const next: InboundMediaState | null = response?.ok
    ? await response.json().catch(() => null)
    : null;
  return { response, next };
}

/** The files customers send: how much they take up and whether to keep them. */
export function CustomerFilesCard() {
  const t = useTranslations('Settings.customerFiles');
  const tErrors = useTranslations('Ui.errors');
  const id = useId();
  const [state, setState] = useState<InboundMediaState | null>(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);

  const refresh = useCallback(async () => {
    const { next } = await request({ cache: 'no-store' });
    if (next) setState(next);
  }, []);

  /** The part whose download was started here, and when. */
  const [download, setDownload] = useState<{ id: string; at: number } | null>(
    null
  );
  const waiting =
    state?.open && !state.open.delivered ? state.open.id : undefined;
  useEffect(() => {
    if (!waiting) return;
    const check = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', check);
    const timer =
      download?.id === waiting
        ? setInterval(() => {
            if (Date.now() - download.at > POLL_LIMIT_MS) clearInterval(timer);
            else check();
          }, POLL_MS)
        : undefined;
    return () => {
      document.removeEventListener('visibilitychange', check);
      clearInterval(timer);
    };
  }, [waiting, download, refresh]);

  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    void request({ cache: 'no-store' }).then(({ next }) => {
      if (next) setState(next);
      else setFailed(true);
    });
  }, [attempt]);

  async function release() {
    setSaving(true);
    const { response, next } = await request(
      { method: 'POST' },
      `${ENDPOINT}/release`
    );
    if (next) {
      setState(next);
      toast.success(t('released'));
    } else {
      const body = await response?.json().catch(() => null);
      const found = routeErrorKey(response?.status, body?.code);
      toast.error(tErrors('key' in found ? found.key : 'unknown'));
      await refresh();
    }
    setSaving(false);
  }

  async function save(change: Change) {
    const previous = state;
    if (!previous) return;
    setState({ ...previous, ...change });
    setSaving(true);
    const { response, next } = await request({
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(change),
    });
    setState(next ?? previous);
    if (next) toast.success(t('saved'));
    else toast.error(tErrors(statusErrorKey(response?.status)));
    setSaving(false);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle
          id={`${id}-title`}
          className="text-foreground flex items-center gap-2"
        >
          <HardDrive aria-hidden className="text-primary size-4" />
          {t('title')}
        </CardTitle>
        {state?.configured !== false && (
          <CardDescription className="text-muted-foreground">
            {t('description')}
          </CardDescription>
        )}
      </CardHeader>
      <CardContent className="space-y-6">
        {state ? (
          state.configured ? (
            <>
              <Usage state={state} labelledBy={`${id}-title`} />
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-3">
                  <span id={`${id}-save`} className="text-foreground text-sm">
                    {t('label')}
                  </span>
                  <Switch
                    aria-labelledby={`${id}-save`}
                    aria-describedby={
                      state.enabled ? undefined : `${id}-off-hint`
                    }
                    checked={state.enabled}
                    disabled={saving}
                    onCheckedChange={(enabled) => void save({ enabled })}
                  />
                </div>
                {!state.enabled && (
                  <p
                    id={`${id}-off-hint`}
                    className="text-muted-foreground text-xs"
                  >
                    {t('offHint')}
                  </p>
                )}
              </div>
              <Downloads
                state={state}
                refresh={refresh}
                onPrepared={(open) => setState({ ...state, open })}
                onDownload={(id) => setDownload({ id, at: Date.now() })}
              />
              <WhenFullChoice
                value={state.whenFull}
                disabled={saving}
                onChange={(whenFull) => void save({ whenFull })}
              />
              {state.exported.bytes > 0 && (
                <Release
                  bytes={state.exported.bytes}
                  disabled={saving}
                  onRelease={() => void release()}
                />
              )}
            </>
          ) : (
            <p className="text-muted-foreground text-sm">
              {t('notConfigured')}
            </p>
          )
        ) : failed ? (
          <div role="alert" className="flex flex-wrap items-center gap-2">
            <p className="text-foreground text-sm">{t('loadFailed')}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setFailed(false);
                setAttempt(attempt + 1);
              }}
            >
              {t('retry')}
            </Button>
          </div>
        ) : (
          <p role="status" className="text-muted-foreground text-sm">
            {t('loading')}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function Usage({
  state,
  labelledBy,
}: {
  state: InboundMediaState;
  labelledBy: string;
}) {
  const t = useTranslations('Settings.customerFiles');
  const locale = useLocale();
  const { bytes, limitBytes, files, notSaved } = state;
  // With no room at all, anything stored fills the bar.
  const percent =
    limitBytes > 0
      ? Math.min(100, Math.round((bytes / limitBytes) * 100))
      : bytes > 0
        ? 100
        : 0;
  const usage = t('usage', {
    used: formatSize(bytes, locale),
    limit: formatSize(limitBytes, locale),
    files,
  });

  return (
    <div className="space-y-2">
      <div
        role="progressbar"
        aria-labelledby={labelledBy}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={usage}
        className="bg-muted h-2 overflow-hidden rounded-full"
      >
        <div
          className="bg-primary h-full rounded-full"
          style={{ width: `${percent}%` }}
        />
      </div>
      <p className="text-foreground text-sm tabular-nums">{usage}</p>
      {notSaved > 0 && (
        <p className="text-muted-foreground text-sm">
          {t('notSaved', { files: notSaved })}
        </p>
      )}
    </div>
  );
}

function Confirm({
  open,
  title,
  body,
  action,
  onClose,
  onConfirm,
}: {
  open: boolean;
  title: string;
  body: string;
  action: string;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const t = useTranslations('Settings.customerFiles');
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{body}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={() => {
              onClose();
              onConfirm();
            }}
          >
            {action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function WhenFullChoice({
  value,
  disabled,
  onChange,
}: {
  value: WhenFull;
  disabled: boolean;
  onChange: (value: WhenFull) => void;
}) {
  const t = useTranslations('Settings.customerFiles');
  const id = useId();
  const [asking, setAsking] = useState(false);

  return (
    <fieldset className="space-y-2" disabled={disabled}>
      <legend className="text-foreground mb-2 text-sm font-medium">
        {t('fullTitle')}
      </legend>
      {WHEN_FULL.map((option) => (
        <label
          key={option}
          className="flex items-start gap-2 text-sm pointer-coarse:min-h-11"
        >
          <input
            type="radio"
            name={id}
            value={option}
            checked={value === option}
            aria-labelledby={`${id}-${option}`}
            aria-describedby={`${id}-${option}-hint`}
            onChange={() =>
              option === 'release_oldest' ? setAsking(true) : onChange(option)
            }
            className="accent-primary mt-0.5 size-4 shrink-0"
          />
          <span>
            <span id={`${id}-${option}`} className="text-foreground block">
              {t(option)}
            </span>
            <span
              id={`${id}-${option}-hint`}
              className="text-muted-foreground block text-xs"
            >
              {t(`${option}Hint`)}
            </span>
          </span>
        </label>
      ))}
      <Confirm
        open={asking}
        title={t('oldestTitle')}
        body={t('oldestBody')}
        action={t('release_oldest')}
        onClose={() => setAsking(false)}
        onConfirm={() => onChange('release_oldest')}
      />
    </fieldset>
  );
}

function Release({
  bytes,
  disabled,
  onRelease,
}: {
  bytes: number;
  disabled: boolean;
  onRelease: () => void;
}) {
  const t = useTranslations('Settings.customerFiles');
  const locale = useLocale();
  const [asking, setAsking] = useState(false);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-foreground text-sm tabular-nums">
        {t('exportedSize', { size: formatSize(bytes, locale) })}
      </p>
      <Button
        type="button"
        variant="outline"
        disabled={disabled}
        onClick={() => setAsking(true)}
      >
        {t('release')}
      </Button>
      <Confirm
        open={asking}
        title={t('release')}
        body={t('releaseBody')}
        action={t('release')}
        onClose={() => setAsking(false)}
        onConfirm={onRelease}
      />
    </div>
  );
}

function Downloads({
  state,
  refresh,
  onPrepared,
  onDownload,
}: {
  state: InboundMediaState;
  refresh: () => Promise<void>;
  onPrepared: (open: OpenMediaExport) => void;
  onDownload: (id: string) => void;
}) {
  const t = useTranslations('Settings.customerFiles');
  const tErrors = useTranslations('Ui.errors');
  const locale = useLocale();
  const [busy, setBusy] = useState(false);
  const { open, exportable } = state;

  const fail = (status: number | undefined, code?: unknown) => {
    const found = routeErrorKey(status, code);
    toast.error(tErrors('key' in found ? found.key : 'unknown'));
  };
  const send = (url: string, method: 'HEAD' | 'POST') =>
    fetch(url, { method, cache: 'no-store' }).catch(() => null);

  async function prepare() {
    setBusy(true);
    const response = await send(EXPORTS, 'POST');
    const body = await response?.json().catch(() => null);
    if (!response?.ok) fail(response?.status, body?.code);
    else if (body?.export) onPrepared(body.export);
    else await refresh();
    setBusy(false);
  }

  // The browser downloads by following a link, which cannot show a refusal:
  // ask first.
  async function start(id: string) {
    setBusy(true);
    const url = `${EXPORTS}/${id}`;
    const response = await send(url, 'HEAD');
    if (response?.ok) {
      const link = document.createElement('a');
      link.href = url;
      link.download = '';
      link.click();
      onDownload(id);
    } else {
      fail(response?.status, response?.headers.get('X-Error-Code'));
    }
    setBusy(false);
  }

  async function confirm(id: string) {
    setBusy(true);
    const response = await send(`${EXPORTS}/${id}/confirm`, 'POST');
    if (!response?.ok) fail(response?.status);
    await refresh();
    setBusy(false);
  }

  if (open) {
    return (
      <Part
        key={open.id}
        open={open}
        busy={busy}
        onDownload={() => void start(open.id)}
        onConfirm={() => void confirm(open.id)}
      />
    );
  }
  if (state.files === 0) return null;
  if (exportable.files === 0) {
    return <p className="text-muted-foreground text-sm">{t('allDone')}</p>;
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-foreground text-sm tabular-nums">
        {t('pending', { size: formatSize(exportable.bytes, locale) })}
      </p>
      <Button
        type="button"
        variant="outline"
        disabled={busy}
        onClick={() => void prepare()}
      >
        {t('prepare')}
      </Button>
    </div>
  );
}

function Part({
  open,
  busy,
  onDownload,
  onConfirm,
}: {
  open: OpenMediaExport;
  busy: boolean;
  onDownload: () => void;
  onConfirm: () => void;
}) {
  const t = useTranslations('Settings.customerFiles');
  const locale = useLocale();
  const format = useFormatter();
  const id = useId();
  const [stored, setStored] = useState(false);
  const day = (at: string) =>
    format.dateTime(new Date(at), { dateStyle: 'medium' });

  return (
    <div className="space-y-3">
      <p className="text-foreground text-sm tabular-nums">
        {t('part', {
          from: day(open.from),
          to: day(open.to),
          files: open.files,
          size: formatSize(open.bytes, locale),
        })}
      </p>
      <Button type="button" disabled={busy} onClick={onDownload}>
        <Download aria-hidden className="size-4" />
        {t('download')}
      </Button>
      {open.delivered && (
        <div className="space-y-3">
          <label className="text-foreground flex items-center gap-2 text-sm">
            <Checkbox
              aria-labelledby={id}
              checked={stored}
              onCheckedChange={(checked) => setStored(checked === true)}
            />
            <span id={id}>{t('haveIt')}</span>
          </label>
          <Button
            type="button"
            variant="outline"
            disabled={!stored || busy}
            onClick={onConfirm}
          >
            {t('confirm')}
          </Button>
        </div>
      )}
    </div>
  );
}
