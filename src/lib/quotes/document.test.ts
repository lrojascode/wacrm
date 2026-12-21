import { describe, expect, test } from 'vitest';

import { allowedCodePoints } from './charset';
import {
  buildQuoteDocument,
  imageHeight,
  paginate,
  PAD,
  HEADER_H,
  RULE_H,
  CUSTOMER_H,
  TABLE_HEAD_H,
  ROW_H,
  tailHeight,
  wrapText,
  type QuoteDocument,
} from './document';
import type { Quote, QuoteLine } from './types';

function quote(overrides: Partial<Quote> = {}): Quote {
  return {
    id: 'q1',
    account_id: 'a1',
    number: 42,
    status: 'draft',
    revision: 3,
    contact_id: 'c1',
    conversation_id: null,
    deal_id: null,
    created_by: null,
    currency: 'PEN',
    customer_name: 'Ana',
    note: null,
    discount_type: 'none',
    discount_value: 0,
    subtotal: 59.7,
    discount_total: 0,
    total: 59.7,
    tax_mode: 'hidden',
    tax_label: '',
    tax_rate: 0,
    tax_amount: 0,
    validity_unit: 'days',
    validity_amount: 7,
    valid_until: '2027-01-03T04:59:59Z',
    doc_settings: {
      business_name: 'Tienda Demo',
      business_details: null,
      footer_text: null,
      theme: 'violet',
      number_prefix: '',
      locale: 'es',
      seller_name: null,
      seller_label: null,
      validity_unit: 'days',
      issued_local: '2026-12-26T10:15',
      valid_until_local: '2027-01-02T23:59',
    },
    file_format: 'image',
    ...({} as object),
    ...overrides,
  } as Quote;
}

function line(position: number, overrides: Partial<QuoteLine> = {}): QuoteLine {
  return {
    id: `l${position}`,
    quote_id: 'q1',
    position,
    product_id: null,
    name: `Polo básico M ${position}`,
    sku: 'PB-M',
    description: 'Algodón',
    unit: 'un',
    quantity: 2,
    list_price: null,
    unit_price: 19.9,
    line_total: 39.8,
    ...overrides,
  };
}

const manyLines = (n: number) => Array.from({ length: n }, (_, i) => line(i));

describe('wrapText', () => {
  test('parte por palabras y corta con puntos suspensivos', () => {
    expect(wrapText('uno dos tres', 7, 3)).toEqual(['uno dos', 'tres']);
    expect(wrapText('uno dos tres cuatro', 7, 2)).toEqual(['uno dos', 'tres…']);
  });

  test('una palabra larguísima se trocea', () => {
    expect(wrapText('a'.repeat(25), 10, 5)).toEqual([
      'aaaaaaaaaa',
      'aaaaaaaaaa',
      'aaaaa',
    ]);
    const cut = wrapText('a'.repeat(120), 34, 2);
    expect(cut).toHaveLength(2);
    expect(cut[1]).toHaveLength(34);
    expect(cut[1].endsWith('…')).toBe(true);
  });
});

