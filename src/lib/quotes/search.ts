/** Minúsculas, sin tildes y sin espacios de más. */
export function normalizeSearch(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}

/** Verdadero si todas las palabras de la consulta aparecen en el nombre o el código. */
export function matchesProduct(
  product: { name: string; sku: string | null },
  query: string
): boolean {
  const words = normalizeSearch(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = normalizeSearch(`${product.name} ${product.sku ?? ''}`);
  return words.every((word) => haystack.includes(word));
}
