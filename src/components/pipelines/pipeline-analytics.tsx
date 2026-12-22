'use client';

import { useMemo } from 'react';
import type { PipelineStage } from '@/types';
import {
  DollarSign,
  TrendingUp,
  Target,
  BarChart3,
  Trophy,
  XCircle,
  Info,
} from 'lucide-react';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { useAuth } from '@/hooks/use-auth';
import { formatTotals } from '@/lib/currency';
import {
  lossReasonStats,
  pipelineStats,
  vendorStats,
  type DealGroup,
  type LossRow,
} from './summary';
import { useTranslations } from 'next-intl';

interface PipelineAnalyticsProps {
  stages: PipelineStage[];
  /** For the metric cards — respects the board's own vendor filter/"mine"
   *  toggle, so the headline numbers match the board underneath them. */
  groups: DealGroup[];
  /** The whole pipeline, filter-independent — the per-vendor breakdown
   *  below always compares the whole team, otherwise filtering to "mine"
   *  would hide the very comparison it's for. */
  teamGroups: DealGroup[];
  /** Who each `profiles.id` is. */
  names: ReadonlyMap<string, string>;
  /** Perdidos por motivo (ya filtrados por vendedor si la pantalla lo filtra). */
  losses: LossRow[];
  /** Todos los motivos de la empresa, también los archivados. */
  lossReasons: { id: string; label: string; archived_at: string | null }[];
}

