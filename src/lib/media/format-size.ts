/** A file size in base 1000: MB below 1000 MB, GB from there; one decimal. */
export function formatSize(bytes: number, locale: string): string {
  // By the rounded figure, so that it never reads "1000 MB".
  const gigabytes = Math.round(bytes / 100_000) >= 10_000;
  return new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: gigabytes ? 'gigabyte' : 'megabyte',
    maximumFractionDigits: 1,
  }).format(bytes / (gigabytes ? 1e9 : 1e6));
}
