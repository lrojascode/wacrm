import { sanitizeForDocument } from './charset';
import { documentLabels } from './labels';
import { formatDocMoney, formatQuantity } from './money';
import { formatLocalStamp, quoteNumberLabel } from './status';
import { measureText, wrapToWidth } from './text-width';
import type { Quote, QuoteFormat, QuoteLine } from './types';

export interface DocLine {
  index: string;
  /** El nombre entero, en tantos renglones como haga falta. */
  nameLines: string[];
  detail: string;
  /** Alto de la fila: ROW_H o más si el nombre ocupa varios renglones. */
  height: number;
  quantity: string;
  unitPrice: string;
  total: string;
}
export interface DocTotalRow {
  label: string;
  value: string;
  kind: 'plain' | 'total' | 'info';
}
export interface DocPaymentBlock {
  title: string;
  lines: string[];
}
export interface QuoteDocument {
  format: QuoteFormat;
  locale: string;
  /** Color del título y del total. */
  accent: string;
  /** Cabecera con fondo oscuro (para logos claros) o clara. */
  headerDark: boolean;
  title: string;
  numberText: string;
  dateText: string;
  validText: string;
  businessName: string;
  businessDetails: string[];
  logo: { dataUri: string; width: number; height: number } | null;
  customerLabel: string;
  customerName: string;
  sellerLabel: string;
  sellerName: string;
  columns: {
    index: string;
    item: string;
    quantity: string;
    unitPrice: string;
    amount: string;
  };
  lines: DocLine[];
  totals: DocTotalRow[];
  noteLabel: string;
  note: string[];
  footer: string[];
  /** Datos de pago al pie: título y hasta tres columnas. */
  payment: { title: string; blocks: DocPaymentBlock[] };
  pageLabel: string;
  replacedChars: number;
}

// Medidas lógicas (imagen de 1080 px de ancho). `render.tsx` no define otras.
export const W = 1080;
export const PAD = 48;
export const HEADER_H = 280;
export const CUSTOMER_H = 112;
export const TABLE_HEAD_H = 52;
export const ROW_H = 96;
export const TOTAL_ROW_H = 40;
export const TOTAL_MAIN_H = 72;
export const TOTAL_INFO_H = 32;
export const TOTALS_GAP = 28;
export const NOTE_HEAD_H = 36;
export const NOTE_LINE_H = 28;
export const NOTE_GAP = 16;
export const PAYMENT_GAP = 40;
export const PAYMENT_TITLE_H = 40;
export const PAYMENT_HEAD_H = 26;
export const PAYMENT_LINE_H = 22;
export const PAYMENT_COL_GAP = 24;
export const FOOTER_GAP = 14;
export const FOOTER_LINE_H = 22;
export const PAGE_LABEL_H = 28;
export const MINI_HEADER_H = 56;
/** Alto de una hoja (A4 a 1080 px de ancho): mínimo de la imagen y página del PDF. */
export const PAGE_H = 1527;
export const COLUMNS = {
  index: 56,
  name: 468,
  quantity: 110,
  unitPrice: 170,
  amount: 180,
} as const;
/** Ancho del texto del nombre dentro de su columna (menos el margen izquierdo). */
export const NAME_WIDTH = COLUMNS.name - 12;
export const NAME_LINE_H = 28;
export const DETAIL_LINE_H = 24;
/** Aire arriba y abajo de una fila que crece. */
export const ROW_PAD = 20;
/** Ancho del pie con los datos de pago (menos su margen izquierdo). */
export const PAYMENT_WIDTH = W - 2 * PAD - 24;

/** Ancho de cada columna de datos de pago cuando hay `count`. */
export function paymentColumnWidth(count: number): number {
  const n = Math.max(1, count);
  return Math.floor((PAYMENT_WIDTH - PAYMENT_COL_GAP * (n - 1)) / n);
}

/** Como mucho `max` renglones; si sobran, el último acaba en «…» y sigue cabiendo. */
function keepLines(
  lines: string[],
  max: number,
  width: number,
  size: number,
  weight: 400 | 700
): string[] {
  if (lines.length <= max) return lines;
  const kept = lines.slice(0, max);
  let last = Array.from(kept[max - 1]);
  while (
    last.length > 1 &&
    measureText(last.join('') + '…', size, weight) > width
  )
    last = last.slice(0, -1);
  kept[max - 1] = last.join('').trimEnd() + '…';
  return kept;
}

const ACCENTS: Record<string, string> = {
  violet: '#6D28D9',
  emerald: '#047857',
  cobalt: '#1D4ED8',
  amber: '#B45309',
  rose: '#BE123C',
};
const DEFAULT_ACCENT = '#111827';
// Sobre la cabecera oscura, la versión clara de cada tema; sin tema, dorado.
const ACCENTS_ON_DARK: Record<string, string> = {
  violet: '#A78BFA',
  emerald: '#34D399',
  cobalt: '#60A5FA',
  amber: '#FBBF24',
  rose: '#FB7185',
};
const DEFAULT_ACCENT_ON_DARK = '#D4A537';

