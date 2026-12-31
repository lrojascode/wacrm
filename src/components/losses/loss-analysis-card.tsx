'use client';

import { useId, useState } from 'react';
import Link from 'next/link';
import { ExternalLink, Loader2, Settings } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { LoadError } from '@/components/dashboard/load-error';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import type {
  LossAnalysisSettings,
  LossAnalysisStatus,
  LossAnalysisView,
} from '@/lib/reports/loss-analysis';
import {
  BUDGET_CHOICES,
  SAMPLE_CHOICES,
} from '@/lib/reports/loss-analysis-settings';
import type { LossObjection } from '@/lib/reports/loss-objections';
import type { Period } from '@/lib/reports/loss-period';
import { useLossAnalysis, type LossAnalysis } from './use-loss-analysis';

interface LossAnalysisCardProps {
  period: Period;
  pipelineId: string | null;
  /** Para armar los nombres de los motivos y abrir chats. */
  currency: string;
}

const select =
  'border-input bg-muted text-foreground focus:border-ring focus:ring-ring/50 h-8 max-w-full min-w-0 rounded-lg border px-2.5 text-xs outline-none focus:ring-3 pointer-coarse:min-h-11';
const muted = 'text-muted-foreground text-xs';
const number = 'text-right tabular-nums';

export function LossAnalysisCard({
  period,
  pipelineId,
}: LossAnalysisCardProps) {
  const t = useTranslations('Pipelines.losses');
  const analysis = useLossAnalysis(period, pipelineId);
  const { status, failed } = analysis;
  const [settingsOpen, setSettingsOpen] = useState(false);

  return (
    <section
      aria-labelledby="loss-ai-title"
      className="border-border bg-card/60 rounded-xl border p-4"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <h2
            id="loss-ai-title"
            className="text-muted-foreground text-xs font-semibold tracking-wider uppercase"
          >
            {t('ai.title')}
          </h2>
          <Badge variant="secondary">{t('ai.badge')}</Badge>
        </div>
        {status?.can_manage && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t('ai.settings.open')}
            onClick={() => setSettingsOpen(true)}
          >
            <Settings className="size-4" aria-hidden />
          </Button>
        )}
      </div>
      <p className={`${muted} mt-1`}>{t('ai.intro')}</p>

      <div className="mt-3 space-y-3">
        {status === null && !failed ? (
          <div className="text-muted-foreground flex justify-center py-6">
            <Loader2 className="size-5 animate-spin" aria-hidden />
          </div>
        ) : failed ? (
          <>
            <LoadError
              message={t('ai.loadFailed')}
              retry={t('retry')}
              onRetry={analysis.reload}
            />
            <p className={muted}>{t('ai.baseStillValid')}</p>
          </>
        ) : status ? (
          <Content status={status} analysis={analysis} />
        ) : null}
      </div>

      {settingsOpen && status && (
        <SettingsDialog
          settings={status.settings}
          busy={analysis.busy}
          onClose={() => setSettingsOpen(false)}
          onSave={async (next) => {
            const saved = await analysis.save(next);
            if (saved) setSettingsOpen(false);
          }}
        />
      )}
    </section>
  );
}

