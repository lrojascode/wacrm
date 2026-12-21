'use client';

import { useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Download, Loader2 } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { LoadError } from '@/components/dashboard/load-error';
import { PipelineTabs } from '@/components/pipelines/pipeline-tabs';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/use-auth';
import { useWorkspacePermissions } from '@/hooks/use-workspace-permissions';
import { dayKey, fromWallTime } from '@/lib/i18n/time-zone';
import {
  byLost,
  byRate,
  lossRate,
  rateRows,
  RESPONSE_KEYS,
  type ListDimension,
  type LossReport,
  type LossRow,
  type RatedRow,
} from '@/lib/reports/loss-math';
import {
  presetPeriod,
  previousPeriod,
  readPeriod,
  type Period,
} from '@/lib/reports/loss-period';
import { downloadLossCsv } from './download-loss-csv';
import { LossDealsSheet } from './loss-deals-sheet';
import { LossAnalysisCard } from './loss-analysis-card';
import { LossHeatGrid } from './loss-heat-grid';
import { LossKpis } from './loss-kpis';
import { LossTable } from './loss-table';
import { PeriodPicker } from './period-picker';
import { useLossReport } from './use-loss-report';

interface Filters {
  period: Period;
  pipeline: string | null;
  seller: string | null;
}

function toSearch({ period, pipeline, seller }: Filters): string {
  const params = new URLSearchParams({ from: period.from, to: period.to });
  if (pipeline) params.set('pipeline', pipeline);
  if (seller) params.set('seller', seller);
  return params.toString();
}

type Open = {
  dim: ListDimension | null;
  key: string | null;
  name: string;
} | null;

const select =
  'border-input bg-muted text-foreground focus:border-ring focus:ring-ring/50 h-8 max-w-full min-w-0 rounded-lg border px-2.5 text-xs outline-none focus:ring-3 pointer-coarse:min-h-11';
const label = 'text-muted-foreground text-xs font-medium';

