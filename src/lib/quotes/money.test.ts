import { describe, expect, it } from 'vitest';
import { CURRENCIES } from '@/lib/currency';
import {
  currencyDecimals,
  formatDocMoney,
  parseDecimalInput,
  roundTo,
  toCents,
  toMilli,
} from './money';

describe('money', () => {
  it('convierte importes sin perder céntimos', () => {
    expect(toCents('12.5')).toBe(1250n);
    expect(toCents(0.1)).toBe(10n);
    expect(toCents('9999999999.99')).toBe(999999999999n);
  });

  it('rechaza lo que no es un importe', () => {
    for (const bad of ['-1', '1.234', '1e3', '', Number.NaN, 0.1 + 0.2]) {
      expect(() => toCents(bad)).toThrow(RangeError);
    }
  });

  it('cantidades con tres decimales', () => {
    expect(toMilli('1.5')).toBe(1500n);
    expect(() => toMilli('0')).toThrow(RangeError);
    expect(() => toMilli('1.2345')).toThrow(RangeError);
  });

  it('la mitad sube', () => {
    expect(roundTo(5n, 10n, 2)).toBe(1n);
    expect(roundTo(4n, 10n, 2)).toBe(0n);
    expect(roundTo(15n, 10n, 2)).toBe(2n);
    expect(roundTo(150n, 1n, 0)).toBe(200n);
    expect(roundTo(149n, 1n, 0)).toBe(100n);
  });

  it('lo que escribe una persona', () => {
    expect(parseDecimalInput('12,50', 2)).toBe('12.50');
    expect(parseDecimalInput('12.5', 2)).toBe('12.5');
    expect(parseDecimalInput('1.234,5', 2)).toBeNull();
    expect(parseDecimalInput(' 7 ', 2)).toBe('7');
    expect(parseDecimalInput('007', 2)).toBe('7');
    expect(parseDecimalInput('1,2345', 3)).toBeNull();
  });

  it('formato por moneda', () => {
    expect(formatDocMoney('1234.5', 'PEN')).toBe('S/ 1,234.50');
    expect(formatDocMoney('1234.5', 'EUR')).toBe('€ 1.234,50');
    expect(formatDocMoney('1234', 'CLP')).toBe('$ 1.234');
    expect(formatDocMoney('12000', 'KRW')).toBe('KRW 12,000');
    expect(formatDocMoney('5', 'INR')).toBe('INR 5.00');
    expect(formatDocMoney(1250n, 'USD')).toBe('$ 12.50');
  });

  it('los decimales de cada moneda coinciden con Intl', () => {
    // COP: el ISO 4217 le da 2 decimales y es lo que usa el catálogo (`$ 1.234,50`);
    // ICU/CLDR publica 0 para el uso corriente, así que no se compara con Intl.
    const codes = [
      ...CURRENCIES.map((c) => c.code),
      'KRW',
      'CLP',
      'JPY',
      'PYG',
    ].filter((c) => c !== 'COP');
    for (const code of codes) {
      const intl = new Intl.NumberFormat('en', {
        style: 'currency',
        currency: code,
      }).resolvedOptions().maximumFractionDigits;
      expect(currencyDecimals(code), code).toBe(Math.min(2, intl ?? 2));
    }
  });
});