function Content({
  status,
  analysis,
}: {
  status: LossAnalysisStatus;
  analysis: LossAnalysis;
}) {
  const t = useTranslations('Pipelines.losses');
  const format = useFormatter();
  const { settings, can_manage: canManage } = status;
  const view = status.run;
  const run = view?.run;
  const hasResults = !!view && view.progress.done > 0;
  const privacy = <p className={muted}>{t('ai.privacy')}</p>;
  const base = <p className={muted}>{t('ai.baseStillValid')}</p>;

  // 3. Apagado.
  if (!settings.enabled)
    return (
      <div className="space-y-2">
        <p className="text-foreground text-sm font-medium">
          {t('ai.off.title')}
        </p>
        {canManage ? (
          <>
            <p className={muted}>{t('ai.off.admin')}</p>
            {privacy}
            <Button
              type="button"
              size="sm"
              disabled={analysis.busy}
              onClick={() => void analysis.save({ ...settings, enabled: true })}
            >
              {t('ai.enable')}
            </Button>
          </>
        ) : (
          <p className={muted}>{t('ai.off.member')}</p>
        )}
      </div>
    );

  // 4. La IA no está lista.
  if (status.ai !== 'ready')
    return (
      <div className="space-y-2">
        <p className="text-foreground text-sm">
          {t(`ai.notReady.${status.ai}`)}
        </p>
        {canManage && (
          <Link
            href="/agents"
            className="text-foreground text-xs font-medium underline underline-offset-2"
          >
            {t('ai.notReady.link')}
          </Link>
        )}
        {base}
        {view && run?.status === 'done' && hasResults && (
          <Results status={status} view={view} analysis={analysis} />
        )}
      </div>
    );

  // 5. En marcha.
  if (view && run && (run.status === 'queued' || run.status === 'running')) {
    const { done, failed, skipped } = view.progress;
    const finished = done + failed + skipped;
    return (
      <div className="space-y-3">
        <Progress done={finished} total={run.sample_total} />
        {canManage && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={analysis.busy}
            onClick={() => void analysis.stop()}
          >
            {t('ai.stop')}
          </Button>
        )}
        {hasResults && (
          <Results status={status} view={view} analysis={analysis} />
        )}
      </div>
    );
  }

  // 6. Periodo demasiado largo.
  if (status.period_too_long)
    return <p className="text-foreground text-sm">{t('ai.tooLong')}</p>;

  // 8. Resultados.
  if (view && run && hasResults)
    return <Results status={status} view={view} analysis={analysis} />;

  // 7. Sin análisis, o fallido, o parado sin nada leído.
  const estimate = status.estimate;
  const otherRunning = status.active_run_id !== null;
  return (
    <div className="space-y-2">
      {run?.status === 'failed' && (
        <>
          <p className="text-foreground text-sm">
            {run.stop_reason && t.has(`ai.failed.${run.stop_reason}`)
              ? t(`ai.failed.${run.stop_reason}`)
              : t('ai.failed.generic')}
          </p>
          {base}
        </>
      )}
      {estimate &&
        (estimate.sample === 0 ? (
          <p className="text-foreground text-sm">{t('ai.nothing')}</p>
        ) : (
          <>
            <p className="text-foreground text-sm">
              {t('ai.estimate', {
                sample: estimate.sample,
                lost: estimate.lost,
                tokens: format.number(estimate.tokens),
                provider: status.provider ?? '',
                budget: format.number(settings.token_budget),
              })}
            </p>
            {estimate.wanted - estimate.sample > 0 && (
              <p className={muted}>
                {t('ai.estimateCut', {
                  count: estimate.wanted - estimate.sample,
                })}
              </p>
            )}
            {privacy}
            {canManage && (
              <div className="space-y-1.5 pt-1">
                <Button
                  type="button"
                  size="sm"
                  disabled={analysis.busy || otherRunning}
                  onClick={() => void analysis.start()}
                >
                  {analysis.busy ? (
                    <Loader2 className="size-3.5 animate-spin" aria-hidden />
                  ) : null}
                  {run?.status === 'failed' ? t('ai.rerun') : t('ai.run')}
                </Button>
                {otherRunning && (
                  <p className={muted}>{t('ai.otherRunning')}</p>
                )}
              </div>
            )}
          </>
        ))}
    </div>
  );
}

