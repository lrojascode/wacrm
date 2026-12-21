import { describe, expect, test } from 'vitest';

import { allowedCodePoints } from './charset';
import { defaultCaptionTemplate, documentLabels } from './labels';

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

describe('defaultCaptionTemplate', () => {
  test('siempre devuelve un texto con las variables de la cotización', () => {
    for (const locale of ['es', 'en', 'ko', 'fr']) {
      const text = defaultCaptionTemplate(locale);
      expect(text).toContain('{{numero}}');
      expect(text).toContain('{{total}}');
    }
  });

  test('cada idioma tiene su plantilla y uno desconocido usa inglés', () => {
    expect(defaultCaptionTemplate('es')).toMatch(
      /^Hola \{\{nombre\}\}, te envío/
    );
    expect(defaultCaptionTemplate('en')).toMatch(/^Hi \{\{nombre\}\}, here is/);
    expect(defaultCaptionTemplate('ko')).toContain('님, 안녕하세요');
    expect(defaultCaptionTemplate('fr')).toBe(defaultCaptionTemplate('en'));
  });
});
