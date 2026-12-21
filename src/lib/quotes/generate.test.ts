import sharp from 'sharp';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { allowedCodePoints } from './charset';
import {
  buildQuoteDocument,
  imageHeight,
  type QuoteDocument,
} from './document';
import { generateQuoteFile } from './generate';
import { MAX_PDF_BYTES } from './limits';
import { loadFonts, renderQuotePages } from './render';
import * as render from './render';
import type { Quote, QuoteLine } from './types';

// Sin simular `next/og` ni `sharp`: se dibuja de verdad.

function quote(overrides: Partial<Quote> = {}): Quote {
  return {
    id: 'q1',
    account_id: 'a1',
    number: 42,
    status: 'draft',
    revision: 1,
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
    valid_until: null,
    doc_settings: {
      business_name: 'Tienda Demo',
      theme: 'violet',
      locale: 'es',
      issued_local: '2026-12-26T10:15',
      valid_until_local: '2027-01-02T23:59',
    },
    file_format: 'image',
    ...overrides,
  } as Quote;
}

const lines = (n: number, name = 'Polo básico M'): QuoteLine[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `l${i}`,
    quote_id: 'q1',
    position: i,
    product_id: null,
    name: `${name} ${i}`,
    sku: 'PB-M',
    description: 'Algodón peinado',
    unit: 'un',
    quantity: 2,
    list_price: null,
    unit_price: 19.9,
    line_total: 39.8,
  }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const noNetwork = () => {
  const spy = vi.fn(() => Promise.reject(new Error('sin red')));
  vi.stubGlobal('fetch', spy);
  return spy;
};

