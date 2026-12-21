import { describe, expect, test } from 'vitest';

import { measureText, wrapToWidth } from './text-width';

describe('measureText', () => {
  test('usa los anchos reales de Inter: la M es más ancha que la i', () => {
    expect(measureText('MMMM', 20, 700)).toBeGreaterThan(
      measureText('iiii', 20, 700) * 2
    );
  });

  test('crece con el tamaño y la negrita no es más estrecha', () => {
    expect(measureText('Polo básico', 40, 400)).toBeCloseTo(
      measureText('Polo básico', 20, 400) * 2,
      5
    );
    expect(measureText('Polo básico', 20, 700)).toBeGreaterThanOrEqual(
      measureText('Polo básico', 20, 400)
    );
  });
});

describe('wrapToWidth', () => {
  const name =
    'CAPSULAS X 30 UNDS - BLISGLICINATO DE MAGNESIO CON VITAMINA B6 Y ZINC PARA ADULTOS MAYORES';

  test('no pierde ninguna palabra y ningún renglón pasa del ancho', () => {
    const lines = wrapToWidth(name, 456, 22, 700);
    expect(lines.join(' ')).toBe(name);
    expect(lines.length).toBeGreaterThan(2);
    for (const line of lines)
      expect(measureText(line, 22, 700)).toBeLessThanOrEqual(456);
  });

  test('una palabra más ancha que la columna se parte', () => {
    const long = 'A'.repeat(80);
    const lines = wrapToWidth(long, 200, 22, 700);
    expect(lines.join('')).toBe(long);
    for (const line of lines)
      expect(measureText(line, 22, 700)).toBeLessThanOrEqual(200);
  });

  test('respeta los saltos de línea y no deja renglones vacíos', () => {
    expect(wrapToWidth('Banco\n\nCuenta 1', 300, 15, 700)).toEqual([
      'Banco',
      'Cuenta 1',
    ]);
  });
});
