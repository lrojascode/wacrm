import { splitByMatches } from './message-search';

export type TextPart =
  { type: 'text'; text: string } | { type: 'link'; text: string; href: string };

const MAX_URL = 2048;
const CANDIDATE =
  /(?:https?:\/\/|www\.)[^\s<>"“”«»\u200B-\u200F\u202A-\u202E\u2066-\u2069]+|[a-z0-9._+-]{1,64}@(?:[a-z0-9-]{1,63}\.){1,8}[a-z]{2,24}(?![\p{L}\p{N}\p{M}])/giu;
const CLOSERS: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

const count = (text: string, char: string) => text.split(char).length - 1;

/** Quita lo que cierra la frase y no la dirección. */
function trimEnd(raw: string, before: string): string {
  // Cuántos cierres sobran de cada tipo; se cuenta una vez, no en cada vuelta.
  const extra: Record<string, number> = {};
  for (const [close, open] of Object.entries(CLOSERS))
    extra[close] = count(raw, close) - count(raw, open);
  let end = raw.length;
  while (end > 0) {
    const char = raw[end - 1];
    if (char in CLOSERS) {
      if (extra[char] <= 0) break;
      extra[char]--;
    } else if (
      !".,;:!?…'’*~`".includes(char) &&
      !(char === '_' && before === '_')
    )
      break;
    end--;
  }
  return raw.slice(0, end);
}

function webHref(shown: string): string | null {
  let url: URL;
  try {
    url = new URL(/^www\./i.test(shown) ? `https://${shown}` : shown);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  if (!/[^.]\.[^.]/.test(url.hostname)) return null;
  return url.href;
}

export function splitLinks(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const match of text.matchAll(CANDIDATE)) {
    const at = match.index;
    const raw = match[0];
    const before = text[at - 1] ?? '';
    if (/[a-z0-9]/i.test(before)) continue;
    if (/^www\./i.test(raw) && /[.@/-]/.test(before)) continue;
    const web = /^(?:https?:\/\/|www\.)/i.test(raw);
    if (web && raw.length > MAX_URL) continue;
    const shown = web ? trimEnd(raw, before) : raw;
    const href = web ? webHref(shown) : `mailto:${shown}`;
    if (!href) continue;
    if (at > last) parts.push({ type: 'text', text: text.slice(last, at) });
    parts.push({ type: 'link', text: shown, href });
    last = at + shown.length;
  }
  if (last < text.length || parts.length === 0)
    parts.push({ type: 'text', text: text.slice(last) });
  return parts;
}

export interface MarkedPart {
  text: string;
  /** Solo en los enlaces. */
  href?: string;
  pieces: { text: string; match: boolean }[];
}

/** Los trozos del texto y, dentro de cada uno, lo que coincide con la búsqueda. */
export function markParts(text: string, query?: string): MarkedPart[] {
  const parts = splitLinks(text).map((part) => ({
    text: query ? part.text.normalize('NFC') : part.text,
    href: part.type === 'link' ? part.href : undefined,
  }));
  if (!query)
    return parts.map((part) => ({
      ...part,
      pieces: [{ text: part.text, match: false }],
    }));
  // Se busca en el texto entero: una coincidencia puede empezar fuera del
  // enlace y acabar dentro.
  const found = splitByMatches(parts.map((part) => part.text).join(''), query);
  let index = 0;
  let used = 0;
  return parts.map((part) => {
    const pieces: MarkedPart['pieces'] = [];
    let left = part.text.length;
    while (left > 0 && index < found.length) {
      const { text: piece, match } = found[index];
      const taken = piece.slice(used, used + left);
      pieces.push({ text: taken, match });
      left -= taken.length;
      used += taken.length;
      if (used >= piece.length) {
        index++;
        used = 0;
      }
    }
    return { ...part, pieces };
  });
}
