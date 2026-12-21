// Cifras del informe de pérdidas. Puro: lo usan el navegador y el servidor.
import type { Money } from '@/lib/currency';

/** Negocios cerrados que hacen falta para enseñar una tasa. */
export const MIN_CASES = 10;

export const LOSS_DIMENSIONS = [
  'reason',
  'seller',
  'stage',
  'source',
  'ad',
  'response',
  'slot',
] as const;
export type LossDimension = (typeof LOSS_DIMENSIONS)[number];
/** Las que acepta la lista de negocios: las anteriores y las tres que salen del día y la hora. */
export const LIST_DIMENSIONS = [
  ...LOSS_DIMENSIONS,
  'weekday',
  'band',
  'cell',
] as const;
export type ListDimension = (typeof LIST_DIMENSIONS)[number];
export const RESPONSE_KEYS = [
  'm5',
  'm15',
  'h1',
  'h4',
  'h24',
  'over',
  'never',
  'na',
] as const;

export interface LossRow {
  key: string;
  lost: number;
  won: number;
  prev_lost: number;
  prev_won: number;
  lost_value: Money[];
}
export interface LossFigures {
  lost: number;
  won: number;
  without_reason: number;
  /** Perdidos con mensaje de entrada: con ellos se calculan la media y la mediana. */
  timed: number;
  avg_hours: number | null;
  median_hours: number | null;
}
export interface LossReport {
  scope: 'team' | 'own';
  min_cases: number;
  time_zone: string;
  from: string;
  to: string;
  previous_from: string;
  previous_to: string;
  current: LossFigures;
  previous: LossFigures;
  lost_value: (Money & { deals: number })[];
  previous_lost_value: (Money & { deals: number })[];
  rows: Partial<Record<LossDimension, LossRow[]>>;
  reasons: Record<string, { label: string; archived: boolean }>;
  sellers: Record<string, string>;
  stages: Record<
    string,
    { name: string; pipeline_id: string; pipeline: string; position: number }
  >;
  pipelines: { id: string; name: string }[];
  ads: Record<string, { campaign: string | null; ad: string | null }>;
}

export interface RatedRow extends LossRow {
  /** Perdidos + ganados del periodo. */
  closed: number;
  /** Nula con menos de `minCases` cerrados. */
  rate: number | null;
  /** Lo mismo, del periodo anterior. */
  prevRate: number | null;
  /** Parte de los perdidos del periodo, de 0 a 1. */
  share: number;
  enough: boolean;
}

export function lossRate(lost: number, won: number): number | null {
  return lost + won === 0 ? null : lost / (lost + won);
}

export function rateRows(
  rows: readonly LossRow[] | undefined,
  totalLost: number,
  minCases: number = MIN_CASES
): RatedRow[] {
  if (!rows) return [];
  return rows
    .filter((row) => !(row.lost === 0 && row.won === 0 && row.prev_lost === 0))
    .map((row) => {
      const closed = row.lost + row.won;
      const enough = closed >= minCases;
      const prevClosed = row.prev_lost + row.prev_won;
      return {
        ...row,
        closed,
        enough,
        rate: enough ? row.lost / closed : null,
        prevRate: prevClosed >= minCases ? row.prev_lost / prevClosed : null,
        share: totalLost > 0 ? row.lost / totalLost : 0,
      };
    });
}

const NONE = 'none';
const byKey = (a: RatedRow, b: RatedRow) =>
  a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
/** `none` va la última; el resto, en el orden dado. */
const noneLast =
  (compare: (a: RatedRow, b: RatedRow) => number) =>
  (a: RatedRow, b: RatedRow) => {
    if ((a.key === NONE) !== (b.key === NONE)) return a.key === NONE ? 1 : -1;
    return compare(a, b);
  };

export function byRate(rows: readonly RatedRow[]): RatedRow[] {
  const ranked = rows
    .filter((row) => row.enough)
    .sort(
      noneLast(
        (a, b) =>
          (b.rate ?? 0) - (a.rate ?? 0) || b.lost - a.lost || byKey(a, b)
      )
    );
  const small = rows
    .filter((row) => !row.enough)
    .sort(noneLast((a, b) => b.lost - a.lost || byKey(a, b)));
  return [...ranked, ...small];
}

export function byLost(rows: readonly RatedRow[]): RatedRow[] {
  return [...rows].sort(noneLast((a, b) => b.lost - a.lost || byKey(a, b)));
}

export function pointsBetween(
  current: number | null,
  previous: number | null
): number | null {
  if (current === null || previous === null) return null;
  return Math.round((current - previous) * 1000) / 10;
}

export function changeBetween(
  current: number,
  previous: number
): number | null {
  return previous === 0 ? null : (current - previous) / previous;
}

export interface SlotCell {
  weekday: number;
  band: number;
  lost: number;
  won: number;
}

function parseSlot(key: string): { weekday: number; hour: number } | null {
  const match = /^(\d+):(\d+)$/.exec(key);
  if (!match) return null;
  const weekday = Number(match[1]);
  const hour = Number(match[2]);
  if (weekday > 6 || hour > 23) return null;
  return { weekday, hour };
}

export function slotCells(rows: readonly LossRow[] | undefined): SlotCell[] {
  const cells: SlotCell[] = [];
  for (let weekday = 0; weekday < 7; weekday++) {
    for (let band = 0; band < 8; band++)
      cells.push({ weekday, band, lost: 0, won: 0 });
  }
  for (const row of rows ?? []) {
    const slot = parseSlot(row.key);
    if (!slot) continue;
    const cell = cells[slot.weekday * 8 + Math.floor(slot.hour / 3)];
    cell.lost += row.lost;
    cell.won += row.won;
  }
  return cells;
}

function addMoney(into: Money[], more: readonly Money[]) {
  for (const money of more) {
    const found = into.find((item) => item.currency === money.currency);
    if (found) found.value += money.value;
    else into.push({ currency: money.currency, value: money.value });
  }
}

export function foldSlots(
  rows: readonly LossRow[] | undefined,
  part: 'weekday' | 'band'
): LossRow[] {
  const size = part === 'weekday' ? 7 : 8;
  const folded: LossRow[] = Array.from({ length: size }, (_, index) => ({
    key: String(index),
    lost: 0,
    won: 0,
    prev_lost: 0,
    prev_won: 0,
    lost_value: [],
  }));
  for (const row of rows ?? []) {
    const slot = parseSlot(row.key);
    if (!slot) continue;
    const target =
      folded[part === 'weekday' ? slot.weekday : Math.floor(slot.hour / 3)];
    target.lost += row.lost;
    target.won += row.won;
    target.prev_lost += row.prev_lost;
    target.prev_won += row.prev_won;
    addMoney(target.lost_value, row.lost_value);
  }
  return folded;
}

export function duration(hours: number): {
  unit: 'minutes' | 'hours' | 'days';
  value: number;
} {
  if (hours < 1)
    return { unit: 'minutes', value: Math.max(1, Math.round(hours * 60)) };
  if (hours < 48) return { unit: 'hours', value: Math.round(hours * 10) / 10 };
  return { unit: 'days', value: Math.round((hours / 24) * 10) / 10 };
}
