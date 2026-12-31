import type { ReactElement } from 'react';
import satori from 'satori';
import { describe, expect, test } from 'vitest';

import { buildQuoteDocument, type QuoteDocument } from './document';
import { loadFonts, quotePages } from './render';
import type { Quote, QuoteLine } from './types';

// Cada texto recortado añade al dibujo una máscara del tamaño de la página, y
// pintarla cuesta más que el texto. Solo se recorta lo que no cabe.

const quote = {
  id: 'q1',
  account_id: 'a1',
  number: 42,
  revision: 1,
  currency: 'PEN',
  customer_name: 'Ana',
  note: 'Entrega en 48 horas',
  discount_type: 'none',
  discount_value: 0,
  subtotal: 597,
  discount_total: 0,
  total: 597,
  tax_mode: 'hidden',
  tax_label: '',
  tax_rate: 0,
  tax_amount: 0,
  validity_unit: 'days',
  validity_amount: 7,
  doc_settings: {
    business_name: 'Tienda Demo',
    theme: 'violet',
    locale: 'es',
    issued_local: '2026-12-26T10:15',
    valid_until_local: '2027-01-02T23:59',
  },
  file_format: 'image',
} as unknown as Quote;

const lines = (n: number, overrides: Partial<QuoteLine> = {}): QuoteLine[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `l${i}`,
    quote_id: 'q1',
    position: i,
    product_id: null,
    name: `Polo básico M ${i}`,
    sku: 'PB-M',
    description: 'Algodón peinado',
    unit: 'un',
    quantity: 2,
    list_price: null,
    unit_price: 19.9,
    line_total: 39.8,
    ...overrides,
  }));

/** Elementos que se pintan a través de una máscara, en todas las páginas. */
async function maskedElements(doc: QuoteDocument): Promise<number> {
  const { elements, width, height } = quotePages(doc);
  const fonts = (await loadFonts()) as Parameters<typeof satori>[1]['fonts'];
  let count = 0;
  for (const element of elements) {
    const svg = await satori(element as ReactElement, { width, height, fonts });
    count += svg.match(/ mask="url\(/g)?.length ?? 0;
  }
  return count;
}

describe('recorte de los textos del documento', () => {
  test('añadir líneas que caben no añade máscaras', async () => {
    const one = await maskedElements(buildQuoteDocument(quote, lines(1), null));
    const many = await maskedElements(
      buildQuoteDocument(quote, lines(15), null)
    );
    expect(many).toBe(one);
  });

  test('un importe más ancho que su columna se sigue recortando', async () => {
    const fits = await maskedElements(
      buildQuoteDocument(quote, lines(1), null)
    );
    const wide = await maskedElements(
      buildQuoteDocument(quote, lines(1, { unit_price: 999999999.99 }), null)
    );
    expect(wide).toBe(fits + 1);
  });

  test('un nombre de empresa más ancho que la cabecera se sigue recortando', async () => {
    const doc = buildQuoteDocument(quote, lines(1), null);
    const fits = await maskedElements(doc);
    const wide = await maskedElements({
      ...doc,
      businessName: 'DISTRIBUIDORA DE PRODUCTOS NATURALES DEMO',
    });
    expect(wide).toBe(fits + 1);
  });
});