export function LossesView() {
  const t = useTranslations('Pipelines.losses');
  const format = useFormatter();
  const { defaultCurrency } = useAuth();
  const { can } = useWorkspacePermissions();
  const params = useSearchParams();
  const router = useRouter();
  const today = dayKey(new Date());
  const period =
    readPeriod(params.get('from'), params.get('to'), today) ??
    presetPeriod('30', today);
  const pipeline = params.get('pipeline') || null;
  const seller = params.get('seller') || null;
  const search = toSearch({ period, pipeline, seller });
  const go = (next: Filters) =>
    router.replace(`/pipelines/losses?${toSearch(next)}`, { scroll: false });

  const load = useLossReport(search);
  const report = load.status === 'failed' ? null : load.report;
  const [open, setOpen] = useState<Open>(null);
  const [exporting, setExporting] = useState(false);

  const dropFilters =
    load.status === 'failed' &&
    load.code === 'not_found' &&
    (pipeline || seller);
  useEffect(() => {
    if (dropFilters)
      router.replace(
        `/pipelines/losses?${toSearch({ period, pipeline: null, seller: null })}`,
        { scroll: false }
      );
    // `router` y `period` cambian de identidad sin que cambie la consulta.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dropFilters, search]);

  const exportAll = async () => {
    setExporting(true);
    await downloadLossCsv(
      `/api/reports/losses/export?${search}`,
      `perdidas-${period.from}_${period.to}.csv`,
      {
        failed: t('exportFailed'),
        truncated: t('exportTruncated'),
      }
    );
    setExporting(false);
  };

  const day = (value: string) =>
    format.dateTime(fromWallTime(`${value}T12:00:00`), {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  const previous = previousPeriod(period);

  return (
    <div className="space-y-4">
      <PipelineTabs current="losses" />

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-foreground text-2xl font-bold tracking-tight">
            {t('title')}
          </h1>
          <p className="text-muted-foreground mt-1 text-sm">{t('subtitle')}</p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!report || exporting}
          onClick={() => void exportAll()}
        >
          {exporting ? (
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
          ) : (
            <Download className="size-3.5" />
          )}
          {t('export')}
        </Button>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <PeriodPicker
          period={period}
          today={today}
          onChange={(next) => go({ period: next, pipeline, seller })}
        />
        {report && report.pipelines.length > 1 && (
          <div className="flex flex-col gap-1">
            <label htmlFor="losses-pipeline" className={label}>
              {t('filters.pipeline')}
            </label>
            <select
              id="losses-pipeline"
              value={pipeline ?? ''}
              onChange={(event) =>
                go({ period, pipeline: event.target.value || null, seller })
              }
              className={select}
            >
              <option value="">{t('filters.allPipelines')}</option>
              {report.pipelines.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </div>
        )}
        {report && report.scope === 'team' && (
          <div className="flex flex-col gap-1">
            <label htmlFor="losses-seller" className={label}>
              {t('filters.seller')}
            </label>
            <select
              id="losses-seller"
              value={seller ?? ''}
              onChange={(event) =>
                go({ period, pipeline, seller: event.target.value || null })
              }
              className={select}
            >
              <option value="">{t('filters.allSellers')}</option>
              <option value="none">{t('filters.unassigned')}</option>
              {Object.entries(report.sellers)
                .sort(([, a], [, b]) => a.localeCompare(b))
                .map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
            </select>
          </div>
        )}
      </div>

      {report?.scope === 'own' && (
        <p role="note" className="text-muted-foreground text-xs">
          {t('ownScope')}
        </p>
      )}

      <p className="text-muted-foreground text-xs">
        {t('period.compared', {
          from: day(previous.from),
          to: day(previous.to),
        })}
      </p>

      {load.status === 'failed' && !dropFilters ? (
        <LoadError
          message={load.code === 'timeout' ? t('loadTimeout') : t('loadFailed')}
          retry={t('retry')}
          onRetry={load.reload}
        />
      ) : !report ? (
        <>
          <div data-testid="losses-skeleton" aria-hidden className="space-y-3">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
              {[0, 1, 2, 3, 4].map((n) => (
                <div
                  key={n}
                  className="bg-muted/50 h-24 animate-pulse rounded-xl"
                />
              ))}
            </div>
            {[0, 1, 2].map((n) => (
              <div
                key={n}
                className="bg-muted/50 h-56 animate-pulse rounded-xl"
              />
            ))}
          </div>
          <p role="status" className="sr-only">
            {t('loading')}
          </p>
        </>
      ) : (
        <div
          aria-busy={load.status === 'loading' ? true : undefined}
          className="space-y-4"
        >
          <Body
            report={report}
            currency={defaultCurrency}
            seller={seller}
            onOpen={setOpen}
          />
          {report.scope === 'team' && can('conversations.read') && (
            <LossAnalysisCard
              period={period}
              pipelineId={pipeline}
              currency={defaultCurrency}
            />
          )}
        </div>
      )}

      <LossDealsSheet
        open={open}
        search={search}
        currency={defaultCurrency}
        onClose={() => setOpen(null)}
      />
    </div>
  );
}

const panel =
  'flex min-h-40 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-card/40 px-4 py-6 text-center';

function Body({
  report,
  currency,
  seller,
  onOpen,
}: {
  report: LossReport;
  currency: string;
  seller: string | null;
  onOpen: (open: Open) => void;
}) {
  const t = useTranslations('Pipelines.losses');
  const { current, rows, min_cases: min } = report;

  if (current.lost + current.won === 0) {
    return (
      <div className={panel}>
        <p className="text-foreground text-sm font-medium">
          {t('empty.title')}
        </p>
        <p className="text-muted-foreground text-xs">{t('empty.hint')}</p>
      </div>
    );
  }

  const kpis = (
    <LossKpis
      report={report}
      currency={currency}
      onOpenAll={() => onOpen({ dim: null, key: null, name: '' })}
    />
  );
  if (current.lost === 0) {
    return (
      <>
        {kpis}
        <div className={panel}>
          <p className="text-foreground text-sm font-medium">
            {t('noLosses.title')}
          </p>
          <p className="text-muted-foreground text-xs">
            {t('noLosses.hint', { won: current.won })}
          </p>
        </div>
      </>
    );
  }

  const open = (dim: ListDimension) => (key: string, name: string) =>
    onOpen({ dim, key, name });
  const rated = (list: LossRow[] | undefined) => rateRows(list, current.lost);
  const reasonName = (key: string) => {
    const reason = report.reasons[key];
    return key === 'none' || !reason
      ? { text: t('reasonNone') }
      : {
          text: reason.label,
          detail: reason.archived ? t('archived') : undefined,
        };
  };
  const sellerName = (key: string) => ({
    text:
      key === 'none'
        ? t('unassigned')
        : (report.sellers[key] ?? t('unassigned')),
  });
  const stageName = (key: string) => {
    if (key === 'direct') return { text: t('stageDirect') };
    const stage = report.stages[key];
    if (key === 'unknown' || !stage) return { text: t('stageUnknown') };
    return {
      text: stage.name,
      detail: report.pipelines.length > 1 ? stage.pipeline : undefined,
    };
  };
  const sourceName = (key: string) => ({
    text: t.has(`sources.${key}`) ? t(`sources.${key}`) : key,
  });
  const adName = (key: string) => {
    const ad = report.ads[key];
    const text =
      ad?.campaign && ad.ad
        ? t('adCampaign', { campaign: ad.campaign, ad: ad.ad })
        : (ad?.campaign ?? ad?.ad);
    return {
      text: text || t('adUnknown', { id: key.split('|').find(Boolean) ?? key }),
    };
  };
  const responseName = (key: string) => ({
    text: t.has(`response.${key}`) ? t(`response.${key}`) : key,
  });
  const inOrder = (list: RatedRow[]) =>
    [...list].sort(
      (a, b) =>
        RESPONSE_KEYS.indexOf(a.key as never) -
        RESPONSE_KEYS.indexOf(b.key as never)
    );
  const overall = lossRate(current.lost, current.won);

  return (
    <>
      {kpis}
      <div className="grid gap-4 xl:grid-cols-2">
        <LossTable
          id="losses-reason"
          title={t('sections.reason')}
          help={t('sections.reasonHelp')}
          rows={byLost(rated(rows.reason))}
          name={reasonName}
          show={{ won: false, rate: false, value: true }}
          minCases={min}
          currency={currency}
          onOpen={open('reason')}
        />
        {report.scope === 'team' && !seller && (
          <LossTable
            id="losses-seller"
            title={t('sections.seller')}
            help={t('sections.sellerHelp', { min })}
            rows={byRate(rated(rows.seller))}
            overallRate={overall}
            name={sellerName}
            show={{ won: true, rate: true, value: true }}
            minCases={min}
            currency={currency}
            onOpen={open('seller')}
          />
        )}
        <LossTable
          id="losses-stage"
          title={t('sections.stage')}
          help={t('sections.stageHelp')}
          rows={byLost(rated(rows.stage))}
          name={stageName}
          show={{ won: false, rate: false, value: true }}
          minCases={min}
          currency={currency}
          onOpen={open('stage')}
        />
        <LossTable
          id="losses-source"
          title={t('sections.source')}
          help={t('sections.sourceHelp')}
          rows={byRate(rated(rows.source))}
          name={sourceName}
          show={{ won: true, rate: true, value: false }}
          minCases={min}
          currency={currency}
          onOpen={open('source')}
        />
        {(rows.ad?.length ?? 0) > 0 && (
          <LossTable
            id="losses-ad"
            title={t('sections.ad')}
            help={t('sections.adHelp')}
            rows={byRate(rated(rows.ad))}
            name={adName}
            show={{ won: true, rate: true, value: false }}
            minCases={min}
            currency={currency}
            onOpen={open('ad')}
          />
        )}
        <LossHeatGrid
          id="losses-entry"
          title={t('sections.entry')}
          help={t('sections.entryHelp', { zone: report.time_zone })}
          rows={rows.slot}
          totalLost={current.lost}
          minCases={min}
          currency={currency}
          onOpen={(dim, key, name) => onOpen({ dim, key, name })}
        />
        <LossTable
          id="losses-response"
          title={t('sections.response')}
          help={t('sections.responseHelp')}
          rows={inOrder(rated(rows.response))}
          name={responseName}
          show={{ won: true, rate: true, value: false }}
          minCases={min}
          currency={currency}
          onOpen={open('response')}
        />
      </div>
    </>
  );
}