describe('buildQuoteDocument', () => {
  test('las fechas salen de doc_settings', () => {
    const doc = buildQuoteDocument(quote(), [line(0)], null);
    expect(doc.dateText).toBe('Fecha: 26/12/2026');
    expect(doc.validText).toBe('Válida hasta: 02/01/2027');
    expect(doc.numberText).toBe('N.º 0042');
    const hours = buildQuoteDocument(
      quote({
        validity_unit: 'hours',
        doc_settings: {
          ...quote().doc_settings,
          validity_unit: 'hours',
          valid_until_local: '2026-12-27T10:15',
        },
      }),
      [line(0)],
      null
    );
    expect(hours.validText).toBe('Válida hasta: 27/12/2026 10:15');
  });

  test('la etiqueta de quien atiende es la de Ajustes y, vacía, Asesor', () => {
    const base = quote().doc_settings;
    const custom = buildQuoteDocument(
      quote({ doc_settings: { ...base, seller_label: 'Ejecutiva' } }),
      [line(0)],
      null
    );
    expect(custom.sellerLabel).toBe('Ejecutiva');
    expect(buildQuoteDocument(quote(), [line(0)], null).sellerLabel).toBe(
      'Asesor'
    );
    const en = buildQuoteDocument(
      quote({ doc_settings: { ...base, locale: 'en' } }),
      [line(0)],
      null
    );
    expect(en.sellerLabel).toBe('Advisor');
    const ko = buildQuoteDocument(
      quote({ doc_settings: { ...base, locale: 'ko' } }),
      [line(0)],
      null
    );
    expect(ko.sellerLabel).toBe('Advisor');
    const emoji = buildQuoteDocument(
      quote({ doc_settings: { ...base, seller_label: 'Asesor 😀' } }),
      [line(0)],
      null
    );
    expect(emoji.sellerLabel).toBe('Asesor');
    expect(emoji.replacedChars).toBe(1);
  });

  test('los totales solo muestran descuento si lo hay', () => {
    const plain = buildQuoteDocument(quote(), [line(0)], null);
    expect(plain.totals.map((t) => t.kind)).toEqual(['total']);
    expect(plain.totals[0].value).toBe('S/ 59.70');
    const withDiscount = buildQuoteDocument(
      quote({
        discount_type: 'percent',
        discount_value: 12.5,
        discount_total: 7.46,
        total: 52.24,
      }),
      [line(0)],
      null
    );
    expect(withDiscount.totals.map((t) => t.kind)).toEqual([
      'plain',
      'plain',
      'total',
    ]);
    expect(withDiscount.totals[1].label).toBe('Descuento (12.5 %)');
    expect(withDiscount.totals[1].value).toBe('- S/ 7.46');
  });

  test('el nombre de quien atiende sale si lo hay y se recorta a 40', () => {
    expect(buildQuoteDocument(quote(), [line(0)], null).sellerName).toBe('');
    const doc = buildQuoteDocument(
      quote({
        doc_settings: { ...quote().doc_settings, seller_name: 'B'.repeat(70) },
      }),
      [line(0)],
      null
    );
    expect(doc.sellerName).toHaveLength(40);
    expect(doc.sellerName.endsWith('…')).toBe(true);
  });

  test('el impuesto incluido añade su fila', () => {
    const doc = buildQuoteDocument(
      quote({
        tax_mode: 'included',
        tax_label: 'IGV',
        tax_rate: 18,
        tax_amount: 9.11,
      }),
      [line(0)],
      null
    );
    const last = doc.totals[doc.totals.length - 1];
    expect(last).toEqual({
      label: 'Incluye IGV (18 %)',
      value: 'S/ 9.11',
      kind: 'info',
    });
  });

  test('línea: nombre, detalle, cantidad, precio e importe', () => {
    const doc = buildQuoteDocument(quote(), [line(0)], null);
    expect(doc.lines[0]).toEqual({
      index: '1',
      nameLines: ['Polo básico M 0'],
      detail: 'PB-M · Algodón',
      quantity: '2 un',
      unitPrice: 'S/ 19.90',
      total: 'S/ 39.80',
    });
  });

  test('el alto de la imagen con 15 líneas y todo lo opcional es 2434', () => {
    const long = 'palabra '.repeat(60);
    const doc = buildQuoteDocument(
      quote({
        note: 'nota uno\nnota dos\nnota tres\nnota cuatro\nnota cinco',
        discount_type: 'percent',
        discount_value: 10,
        discount_total: 5.97,
        tax_mode: 'included',
        tax_label: 'IGV',
        tax_rate: 18,
        tax_amount: 8.2,
        doc_settings: {
          ...quote().doc_settings,
          footer_text: Array.from({ length: 7 }, (_, i) => `pie ${i}`).join(
            '\n'
          ),
          business_details: long,
        },
      }),
      manyLines(15),
      null
    );
    expect(doc.note).toHaveLength(4);
    expect(doc.footer).toHaveLength(5);
    expect(imageHeight(doc)).toBe(2434);
  });

  test('una cotización de 1 línea mide PAD + … + ROW_H', () => {
    const doc = buildQuoteDocument(quote(), [line(0)], null);
    const expected =
      PAD +
      HEADER_H +
      RULE_H +
      CUSTOMER_H +
      TABLE_HEAD_H +
      ROW_H +
      tailHeight(doc) +
      PAD;
    expect(imageHeight(doc)).toBe(expected);
    // tail = TOTALS_GAP 24 + fila total 60
    expect(tailHeight(doc)).toBe(84);
    expect(imageHeight(doc)).toBe(48 + 232 + 20 + 84 + 48 + 96 + 84 + 48);
  });

  test('cuenta los caracteres sustituidos de todos los textos', () => {
    const doc = buildQuoteDocument(
      quote({
        customer_name: 'Ana 😀',
        note: 'Hola Камера',
        doc_settings: {
          ...quote().doc_settings,
          business_name: 'Tienda 🏪',
          footer_text: 'Gracias 🙏',
        },
      }),
      [line(0, { name: 'Polo 👕', description: null })],
      null
    );
    expect(doc.replacedChars).toBe(10);
    expect(doc.customerName).toBe('Ana');
    expect(doc.businessName).toBe('Tienda');
    expect(doc.note).toEqual(['Hola ??????']);
  });

  test('no deja pasar ningún carácter fuera del conjunto', () => {
    const all = String.fromCodePoint(...allowedCodePoints());
    const doc = buildQuoteDocument(
      quote({
        customer_name: 'Ана 😀 견적서',
        note: 'Нота ₩ → −',
        doc_settings: {
          ...quote().doc_settings,
          business_name: 'Тест 🏪',
          business_details: 'Улица 1\n' + all.slice(0, 80),
          footer_text: 'Спасибо 🙏',
          seller_name: 'Борис',
          seller_label: 'Менеджер',
        },
      }),
      [line(0, { name: 'Камера 📷', sku: 'СКУ', unit: 'шт' })],
      null
    );
    const allowed = new Set(allowedCodePoints());
    const strings: string[] = [];
    const walk = (value: unknown) => {
      if (typeof value === 'string') strings.push(value);
      else if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === 'object')
        Object.values(value).forEach(walk);
    };
    const { logo: _logo, accent: _accent, ...rest } = doc;
    walk(rest);
    for (const text of strings) {
      for (const ch of text) {
        expect(
          ch === '\n' || allowed.has(ch.codePointAt(0) as number),
          `«${ch}» en «${text}»`
        ).toBe(true);
      }
    }
  });
});

