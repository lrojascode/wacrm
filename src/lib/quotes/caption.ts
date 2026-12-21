import { documentLabels } from './labels';
import { formatDocMoney } from './money';
import { formatLocalStamp, quoteNumberLabel } from './status';
import type { Quote } from './types';

export const CAPTION_VARIABLES = [
  'nombre',
  'numero',
  'total',
  'vigencia',
  'asesor',
] as const;

export type CaptionVars = Record<(typeof CAPTION_VARIABLES)[number], string>;

const MAX_CAPTION = 1024;

/**
 * Sustituye {{nombre}}, {{numero}}, {{total}}, {{vigencia}} y {{asesor}}.
 * Una variable desconocida se deja tal cual. Recorta a 1024.
 */
export function renderCaption(template: string, vars: CaptionVars): string {
  const known = new Set<string>(CAPTION_VARIABLES);
  return template
    .replace(/\{\{(\w+)\}\}/g, (whole, name: string) =>
      known.has(name) ? vars[name as keyof CaptionVars] : whole
    )
    .replace(/ ,/g, ',')
    .replace(/ {2,}/g, ' ')
    .slice(0, MAX_CAPTION);
}

/** Primer nombre del contacto; vacío si falta o es un teléfono. */
function firstName(name: string | null | undefined): string {
  const trimmed = (name ?? '').trim();
  if (!trimmed || /^[\d\s+]+$/.test(trimmed)) return '';
  return trimmed.split(/\s+/)[0];
}

/** Valores de las variables para una cotización ya numerada. */
export function captionVars(quote: Quote, locale?: string): CaptionVars {
  const doc = quote.doc_settings ?? {};
  const lang = locale ?? doc.locale ?? 'en';
  return {
    nombre: firstName(quote.customer_name),
    numero: quoteNumberLabel(quote),
    total: formatDocMoney(quote.total, quote.currency),
    vigencia: formatLocalStamp(
      doc.valid_until_local,
      lang,
      doc.validity_unit ?? 'days'
    ),
    asesor: (doc.seller_name || doc.business_name || '').trim(),
  };
}

/** Pie mínimo, «Cotización 0042»: el mensaje nunca sale sin texto. */
export function fallbackCaption(quote: Quote, locale?: string): string {
  const lang = locale ?? quote.doc_settings?.locale ?? 'en';
  return `${documentLabels(lang).title} ${quoteNumberLabel(quote)}`.trim();
}
