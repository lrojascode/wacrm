'use client';

import { useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { formatTotals } from '@/lib/currency';
import type { RatedRow } from '@/lib/reports/loss-math';
import { cn } from '@/lib/utils';

interface LossTableProps {
  id: string;
  title: string;
  help: string;
  rows: RatedRow[];
  name: (key: string) => { text: string; detail?: string };
  show: { won: boolean; rate: boolean; value: boolean };
  /** Tasa del conjunto, para la línea de referencia. Sin ella no hay línea. */
  overallRate?: number | null;
  minCases: number;
  currency: string;
  onOpen: (key: string, name: string) => void;
  /** Filas visibles antes de «Ver más». Por defecto 10. */
  limit?: number;
  /** Sin marco propio: va dentro de otra sección (el mapa en móvil). */
  bare?: boolean;
}

const number = 'text-right tabular-nums';

export function LossTable({
  id,
  title,
  help,
  rows,
  name,
  show,
  overallRate,
  minCases,
  currency,
  onOpen,
  limit = 10,
  bare = false,
}: LossTableProps) {
  const t = useTranslations('Pipelines.losses');
  const format = useFormatter();
  const [all, setAll] = useState(false);
  const visible = all ? rows : rows.slice(0, limit);
  const percent = (rate: number) =>
    `${format.number(Math.round(rate * 100))} %`;
  const Heading = bare ? 'h3' : 'h2';

  return (
    <section
      aria-labelledby={id}
      className={cn(!bare && 'border-border bg-card/60 rounded-xl border p-4')}
    >
      <Heading
        id={id}
        className="text-muted-foreground text-xs font-semibold tracking-wider uppercase"
      >
        {title}
      </Heading>
      {help && <p className="text-muted-foreground mt-1 text-xs">{help}</p>}
      {rows.length === 0 ? (
        <p className="text-muted-foreground py-6 text-center text-xs">
          {t('noRows')}
        </p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[520px] text-sm">
            <thead>
              <tr className="border-border text-muted-foreground border-b text-[11px] tracking-wider uppercase">
                <th scope="col" className="pb-2 text-left font-medium">
                  <span className="sr-only">{title}</span>
                </th>
                <th scope="col" className={cn('pb-2 font-medium', number)}>
                  {t('columns.lost')}
                </th>
                {show.won && (
                  <th scope="col" className={cn('pb-2 font-medium', number)}>
                    {t('columns.won')}
                  </th>
                )}
                {show.rate && (
                  <th scope="col" className={cn('pb-2 font-medium', number)}>
                    {t('columns.rate')}
                  </th>
                )}
                <th scope="col" className={cn('pb-2 font-medium', number)}>
                  {t('columns.share')}
                </th>
                {show.value && (
                  <th scope="col" className={cn('pb-2 font-medium', number)}>
                    {t('columns.value')}
                  </th>
                )}
                <th scope="col" className={cn('pb-2 font-medium', number)}>
                  {t('columns.change')}
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => {
                const label = name(row.key);
                const pct = Math.round(row.share * 100);
                return (
                  <tr
                    key={row.key}
                    className="border-border/50 border-b last:border-0"
                  >
                    <td className="py-2 pr-3 text-left">
                      <button
                        type="button"
                        disabled={row.lost === 0}
                        aria-label={t('columns.seeDeals', {
                          count: row.lost,
                          name: label.text,
                        })}
                        onClick={() => onOpen(row.key, label.text)}
                        className="text-foreground focus-visible:ring-ring block rounded-sm text-left outline-none hover:underline focus-visible:ring-3 disabled:cursor-default disabled:no-underline pointer-coarse:min-h-11"
                      >
                        <span>{label.text}</span>
                        {label.detail && (
                          <span className="text-muted-foreground block text-xs">
                            {label.detail}
                          </span>
                        )}
                      </button>
                    </td>
                    <td className={cn('text-foreground py-2', number)}>
                      {row.lost}
                    </td>
                    {show.won && (
                      <td className={cn('text-foreground py-2', number)}>
                        {row.won}
                      </td>
                    )}
                    {show.rate && (
                      <td className={cn('text-foreground py-2', number)}>
                        {row.enough && row.rate !== null ? (
                          percent(row.rate)
                        ) : (
                          <span
                            title={t('smallSampleHelp', { min: minCases })}
                            className="text-muted-foreground text-xs"
                          >
                            {t('smallSample')}
                          </span>
                        )}
                      </td>
                    )}
                    <td className={cn('py-2', number)}>
                      <div className="flex items-center justify-end gap-2">
                        <div className="bg-muted h-1.5 w-24 rounded-full">
                          <div
                            className="bg-destructive/70 h-1.5 rounded-full"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <span className="text-muted-foreground w-10">
                          {pct} %
                        </span>
                      </div>
                    </td>
                    {show.value && (
                      <td className={cn('text-foreground py-2', number)}>
                        {row.lost_value.length > 0
                          ? formatTotals(row.lost_value, currency)
                          : '—'}
                      </td>
                    )}
                    <td className={cn('text-muted-foreground py-2', number)}>
                      {show.rate && row.prevRate !== null
                        ? percent(row.prevRate)
                        : row.prev_lost}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {!all && rows.length > limit && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="mt-2"
          onClick={() => setAll(true)}
        >
          {t('deals.more')}
        </Button>
      )}
      {overallRate != null && (
        <p className="text-muted-foreground mt-2 text-xs">
          {t('teamRate', { rate: Math.round(overallRate * 100) })}
        </p>
      )}
    </section>
  );
}
