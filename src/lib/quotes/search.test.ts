import { describe, expect, it } from 'vitest';
import { matchesProduct } from './search';

describe('matchesProduct', () => {
  it('ignora tildes y mayúsculas', () => {
    expect(matchesProduct({ name: 'Camión', sku: null }, 'camion')).toBe(true);
    expect(matchesProduct({ name: 'camion', sku: null }, 'CAMIÓN')).toBe(true);
  });

  it('exige todas las palabras', () => {
    expect(matchesProduct({ name: 'Polo básico M', sku: null }, 'polo m')).toBe(
      true
    );
    expect(matchesProduct({ name: 'Polo básico L', sku: null }, 'polo m')).toBe(
      false
    );
  });

  it('busca por código', () => {
    expect(matchesProduct({ name: 'Polo', sku: 'POL-M' }, 'pol-m')).toBe(true);
  });

  it('una consulta vacía lo encuentra todo', () => {
    expect(matchesProduct({ name: 'Polo', sku: null }, '')).toBe(true);
    expect(matchesProduct({ name: 'Polo', sku: null }, '   ')).toBe(true);
  });
});