export function PipelineAnalytics({
  stages,
  groups,
  teamGroups,
  names,
  losses,
  lossReasons,
}: PipelineAnalyticsProps) {
  const t = useTranslations('Pipelines.analytics');
  const { defaultCurrency } = useAuth();
  const stats = useMemo(
    () => pipelineStats(groups, stages, defaultCurrency),
    [groups, stages, defaultCurrency]
  );
  const byVendor = useMemo(
    () => vendorStats(teamGroups, defaultCurrency),
    [teamGroups, defaultCurrency]
  );

  const byReason = useMemo(
    () => lossReasonStats(losses, lossReasons),
    [losses, lossReasons]
  );

  return (
    <TooltipProvider>
      <div className="border-border bg-card/60 grid grid-cols-2 gap-3 rounded-xl border p-4 sm:grid-cols-3 xl:grid-cols-6">
        <Metric
          icon={<BarChart3 className="text-muted-foreground h-4 w-4" />}
          label={t('totalDeals')}
          value={String(stats.totalCount)}
          tooltip={t('totalDealsTooltip')}
          t={t}
        />
        <Metric
          icon={<DollarSign className="text-primary h-4 w-4" />}
          label={t('pipelineValue')}
          value={formatTotals(stats.totals, defaultCurrency)}
          tooltip={t('pipelineValueTooltip')}
          t={t}
        />
        <Metric
          icon={<Target className="text-info h-4 w-4" />}
          label={t('avgDealSize')}
          value={formatTotals(stats.averages, defaultCurrency)}
          tooltip={t('avgDealSizeTooltip')}
          t={t}
        />
        <Metric
          icon={
            <TrendingUp className="h-4 w-4 text-purple-700 dark:text-purple-300" />
          }
          label={t('weightedValue')}
          value={formatTotals(stats.weighted, defaultCurrency)}
          tooltip={t('weightedValueTooltip')}
          t={t}
        />
        <Metric
          icon={<Trophy className="text-primary h-4 w-4" />}
          label={t('wonThisMonth')}
          value={formatTotals(stats.wonValueThisMonth, defaultCurrency)}
          detail={t('wonCount', { count: stats.wonThisMonth })}
          tooltip={t('wonThisMonthTooltip')}
          t={t}
        />
        <Metric
          icon={<XCircle className="text-destructive h-4 w-4" />}
          label={t('lostThisMonth')}
          value={String(stats.lostThisMonth)}
          tooltip={t('lostThisMonthTooltip')}
          t={t}
        />
      </div>

      {byVendor.length > 0 && (
        <div className="border-border bg-card/60 mt-3 overflow-x-auto rounded-xl border p-4">
          <h3 className="text-muted-foreground mb-3 text-xs font-semibold tracking-wider uppercase">
            {t('byVendor')}
          </h3>
          <table className="w-full min-w-[480px] text-sm">
            <thead>
              <tr className="border-border text-muted-foreground border-b text-left text-[11px] tracking-wider uppercase">
                <th className="pb-2 font-medium">{t('vendor')}</th>
                <th className="pb-2 text-right font-medium">
                  {t('vendorDeals')}
                </th>
                <th className="pb-2 text-right font-medium">
                  {t('vendorValue')}
                </th>
                <th className="pb-2 text-right font-medium">
                  {t('vendorWon')}
                </th>
                <th className="pb-2 text-right font-medium">
                  {t('vendorConversion')}
                </th>
              </tr>
            </thead>
            <tbody>
              {byVendor.map((v) => (
                <tr
                  key={v.id ?? 'unassigned'}
                  className="border-border/50 border-b last:border-0"
                >
                  <td className="text-foreground py-2">
                    {v.id === null ? t('unassigned') : (names.get(v.id) ?? '')}
                  </td>
                  <td className="text-foreground py-2 text-right tabular-nums">
                    {v.dealCount}
                  </td>
                  <td className="text-foreground py-2 text-right tabular-nums">
                    {formatTotals(v.totals, defaultCurrency)}
                  </td>
                  <td className="text-foreground py-2 text-right tabular-nums">
                    {v.wonCount}
                  </td>
                  <td className="text-muted-foreground py-2 text-right tabular-nums">
                    {v.conversionRate === null
                      ? t('notAvailable')
                      : `${Math.round(v.conversionRate * 100)}%`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {byReason.length > 0 && (
        <div className="border-border bg-card/60 mt-3 overflow-x-auto rounded-xl border p-4">
          <h3 className="text-muted-foreground mb-3 text-xs font-semibold tracking-wider uppercase">
            {t('lossReasons')}
          </h3>
          <table className="w-full min-w-[360px] text-sm">
            <thead>
              <tr className="border-border text-muted-foreground border-b text-left text-[11px] tracking-wider uppercase">
                <th className="pb-2 font-medium">{t('reason')}</th>
                <th className="pb-2 text-right font-medium">
                  {t('reasonDeals')}
                </th>
                <th className="pb-2 text-right font-medium">
                  {t('reasonThisMonth')}
                </th>
                <th className="pb-2 text-right font-medium">
                  {t('reasonShare')}
                </th>
              </tr>
            </thead>
            <tbody>
              {byReason.map((r) => (
                <tr
                  key={r.id ?? 'none'}
                  className="border-border/50 border-b last:border-0"
                >
                  <td className="text-foreground py-2">
                    {r.label === null
                      ? t('noReason')
                      : r.archived
                        ? `${r.label} ${t('archived')}`
                        : r.label}
                  </td>
                  <td className="text-foreground py-2 text-right tabular-nums">
                    {r.deals}
                  </td>
                  <td className="text-foreground py-2 text-right tabular-nums">
                    {r.thisMonth}
                  </td>
                  <td className="text-muted-foreground py-2 text-right tabular-nums">
                    {Math.round(r.share * 100)}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </TooltipProvider>
  );
}

function Metric({
  icon,
  label,
  value,
  detail,
  tooltip,
  t,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  detail?: string;
  tooltip: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  t: any;
}) {
  return (
    <div className="bg-muted/50 rounded-lg p-3">
      <div className="text-muted-foreground flex items-center gap-1.5 text-[10px] font-medium tracking-wider uppercase">
        {icon}
        <span>{label}</span>
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                aria-label={t('howCalculated', { label })}
                className="text-muted-foreground hover:text-foreground focus-visible:ring-ring relative ml-auto rounded-sm outline-none after:absolute after:-inset-1.5 focus-visible:ring-3"
              />
            }
          >
            <Info className="h-3 w-3" />
          </TooltipTrigger>
          <TooltipContent side="top" className="max-w-xs text-left">
            {tooltip}
          </TooltipContent>
        </Tooltip>
      </div>
      <p className="text-foreground mt-1 text-base font-semibold">{value}</p>
      {detail && <p className="text-muted-foreground text-xs">{detail}</p>}
    </div>
  );
}