function Progress({ done, total }: { done: number; total: number }) {
  const t = useTranslations('Pipelines.losses');
  const id = useId();
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  return (
    <div className="space-y-1.5">
      <p id={id} className="text-foreground text-sm">
        {t('ai.progress', { done, total })}
      </p>
      <div
        role="progressbar"
        aria-labelledby={id}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
        className="bg-muted h-1.5 w-full rounded-full"
      >
        <div
          className="bg-primary h-1.5 rounded-full transition-[width]"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

function Results({
  status,
  view,
  analysis,
}: {
  status: LossAnalysisStatus;
  view: LossAnalysisView;
  analysis: LossAnalysis;
}) {
  const t = useTranslations('Pipelines.losses');
  const format = useFormatter();
  const [open, setOpen] = useState<LossObjection | null>(null);
  const { run, progress, summary } = view;
  const category = (key: string) =>
    t.has(`ai.categories.${key}`) ? t(`ai.categories.${key}`) : key;
  const reasonOf = (reason: string | null) => reason ?? t('reasonNone');
  const percent = (share: number) =>
    `${format.number(Math.round(share * 100))} %`;
  const finishedAt = new Date(run.finished_at ?? run.created_at);
  const notes = [
    run.stop_reason === 'budget'
      ? t('ai.partial.budget', {
          done: progress.done,
          total: run.sample_total,
        })
      : null,
    run.status === 'stopped'
      ? t('ai.partial.stopped', {
          done: progress.done,
          total: run.sample_total,
        })
      : null,
    progress.failed > 0
      ? t('ai.partial.failed', { count: progress.failed })
      : null,
  ].filter((note): note is string => note !== null);
  const opened = open
    ? view.items.filter((item) => item.category === open)
    : [];

  return (
    <div className="space-y-3">
      {notes.map((note) => (
        <p key={note} role="note" className="text-muted-foreground text-xs">
          {note}
        </p>
      ))}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[520px] text-sm">
          <thead>
            <tr className="border-border text-muted-foreground border-b text-[11px] tracking-wider uppercase">
              <th scope="col" className="pb-2 text-left font-medium">
                <span className="sr-only">{t('ai.title')}</span>
              </th>
              <th scope="col" className={`pb-2 font-medium ${number}`}>
                {t('ai.result.chats')}
              </th>
              <th scope="col" className={`pb-2 font-medium ${number}`}>
                {t('ai.result.share')}
              </th>
              <th scope="col" className="pb-2 pl-4 text-left font-medium">
                {t('ai.result.quotes')}
              </th>
            </tr>
          </thead>
          <tbody>
            {summary.objections.map((row) => {
              const name = category(row.category);
              return (
                <tr
                  key={row.category}
                  className="border-border/50 border-b align-top last:border-0"
                >
                  <td className="py-2 pr-3 text-left">
                    <button
                      type="button"
                      aria-label={t('ai.result.seeChats', {
                        count: row.chats,
                        name,
                      })}
                      onClick={() => setOpen(row.category)}
                      className="text-foreground focus-visible:ring-ring block rounded-sm text-left outline-none hover:underline focus-visible:ring-3 pointer-coarse:min-h-11"
                    >
                      {name}
                    </button>
                  </td>
                  <td className={`text-foreground py-2 ${number}`}>
                    {row.chats}
                  </td>
                  <td className={`py-2 ${number}`}>
                    <div className="flex items-center justify-end gap-2">
                      <div className="bg-muted h-1.5 w-24 rounded-full">
                        <div
                          className="bg-destructive/70 h-1.5 rounded-full"
                          style={{ width: `${Math.round(row.share * 100)}%` }}
                        />
                      </div>
                      <span className="text-muted-foreground w-10">
                        {percent(row.share)}
                      </span>
                    </div>
                  </td>
                  <td className="py-2 pl-4 text-left">
                    <div className="space-y-1">
                      {row.quotes.map((quote, index) => (
                        <div key={index} className="flex items-start gap-1.5">
                          <blockquote className="border-border text-muted-foreground border-l-2 pl-4 -indent-[0.6em] text-xs">
                            «{quote.quote}»
                          </blockquote>
                          {quote.conversation_id && (
                            <Link
                              href={`/inbox/${quote.conversation_id}`}
                              aria-label={t('ai.result.openChat')}
                              className="text-muted-foreground hover:text-foreground shrink-0"
                            >
                              <ExternalLink className="size-3.5" aria-hidden />
                            </Link>
                          )}
                        </div>
                      ))}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {summary.compared > 0 && (
        <div className="space-y-2">
          <h3 className="text-foreground text-sm font-medium">
            {t('ai.result.mismatchTitle')}
          </h3>
          <p className={muted}>
            {t('ai.result.mismatch', {
              count: summary.disagree,
              total: summary.compared,
            })}
          </p>
          {summary.mismatches.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-border text-muted-foreground border-b text-[11px] tracking-wider uppercase">
                    <th scope="col" className="pb-2 text-left font-medium">
                      {t('ai.result.marked')}
                    </th>
                    <th scope="col" className="pb-2 text-left font-medium">
                      {t('ai.result.detected')}
                    </th>
                    <th scope="col" className={`pb-2 font-medium ${number}`}>
                      {t('ai.result.chats')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {summary.mismatches.map((row) => (
                    <tr
                      key={`${row.reason_id}:${row.category}`}
                      className="border-border/50 border-b last:border-0"
                    >
                      <td className="text-foreground py-2 text-left">
                        {reasonOf(row.reason)}
                      </td>
                      <td className="text-foreground py-2 text-left">
                        {category(row.category)}
                      </td>
                      <td className={`text-foreground py-2 ${number}`}>
                        {row.chats}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <div className="space-y-1">
        <p className={muted}>
          {run.origin === 'weekly' ? `${t('ai.result.weekly')} ` : ''}
          {t('ai.result.footer', {
            date: format.dateTime(finishedAt, {
              dateStyle: 'medium',
              timeStyle: 'short',
            }),
            done: progress.done,
            lost: run.lost_total,
            tokens: format.number(progress.tokens_used),
            model: run.model ?? '',
          })}
        </p>
        <p className={muted}>{t('ai.disclaimer')}</p>
        {status.can_manage && run.status === 'done' && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={analysis.busy || status.active_run_id !== null}
            onClick={() => void analysis.start()}
          >
            {t('ai.rerun')}
          </Button>
        )}
      </div>

      <Sheet
        open={open !== null}
        onOpenChange={(next) => !next && setOpen(null)}
      >
        <SheetContent
          side="right"
          className="data-[side=right]:w-full data-[side=right]:sm:max-w-lg"
        >
          <SheetHeader className="pr-12">
            <SheetTitle>{open ? category(open) : ''}</SheetTitle>
            <SheetDescription>
              {open
                ? t('ai.result.seeChats', {
                    count: opened.length,
                    name: category(open),
                  })
                : ''}
            </SheetDescription>
          </SheetHeader>
          <ul className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
            {opened.map((item) => (
              <li
                key={item.seq}
                className="border-border/50 flex items-start justify-between gap-3 border-b py-3"
              >
                <div className="text-muted-foreground min-w-0 space-y-0.5 text-xs">
                  <p className="text-foreground text-sm font-medium">
                    {item.title ?? t('stageUnknown')}
                  </p>
                  <p>
                    {t('deals.reason')} {reasonOf(item.reason)}
                  </p>
                  {item.label && (
                    <p className="text-foreground">{item.label}</p>
                  )}
                  {item.quote && (
                    <p className="-indent-[0.6em]">«{item.quote}»</p>
                  )}
                </div>
                {item.conversation_id && (
                  <Link
                    href={`/inbox/${item.conversation_id}`}
                    aria-label={t('ai.result.openChat')}
                    className="text-muted-foreground hover:text-foreground shrink-0"
                  >
                    <ExternalLink className="size-3.5" aria-hidden />
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </SheetContent>
      </Sheet>
    </div>
  );
}

function SettingsDialog({
  settings,
  busy,
  onClose,
  onSave,
}: {
  settings: LossAnalysisSettings;
  busy: boolean;
  onClose: () => void;
  onSave: (next: LossAnalysisSettings) => Promise<void>;
}) {
  const t = useTranslations('Pipelines.losses');
  const format = useFormatter();
  const id = useId();
  const [draft, setDraft] = useState(settings);
  // Un valor guardado que ya no está en la lista se conserva como opción.
  const choices = <T extends number>(list: readonly T[], saved: number) =>
    list.some((value) => value === saved)
      ? [...list]
      : [...list, saved].sort((a, b) => a - b);

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{t('ai.settings.title')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <span id={`${id}-enabled`} className="text-foreground text-sm">
              {t('ai.settings.enabled')}
            </span>
            <Switch
              aria-labelledby={`${id}-enabled`}
              checked={draft.enabled}
              onCheckedChange={(checked) =>
                setDraft({
                  ...draft,
                  enabled: checked,
                  weekly_enabled: checked && draft.weekly_enabled,
                })
              }
            />
          </div>
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-3">
              <span id={`${id}-weekly`} className="text-foreground text-sm">
                {t('ai.settings.weekly')}
              </span>
              <Switch
                aria-labelledby={`${id}-weekly`}
                checked={draft.enabled && draft.weekly_enabled}
                disabled={!draft.enabled}
                onCheckedChange={(checked) =>
                  setDraft({ ...draft, weekly_enabled: checked })
                }
              />
            </div>
            <p className={muted}>{t('ai.settings.weeklyHelp')}</p>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor={`${id}-sample`} className={muted}>
              {t('ai.settings.sample')}
            </label>
            <select
              id={`${id}-sample`}
              value={draft.sample_size}
              onChange={(event) =>
                setDraft({ ...draft, sample_size: Number(event.target.value) })
              }
              className={select}
            >
              {choices(SAMPLE_CHOICES, settings.sample_size).map((value) => (
                <option key={value} value={value}>
                  {format.number(value)}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor={`${id}-budget`} className={muted}>
              {t('ai.settings.budget')}
            </label>
            <select
              id={`${id}-budget`}
              value={draft.token_budget}
              onChange={(event) =>
                setDraft({ ...draft, token_budget: Number(event.target.value) })
              }
              className={select}
            >
              {choices(BUDGET_CHOICES, settings.token_budget).map((value) => (
                <option key={value} value={value}>
                  {format.number(value)}
                </option>
              ))}
            </select>
            <p className={muted}>{t('ai.settings.budgetHelp')}</p>
          </div>
          <p className={muted}>{t('ai.privacy')}</p>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {t('ai.settings.cancel')}
          </Button>
          <Button
            type="button"
            disabled={busy}
            onClick={() => void onSave(draft)}
          >
            {t('ai.settings.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
