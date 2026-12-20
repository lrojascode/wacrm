'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';

import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import type { MetaSettingsView } from '@/lib/conversions/meta/settings';

type Busy = null | 'token' | 'dataset' | 'options' | 'check' | 'toggle';

/** Códigos de error que la pantalla sabe traducir (`Conversions.settings.errors`). */
const ERROR_CODES = [
  'invalid',
  'whatsapp_missing',
  'waba_missing',
  'token_missing',
  'token_invalid',
  'permission_denied',
  'dataset_missing',
  'dataset_mismatch',
  'unreachable',
  'rejected',
] as const;

const CHECKS = [1, 2, 3, 4, 5, 6] as const;
const TOKEN_STEPS = [1, 2, 3, 4, 5, 6] as const;

function Step({
  number,
  title,
  body,
}: {
  number: number;
  title: string;
  body: string;
}) {
  return (
    <AccordionItem className="border-border">
      <AccordionTrigger className="text-muted-foreground hover:text-foreground hover:no-underline">
        <span className="flex items-center gap-2 text-left">
          <span className="bg-primary text-primary-foreground flex size-5 shrink-0 items-center justify-center rounded-full text-xs font-bold">
            {number}
          </span>
          {title}
        </span>
      </AccordionTrigger>
      <AccordionContent className="text-muted-foreground text-sm">
        {body}
      </AccordionContent>
    </AccordionItem>
  );
}

interface Reply {
  settings?: MetaSettingsView;
  dataset_id?: string | null;
  can_create?: boolean;
  check?: string | null;
  meta_dataset_id?: string | null;
  ok?: boolean;
  code?: string;
}

