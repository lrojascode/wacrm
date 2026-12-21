import type { Quote, QuoteDisplayStatus, ValidityUnit } from './types';

/** Fecha de hoy (AAAA-MM-DD) en una zona IANA. La usa el informe (PR 7). */
export function todayIn(timeZone: string, now?: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now ?? new Date());
}

/** Estado que se muestra. Compara instantes: «vencida» no se guarda. */
export function effectiveStatus(
  quote: Pick<Quote, 'status' | 'valid_until'>,
  now?: Date
): QuoteDisplayStatus {
  return quote.status === 'sent' &&
    quote.valid_until !== null &&
    Date.parse(quote.valid_until) < (now ?? new Date()).getTime()
    ? 'expired'
    : quote.status;
}

const LOCAL_STAMP = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/**
 * 'AAAA-MM-DDTHH:MM' (de doc_settings) → texto por idioma; con 'hours' también
 * la hora. '' si no se entiende. Solo cadenas: sin `Date` ni `Intl`.
 */
export function formatLocalStamp(
  local: string | null | undefined,
  locale: string,
  unit: ValidityUnit
): string {
  const m = typeof local === 'string' ? LOCAL_STAMP.exec(local) : null;
  if (!m) return '';
  const [, y, mo, d, h, mi] = m;
  const date =
    locale === 'es'
      ? `${d}/${mo}/${y}`
      : locale === 'ko'
        ? `${y}. ${mo}. ${d}.`
        : `${y}-${mo}-${d}`;
  return unit === 'hours' ? `${date} ${h}:${mi}` : date;
}

/** "0042" o "A-0042": prefijo + número con al menos 4 cifras. '' si no tiene número. */
export function quoteNumberLabel(
  quote: Pick<Quote, 'number' | 'doc_settings'>,
  prefix?: string
): string {
  if (quote.number === null || quote.number === undefined) return '';
  const p = quote.doc_settings?.number_prefix ?? prefix ?? '';
  const n = String(quote.number).padStart(4, '0');
  return p ? `${p}-${n}` : n;
}
