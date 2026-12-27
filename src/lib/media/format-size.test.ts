import { expect, it } from 'vitest';

import { formatSize } from './format-size';

it.each([
  [0, '0 MB'],
  [1_500_000, '1,5 MB'],
  [999_900_000, '999,9 MB'],
  [999_999_999, '1 GB'],
  [1_000_000_000, '1 GB'],
  [4_200_000_000, '4,2 GB'],
])('%d bytes en base 1000, con un decimal: %s', (bytes, text) => {
  expect(formatSize(bytes, 'es').replace(/\s/g, ' ')).toBe(text);
});

it('usa el separador del idioma', () => {
  expect(formatSize(4_200_000_000, 'en').replace(/\s/g, ' ')).toBe('4.2 GB');
});
