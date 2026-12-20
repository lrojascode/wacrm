/** El mismo límite que `record_note_mentions` (migración 099). */
export const MAX_MENTIONS_PER_NOTE = 10;
/** Lo que admite la ruta que guarda notas. */
export const NOTE_MAX_LENGTH = 10_000;
export const MENTION_LABEL_MAX = 80;
/** Letras que se pueden escribir tras la arroba antes de que el menú se cierre. */
export const MENTION_QUERY_MAX = 32;

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
/** Una expresión nueva en cada uso: una global compartida recuerda su posición. */
const tokens = () =>
  new RegExp(
    `@\\[([^\\[\\]\\n]{1,${MENTION_LABEL_MAX}})\\]\\(user:(${UUID})\\)`,
    'gi'
  );
const WORD = /[\p{L}\p{N}_]/u;

export type NotePart =
  | { type: 'text'; text: string }
  | { type: 'mention'; label: string; userId: string };

export interface PickedMention {
  userId: string;
  /** Tal como se insertó en la caja, ya limpio. */
  name: string;
}

/** El nombre tal como cabe en una ficha: sin corchetes, paréntesis ni saltos. */
export function mentionLabel(name: string): string {
  const clean = name
    .replace(/[[\]()\r\n]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MENTION_LABEL_MAX)
    .trim();
  return clean || '?';
}

export const mentionToken = (name: string, userId: string) =>
  `@[${mentionLabel(name)}](user:${userId.toLowerCase()})`;

/** El texto guardado, partido en texto y menciones, en orden. */
export function parseNote(text: string): NotePart[] {
  const parts: NotePart[] = [];
  let last = 0;
  for (const match of text.matchAll(tokens())) {
    const at = match.index ?? 0;
    if (at > last) parts.push({ type: 'text', text: text.slice(last, at) });
    parts.push({
      type: 'mention',
      label: match[1],
      userId: match[2].toLowerCase(),
    });
    last = at + match[0].length;
  }
  if (last < text.length) parts.push({ type: 'text', text: text.slice(last) });
  return parts;
}

/** Personas mencionadas, sin repetir, en orden de aparición. */
export function mentionedUserIds(text: string): string[] {
  const ids: string[] = [];
  for (const part of parseNote(text))
    if (part.type === 'mention' && !ids.includes(part.userId))
      ids.push(part.userId);
  return ids;
}

/** Para etiquetas y resúmenes: `@Nombre` en lugar de la ficha. */
export const plainNoteText = (text: string) =>
  parseNote(text)
    .map((part) => (part.type === 'text' ? part.text : `@${part.label}`))
    .join('');

/**
 * De lo que se ve en la caja (`@Ana Pérez`) a lo que se guarda. Solo cuenta un
 * `@Nombre` elegido del menú, al principio de una palabra y sin letras detrás.
 * Con dos elegidos del mismo nombre, vale el primero.
 */
export function serializeMentions(
  display: string,
  picked: readonly PickedMention[]
): string {
  const byName = new Map<string, string>();
  for (const { name, userId } of picked)
    if (name && !byName.has(name)) byName.set(name, userId);
  // El más largo primero: «Ana María» antes que «Ana».
  const names = [...byName.keys()].sort((a, b) => b.length - a.length);
  if (!names.length) return display;
  let out = '';
  let i = 0;
  while (i < display.length) {
    if (display[i] === '@' && (i === 0 || !WORD.test(display[i - 1]))) {
      const name = names.find(
        (candidate) =>
          display.startsWith(candidate, i + 1) &&
          !WORD.test(display[i + 1 + candidate.length] ?? '')
      );
      if (name) {
        out += mentionToken(name, byName.get(name)!);
        i += 1 + name.length;
        continue;
      }
    }
    out += display[i];
    i += 1;
  }
  return out;
}