describe('paginate', () => {
  const docWith = (n: number, format: 'image' | 'pdf'): QuoteDocument =>
    buildQuoteDocument(quote({ file_format: format }), manyLines(n), null);

  test('imagen: una sola página con todas las líneas', () => {
    expect(paginate(docWith(3, 'image'))).toEqual([[0, 1, 2]]);
  });

  test('pdf: 10 en la primera y 13 en las siguientes', () => {
    const pages = paginate(docWith(25, 'pdf'));
    expect(pages[0]).toHaveLength(10);
    expect(pages[1]).toHaveLength(13);
    expect(pages.flat()).toHaveLength(25);
  });

  test('pdf: si el bloque final no cabe, añade una página sin líneas', () => {
    const pages = paginate(docWith(10, 'pdf'));
    expect(pages).toHaveLength(2);
    expect(pages[1]).toEqual([]);
  });

  const withTail = (n: number): QuoteDocument => ({
    ...docWith(n, 'pdf'),
    note: ['a', 'b', 'c', 'd'],
    footer: ['a', 'b', 'c', 'd', 'e'],
  });
  const sizes = (pages: number[][]) => pages.map((p) => p.length);

  test('reparto por páginas: 1 línea → [[0]]', () => {
    expect(paginate(docWith(1, 'pdf'))).toEqual([[0]]);
  });

  test('reparto por páginas: con el bloque final pequeño, 9 líneas caben en una página', () => {
    expect(paginate(docWith(9, 'pdf'))).toEqual([[0, 1, 2, 3, 4, 5, 6, 7, 8]]);
  });

  test('reparto por páginas: 10 líneas llenan la primera y el bloque final pasa a otra', () => {
    expect(sizes(paginate(docWith(10, 'pdf')))).toEqual([10, 0]);
  });

  test('reparto por páginas: 11 líneas → [10, 1]', () => {
    expect(sizes(paginate(docWith(11, 'pdf')))).toEqual([10, 1]);
  });

  test('reparto por páginas: 60 líneas → [10, 13, 13, 13, 11] y una página final vacía', () => {
    expect(sizes(paginate(withTail(60)))).toEqual([10, 13, 13, 13, 11, 0]);
  });

  test('ninguna página pasa de su capacidad (de 1 a 60 líneas)', () => {
    for (let n = 1; n <= 60; n++) {
      for (const doc of [docWith(n, 'pdf'), withTail(n)]) {
        const pages = paginate(doc);
        pages.forEach((page, i) =>
          expect(page.length, `n=${n} página ${i}`).toBeLessThanOrEqual(
            i === 0 ? 10 : 13
          )
        );
        expect(pages.flat()).toEqual(Array.from({ length: n }, (_, k) => k));
        expect(pages.length).toBeLessThanOrEqual(6);
      }
    }
  });
});
