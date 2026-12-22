import { describe, expect, test } from 'vitest';

import { allowedCodePoints } from './charset';
import {
  buildQuoteDocument,
  imageHeight,
  paginate,
  PAD,
  HEADER_H,
  CUSTOMER_H,
  TABLE_HEAD_H,
  PAGE_H,
  ROW_H,
  tailHeight,
  wrapText,
  NAME_WIDTH,
  type QuoteDocument,
} from './document';
import { measureText } from './text-width';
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
      height: ROW_H,
    });
  });

  test('con 15 líneas y todo lo opcional la imagen crece más allá de una hoja', () => {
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
          payment_title: 'Tienda Demo',
          payment_blocks: [{ title: 'Banco Uno', body: 'a\nb\nc\nd' }],
        },
      }),
      manyLines(15),
      null
    );
    expect(doc.note).toHaveLength(4);
    expect(doc.footer).toHaveLength(3);
    const content =
      PAD +
      HEADER_H +
      CUSTOMER_H +
      TABLE_HEAD_H +
      15 * ROW_H +
      tailHeight(doc) +
      PAD;
    expect(content).toBeGreaterThan(PAGE_H);
    expect(imageHeight(doc)).toBe(content);
  });

  test('una cotización corta mide una hoja: el pie queda abajo', () => {
    const doc = buildQuoteDocument(quote(), [line(0)], null);
    // tail = hueco 28 + caja del total 72
    expect(tailHeight(doc)).toBe(100);
    expect(imageHeight(doc)).toBe(PAGE_H);
  });

  test('datos de pago: título, columnas partidas a su ancho y vacías fuera', () => {
    const doc = buildQuoteDocument(
      quote({
        doc_settings: {
          ...quote().doc_settings,
          payment_title: 'Tienda Demo 🏪',
          payment_blocks: [
            {
              title: 'Banco Uno',
              body: 'Cuenta de ahorros: 0000-1111-2222-3333',
            },
            { title: '', body: '' },
            { title: 'Billetera', body: 'Número: 900 000 000\nTitular: Ana' },
            { title: 'Banco Dos', body: 'uno\ndos\ntres\ncuatro\ncinco' },
          ],
        },
      }),
      [line(0)],
      null
    );
    expect(doc.payment.title).toBe('Tienda Demo');
    expect(doc.payment.blocks.map((b) => b.title)).toEqual([
      'Banco Uno',
      'Billetera',
      'Banco Dos',
    ]);
    // Tres columnas: ningún renglón pasa de PAYMENT_CHARS[3].
    expect(doc.payment.blocks[0].lines).toEqual([
      'Cuenta de ahorros:',
      '0000-1111-2222-3333',
    ]);
    expect(doc.payment.blocks[1].lines).toEqual([
      'Número: 900 000 000',
      'Titular: Ana',
    ]);
    expect(doc.payment.blocks[2].lines).toHaveLength(4);
  });

  test('sin datos de pago ni pie, el bloque final es solo el total', () => {
    const doc = buildQuoteDocument(quote(), [line(0)], null);
    expect(doc.payment).toEqual({ title: '', blocks: [] });
  });

  test('cabecera: oscura por defecto; el color de Ajustes manda', () => {
    const dark = buildQuoteDocument(quote(), [line(0)], null);
    expect(dark.headerDark).toBe(true);
    // Violeta claro: se lee sobre fondo oscuro.
    expect(dark.accent).toBe('#A78BFA');
    const light = buildQuoteDocument(
      quote({ doc_settings: { ...quote().doc_settings, doc_header: 'light' } }),
      [line(0)],
      null
    );
    expect(light.headerDark).toBe(false);
    expect(light.accent).toBe('#6D28D9');
    const gold = buildQuoteDocument(
      quote({
        doc_settings: { ...quote().doc_settings, doc_accent: '#D4A537' },
      }),
      [line(0)],
      null
    );
    expect(gold.accent).toBe('#D4A537');
  });

  test('el nombre del producto sale entero y la fila crece para que quepa', () => {
    const name =
      'CAPSULAS X 30 UNDS - BLISGLICINATO DE MAGNESIO CON VITAMINA B6 Y ZINC PARA ADULTOS MAYORES';
    const doc = buildQuoteDocument(quote(), [line(0, { name })], null);
    const row = doc.lines[0];
    expect(row.nameLines.join(' ')).toBe(name);
    expect(row.nameLines.length).toBeGreaterThan(2);
    for (const text of row.nameLines)
      expect(measureText(text, 22, 700)).toBeLessThanOrEqual(NAME_WIDTH);
    expect(row.height).toBeGreaterThan(ROW_H);
  });

  test('un nombre corto deja la fila con su alto de siempre', () => {
    const doc = buildQuoteDocument(quote(), [line(0)], null);
    expect(doc.lines[0].height).toBe(ROW_H);
  });

  test('el alto de la imagen suma el alto de cada fila', () => {
    const tall = 'Nombre muy largo de producto '.repeat(4).trim();
    const doc = buildQuoteDocument(
      quote(),
      [line(0, { name: tall }), ...manyLines(14)],
      null
    );
    const rows = doc.lines.reduce((sum, l) => sum + l.height, 0);
    expect(rows).toBeGreaterThan(15 * ROW_H);
    expect(imageHeight(doc)).toBe(
      Math.max(
        PAGE_H,
        PAD +
          HEADER_H +
          CUSTOMER_H +
          TABLE_HEAD_H +
          rows +
          tailHeight(doc) +
          PAD
      )
    );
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
          payment_title: 'Банк 🏦',
          payment_blocks: [{ title: 'Банк', body: 'Счёт ₩ 1' }],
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

  test('pdf: 9 en la primera y 13 en las siguientes', () => {
    const pages = paginate(docWith(25, 'pdf'));
    expect(pages[0]).toHaveLength(9);
    expect(pages[1]).toHaveLength(13);
    expect(pages.flat()).toHaveLength(25);
  });

  const withTail = (n: number): QuoteDocument => ({
    ...docWith(n, 'pdf'),
    note: ['a', 'b', 'c', 'd'],
    footer: ['a', 'b', 'c'],
    payment: {
      title: 'Tienda',
      blocks: [{ title: 'Banco', lines: ['a', 'b', 'c', 'd'] }],
    },
  });
  const sizes = (pages: number[][]) => pages.map((p) => p.length);

  test('reparto por páginas: 1 línea → [[0]]', () => {
    expect(paginate(docWith(1, 'pdf'))).toEqual([[0]]);
  });

  test('reparto por páginas: con el bloque final pequeño, 8 líneas caben en una página', () => {
    expect(sizes(paginate(docWith(8, 'pdf')))).toEqual([8]);
  });

  test('reparto por páginas: 9 líneas llenan la primera y el bloque final pasa a otra', () => {
    expect(sizes(paginate(docWith(9, 'pdf')))).toEqual([9, 0]);
  });

  test('reparto por páginas: 10 líneas → [9, 1]', () => {
    expect(sizes(paginate(docWith(10, 'pdf')))).toEqual([9, 1]);
  });

  test('reparto por páginas: 60 líneas con todo → [9, 13, 13, 13, 12] y una página final vacía', () => {
    expect(sizes(paginate(withTail(60)))).toEqual([9, 13, 13, 13, 12, 0]);
  });

  test('pdf: con nombres largos caben menos filas por página', () => {
    const tall = 'Nombre muy largo de producto '.repeat(4).trim();
    const doc = buildQuoteDocument(
      quote({ file_format: 'pdf' }),
      Array.from({ length: 20 }, (_, i) => line(i, { name: `${tall} ${i}` })),
      null
    );
    const pages = paginate(doc);
    expect(pages[0].length).toBeLessThan(9);
    expect(pages.flat()).toEqual(Array.from({ length: 20 }, (_, k) => k));
  });

  test('ninguna página pasa de su capacidad (de 1 a 60 líneas)', () => {
    for (let n = 1; n <= 60; n++) {
      for (const doc of [docWith(n, 'pdf'), withTail(n)]) {
        const pages = paginate(doc);
        pages.forEach((page, i) =>
          expect(page.length, `n=${n} página ${i}`).toBeLessThanOrEqual(
            i === 0 ? 9 : 13
          )
        );
        expect(pages.flat()).toEqual(Array.from({ length: n }, (_, k) => k));
        expect(pages.length).toBeLessThanOrEqual(6);
      }
    }
  });
});
