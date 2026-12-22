import es from '../../../messages/es.json';
import en from '../../../messages/en.json';
import ko from '../../../messages/ko.json';
export type DocumentLabels = Record<
  | 'title'
  | 'index'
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

// Plantillas del mensaje que acompaña al archivo. Van aquí y no en los
// catálogos: sus dobles llaves son variables de `renderCaption`, y
// `src/i18n/messages.test.ts` no las admite (§4.6).
const CAPTION_TEMPLATES: Record<'es' | 'en' | 'ko', string> = {
  es: 'Hola {{nombre}}, te envío la cotización {{numero}} por {{total}}. Es válida hasta el {{vigencia}}. Te atiende {{asesor}}.',
  en: 'Hi {{nombre}}, here is quote {{numero}} for {{total}}. It is valid until {{vigencia}}. Your advisor: {{asesor}}.',
  ko: '{{nombre}}님, 안녕하세요. 견적서 {{numero}}({{total}})를 보내드립니다. {{vigencia}}까지 유효합니다. 담당자: {{asesor}}',
};

/** Plantilla por defecto del idioma; uno desconocido, la de `en`. */
export function defaultCaptionTemplate(locale: string): string {
  return locale === 'es' || locale === 'ko'
    ? CAPTION_TEMPLATES[locale]
    : CAPTION_TEMPLATES.en;
}
