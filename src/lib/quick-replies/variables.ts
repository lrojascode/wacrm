import { foldForSearch } from './shortcut';

export const QUICK_REPLY_VARIABLES = [
  'nombre',
  'nombre_completo',
  'telefono',
  'correo',
  'empresa',
  'mi_nombre',
  'mi_empresa',
  'saludo',
] as const;
export type QuickReplyVariable = (typeof QUICK_REPLY_VARIABLES)[number];

const ALIASES: Record<string, QuickReplyVariable> = {
  name: 'nombre',
  first_name: 'nombre',
  primer_nombre: 'nombre',
  full_name: 'nombre_completo',
  phone: 'telefono',
  email: 'correo',
  company: 'empresa',
  my_name: 'mi_nombre',
  agente: 'mi_nombre',
  agent: 'mi_nombre',
  my_company: 'mi_empresa',
  greeting: 'saludo',
};

/** `{{ clave }}` o `{{ clave | reserva }}`. */
const TOKEN = /\{\{\s*([^{}|]*?)\s*(?:\|([^{}]*))?\}\}/g;

/** La clave canónica de lo escrito entre llaves, o null si no existe. */
export function canonicalVariable(raw: string): QuickReplyVariable | null {
  const key = foldForSearch(raw).trim().replace(/\s+/g, '_');
  if ((QUICK_REPLY_VARIABLES as readonly string[]).includes(key))
    return key as QuickReplyVariable;
  // Object.hasOwn: «constructor» o «toString» no son alias.
  return Object.hasOwn(ALIASES, key) ? ALIASES[key] : null;
}

export interface VariableToken {
  /** El texto completo, llaves incluidas. */
  raw: string;
  index: number;
  /** Lo escrito como clave, recortado. */
  name: string;
  variable: QuickReplyVariable | null;
  /** Reserva recortada; '' si no tiene. */
  fallback: string;
}

export function parseVariables(text: string): VariableToken[] {
  return [...text.matchAll(TOKEN)].map((match) => ({
    raw: match[0],
    index: match.index,
    name: match[1].trim(),
    variable: canonicalVariable(match[1]),
    fallback: (match[2] ?? '').trim(),
  }));
}

/** Nombres escritos entre llaves que no son variables, sin repetir. */
export function unknownVariables(text: string): string[] {
  return [
    ...new Set(
      parseVariables(text)
        .filter((token) => !token.variable)
        .map((token) => token.name)
    ),
  ];
}

/** Variables usadas, sin repetir, en orden de aparición. */
export function usedVariables(text: string): QuickReplyVariable[] {
  return [
    ...new Set(
      parseVariables(text).flatMap((token) =>
        token.variable ? [token.variable] : []
      )
    ),
  ];
}

/** La reserva de la primera aparición de esa variable; '' si no tiene. */
export function getVariableFallback(
  text: string,
  variable: QuickReplyVariable
): string {
  return (
    parseVariables(text).find((token) => token.variable === variable)
      ?.fallback ?? ''
  );
}

/** Reescribe todas las apariciones de la variable con esa reserva (o sin ella). */
export function setVariableFallback(
  text: string,
  variable: QuickReplyVariable,
  fallback: string
): string {
  const clean = fallback.replace(/[{}]/g, '').trim();
  return text.replace(TOKEN, (raw: string, name: string) =>
    canonicalVariable(name) === variable
      ? clean
        ? `{{${variable}|${clean}}}`
        : `{{${variable}}}`
      : raw
  );
}

// ---------------------------------------------------------------- nombres

const NOT_NAME =
  /[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\u200D\uFE0F\u20E3]/gu;
const PHONE_LIKE = /^[\d\s()+.\-]+$/;
const TITLES = new Set([
  'sr',
  'sra',
  'srta',
  'dr',
  'dra',
  'ing',
  'lic',
  'prof',
  'mr',
  'mrs',
  'ms',
]);
const letters = (value: string) => (value.match(/\p{L}/gu) ?? []).length;

