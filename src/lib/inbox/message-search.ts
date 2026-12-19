/** Mínimo de caracteres dentro de un chat. */
export const SEARCH_MIN_CHAT = 2;
/** Mínimo en todos los chats: además, tres letras o números seguidos. */
export const SEARCH_MIN_ALL = 3;
export const SEARCH_MAX = 100;
/** Coincidencias que se traen de un chat, de una vez. */
export const CHAT_SEARCH_LIMIT = 200;
/** Resultados por página al buscar en todos los chats. */
export const ALL_SEARCH_PAGE = 30;

export interface MessageSearchHit {
  /** `messages.id`. */
  id: string;
  conversation_id: string;
  /** Tal como lo devuelve la base, con sus microsegundos: es parte del cursor. */
  created_at: string;
  sender_type: 'customer' | 'agent' | 'bot';
  content_type: string;
  /** Texto plano, hasta 162 caracteres, con «…» donde se cortó. */
  snippet: string;
}
export interface MessageSearchChat {
  id: string;
  name: string | null;
  phone: string | null;
}
export interface MessageSearchCursor {
  at: string;
  id: string;
}
export interface MessageSearchResponse {
  hits: MessageSearchHit[];
  has_more: boolean;
  next_cursor: MessageSearchCursor | null;
  /** Solo al buscar en todos los chats; vacío dentro de uno. */
  chats: MessageSearchChat[];
}
export interface MessageSearchRequest {
  q: string;
  conversation?: string;
  cursor?: MessageSearchCursor;
}
/** A qué mensaje ir al abrir un chat desde un resultado. */
export interface MessageJump {
  conversationId: string;
  messageId: string;
  createdAt: string;
  query: string;
}
export type MessageSearchErrorCode =
  'invalid' | 'rate_limited' | 'timeout' | 'failed';
export class MessageSearchError extends Error {
  constructor(readonly code: MessageSearchErrorCode) {
    super(code);
    this.name = 'MessageSearchError';
  }
}

export function normalizeSearchQuery(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

const FOLD_FROM = 'áàâäãåéèêëíìîïóòôöõúùûüñçýÿ';
const FOLD_TO = 'aaaaaaeeeeiiiiooooouuuuncyy';

export function foldSearchText(text: string): string {
  let folded = '';
  // `for…of` recorre por carácter, no por unidad UTF-16.
  for (const char of text.normalize('NFC')) {
    const lower = char.toLowerCase();
    // Si al pasar a minúscula cambia de longitud, se deja como está.
    const base = lower.length === char.length ? lower : char;
    const at = base.length === 1 ? FOLD_FROM.indexOf(base) : -1;
    folded += at >= 0 ? FOLD_TO[at] : base;
  }
  return folded;
}

export function searchQueryProblem(query: string, scope: 'chat' | 'all') {
  const text = normalizeSearchQuery(query);
  const length = Array.from(text).length;
  if (length > SEARCH_MAX) return 'too_long';
  if (length < SEARCH_MIN_CHAT) return 'too_short';
  if (
    scope === 'all' &&
    (length < SEARCH_MIN_ALL || !/[\p{L}\p{N}]{3}/u.test(foldSearchText(text)))
  )
    return 'too_short';
  return null;
}

export function splitByMatches(text: string, query: string) {
  const shown = text.normalize('NFC');
  const needle = foldSearchText(normalizeSearchQuery(query));
  if (!needle) return [{ text: shown, match: false }];
  const haystack = foldSearchText(shown);
  const parts: { text: string; match: boolean }[] = [];
  let from = 0;
  for (;;) {
    const at = haystack.indexOf(needle, from);
    if (at < 0) break;
    if (at > from) parts.push({ text: shown.slice(from, at), match: false });
    parts.push({ text: shown.slice(at, at + needle.length), match: true });
    from = at + needle.length;
  }
  if (from < shown.length || parts.length === 0)
    parts.push({ text: shown.slice(from), match: false });
  return parts;
}

export async function fetchMessageSearch(
  request: MessageSearchRequest,
  signal: AbortSignal
) {
  const response = await fetch('/api/inbox/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
    signal,
  });
  if (response.ok) return (await response.json()) as MessageSearchResponse;
  throw new MessageSearchError(
    response.status === 429
      ? 'rate_limited'
      : response.status === 503
        ? 'timeout'
        : response.status === 400
          ? 'invalid'
          : 'failed'
  );
}
