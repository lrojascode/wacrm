import { describe, expect, test } from 'vitest';

import { allowedCodePoints, sanitizeForDocument } from './charset';
import { fontCodePoints } from './font-cmap';

describe('sanitizeForDocument', () => {
  test('deja intacto el español', () => {
    const text = 'Ñandú, pingüino, ¿qué? ¡sí! 50 % — «ok»';
    expect(sanitizeForDocument(text)).toEqual({ text, replaced: 0 });
  });

  test('quita emojis y cuenta uno por emoji', () => {
    expect(sanitizeForDocument('Polo 👕 azul 👍🏽')).toEqual({
      text: 'Polo azul',
      replaced: 2,
    });
  });

  test('una bandera cuenta dos', () => {
    expect(sanitizeForDocument('Perú 🇵🇪').replaced).toBe(2);
  });

  test('sustituye otros alfabetos por ?', () => {
    expect(sanitizeForDocument('Камера')).toEqual({
      text: '??????',
      replaced: 6,
    });
  });

  test('el espacio duro y el tabulador pasan a espacio', () => {
    expect(sanitizeForDocument('a\u00A0b\tc')).toEqual({
      text: 'a b c',
      replaced: 0,
    });
  });

  test('conserva los saltos de línea', () => {
    expect(sanitizeForDocument('uno\r\ndos\rtres  \n  cuatro').text).toBe(
      'uno\ndos\ntres\ncuatro'
    );
  });

  test('el coreano se sustituye por ?', () => {
    expect(sanitizeForDocument('견적서')).toEqual({ text: '???', replaced: 3 });
  });

  test('el signo menos y la flecha no están admitidos', () => {
    expect(sanitizeForDocument('a−b→c').text).toBe('a?b?c');
  });

  test('todo punto de código admitido sale tal cual', () => {
    for (const cp of allowedCodePoints()) {
      const ch = String.fromCodePoint(cp);
      if (ch === ' ') continue;
      expect(sanitizeForDocument(`x${ch}x`).text).toBe(`x${ch}x`);
    }
  });

  test('las dos tipografías de Inter tienen todo lo admitido', () => {
    for (const file of ['Inter-Regular.ttf', 'Inter-SemiBold.ttf']) {
      const have = fontCodePoints(`public/fonts/quotes/${file}`);
      const missing = allowedCodePoints().filter((cp) => !have.has(cp));
      expect(missing.map((cp) => cp.toString(16))).toEqual([]);
    }
  });
});
