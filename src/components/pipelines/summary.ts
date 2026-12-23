import { isFinalStage } from './stages';
import { currencyCode, totalsByCurrency, type Money } from '@/lib/currency';
import type { Deal, PipelineStage } from '@/types';

/**
 * One group of deals of `pipeline_summary` (migration 084): same stage,
 * person, state and currency. Every figure of the screen comes from these,
 * never from the cards, which load a page at a time.
 */
export interface DealGroup {
  stage_id: string;
  assigned_to: string | null;
  status: string;
  currency: string;
  deals: number;
  value: number;
  /** Won or lost since the first day of the month, on the account's calendar. */
  closed_this_month: number;
  /** What those are worth. */
  closed_value_this_month: number;
}

/** Una fila de `pipeline_loss_reasons` (094): perdidos por motivo y vendedor. */
export interface LossRow {
  reason_id: string | null;
  assigned_to: string | null;
  deals: number;
  closed_this_month: number;
}

export interface LossReasonStat {
  /** Null: los perdidos sin motivo (o con un motivo que ya no se conoce). */
  id: string | null;
  label: string | null;
  archived: boolean;
  deals: number;
  thisMonth: number;
  share: number;
}

/** Perdidos por motivo, el más frecuente primero y «sin motivo» al final. */
export function lossReasonStats(
  rows: readonly LossRow[],
  reasons: readonly { id: string; label: string; archived_at: string | null }[]
): LossReasonStat[] {
  const known = new Map(reasons.map((reason) => [reason.id, reason]));
  const byReason = new Map<string | null, LossReasonStat>();
  let total = 0;
  for (const row of rows) {
    const reason = row.reason_id ? known.get(row.reason_id) : undefined;
    const id = reason ? reason.id : null;
    const stat = byReason.get(id) ?? {
      id,
      label: reason?.label ?? null,
      archived: Boolean(reason?.archived_at),
      deals: 0,
      thisMonth: 0,
      share: 0,
    };
    stat.deals += row.deals;
    stat.thisMonth += row.closed_this_month;
    byReason.set(id, stat);
    total += row.deals;
  }
  return [...byReason.values()]
    .map((stat) => ({ ...stat, share: stat.deals / total }))
    .sort(
      (a, b) =>
        Number(a.id === null) - Number(b.id === null) || b.deals - a.deals
    );
}

/**
 * Weighted pipeline value: value × per-stage probability.
 * First stage ≈ 10%, stages interpolate up to 90% before the final stage,
 * final stage (Won) = 100%. Lost deals excluded.
 */
export function computeStageProbability(
  stage: PipelineStage,
  sortedStages: PipelineStage[]
): number {
  if (sortedStages.length <= 1) return 1;
  const current = sortedStages.find((item) => item.id === stage.id);
  if (!current) return 0;
  if (current.role === 'lost') return 0;
  if (isFinalStage(current.id, sortedStages)) return 1;
  const open = sortedStages.filter(
    (item) => item.role !== 'lost' && !isFinalStage(item.id, sortedStages)
  );
  const index = open.indexOf(current);
  return open.length <= 1 ? 0.1 : 0.1 + (index / (open.length - 1)) * 0.8;
}

export const countDeals = (groups: readonly DealGroup[]) =>
  groups.reduce((sum, group) => sum + group.deals, 0);

export interface PipelineStats {
  /** Won deals included, lost ones not. */
  totalCount: number;
  openCount: number;
  /** Open deals only, like the dashboard. */
  totals: Money[];
  /** Per deal that is not lost. */
  averages: Money[];
  /** Only what is still undecided. */
  weighted: Money[];
  wonThisMonth: number;
  wonValueThisMonth: Money[];
  lostThisMonth: number;
}

