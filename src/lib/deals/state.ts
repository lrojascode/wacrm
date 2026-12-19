import type { Deal } from '@/types';
export type DealChatState = 'none' | 'open' | 'quoting' | 'won' | 'lost';
type DealStatus = Pick<Deal, 'id' | 'status' | 'updated_at' | 'closed_at'>;
export function pickCurrentDeal<T extends DealStatus>(
  deals: readonly T[]
): { open: T | null; current: T | null } {
  let open: T | null = null;
  let closed: T | null = null;
  const later = (
    at: string | undefined,
    row: T,
    previousAt: string | undefined,
    previous: T
  ) => {
    const time = (value: string | undefined) =>
      value ? Date.parse(value) || 0 : 0;
    return (
      time(at) > time(previousAt) ||
      (time(at) === time(previousAt) && row.id > previous.id)
    );
  };
  for (const row of deals) {
    if (row.status === 'won' || row.status === 'lost') {
      if (
        !closed ||
        later(
          row.closed_at ?? row.updated_at,
          row,
          closed.closed_at ?? closed.updated_at,
          closed
        )
      )
        closed = row;
    } else if (!open || later(row.updated_at, row, open.updated_at, open))
      open = row;
  }
  return { open, current: open ?? closed };
}
export function dealChatState(
  deal: Pick<Deal, 'status'> | null,
  stage?: { role?: string | null } | null
): DealChatState {
  if (!deal) return 'none';
  if (deal.status === 'won' || deal.status === 'lost') return deal.status;
  return stage?.role === 'quoting' ? 'quoting' : 'open';
}
