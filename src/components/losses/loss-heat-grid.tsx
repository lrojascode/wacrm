'use client';

import { useTranslations } from 'next-intl';
import {
  foldSlots,
  rateRows,
  slotCells,
  type LossRow,
} from '@/lib/reports/loss-math';
import { cn } from '@/lib/utils';
import { LossTable } from './loss-table';

interface LossHeatGridProps {
  id: string;
  title: string;
  help: string;
  /** `report.rows.slot` */
  rows: LossRow[] | undefined;
  totalLost: number;
  minCases: number;
  currency: string;
  onOpen: (dim: 'cell' | 'weekday' | 'band', key: string, name: string) => void;
}

const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];
const BANDS = [0, 1, 2, 3, 4, 5, 6, 7];

function shade(lost: number, max: number): string {
  const share = max > 0 ? lost / max : 0;
  if (lost === 0) return 'bg-muted/30';
  if (share <= 0.25) return 'bg-destructive/15';
  if (share <= 0.5) return 'bg-destructive/30';
  if (share <= 0.75) return 'bg-destructive/50';
  return 'bg-destructive/70 text-white';
}

export function LossHeatGrid({
  id,
  title,
  help,
  rows,
  totalLost,
  minCases,
  currency,
  onOpen,
}: LossHeatGridProps) {
  const t = useTranslations('Pipelines.losses');
  const cells = slotCells(rows);
  const max = Math.max(0, ...cells.map((cell) => cell.lost));
  const band = (n: number) => t('hourBand', { from: 3 * n, to: 3 * n + 3 });
  const weekday = (n: number) => t(`weekdays.${n}`);
  const missing = totalLost - cells.reduce((sum, cell) => sum + cell.lost, 0);

  return (
    <section
      aria-labelledby={id}
      className="border-border bg-card/60 rounded-xl border p-4"
    >
      <h2
        id={id}
        className="text-muted-foreground text-xs font-semibold tracking-wider uppercase"
      >
        {title}
      </h2>
      <p className="text-muted-foreground mt-1 text-xs">{help}</p>

      <div className="mt-3 overflow-x-auto max-lg:hidden">
        <table className="w-full text-xs">
          <thead>
            <tr>
              <th scope="col" className="pb-1" />
              {BANDS.map((n) => (
                <th
                  key={n}
                  scope="col"
                  className="text-muted-foreground pb-1 text-center font-medium"
                >
                  {band(n)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {WEEKDAYS.map((day) => (
              <tr key={day}>
                <th
                  scope="row"
                  className="text-muted-foreground py-0.5 pr-2 text-left font-medium"
                >
                  {weekday(day)}
                </th>
                {BANDS.map((n) => {
                  const cell = cells[day * 8 + n];
                  const label = t('entry.cell', {
                    weekday: weekday(day),
                    band: band(n),
                    lost: cell.lost,
                    closed: cell.lost + cell.won,
                  });
                  return (
                    <td key={n} className="p-0.5">
                      <button
                        type="button"
                        disabled={cell.lost === 0}
                        aria-label={label}
                        title={label}
                        onClick={() =>
                          onOpen(
                            'cell',
                            `${day}:${n}`,
                            `${weekday(day)}, ${band(n)}`
                          )
                        }
                        className={cn(
                          'text-foreground focus-visible:ring-ring h-8 w-full rounded-md text-xs tabular-nums outline-none focus-visible:ring-3 disabled:cursor-default',
                          shade(cell.lost, max)
                        )}
                      >
                        {cell.lost > 0 ? cell.lost : ''}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-3 space-y-4 lg:hidden">
        <LossTable
          bare
          id={`${id}-weekday`}
          title={t('entry.byWeekday')}
          help=""
          rows={rateRows(foldSlots(rows, 'weekday'), totalLost, minCases)}
          name={(key) => ({ text: weekday(Number(key)) })}
          show={{ won: true, rate: true, value: false }}
          minCases={minCases}
          currency={currency}
          onOpen={(key, name) => onOpen('weekday', key, name)}
        />
        <LossTable
          bare
          id={`${id}-band`}
          title={t('entry.byBand')}
          help=""
          rows={rateRows(foldSlots(rows, 'band'), totalLost, minCases)}
          name={(key) => ({ text: band(Number(key)) })}
          show={{ won: true, rate: true, value: false }}
          minCases={minCases}
          currency={currency}
          onOpen={(key, name) => onOpen('band', key, name)}
        />
      </div>

      {missing > 0 && (
        <p className="text-muted-foreground mt-2 text-xs">
          {t('entry.missing', { count: missing })}
        </p>
      )}
    </section>
  );
}
