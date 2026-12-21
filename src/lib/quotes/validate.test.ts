import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_QUOTE_SETTINGS } from './types';
import {
  isOwnProductImage,
  parseDraftInput,
  parseIssueNames,
  parseNextNumber,
  parsePersonName,
  parseSettingsInput,
} from './validate';

const BASE = 'http://127.0.0.1:54321';
const own = `${BASE}/storage/v1/object/public/chat-media/account-a/`;

describe('isOwnProductImage', () => {
  beforeEach(() => vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', BASE));
  afterEach(() => vi.unstubAllEnvs());

  it('acepta una foto de la carpeta de la empresa', () => {
    expect(isOwnProductImage(`${own}1-polo.png`, 'a')).toBe(true);
  });

  it('rechaza la carpeta de otra empresa', () => {
    expect(
      isOwnProductImage(
        `${BASE}/storage/v1/object/public/chat-media/account-b/1-polo.png`,
        'a'
      )
    ).toBe(false);
  });

  it('rechaza una ruta que sale de la carpeta de la empresa', () => {
    expect(isOwnProductImage(`${own}../account-b/1.png`, 'a')).toBe(false);
    expect(isOwnProductImage(`${own}%2e%2e/account-b/1.png`, 'a')).toBe(false);
    expect(isOwnProductImage(`${own}..%2Faccount-b%2F1.png`, 'a')).toBe(false);
  });

  it('rechaza otro dominio', () => {
    expect(isOwnProductImage('https://ejemplo.invalid/a.png', 'a')).toBe(false);
  });
});

const UUID = '3f1c2a52-8a54-4b52-9d1e-0a7f5f0b7a11';

function draft(over: Record<string, unknown> = {}) {
  return {
    contact_id: UUID,
    discount_type: 'none',
    discount_value: '0',
    lines: [{ product_id: UUID, quantity: '2', unit_price: null }],
    ...over,
  };
}

function codeOf(body: unknown): string | null {
  const r = parseDraftInput(body);
  return r.ok ? null : r.code;
}

describe('parseDraftInput', () => {
  it('acepta un borrador válido', () => {
    const r = parseDraftInput(
      draft({
        note: ' Entrega en tienda ',
        validity_unit: 'hours',
        validity_amount: 48,
        lines: [
          { product_id: UUID, quantity: '1.5', unit_price: '12.50' },
          {
            product_id: null,
            quantity: '1',
            unit_price: '5',
            name: ' Envío ',
            unit: 'u',
          },
        ],
      })
    );
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.lines).toHaveLength(2);
      expect(r.value.lines[1].name).toBe('Envío');
      expect(r.value.validity_unit).toBe('hours');
    }
  });

  it('quote_invalid: cuerpo, lines o ids mal formados', () => {
    expect(codeOf(null)).toBe('quote_invalid');
    expect(codeOf([])).toBe('quote_invalid');
    expect(codeOf(draft({ lines: 'x' }))).toBe('quote_invalid');
    expect(codeOf(draft({ contact_id: 'no' }))).toBe('quote_invalid');
    expect(codeOf(draft({ conversation_id: 'no' }))).toBe('quote_invalid');
  });

  it('quote_too_many_lines: más de 60', () => {
    const lines = Array.from({ length: 61 }, () => ({
      product_id: UUID,
      quantity: '1',
      unit_price: null,
    }));
    expect(codeOf(draft({ lines }))).toBe('quote_too_many_lines');
    expect(codeOf(draft({ lines: lines.slice(0, 60) }))).toBeNull();
  });

  it('quote_invalid_line', () => {
    expect(codeOf(draft({ lines: ['x'] }))).toBe('quote_invalid_line');
    expect(
      codeOf(
        draft({
          lines: [{ product_id: 'no', quantity: '1', unit_price: null }],
        })
      )
    ).toBe('quote_invalid_line');
    expect(
      codeOf(
        draft({ lines: [{ product_id: null, quantity: '1', unit_price: '1' }] })
      )
    ).toBe('quote_invalid_line');
    expect(
      codeOf(
        draft({
          lines: [
            { product_id: null, quantity: '1', unit_price: '1', name: ' ' },
          ],
        })
      )
    ).toBe('quote_invalid_line');
    expect(
      codeOf(
        draft({
          lines: [
            {
              product_id: null,
              quantity: '1',
              unit_price: '1',
              name: 'a',
              description: 'x'.repeat(301),
            },
          ],
        })
      )
    ).toBe('quote_invalid_line');
    expect(
      codeOf(
        draft({
          lines: [
            {
              product_id: null,
              quantity: '1',
              unit_price: '1',
              name: 'a',
              unit: 'x'.repeat(21),
            },
          ],
        })
      )
    ).toBe('quote_invalid_line');
  });

  it('quote_invalid_quantity: un número JSON, ceros o demasiados decimales', () => {
    for (const quantity of [2, '0', '0.000', '1.2345', '-1', '', '1,5']) {
      expect(
        codeOf(
          draft({ lines: [{ product_id: UUID, quantity, unit_price: null }] })
        )
      ).toBe('quote_invalid_quantity');
    }
  });

  it('quote_invalid_price: un número JSON, decimales de más o línea libre sin precio', () => {
    for (const unit_price of [12.5, '1.234', 'x', '-1']) {
      expect(
        codeOf(
          draft({ lines: [{ product_id: UUID, quantity: '1', unit_price }] })
        )
      ).toBe('quote_invalid_price');
    }
    expect(
      codeOf(
        draft({
          lines: [
            { product_id: null, quantity: '1', unit_price: null, name: 'a' },
          ],
        })
      )
    ).toBe('quote_invalid_price');
  });

  it('quote_invalid_discount', () => {
    expect(codeOf(draft({ discount_type: 'otro' }))).toBe(
      'quote_invalid_discount'
    );
    expect(codeOf(draft({ discount_value: 10 }))).toBe(
      'quote_invalid_discount'
    );
    expect(codeOf(draft({ discount_value: '1.234' }))).toBe(
      'quote_invalid_discount'
    );
    expect(
      codeOf(draft({ discount_type: 'percent', discount_value: '100.01' }))
    ).toBe('quote_invalid_discount');
    expect(
      codeOf(draft({ discount_type: 'percent', discount_value: '100' }))
    ).toBeNull();
  });

  it('quote_invalid_validity', () => {
    const bad: Record<string, unknown>[] = [
      { validity_unit: 'hours', validity_amount: 721 },
      { validity_unit: 'days', validity_amount: 366 },
      { validity_unit: 'days', validity_amount: 0 },
      { validity_unit: 'days', validity_amount: 1.5 },
      { validity_unit: 'days', validity_amount: '7' },
      { validity_unit: 'weeks', validity_amount: 1 },
      { validity_unit: 'days' },
      { validity_amount: 7 },
    ];
    for (const v of bad)
      expect(codeOf(draft(v))).toBe('quote_invalid_validity');
    expect(
      codeOf(draft({ validity_unit: 'hours', validity_amount: 720 }))
    ).toBeNull();
    expect(
      codeOf(draft({ validity_unit: 'days', validity_amount: 365 }))
    ).toBeNull();
  });

  it('quote_invalid_note', () => {
    expect(codeOf(draft({ note: 'x'.repeat(501) }))).toBe('quote_invalid_note');
    expect(codeOf(draft({ note: 'x'.repeat(500) }))).toBeNull();
  });
});

