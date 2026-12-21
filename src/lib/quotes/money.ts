/**
 * Dinero sin coma flotante: todo importe pasa a `bigint` (céntimos o milésimas).
 * Sin `Intl`, para que el servidor y el navegador escriban lo mismo.
 */

const NO_DECIMALS = new Set([
  'BIF',
  'CLP',
  'DJF',
  'GNF',
  'ISK',
  'JPY',
  'KMF',
  'KRW',
  'PYG',
  'RWF',
  'UGX',
  'VND',
  'VUV',
  'XAF',
  'XOF',
  'XPF',
]);

/** 0 o 2. Misma lista que la función SQL `currency_decimals`. */
export function currencyDecimals(currency: string): 0 | 2 {
  return NO_DECIMALS.has(currency.toUpperCase()) ? 0 : 2;
}

function scaled(
  value: string | number,
  pattern: RegExp,
  decimals: number,
  what: string
): bigint {
  const text = typeof value === 'number' ? String(value) : value.trim();
  if (!pattern.test(text)) throw new RangeError(`${what} inválido: ${text}`);
  const [whole, fraction = ''] = text.split('.');
  return (
    BigInt(whole) * 10n ** BigInt(decimals) +
    BigInt(fraction.padEnd(decimals, '0') || '0')
  );
}

/** "12", "12.5", "12.50" o 12.5 → 1250n. Lanza RangeError si no es un importe válido. */
export function toCents(value: string | number): bigint {
  return scaled(value, /^\d{1,10}(\.\d{1,2})?$/, 2, 'Importe');
}

/** "1.5" o 1.5 → 1500n (milésimas). Lanza RangeError si es ≤ 0 o no cabe. */
export function toMilli(value: string | number): bigint {
  const result = scaled(value, /^\d{1,6}(\.\d{1,3})?$/, 3, 'Cantidad');
  if (result === 0n)
    throw new RangeError('La cantidad debe ser mayor que cero');
  return result;
}

/** 1250n → "12.50". */
export function centsToString(cents: bigint): string {
  const negative = cents < 0n;
  const abs = negative ? -cents : cents;
  const text = `${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
  return negative ? `-${text}` : text;
}

/** División con redondeo «la mitad sube»; el resultado está en céntimos. */
export function roundTo(
  numerator: bigint,
  denominator: bigint,
  decimals: 0 | 2
): bigint {
  if (decimals === 0) return roundTo(numerator, denominator * 100n, 2) * 100n;
  return (2n * numerator + denominator) / (2n * denominator);
}

/** Lo que escribe una persona ("12,50", " 12 ") → "12.50"; null si no es válido. */
export function parseDecimalInput(
  text: string,
  maxDecimals: 2 | 3
): string | null {
  const clean = text.replace(/\s+/g, '');
  if (!/^\d+([.,]\d+)?$/.test(clean)) return null;
  const [whole, fraction] = clean.replace(',', '.').split('.');
  if (fraction !== undefined && fraction.length > maxDecimals) return null;
  const trimmed = whole.replace(/^0+(?=\d)/, '');
  if (trimmed.length > (maxDecimals === 3 ? 6 : 10)) return null;
  return fraction === undefined ? trimmed : `${trimmed}.${fraction}`;
}

const FORMATS: Record<
  string,
  { symbol: string; thousands: string; decimal: string }
> = {
  PEN: { symbol: 'S/', thousands: ',', decimal: '.' },
  USD: { symbol: '$', thousands: ',', decimal: '.' },
  MXN: { symbol: '$', thousands: ',', decimal: '.' },
  GBP: { symbol: '£', thousands: ',', decimal: '.' },
  EUR: { symbol: '€', thousands: '.', decimal: ',' },
  COP: { symbol: '$', thousands: '.', decimal: ',' },
  CLP: { symbol: '$', thousands: '.', decimal: ',' },
  BRL: { symbol: 'R$', thousands: '.', decimal: ',' },
  JPY: { symbol: '¥', thousands: ',', decimal: '.' },
  CNY: { symbol: '¥', thousands: ',', decimal: '.' },
  KRW: { symbol: 'KRW', thousands: ',', decimal: '.' },
};

/** "S/ 1,234.50". Símbolo de la tabla, o el código ISO si no está. */
export function formatDocMoney(
  amount: string | number | bigint,
  currency: string
): string {
  const code = currency.toUpperCase();
  const cents = typeof amount === 'bigint' ? amount : toCents(amount);
  const format = FORMATS[code] ?? {
    symbol: code,
    thousands: ',',
    decimal: '.',
  };
  const whole = String(cents / 100n).replace(
    /\B(?=(\d{3})+(?!\d))/g,
    format.thousands
  );
  const number =
    currencyDecimals(code) === 2
      ? `${whole}${format.decimal}${String(cents % 100n).padStart(2, '0')}`
      : whole;
  return `${format.symbol} ${number}`;
}

/** "2", "1.5", "0.125": cantidad sin ceros de relleno. */
export function formatQuantity(quantity: string | number): string {
  const milli = toMilli(quantity);
  const fraction = String(milli % 1000n)
    .padStart(3, '0')
    .replace(/0+$/, '');
  return fraction ? `${milli / 1000n}.${fraction}` : String(milli / 1000n);
}