/** Todas las líneas de un texto (varios párrafos), sin límite. */
function wrapAll(text: string, maxChars: number): string[] {
  const out: string[] = [];
  for (const paragraph of text.split('\n')) {
    let current = '';
    const flush = () => {
      if (current) out.push(current);
      current = '';
    };
    for (const word of paragraph.split(' ').filter(Boolean)) {
      let rest = word;
      while (rest.length > maxChars) {
        flush();
        out.push(rest.slice(0, maxChars));
        rest = rest.slice(maxChars);
      }
      if (!rest) continue;
      if (!current) current = rest;
      else if (current.length + 1 + rest.length <= maxChars)
        current += ` ${rest}`;
      else {
        flush();
        current = rest;
      }
    }
    flush();
  }
  return out;
}

function limitLines(lines: string[], maxChars: number, maxLines: number) {
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  kept[maxLines - 1] = kept[maxLines - 1].slice(0, maxChars - 1) + '…';
  return kept;
}

/** Parte el texto por palabras en líneas de `maxChars` como mucho; si sobran líneas, la última acaba en «…». */
export function wrapText(
  text: string,
  maxChars: number,
  maxLines: number
): string[] {
  return limitLines(wrapAll(text, maxChars), maxChars, maxLines);
}

function clip(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : chars.slice(0, max - 1).join('') + '…';
}

export function buildQuoteDocument(
  quote: Quote,
  lines: QuoteLine[],
  logo: QuoteDocument['logo']
): QuoteDocument {
  const settings = quote.doc_settings ?? {};
  const locale = settings.locale ?? 'en';
  const labels = documentLabels(locale);
  let replacedChars = 0;
  /** Texto de un solo renglón: sin saltos de línea. */
  const clean = (value: string | null | undefined, keepBreaks = false) => {
    const { text, replaced } = sanitizeForDocument(value ?? '');
    replacedChars += replaced;
    return keepBreaks ? text : text.replace(/\n+/g, ' ').trim();
  };
  const unit = settings.validity_unit ?? 'days';
  const currency = quote.currency;

  const totals: DocTotalRow[] = [];
  if (Number(quote.discount_total) > 0) {
    const percent =
      quote.discount_type === 'percent'
        ? ` (${formatQuantity(quote.discount_value)} %)`
        : '';
    totals.push(
      {
        label: labels.subtotal,
        value: formatDocMoney(quote.subtotal, currency),
        kind: 'plain',
      },
      {
        label: labels.discount + percent,
        value: '- ' + formatDocMoney(quote.discount_total, currency),
        kind: 'plain',
      }
    );
  }
  totals.push({
    label: labels.total,
    value: formatDocMoney(quote.total, currency),
    kind: 'total',
  });
  if (quote.tax_mode === 'included' && Number(quote.tax_amount) > 0) {
    totals.push({
      label: labels.taxIncluded
        .replace('{label}', clean(quote.tax_label))
        .replace('{rate}', formatQuantity(quote.tax_rate)),
      value: formatDocMoney(quote.tax_amount, currency),
      kind: 'info',
    });
  }

  const details = limitLines(
    wrapAll(clean(settings.business_details, true), 52),
    52,
    4
  );
  const sellerLabel = clean(settings.seller_label) || labels.seller;
  const headerDark = settings.doc_header !== 'light';
  const theme = settings.theme ?? '';
  const accent =
    settings.doc_accent && /^#[0-9A-Fa-f]{6}$/.test(settings.doc_accent)
      ? settings.doc_accent.toUpperCase()
      : headerDark
        ? (ACCENTS_ON_DARK[theme] ?? DEFAULT_ACCENT_ON_DARK)
        : (ACCENTS[theme] ?? DEFAULT_ACCENT);
  const rawBlocks = (
    Array.isArray(settings.payment_blocks) ? settings.payment_blocks : []
  )
    .map((block) => ({
      title: clip(clean(block?.title), 40),
      body: clean(block?.body, true),
    }))
    .filter((block) => block.title || block.body)
    .slice(0, 3);
  const columnWidth = paymentColumnWidth(rawBlocks.length);
  const payment = {
    title: clip(clean(settings.payment_title), 80),
    blocks: rawBlocks.map((block) => ({
      title: block.title,
      lines: keepLines(
        wrapToWidth(block.body, columnWidth, 15, 700),
        4,
        columnWidth,
        15,
        700
      ),
    })),
  };

  return {
    format: quote.file_format ?? 'image',
    locale,
    accent,
    headerDark,
    title: labels.title,
    numberText: labels.number.replace('{number}', quoteNumberLabel(quote)),
    dateText: labels.date.replace(
      '{date}',
      formatLocalStamp(settings.issued_local, locale, 'days')
    ),
    validText: labels.validUntil.replace(
      '{date}',
      formatLocalStamp(settings.valid_until_local, locale, unit)
    ),
    businessName: clean(settings.business_name),
    businessDetails: details,
    logo,
    customerLabel: labels.customer,
    customerName: clip(clean(quote.customer_name), 60),
    sellerLabel,
    sellerName: clip(clean(settings.seller_name), 40),
    columns: {
      index: labels.index,
      item: labels.item,
      quantity: labels.quantity,
      unitPrice: labels.unitPrice,
      amount: labels.amount,
    },
    lines: lines.map((l, i) => {
      const lineUnit = clean(l.unit);
      const nameLines = wrapToWidth(clean(l.name), NAME_WIDTH, 22, 700);
      const detail = keepLines(
        wrapToWidth(
          [clean(l.sku), clean(l.description)].filter(Boolean).join(' · '),
          NAME_WIDTH,
          18,
          400
        ),
        1,
        NAME_WIDTH,
        18,
        400
      ).join('');
      return {
        index: String(i + 1),
        nameLines,
        detail,
        height: Math.max(
          ROW_H,
          2 * ROW_PAD +
            NAME_LINE_H * nameLines.length +
            (detail ? DETAIL_LINE_H : 0)
        ),
        quantity: formatQuantity(l.quantity) + (lineUnit ? ` ${lineUnit}` : ''),
        unitPrice: formatDocMoney(l.unit_price, currency),
        total: formatDocMoney(l.line_total, currency),
      };
    }),
    totals,
    noteLabel: labels.note,
    note: limitLines(wrapAll(clean(quote.note, true), 80), 80, 4),
    footer: limitLines(wrapAll(clean(settings.footer_text, true), 100), 100, 3),
    payment,
    pageLabel: labels.page,
    replacedChars,
  };
}