/** El nombre sin emojis ni símbolos, o '' si no parece el nombre de una persona. */
export function cleanPersonName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.normalize('NFC').trim();
  if (!trimmed || trimmed.startsWith('@') || PHONE_LIKE.test(trimmed))
    return '';
  const cleaned = trimmed
    .replace(NOT_NAME, ' ')
    .replace(/[^\p{L}\p{M}\p{N}'’.\-\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (
    !cleaned ||
    /\p{N}/u.test(cleaned) ||
    cleaned.toLowerCase() === 'whatsapp'
  )
    return '';
  return letters(cleaned) >= 2 ? cleaned : '';
}

/** La primera palabra del nombre, con la inicial en mayúscula; '' si no hay un nombre creíble. */
export function firstName(raw: unknown): string {
  const words = cleanPersonName(raw).split(' ').filter(Boolean);
  while (
    words.length > 1 &&
    TITLES.has(words[0].replace(/\.$/, '').toLowerCase())
  )
    words.shift();
  const word = (words[0] ?? '').replace(/^[^\p{L}]+|[^\p{L}\p{M}]+$/gu, '');
  if (letters(word) < 2 || word.length > 30) return '';
  const lower = word.toLowerCase();
  const upper = word.toUpperCase();
  // Sin mayúsculas en ese alfabeto, o ya escrito con mezcla («McDonald»): se respeta.
  if (lower === upper || (word !== lower && word !== upper)) return word;
  return lower.replace(
    /(^|[-'’])(\p{L})/gu,
    (_match, before: string, letter: string) => before + letter.toUpperCase()
  );
}

// ---------------------------------------------------------------- valores

export interface QuickReplyVariableContext {
  contact?: {
    name?: string | null;
    phone?: string | null;
    email?: string | null;
    company?: string | null;
  } | null;
  /** Nombre completo de quien escribe. */
  agentName?: string | null;
  accountName?: string | null;
  /** Ya en el idioma de la interfaz. */
  greeting?: string | null;
}

export function buildVariableValues(
  context: QuickReplyVariableContext
): Record<QuickReplyVariable, string> {
  const text = (value: string | null | undefined) =>
    typeof value === 'string' ? value.trim() : '';
  return {
    nombre: firstName(context.contact?.name),
    nombre_completo: cleanPersonName(context.contact?.name),
    telefono: text(context.contact?.phone),
    correo: text(context.contact?.email),
    empresa: text(context.contact?.company),
    mi_nombre: firstName(context.agentName),
    mi_empresa: text(context.accountName),
    saludo: text(context.greeting),
  };
}

export type GreetingPeriod = 'morning' | 'afternoon' | 'evening';

/** 5:00-11:59 mañana, 12:00-18:59 tarde, el resto noche. */
export function greetingPeriod(hour: number): GreetingPeriod {
  if (hour >= 5 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 19) return 'afternoon';
  return 'evening';
}

// ------------------------------------------------------------ sustitución

export interface ResolvedText {
  text: string;
  /** Variables que quedaron vacías y sin reserva. */
  missing: QuickReplyVariable[];
}

export function resolveVariables(
  template: string,
  values: Partial<Record<QuickReplyVariable, string>>
): ResolvedText {
  let out = '';
  let last = 0;
  const missing = new Set<QuickReplyVariable>();
  for (const token of parseVariables(template)) {
    out += template.slice(last, token.index);
    last = token.index + token.raw.length;
    if (!token.variable) {
      out += token.raw; // Desconocida: se deja tal cual.
      continue;
    }
    const value = (values[token.variable] ?? '').trim() || token.fallback;
    if (value) {
      out += value;
      continue;
    }
    missing.add(token.variable);
    const rest = template.slice(last);
    if (out === '' || out.endsWith('\n')) {
      // Al principio de una línea: se va también la puntuación y el espacio que la seguían.
      last += /^[,.;:!?]*[ \t]*/.exec(rest)![0].length;
    } else if (
      /[ \t]$/.test(out) &&
      (rest === '' || /^[\s,.;:!?)]/.test(rest))
    ) {
      // «Hola {{nombre}}, …» → «Hola, …»
      out = out.replace(/[ \t]$/, '');
    }
  }
  return { text: out + template.slice(last), missing: [...missing] };
}
