export const MAX_DEAL_VALUE = 9_999_999_999.99;
export const CANONICAL_AMOUNT = /^\d{1,10}(\.\d{1,2})?$/;
export type AmountError = 'required' | 'invalid' | 'too_large';

function ungroup(value: string, separator: string): string | null {
  const chunks = value.split(separator);
  if (chunks.length === 1) return /^\d*$/.test(value) ? value : null;
  if (
    !/^\d{1,3}$/.test(chunks[0]) ||
    chunks.slice(1).some((chunk) => !/^\d{3}$/.test(chunk))
  )
    return null;
  return chunks.join('');
}

export function parseAmount(
  raw: string
): { value: string } | { error: AmountError } {
  const text = raw.replace(/\s/g, '');
  if (!text) return { error: 'required' };
  if (!/^[\d.,]+$/.test(text) || !/\d/.test(text)) return { error: 'invalid' };

  const separator = text.lastIndexOf('.') > text.lastIndexOf(',') ? '.' : ',';
  const other = separator === '.' ? ',' : '.';
  const chunks = text.split(separator);
  let integer = chunks[0];
  let fraction = chunks[1] ?? '';
  if (text.includes(other)) {
    const ungrouped = ungroup(integer, other);
    if (chunks.length !== 2 || ungrouped === null) return { error: 'invalid' };
    integer = ungrouped;
  } else if (
    chunks.length > 2 ||
    (chunks.length === 2 &&
      /^[1-9]\d{0,2}$/.test(integer) &&
      /^\d{3}$/.test(fraction))
  ) {
    const ungrouped = ungroup(text, separator);
    if (!ungrouped) return { error: 'invalid' };
    integer = ungrouped;
    fraction = '';
  }
  if (!/^\d{0,2}$/.test(fraction)) return { error: 'invalid' };
  integer = integer.replace(/^0+(?=\d)/, '') || '0';
  if (integer.length > 10) return { error: 'too_large' };
  const value = fraction ? `${integer}.${fraction}` : integer;
  return Number(value) > 0 ? { value } : { error: 'required' };
}