const totalRowHeight = (kind: DocTotalRow['kind']) =>
  kind === 'total'
    ? TOTAL_MAIN_H
    : kind === 'info'
      ? TOTAL_INFO_H
      : TOTAL_ROW_H;

/** Alto del pie con los datos de pago y el texto final. */
export function paymentHeight(
  doc: Pick<QuoteDocument, 'payment' | 'footer'>
): number {
  const { title, blocks } = doc.payment;
  if (!title && blocks.length === 0 && doc.footer.length === 0) return 0;
  const lines = Math.max(0, ...blocks.map((b) => b.lines.length));
  return (
    PAYMENT_GAP +
    (title ? PAYMENT_TITLE_H : 0) +
    (blocks.length ? PAYMENT_HEAD_H + PAYMENT_LINE_H * lines : 0) +
    (doc.footer.length ? FOOTER_GAP + FOOTER_LINE_H * doc.footer.length : 0)
  );
}

/** Alto del bloque final (totales + nota + pie), en unidades lógicas. */
export function tailHeight(
  doc: Pick<QuoteDocument, 'totals' | 'note' | 'footer' | 'payment'>
): number {
  return (
    TOTALS_GAP +
    doc.totals.reduce((sum, row) => sum + totalRowHeight(row.kind), 0) +
    (doc.note.length
      ? NOTE_HEAD_H + NOTE_LINE_H * doc.note.length + NOTE_GAP
      : 0) +
    paymentHeight(doc)
  );
}

const rowsHeight = (lines: Pick<DocLine, 'height'>[]) =>
  lines.reduce((sum, line) => sum + line.height, 0);

/** Alto en píxeles de la imagen: al menos una hoja, con el pie abajo. */
export function imageHeight(doc: QuoteDocument): number {
  return Math.max(
    PAGE_H,
    PAD +
      HEADER_H +
      CUSTOMER_H +
      TABLE_HEAD_H +
      rowsHeight(doc.lines) +
      tailHeight(doc) +
      PAD
  );
}

// Espacio para líneas en la primera página y en las siguientes.
const FIRST_PX =
  PAGE_H - 2 * PAD - HEADER_H - CUSTOMER_H - TABLE_HEAD_H - PAGE_LABEL_H;
const REST_PX = PAGE_H - 2 * PAD - MINI_HEADER_H - TABLE_HEAD_H - PAGE_LABEL_H;

/** Índices de línea por página, según el alto de cada fila. En imagen: una sola página con todas. */
export function paginate(
  doc: Pick<
    QuoteDocument,
    'format' | 'lines' | 'totals' | 'note' | 'footer' | 'payment'
  >
): number[][] {
  const indexes = doc.lines.map((_, i) => i);
  if (doc.format !== 'pdf') return [indexes];
  const pages: number[][] = [[]];
  let used = 0;
  for (const i of indexes) {
    const space = pages.length === 1 ? FIRST_PX : REST_PX;
    const height = doc.lines[i].height;
    if (pages[pages.length - 1].length > 0 && used + height > space) {
      pages.push([]);
      used = 0;
    }
    pages[pages.length - 1].push(i);
    used += height;
  }
  const space = pages.length === 1 ? FIRST_PX : REST_PX;
  if (used + tailHeight(doc) > space) pages.push([]);
  return pages;
}
