import es from '../../../messages/es.json';
import en from '../../../messages/en.json';
import ko from '../../../messages/ko.json';
export type DocumentLabels = Record<
  | 'title'
  | 'number'
  | 'date'
  | 'validUntil'
  | 'customer'
  | 'seller'
  | 'item'
  | 'quantity'
  | 'unitPrice'
  | 'amount'
  | 'subtotal'
  | 'discount'
  | 'total'
  | 'taxIncluded'
  | 'note'
  | 'page',
  string
>;

// Textos del documento: `Quotes.document` de los catálogos, leídos sin
// next-intl para que valgan igual en una ruta, en una prueba y en el navegador.
// `es` y `en` solo usan caracteres del conjunto de `charset.ts`.
const CATALOGS: Record<
  string,
  { Quotes?: { document?: Partial<DocumentLabels> } }
> = { es, en, ko };

function catalogLabels(locale: string): Partial<DocumentLabels> {
  return CATALOGS[locale]?.Quotes?.document ?? {};
}

/** Etiquetas por idioma; `ko` y los desconocidos usan inglés hasta el PR 8. */
export function documentLabels(locale: string): DocumentLabels {
  const base = catalogLabels('en') as DocumentLabels;
  // Sin tipografía coreana (A1 no), `ko` dibuja las de `en`.
  if (locale !== 'es') return base;
  return { ...base, ...catalogLabels('es') };
}