/** Amounts come out one per currency, the account's first. */
export function pipelineStats(
  groups: readonly DealGroup[],
  stages: PipelineStage[],
  accountCurrency: string
): PipelineStats {
  const sorted = [...stages].sort((a, b) => a.position - b.position);
  const probability = new Map(
    sorted.map((s) => [s.id, computeStageProbability(s, sorted)])
  );
  const active = groups.filter((g) => g.status !== 'lost');
  const open = active.filter((g) => g.status !== 'won');
  const closed = (status: string) =>
    groups
      .filter((g) => g.status === status)
      .reduce((sum, g) => sum + g.closed_this_month, 0);
  return {
    totalCount: countDeals(active),
    openCount: countDeals(open),
    totals: totalsByCurrency(open, accountCurrency),
    averages: totalsByCurrency(active, accountCurrency).map(
      ({ currency, value }) => ({
        currency,
        value:
          value /
          countDeals(
            active.filter((g) => currencyCode(g.currency) === currency)
          ),
      })
    ),
    weighted: totalsByCurrency(
      open.map((g) => ({
        currency: g.currency,
        value: g.value * (probability.get(g.stage_id) ?? 0),
      })),
      accountCurrency
    ),
    wonThisMonth: closed('won'),
    wonValueThisMonth: totalsByCurrency(
      groups
        .filter((g) => g.status === 'won' && g.closed_this_month > 0)
        .map((g) => ({
          currency: g.currency,
          value: g.closed_value_this_month,
        })),
      accountCurrency
    ),
    lostThisMonth: closed('lost'),
  };
}

export interface VendorStat {
  /** profiles.id, or null for the deals nobody has. */
  id: string | null;
  /** Open and won; lost deals are out. */
  dealCount: number;
  totals: Money[];
  wonCount: number;
  /** won / (won + lost). Null when nothing has been decided yet, so
   *  the table can show "n/a" instead of a misleading 0%. */
  conversionRate: number | null;
}

/** Most value in the account's currency first; the unassigned always last. */
export function vendorStats(
  groups: readonly DealGroup[],
  accountCurrency: string
): VendorStat[] {
  const byVendor = new Map<string | null, DealGroup[]>();
  for (const group of groups) {
    const mine = byVendor.get(group.assigned_to);
    if (mine) mine.push(group);
    else byVendor.set(group.assigned_to, [group]);
  }
  const main = currencyCode(accountCurrency);
  const amount = (stat: VendorStat) =>
    stat.totals.find((t) => t.currency === main)?.value ?? 0;
  return [...byVendor]
    .map(([id, mine]) => {
      const active = mine.filter((g) => g.status !== 'lost');
      const won = countDeals(mine.filter((g) => g.status === 'won'));
      const decided = won + countDeals(mine.filter((g) => g.status === 'lost'));
      return {
        id,
        dealCount: countDeals(active),
        totals: totalsByCurrency(active, accountCurrency),
        wonCount: won,
        conversionRate: decided > 0 ? won / decided : null,
      };
    })
    .sort(
      (a, b) =>
        Number(a.id === null) - Number(b.id === null) ||
        amount(b) - amount(a) ||
        b.dealCount - a.dealCount
    );
}

/** The figures as they will be once a card lands in another column. */
export function moveInSummary(
  groups: readonly DealGroup[],
  deal: Deal,
  stageId: string
): DealGroup[] {
  const value = Number(deal.value) || 0;
  const key = {
    assigned_to: deal.assigned_to ?? null,
    status: deal.status ?? 'open',
    currency: currencyCode(deal.currency),
  };
  const is = (group: DealGroup, stage: string) =>
    group.stage_id === stage &&
    group.assigned_to === key.assigned_to &&
    group.status === key.status &&
    group.currency === key.currency;
  if (!groups.some((group) => is(group, deal.stage_id))) return [...groups];
  const next = groups.some((group) => is(group, stageId))
    ? groups
    : [
        ...groups,
        {
          ...key,
          stage_id: stageId,
          deals: 0,
          value: 0,
          closed_this_month: 0,
          closed_value_this_month: 0,
        },
      ];
  return next.map((group) =>
    is(group, deal.stage_id)
      ? { ...group, deals: group.deals - 1, value: group.value - value }
      : is(group, stageId)
        ? { ...group, deals: group.deals + 1, value: group.value + value }
        : group
  );
}
