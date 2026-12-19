import { expect, it } from 'vitest';
import { parseAmount } from './amount';
it.each([
  ['150', '150'],
  ['150.5', '150.5'],
  ['150,50', '150.50'],
  ['1,500', '1500'],
  ['1.500', '1500'],
  ['1,500.50', '1500.50'],
  ['1.500,50', '1500.50'],
  ['1 500', '1500'],
  ['1.234.567', '1234567'],
  ['007', '7'],
  ['.5', '0.5'],
])('normaliza %s', (raw, value) => expect(parseAmount(raw)).toEqual({ value }));
it.each([
  ['0,500', 'invalid'],
  ['1,2,3', 'invalid'],
  ['12.3456', 'invalid'],
  ['S/ 20', 'invalid'],
  ['-5', 'invalid'],
  ['0.00', 'required'],
  ['', 'required'],
  ['12345678901', 'too_large'],
])('valida %s', (raw, error) => expect(parseAmount(raw)).toEqual({ error }));
