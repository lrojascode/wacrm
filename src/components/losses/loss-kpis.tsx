'use client';

import type { ReactNode } from 'react';
import { Info } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { formatTotals } from '@/lib/currency';
import {
  changeBetween,
  duration,
  lossRate,
  pointsBetween,
  type LossReport,
} from '@/lib/reports/loss-math';
import { cn } from '@/lib/utils';

interface LossKpisProps {
  report: LossReport;
  currency: string;
  onOpenAll: () => void;
}

/** Subir pérdidas o tasa es malo; bajar, bueno; igual, sin color. */
const tone = (delta: number) =>
  delta > 0 ? 'text-destructive' : delta < 0 ? 'text-success' : undefined;

function Card({
  label,
  help,
  className,
  children,
}: {
  label: string;
  help: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        'border-border bg-card/60 rounded-xl border p-3',
        className
      )}
    >
      <div className="text-muted-foreground flex items-center gap-1.5 text-[10px] font-medium tracking-wider uppercase">
        <span>{label}</span>
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                aria-label={help}
                className="text-muted-foreground hover:text-foreground focus-visible:ring-ring relative ml-auto rounded-sm outline-none after:absolute after:-inset-1.5 focus-visible:ring-3"
              />
            }
          >
            <Info className="h-3 w-3" />
          </TooltipTrigger>
          <TooltipContent side="top" className="max-w-xs text-left">
            {help}
          </TooltipContent>
        </Tooltip>
      </div>
      {children}
    </div>
  );
}

const Value = ({ children }: { children: ReactNode }) => (
  <p className="text-foreground mt-1 text-xl font-semibold">{children}</p>
);
const Line = ({ children }: { children: ReactNode }) => (
  <p className="text-muted-foreground flex flex-wrap gap-x-2 text-xs">
    {children}
  </p>
);

export function LossKpis({ report, currency, onOpenAll }: LossKpisProps) {
  const t = useTranslations('Pipelines.losses');
  const format = useFormatter();
  const { current, previous } = report;

  const number = (value: number) =>
    format.number(value, { maximumFractionDigits: 1 });
  const signed = (value: number) =>
    `${value > 0 ? '+' : value < 0 ? '−' : ''}${number(Math.abs(value))}`;
  const time = (hours: number) => {
    const { unit, value } = duration(hours);
    return t(`duration.${unit}`, { value: number(value) });
  };
  const percent = (rate: number) =>
    `${format.number(Math.round(rate * 100))} %`;

  const lostChange = changeBetween(current.lost, previous.lost);
  const rate = lossRate(current.lost, current.won);
  const prevRate = lossRate(previous.lost, previous.won);
  const points = pointsBetween(rate, prevRate);

  return (
    <TooltipProvider>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Card label={t('kpi.lost')} help={t('kpi.lostHelp')}>
          <p className="text-foreground mt-1 text-xl font-semibold">
            <button
              type="button"
              onClick={onOpenAll}
              className="focus-visible:ring-ring rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-3 pointer-coarse:min-h-11"
            >
              {format.number(current.lost)}
            </button>
          </p>
          <Line>{t('kpi.won', { count: current.won })}</Line>
          <Line>
            {lostChange !== null && (
              <span
                className={tone(lostChange)}
              >{`${signed(Math.round(lostChange * 100))} %`}</span>
            )}
            <span>
              {t('kpi.previous', { value: format.number(previous.lost) })}
            </span>
          </Line>
        </Card>

        <Card label={t('kpi.rate')} help={t('kpi.rateHelp')}>
          <Value>{rate === null ? t('kpi.notAvailable') : percent(rate)}</Value>
          {prevRate !== null && (
            <Line>
              {points !== null && (
                <span className={tone(points)}>
                  {t('kpi.points', { value: signed(points) })}
                </span>
              )}
              <span>{t('kpi.previous', { value: percent(prevRate) })}</span>
            </Line>
          )}
        </Card>

        <Card label={t('kpi.value')} help={t('kpi.valueHelp')}>
          <Value>{formatTotals(report.lost_value, currency)}</Value>
          <Line>
            {t('kpi.previous', {
              value: formatTotals(report.previous_lost_value, currency),
            })}
          </Line>
        </Card>

        <Card
          label={t('kpi.time')}
          help={t('kpi.timeHelp', { count: current.timed })}
        >
          <Value>
            {current.avg_hours === null
              ? t('kpi.notAvailable')
              : time(current.avg_hours)}
          </Value>
          {current.median_hours !== null && (
            <Line>
              {t('kpi.median', { value: time(current.median_hours) })}
            </Line>
          )}
          {previous.avg_hours !== null && (
            <Line>
              {t('kpi.previous', { value: time(previous.avg_hours) })}
            </Line>
          )}
        </Card>

        <Card
          label={t('kpi.noReason')}
          help={t('kpi.noReasonHelp')}
          className="col-span-2 lg:col-span-1"
        >
          <Value>{format.number(current.without_reason)}</Value>
          {current.lost > 0 && (
            <Line>
              {t('kpi.ofLost', {
                percent: Math.round(
                  (current.without_reason / current.lost) * 100
                ),
              })}
            </Line>
          )}
          <Line>
            {t('kpi.previous', {
              value: format.number(previous.without_reason),
            })}
          </Line>
        </Card>
      </div>
    </TooltipProvider>
  );
}