function settings(over: Record<string, unknown> = {}) {
  return { ...DEFAULT_QUOTE_SETTINGS, ...over };
}

function failOf(body: unknown) {
  const r = parseSettingsInput(body);
  return r.ok ? null : r;
}

describe('parseSettingsInput', () => {
  it('acepta los valores por defecto', () => {
    const r = parseSettingsInput(settings());
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value).toEqual(DEFAULT_QUOTE_SETTINGS);
  });

  it('impuesto mostrado sin nombre: inválido en tax_label', () => {
    const r = failOf(
      settings({ tax_mode: 'included', tax_label: '', tax_rate: 18 })
    );
    expect(r).toMatchObject({ code: 'settings_invalid', field: 'tax_label' });
  });

  it('impuesto mostrado sin tasa: inválido en tax_rate', () => {
    const r = failOf(
      settings({ tax_mode: 'included', tax_label: 'IGV', tax_rate: 0 })
    );
    expect(r).toMatchObject({ field: 'tax_rate' });
  });

  it('el rol viewer no puede cambiar precios', () => {
    const r = failOf(settings({ price_edit_min_role: 'viewer' }));
    expect(r).toMatchObject({
      code: 'settings_invalid',
      field: 'price_edit_min_role',
    });
  });

  it('vigencia en el límite y fuera de él', () => {
    expect(
      parseSettingsInput(
        settings({ validity_unit: 'hours', validity_amount: 720 })
      ).ok
    ).toBe(true);
    for (const v of [
      { validity_unit: 'hours', validity_amount: 721 },
      { validity_unit: 'days', validity_amount: 366 },
      { validity_unit: 'days', validity_amount: 0 },
      { validity_unit: 'days', validity_amount: 1.5 },
      { validity_unit: 'days', validity_amount: '7' },
    ]) {
      expect(failOf(settings(v))).toMatchObject({ field: 'validity_amount' });
    }
  });

  it('etiqueta de quien atiende', () => {
    expect(failOf(settings({ seller_label: 'x'.repeat(21) }))).toMatchObject({
      field: 'seller_label',
    });
    expect(failOf(settings({ seller_label: 'Ase\nsor' }))).toMatchObject({
      field: 'seller_label',
    });
    const blank = parseSettingsInput(settings({ seller_label: '  ' }));
    expect(blank.ok && blank.value.seller_label).toBe(null);
    const ok = parseSettingsInput(settings({ seller_label: ' Asesora ' }));
    expect(ok.ok && ok.value.seller_label).toBe('Asesora');
  });

  it('prefijo, formato y textos con sus máximos; vacío pasa a null', () => {
    expect(failOf(settings({ number_prefix: 'A B' }))).toMatchObject({
      field: 'number_prefix',
    });
    expect(failOf(settings({ format: 'docx' }))).toMatchObject({
      field: 'format',
    });
    expect(failOf(settings({ business_name: 'x'.repeat(81) }))).toMatchObject({
      field: 'business_name',
    });
    expect(failOf(settings({ footer_text: 'x'.repeat(401) }))).toMatchObject({
      field: 'footer_text',
    });
    expect(failOf(settings({ max_discount_percent: 101 }))).toMatchObject({
      field: 'max_discount_percent',
    });
    const r = parseSettingsInput(
      settings({ business_name: '  ', footer_text: '' })
    );
    expect(r.ok && r.value.business_name).toBe(null);
    expect(r.ok && r.value.footer_text).toBe(null);
  });

  it('datos de pago: hasta tres columnas con título y texto', () => {
    const blocks = [
      { title: 'Banco Uno', body: 'Cuenta: 000-111\nCCI: 222-333' },
      { title: 'Billetera', body: 'Número: 900 000 000' },
    ];
    const ok = parseSettingsInput(
      settings({ payment_title: ' Tienda Ejemplo ', payment_blocks: blocks })
    );
    expect(ok.ok && ok.value.payment_title).toBe('Tienda Ejemplo');
    expect(ok.ok && ok.value.payment_blocks).toEqual(blocks);

    const empty = parseSettingsInput(
      settings({ payment_blocks: [{ title: ' ', body: '' }, blocks[0]] })
    );
    expect(empty.ok && empty.value.payment_blocks).toEqual([blocks[0]]);

    for (const bad of [
      [blocks[0], blocks[0], blocks[0], blocks[0]],
      [{ title: 'x'.repeat(41), body: '' }],
      [{ title: 'Banco', body: 'x'.repeat(201) }],
      [{ title: 'Banco', body: 'a\nb\nc\nd\ne' }],
      [{ title: 1, body: '' }],
      'Banco',
    ]) {
      expect(failOf(settings({ payment_blocks: bad }))).toMatchObject({
        field: 'payment_blocks',
      });
    }
    expect(failOf(settings({ payment_title: 'x'.repeat(81) }))).toMatchObject({
      field: 'payment_title',
    });
  });

  it('cabecera oscura o clara y color en #RRGGBB', () => {
    const ok = parseSettingsInput(
      settings({ doc_header: 'light', doc_accent: '#d4a537' })
    );
    expect(ok.ok && ok.value.doc_header).toBe('light');
    expect(ok.ok && ok.value.doc_accent).toBe('#D4A537');
    expect(failOf(settings({ doc_header: 'gris' }))).toMatchObject({
      field: 'doc_header',
    });
    expect(failOf(settings({ doc_accent: 'gold' }))).toMatchObject({
      field: 'doc_accent',
    });
    const none = parseSettingsInput(settings({ doc_accent: '' }));
    expect(none.ok && none.value.doc_accent).toBe(null);
  });

  it('un cuerpo que no es objeto o con campos que faltan es inválido', () => {
    expect(failOf(null)).toMatchObject({ code: 'settings_invalid' });
    expect(failOf({ format: 'image' })).toMatchObject({
      code: 'settings_invalid',
    });
  });
});

