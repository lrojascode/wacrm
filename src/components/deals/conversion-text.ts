import { CONVERSION_REASONS } from '@/lib/conversions/types';

/** Lo que `GET /api/deals/[id]/conversions` devuelve por cada envío: sin datos técnicos. */
export interface DealConversion {
  id: string;
  destination: string;
  event_name: string;
  status: string;
  reason: string | null;
  value: number | string | null;
  currency: string | null;
  occurred_at: string;
  sent_at: string | null;
  attempts: number;
  next_attempt_at: string;
  test_event: boolean;
  window_days: number | null;
}

type Translate = (
  key: string,
  values?: Record<string, string | number>
) => string;

/** El motivo de un envío en palabras; uno desconocido cae en «motivo no especificado». */
export function reasonText(
  item: { reason: string | null; window_days: number | null },
  tReason: Translate
): string {
  if (item.reason === 'outside_window' && item.window_days)
    return tReason('outside_window_days', { days: item.window_days });
  if (
    item.reason &&
    (CONVERSION_REASONS as readonly string[]).includes(item.reason)
  )
    return tReason(item.reason);
  return tReason('other');
}
