import { describe, expect, test } from 'vitest';

import { allowedCodePoints } from './charset';
import { documentLabels } from './labels';

describe('documentLabels', () => {
  const allowed = new Set(allowedCodePoints());

  test('las etiquetas de es y en solo usan caracteres admitidos', () => {
    for (const locale of ['es', 'en']) {
      for (const [key, value] of Object.entries(documentLabels(locale))) {
        for (const ch of value) {
          expect(
            allowed.has(ch.codePointAt(0) as number),
            `${locale}.${key}: «${ch}»`
          ).toBe(true);
        }
      }
    }
  });

  test('un idioma desconocido usa inglés', () => {
    expect(documentLabels('fr')).toEqual(documentLabels('en'));
  });

  test('ko usa inglés hasta que exista su tipografía', () => {
    expect(documentLabels('ko')).toEqual(documentLabels('en'));
  });

  test('es y en dicen cosas distintas', () => {
    expect(documentLabels('es').title).toBe('Cotización');
    expect(documentLabels('en').title).toBe('Quote');
    expect(documentLabels('es').seller).toBe('Asesor');
    expect(documentLabels('en').seller).toBe('Advisor');
  });
});
