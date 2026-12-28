'use client';

import { useEffect, useId, useState } from 'react';
import { HardDrive } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { statusErrorKey } from '@/lib/i18n/errors';
import { formatSize } from '@/lib/media/format-size';
import type { InboundMediaState } from '@/lib/storage/inbound-media-state';

const ENDPOINT = '/api/account/inbound-media';

/** What the owner can change. */
type Change = Partial<Pick<InboundMediaState, 'enabled'>>;

/** `next` is null when there is no answer to show. */
async function request(init: RequestInit) {
  const response = await fetch(ENDPOINT, init).catch(() => null);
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

  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    void request({ cache: 'no-store' }).then(({ next }) => {
      if (next) setState(next);
      else setFailed(true);
    });
  }, [attempt]);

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