describe('generateQuoteFile', () => {
  test('el total va a la derecha y la nota debajo', async () => {
    const doc = buildQuoteDocument(
      quote({ note: 'Entrega en 48 horas' }),
      lines(3),
      null
    );
    const file = await generateQuoteFile(doc);
    const { data, info } = await sharp(file.bytes)
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    // Fondo gris de la caja «Total» (#E8E8E8): ningún píxel suyo en la mitad
    // izquierda, donde quedaba si la nota se ponía a su lado.
    let left = 0;
    let right = 0;
    for (let i = 0; i < data.length; i += 3) {
      if (data[i] === 0xe8 && data[i + 1] === 0xe8 && data[i + 2] === 0xe8) {
        if ((i / 3) % info.width < info.width / 2) left += 1;
        else right += 1;
      }
    }
    expect(right).toBeGreaterThan(10_000);
    expect(left).toBeLessThan(right / 100);
  });

  test('el archivo es un PNG válido', async () => {
    const doc = buildQuoteDocument(quote(), lines(3), null);
    const file = await generateQuoteFile(doc);
    expect([...file.bytes.subarray(0, 8)]).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    const meta = await sharp(file.bytes).metadata();
    expect(meta.format).toBe('png');
    expect(meta.width).toBe(1080);
    expect(meta.height).toBe(imageHeight(doc));
    expect(file).toMatchObject({
      format: 'image',
      contentType: 'image/png',
      extension: 'png',
      pages: 1,
    });
  }, 60_000);

  test('pesa menos que el límite de WhatsApp', async () => {
    const logoPng = await sharp({
      create: {
        width: 320,
        height: 140,
        channels: 3,
        background: { r: 109, g: 40, b: 217 },
      },
    })
      .png()
      .toBuffer();
    const doc = buildQuoteDocument(
      quote({
        note: 'Entrega en 48 horas\nPago contra entrega\nGarantía de 30 días',
        doc_settings: {
          ...quote().doc_settings,
          business_details: 'Av. Ejemplo 123\nLima\nTel. 000 000 000',
          footer_text: 'Gracias por su compra\nSíguenos en redes',
          seller_name: 'Luisa Demo',
        },
      }),
      lines(15),
      {
        dataUri: `data:image/png;base64,${logoPng.toString('base64')}`,
        width: 320,
        height: 140,
      }
    );
    const file = await generateQuoteFile(doc);
    expect(file.bytes.length).toBeLessThan(5 * 1024 * 1024);
    const meta = await sharp(file.bytes).metadata();
    expect(meta.height).toBeLessThanOrEqual(4096);
    expect(meta.width).toBe(1080);
  }, 60_000);

  test('generar no sale a Internet', async () => {
    const fetchSpy = noNetwork();
    const all = String.fromCodePoint(...allowedCodePoints());
    const chunks = all.match(/[\s\S]{1,40}/gu) ?? [];
    const doc: QuoteDocument = {
      ...buildQuoteDocument(quote(), lines(2), null),
      businessName: chunks[0] ?? '',
      businessDetails: chunks.slice(1, 5),
      note: chunks.slice(5, 9),
      footer: chunks.slice(9, 14),
    };
    // Todos los puntos de código admitidos, repartidos entre los textos.
    const rest = chunks.slice(14);
    doc.lines = rest.slice(0, 12).map((chunk, i) => ({
      ...doc.lines[0],
      index: String(i + 1),
      nameLines: [chunk],
    }));
    await generateQuoteFile(doc);
    expect(fetchSpy).not.toHaveBeenCalled();
  }, 120_000);

  test('un texto con emojis y cirílico tampoco sale a Internet', async () => {
    const fetchSpy = noNetwork();
    const doc = buildQuoteDocument(
      quote({
        customer_name: 'Ана 😀 Pérez',
        note: 'Нота 🙏',
        doc_settings: {
          ...quote().doc_settings,
          business_name: 'Тест 🏪 Demo',
          seller_label: 'Менеджер',
        },
      }),
      lines(2, 'Камера 📷'),
      null
    );
    expect(doc.replacedChars).toBeGreaterThan(0);
    await generateQuoteFile(doc);
    expect(fetchSpy).not.toHaveBeenCalled();
  }, 60_000);

  test('dos a la vez se generan una detrás de otra', async () => {
    const events: string[] = [];
    const gates: (() => void)[] = [];
    vi.spyOn(render, 'renderQuotePages').mockImplementation(async () => {
      const n = gates.length;
      events.push(`start ${n}`);
      await new Promise<void>((resolve) => gates.push(resolve));
      events.push(`end ${n}`);
      return [
        await sharp({
          create: { width: 4, height: 4, channels: 3, background: '#fff' },
        })
          .png()
          .toBuffer(),
      ];
    });
    const doc = buildQuoteDocument(quote(), lines(1), null);
    const first = generateQuoteFile(doc);
    const second = generateQuoteFile(doc);
    await vi.waitFor(() => expect(gates).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 30));
    expect(events).toEqual(['start 0']);
    gates[0]();
    await first;
    await vi.waitFor(() => expect(gates).toHaveLength(2));
    gates[1]();
    await second;
    expect(events).toEqual(['start 0', 'end 0', 'start 1', 'end 1']);
  });

  test('si el render falla, el error es quote_render_failed y el candado se libera', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const spy = vi
      .spyOn(render, 'renderQuotePages')
      .mockRejectedValueOnce(new Error('boom'));
    const doc = buildQuoteDocument(quote(), lines(1), null);
    await expect(generateQuoteFile(doc)).rejects.toMatchObject({
      name: 'QuoteRenderError',
      code: 'quote_render_failed',
    });
    spy.mockRestore();
    const file = await generateQuoteFile(doc);
    expect(file.format).toBe('image');
  }, 60_000);

  test('el PDF es válido y pesa menos que el límite', async () => {
    const doc = {
      ...buildQuoteDocument(
        quote({
          file_format: 'pdf',
          note: 'Entrega en 48 horas\nPago contra entrega\nGarantía de 30 días',
          doc_settings: {
            ...quote().doc_settings,
            business_details: 'Av. Ejemplo 123\nLima\nTel. 000 000 000',
            footer_text: 'Gracias\nSíguenos\nWeb\nTel\nCorreo',
          },
        }),
        lines(60),
        null
      ),
    };
    const file = await generateQuoteFile(doc);
    expect(file).toMatchObject({
      format: 'pdf',
      contentType: 'application/pdf',
      extension: 'pdf',
      pages: 6,
    });
    expect(file.bytes.length).toBeLessThan(MAX_PDF_BYTES);
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const pdf = await pdfjs.getDocument({
      data: new Uint8Array(file.bytes),
      useWasm: false,
    }).promise;
    expect(pdf.numPages).toBe(6);
  }, 180_000);

  test('en el PDF se puede copiar el texto: productos, importes y datos de pago', async () => {
    const doc = buildQuoteDocument(
      quote({
        file_format: 'pdf',
        doc_settings: {
          business_name: 'Tienda Demo',
          theme: 'violet',
          locale: 'es',
          issued_local: '2026-12-26T10:15',
          valid_until_local: '2027-01-02T23:59',
          payment_title: 'Datos de pago',
          payment_blocks: [
            {
              title: 'Banco Uno',
              body: 'Cuenta: 0000-1111-2222333\nCCI: 000-111-0000222333-44',
            },
          ],
        } as Quote['doc_settings'],
      }),
      lines(3),
      null
    );
    const file = await generateQuoteFile(doc);
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const pdf = await pdfjs.getDocument({
      data: new Uint8Array(file.bytes),
      useWasm: false,
    }).promise;
    const page = await pdf.getPage(1);
    const { width, height } = page.getViewport({ scale: 1 });
    const items = (await page.getTextContent()).items.flatMap((item) =>
      'str' in item && item.str.trim() ? [item] : []
    );
    const text = items.map((item) => item.str);
    expect(text).toEqual(
      expect.arrayContaining([
        'Polo básico M 0',
        'S/ 39.80',
        'Cuenta: 0000-1111-2222333',
        'CCI: 000-111-0000222333-44',
        'Tienda Demo',
      ])
    );
    for (const item of items) {
      expect(item.transform[4]).toBeGreaterThanOrEqual(0);
      expect(item.transform[4] + item.width).toBeLessThanOrEqual(width + 0.5);
      expect(item.transform[5]).toBeGreaterThan(0);
      expect(item.transform[5]).toBeLessThan(height);
    }
    // Un importe va alineado a la derecha: acaba en el borde de su columna.
    const amounts = items.filter((item) => item.str === 'S/ 39.80');
    const ends = amounts.map((item) => item.transform[4] + item.width);
    expect(Math.max(...ends) - Math.min(...ends)).toBeLessThan(1);
    expect(Math.max(...ends)).toBeGreaterThan(width * 0.9);
  }, 60_000);

  test('una cotización de 3 líneas en PDF tiene una página', async () => {
    const doc = buildQuoteDocument(
      quote({ file_format: 'pdf' }),
      lines(3),
      null
    );
    const file = await generateQuoteFile(doc);
    expect(file.pages).toBe(1);
    expect(file.format).toBe('pdf');
  }, 60_000);

  test('el PDF tampoco sale a Internet', async () => {
    const fetchSpy = noNetwork();
    const doc = buildQuoteDocument(
      quote({ file_format: 'pdf' }),
      lines(12),
      null
    );
    const file = await generateQuoteFile(doc);
    expect(file.format).toBe('pdf');
    expect(fetchSpy).not.toHaveBeenCalled();
  }, 60_000);

  test('con Inter tampoco sale a Internet', async () => {
    const fetchSpy = noNetwork();
    const all = String.fromCodePoint(...allowedCodePoints());
    const chunks = all.match(/[\s\S]{1,30}/gu) ?? [];
    const base = buildQuoteDocument(quote(), lines(1), null);
    const doc: QuoteDocument = {
      ...base,
      lines: chunks.slice(0, 40).map((chunk, i) => ({
        ...base.lines[0],
        index: String(i + 1),
        nameLines: [chunk],
        detail: chunk,
      })),
      totals: [
        { kind: 'total', label: chunks[0] ?? '', value: chunks[1] ?? '' },
      ],
    };
    await generateQuoteFile(doc);
    expect(fetchSpy).not.toHaveBeenCalled();
  }, 120_000);

  test('la negrita se dibuja', async () => {
    const doc = buildQuoteDocument(quote(), lines(2), null);
    const [bold] = await renderQuotePages(doc);
    // Mismo documento, pero sin tipografía de 700: el total sale en regular.
    const fonts = await loadFonts();
    const [plain] = await renderQuotePages(doc, {
      fonts: fonts.filter((f) => f.weight !== 700),
    });
    expect(bold.equals(plain)).toBe(false);
  }, 60_000);

  test('el peso sigue por debajo del límite con Inter', async () => {
    const image = await generateQuoteFile(
      buildQuoteDocument(
        quote({ note: 'Entrega en 48 horas' }),
        lines(15),
        null
      )
    );
    const meta = await sharp(image.bytes).metadata();
    expect(image.bytes.length).toBeLessThan(5 * 1024 * 1024);
    expect(meta.height).toBeLessThanOrEqual(4096);
    const pdf = await generateQuoteFile(
      buildQuoteDocument(quote({ file_format: 'pdf' }), lines(60), null)
    );
    expect(pdf.bytes.length).toBeLessThan(MAX_PDF_BYTES);
    console.info(
      `tamaños: imagen ${image.bytes.length} B, PDF ${pdf.bytes.length} B`
    );
  }, 180_000);
});