/** Tarjeta del propietario: token, conjunto de datos, opciones y el interruptor. */
export function MetaConversionsCard() {
  const t = useTranslations('Conversions.settings');
  const format = useFormatter();

  const [view, setView] = useState<MetaSettingsView | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState<Busy>(null);
  const [token, setToken] = useState('');
  const [manualDataset, setManualDataset] = useState('');
  const [windowDays, setWindowDays] = useState('7');
  const [qualified, setQualified] = useState(false);
  const [testCode, setTestCode] = useState('');
  const [canCreate, setCanCreate] = useState(false);
  const [checkCode, setCheckCode] = useState<string | null>(null);
  const [checkDataset, setCheckDataset] = useState<string | null>(null);

  const adopt = useCallback((next: MetaSettingsView) => {
    setView(next);
    setWindowDays(String(next.attribution_window_days));
    setQualified(next.qualified_lead_enabled);
    setTestCode(next.test_event_code ?? '');
  }, []);

  const load = useCallback(async () => {
    setLoadFailed(false);
    let settings: MetaSettingsView | null = null;
    try {
      const response = await fetch('/api/conversions/meta/settings', {
        cache: 'no-store',
      });
      if (response.ok)
        settings = ((await response.json()) as Reply).settings ?? null;
    } catch {
      settings = null;
    }
    if (settings) adopt(settings);
    else setLoadFailed(true);
  }, [adopt]);

  /** Vuelve a pedir la vista sin tocar lo que se está escribiendo en las opciones. */
  const refresh = useCallback(async () => {
    try {
      const response = await fetch('/api/conversions/meta/settings', {
        cache: 'no-store',
      });
      if (!response.ok) return;
      const data = (await response.json()) as Reply;
      if (data.settings) setView(data.settings);
    } catch {
      // La vista anterior sigue siendo válida.
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const errorText = (code: unknown) =>
    typeof code === 'string' &&
    (ERROR_CODES as readonly string[]).includes(code)
      ? t(`errors.${code as (typeof ERROR_CODES)[number]}`)
      : t('errors.server');

  /** Hace la petición, avisa de lo que falle y devuelve los datos si salió bien. */
  async function apply(
    action: Exclude<Busy, null>,
    url: string,
    init?: RequestInit
  ): Promise<Reply | null> {
    setBusy(action);
    try {
      const response = await fetch(url, init);
      const data = (await response.json().catch(() => ({}))) as Reply;
      if (response.ok) {
        if (data.settings) setView(data.settings);
        return data;
      }
      if (response.status === 400) toast.error(t('errors.invalid'));
      else if (response.status === 422) toast.error(errorText(data.code));
      else if (response.status === 429) toast.error(t('errors.rate_limited'));
      else toast.error(t('errors.server'));
      return null;
    } catch {
      toast.error(t('errors.server'));
      return null;
    } finally {
      setBusy(null);
    }
  }

  const put = (action: Exclude<Busy, null>, body: unknown) =>
    apply(action, '/api/conversions/meta/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  if (loadFailed) {
    return (
      <Card>
        <CardContent className="flex items-center gap-3 pt-6 text-sm">
          <span className="text-destructive">{t('loadFailed')}</span>
          <Button variant="outline" size="sm" onClick={() => void load()}>
            {t('retryLoad')}
          </Button>
        </CardContent>
      </Card>
    );
  }
  if (!view) {
    return (
      <Card>
        <CardContent
          role="status"
          className="text-muted-foreground flex items-center gap-2 pt-6 text-sm"
        >
          <Loader2 className="size-4 animate-spin" /> {t('loading')}
        </CardContent>
      </Card>
    );
  }

  const noWhatsapp = !view.whatsapp_connected || !view.waba_id_present;
  const locked = noWhatsapp || busy !== null;
  const attention = view.recent.failed + view.recent.unknown;
  const windowValid =
    /^\d+$/.test(windowDays) &&
    Number(windowDays) >= 1 &&
    Number(windowDays) <= 30;
  const shownCode = checkCode ?? view.last_check_code;

  async function saveToken() {
    const data = await put('token', { access_token: token.trim() });
    if (data) {
      setToken('');
      toast.success(t('tokenSaved'));
    }
  }

  async function removeToken() {
    const data = await put('token', { access_token: null });
    if (data) toast.success(t('tokenRemoved'));
  }

  async function findDataset(create: boolean) {
    const data = await apply('dataset', '/api/conversions/meta/dataset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(create ? { create: true } : {}),
    });
    if (!data) return;
    if (data.dataset_id) {
      toast.success(t('datasetFound', { id: data.dataset_id }));
      setCanCreate(false);
    } else if (data.can_create) {
      setCanCreate(true);
    }
  }

  async function saveManualDataset() {
    const data = await put('dataset', { dataset_id: manualDataset.trim() });
    if (data) setManualDataset('');
  }

  async function saveOptions() {
    const data = await put('options', {
      attribution_window_days: Number(windowDays),
      qualified_lead_enabled: qualified,
      test_event_code: testCode.trim() || null,
    });
    if (data) toast.success(t('optionsSaved'));
  }

  async function runCheck() {
    const data = await apply('check', '/api/conversions/meta/check', {
      method: 'POST',
    });
    if (!data) return;
    setCheckCode(data.code ?? null);
    setCheckDataset(data.meta_dataset_id ?? null);
    await refresh();
  }

  async function toggle(next: boolean) {
    const data = await put('toggle', { enabled: next });
    if (!data) return;
    if (data.check) {
      setCheckCode(data.check);
      setCheckDataset(data.meta_dataset_id ?? null);
    }
    toast.success(t(next ? 'enabledToast' : 'disabledToast'));
  }

  const canEnable =
    view.enabled ||
    (!!view.dataset_id && view.token_source !== 'none' && view.waba_id_present);

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-3">
          <CardTitle>{t('metaTitle')}</CardTitle>
          <Badge variant={view.enabled ? 'default' : 'secondary'}>
            {view.enabled ? t('on') : t('off')}
          </Badge>
        </div>
        <CardDescription>{t('metaDesc')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {noWhatsapp && (
          <Alert>
            <AlertDescription>
              {t('needsWhatsapp')}{' '}
              <a
                href="/settings?tab=whatsapp"
                className="text-primary underline"
              >
                {t('goToWhatsapp')}
              </a>
            </AlertDescription>
          </Alert>
        )}
        {view.test_event_code && (
          <Alert>
            <AlertTriangle />
            <AlertDescription>{t('testCodeActive')}</AlertDescription>
          </Alert>
        )}
        {attention > 0 && (
          <Alert variant="destructive">
            <AlertTriangle />
            <AlertDescription>
              {t('recentFailed', { count: attention })}
            </AlertDescription>
          </Alert>
        )}

        <section className="space-y-3">
          <h3 className="text-sm font-semibold">{t('tokenTitle')}</h3>
          <p
            className={
              view.token_source === 'none'
                ? 'text-destructive text-sm'
                : 'text-muted-foreground text-sm'
            }
          >
            {view.token_source === 'own'
              ? t('tokenUsingOwn')
              : view.token_source === 'whatsapp'
                ? t('tokenUsingWhatsapp')
                : t('tokenNone')}
          </p>
          <Field label={t('tokenLabel')} hint={t('tokenHint')}>
            {(control) => (
              <Input
                {...control}
                type="password"
                autoComplete="off"
                value={token}
                disabled={locked}
                onChange={(event) => setToken(event.target.value)}
              />
            )}
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={locked || token.trim() === ''}
              onClick={() => void saveToken()}
            >
              {busy === 'token' && <Loader2 className="animate-spin" />}
              {t('saveToken')}
            </Button>
            {view.token_source === 'own' && (
              <Button
                variant="outline"
                disabled={locked}
                onClick={() => void removeToken()}
              >
                {t('removeToken')}
              </Button>
            )}
          </div>
          <Accordion>
            <AccordionItem className="border-border">
              <AccordionTrigger className="text-muted-foreground hover:text-foreground hover:no-underline">
                {t('tokenStepsTitle')}
              </AccordionTrigger>
              <AccordionContent>
                <ol className="text-muted-foreground list-inside list-decimal space-y-1 text-sm">
                  {TOKEN_STEPS.map((n) => (
                    <li key={n}>{t(`tokenStep${n}`)}</li>
                  ))}
                </ol>
              </AccordionContent>
            </AccordionItem>
          </Accordion>
        </section>

        <section className="space-y-3">
          <h3 className="text-sm font-semibold">{t('datasetTitle')}</h3>
          {view.dataset_id ? (
            <p className="flex flex-wrap items-center gap-2 text-sm">
              <span>{t('datasetCurrent', { id: view.dataset_id })}</span>
              <Badge variant="outline">
                {view.dataset_source === 'manual'
                  ? t('datasetManual')
                  : t('datasetFromApi')}
              </Badge>
            </p>
          ) : (
            <p className="text-muted-foreground text-sm">{t('datasetNone')}</p>
          )}
          <Button
            variant="outline"
            disabled={locked}
            onClick={() => void findDataset(false)}
          >
            {busy === 'dataset' && <Loader2 className="animate-spin" />}
            {t('findDataset')}
          </Button>
          {canCreate && (
            <div className="space-y-2">
              <p className="text-muted-foreground text-sm">
                {t('createDatasetHint')}
              </p>
              <Button
                variant="outline"
                disabled={locked}
                onClick={() => void findDataset(true)}
              >
                {t('createDataset')}
              </Button>
            </div>
          )}
          <details className="text-sm">
            <summary className="text-muted-foreground cursor-pointer">
              {t('datasetManualLabel')}
            </summary>
            <div className="mt-2 space-y-2">
              <Field
                label={t('datasetManualLabel')}
                hint={t('datasetManualHint')}
              >
                {(control) => (
                  <Input
                    {...control}
                    inputMode="numeric"
                    value={manualDataset}
                    disabled={locked}
                    onChange={(event) => setManualDataset(event.target.value)}
                  />
                )}
              </Field>
              <Button
                disabled={locked || !/^\d{5,32}$/.test(manualDataset.trim())}
                onClick={() => void saveManualDataset()}
              >
                {t('saveDataset')}
              </Button>
            </div>
          </details>
        </section>

        <section className="space-y-3">
          <h3 className="text-sm font-semibold">{t('optionsTitle')}</h3>
          <Field label={t('windowLabel')} hint={t('windowHint')}>
            {(control) => (
              <Input
                {...control}
                type="number"
                min={1}
                max={30}
                step={1}
                value={windowDays}
                disabled={locked}
                onChange={(event) => setWindowDays(event.target.value)}
              />
            )}
          </Field>
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm">
              <Switch
                checked={qualified}
                disabled={locked}
                aria-label={t('qualifiedLabel')}
                onCheckedChange={setQualified}
              />
              <span>{t('qualifiedLabel')}</span>
            </div>
            <p className="text-muted-foreground text-xs">
              {t('qualifiedHint')}
            </p>
          </div>
          <Field label={t('testCodeLabel')} hint={t('testCodeHint')}>
            {(control) => (
              <Input
                {...control}
                value={testCode}
                disabled={locked}
                onChange={(event) => setTestCode(event.target.value)}
              />
            )}
          </Field>
          <p className="text-warning text-xs">{t('testCodeWarning')}</p>
          <Button
            disabled={locked || !windowValid}
            onClick={() => void saveOptions()}
          >
            {busy === 'options' && <Loader2 className="animate-spin" />}
            {t('saveOptions')}
          </Button>
        </section>

        <section className="space-y-3">
          <h3 className="text-sm font-semibold">{t('enableTitle')}</h3>
          <Button
            variant="outline"
            disabled={locked}
            onClick={() => void runCheck()}
          >
            {busy === 'check' && <Loader2 className="animate-spin" />}
            {t('check')}
          </Button>
          {shownCode && (
            <p
              className={
                shownCode === 'ok'
                  ? 'text-sm text-green-600'
                  : shownCode === 'ok_unverified' ||
                      shownCode === 'ok_manual_dataset'
                    ? 'text-muted-foreground text-sm'
                    : 'text-destructive text-sm'
              }
            >
              {shownCode === 'ok'
                ? t('checkOk')
                : shownCode === 'ok_unverified'
                  ? t('checkUnverified')
                  : shownCode === 'ok_manual_dataset'
                    ? checkCode && checkDataset
                      ? t('checkManualDataset', { id: checkDataset })
                      : t('checkUnverified')
                    : errorText(shownCode)}
            </p>
          )}
          {view.last_check_at && (
            <p className="text-muted-foreground text-xs">
              {t('lastCheck', {
                time: format.dateTime(new Date(view.last_check_at), {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                }),
              })}
            </p>
          )}
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm">
              <Switch
                checked={view.enabled}
                disabled={locked || !canEnable}
                aria-label={t('enableLabel')}
                onCheckedChange={(next) => void toggle(next)}
              />
              <span>{t('enableLabel')}</span>
            </div>
            <p className="text-muted-foreground text-xs">{t('enableHint')}</p>
          </div>
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-semibold">{t('checklistTitle')}</h3>
          <p className="text-muted-foreground text-sm">{t('checklistDesc')}</p>
          <Accordion>
            {CHECKS.map((n) => (
              <Step
                key={n}
                number={n}
                title={t(`check${n}Title`)}
                body={t(`check${n}Body`)}
              />
            ))}
          </Accordion>
        </section>
      </CardContent>
    </Card>
  );
}