describe('parsePersonName', () => {
  it('recorta y acepta un nombre; vacío es null', () => {
    expect(parsePersonName(' Luisa ', 60)).toEqual({
      ok: true,
      value: 'Luisa',
    });
    expect(parsePersonName('   ', 60)).toEqual({ ok: true, value: null });
    expect(parsePersonName(null, 60)).toEqual({ ok: true, value: null });
  });

  it('rechaza lo demasiado largo, saltos de línea y lo que no es texto', () => {
    expect(parsePersonName('x'.repeat(61), 60).ok).toBe(false);
    expect(parsePersonName('Ana\nMaría', 60).ok).toBe(false);
    expect(parsePersonName(7, 60).ok).toBe(false);
  });
});

describe('parseNextNumber', () => {
  it('entero de 1 a 99 999 999', () => {
    expect(parseNextNumber(145)).toBe(145);
    expect(parseNextNumber(1)).toBe(1);
    for (const bad of [0, -1, 1.5, '145', 100_000_000, null])
      expect(parseNextNumber(bad)).toBeNull();
  });
});

describe('parseIssueNames', () => {
  it('formato: imagen o PDF; otro valor no vale', () => {
    expect(parseIssueNames({ format: 'pdf' })).toEqual({
      ok: true,
      value: { format: 'pdf' },
    });
    expect(parseIssueNames({ format: 'image' })).toEqual({
      ok: true,
      value: { format: 'image' },
    });
    expect(parseIssueNames({ format: 'docx' }).ok).toBe(false);
  });

  it('sin cuerpo o sin nombres no cambia nada', () => {
    expect(parseIssueNames(null)).toEqual({ ok: true, value: {} });
    expect(parseIssueNames({})).toEqual({ ok: true, value: {} });
  });

  it('toma cliente y asesor; vacío vuelve al de por defecto (null)', () => {
    expect(
      parseIssueNames({ customer_name: ' Ana María ', seller_name: '' })
    ).toEqual({
      ok: true,
      value: { customer_name: 'Ana María', seller_name: null },
    });
  });

  it('rechaza nombres demasiado largos o de varias líneas', () => {
    expect(parseIssueNames({ customer_name: 'x'.repeat(121) }).ok).toBe(false);
    expect(parseIssueNames({ seller_name: 'x'.repeat(61) }).ok).toBe(false);
    expect(parseIssueNames({ seller_name: 'Ana\nMaría' }).ok).toBe(false);
    expect(parseIssueNames('Ana').ok).toBe(false);
  });
});
