import { describe, expect, test } from 'vitest';

import {
  captionVars,
  CAPTION_VARIABLES,
  fallbackCaption,
  renderCaption,
} from './caption';
import type { Quote } from './types';

const vars = {
  nombre: 'Ana',
  numero: '0042',
  total: 'S/ 120.00',
  vigencia: '26/12/2026',
  asesor: 'Luisa',
};

describe('renderCaption', () => {
  test('sustituye las cinco variables', () => {
    const text = CAPTION_VARIABLES.map((name) => `{{${name}}}`).join('|');
    expect(renderCaption(text, vars)).toBe(
      'Ana|0042|S/ 120.00|26/12/2026|Luisa'
    );
  });

  test('sin nombre no deja la coma suelta', () => {
    expect(
      renderCaption('Hola {{nombre}}, te envío', { ...vars, nombre: '' })
    ).toBe('Hola, te envío');
  });

  test('una variable desconocida se queda como está', () => {
    expect(renderCaption('Hola {{otra}} {{numero}}', vars)).toBe(
      'Hola {{otra}} 0042'
    );
  });

  test('recorta a 1024', () => {
    expect(renderCaption('x'.repeat(2000), vars)).toHaveLength(1024);
  });
});

const quote = (over: Partial<Quote> = {}, doc: Quote['doc_settings'] = {}) =>
  ({
    number: 42,
    total: '120.00',
    currency: 'PEN',
    customer_name: 'Ana María',
    doc_settings: {
      locale: 'es',
      business_name: 'Tienda Demo',
      validity_unit: 'days',
      valid_until_local: '2026-12-26T18:00',
      ...doc,
    },
    ...over,
  }) as unknown as Quote;

describe('captionVars', () => {
  test('usa el primer nombre del contacto', () => {
    expect(captionVars(quote()).nombre).toBe('Ana');
  });

  test('un teléfono no es un nombre', () => {
    expect(
      captionVars(quote({ customer_name: '+51 987 654 321' })).nombre
    ).toBe('');
    expect(captionVars(quote({ customer_name: null })).nombre).toBe('');
  });

  test('sin perfil, asesor es el nombre del negocio', () => {
    expect(captionVars(quote()).asesor).toBe('Tienda Demo');
    expect(captionVars(quote({}, { seller_name: 'Luisa' })).asesor).toBe(
      'Luisa'
    );
  });

  test('vigencia en días es la fecha y en horas lleva la hora', () => {
    expect(captionVars(quote()).vigencia).toBe('26/12/2026');
    expect(
      captionVars(
        quote(
          {},
          { validity_unit: 'hours', valid_until_local: '2026-12-22T03:30' }
        )
      ).vigencia
    ).toBe('22/12/2026 03:30');
  });

  test('número y total salen con su formato', () => {
    const v = captionVars(quote());
    expect(v.numero).toBe('0042');
    expect(v.total).toContain('120.00');
  });
});

describe('fallbackCaption', () => {
  test('es el título y el número', () => {
    expect(fallbackCaption(quote())).toBe('Cotización 0042');
  });
});
