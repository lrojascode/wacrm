export const SLASH_QUERY_MAX = 32;

export interface SlashToken {
  /** Posición de la barra. */
  start: number;
  /** Fin de la palabra: hasta ahí se reemplaza. */
  end: number;
  /** Lo escrito entre la barra y el cursor. */
  query: string;
}

const SPACE = /\s/;

/** La palabra que empieza por `/` y contiene el cursor, o null. */
export function findSlashToken(
  value: string,
  caret: number
): SlashToken | null {
  if (caret < 1 || caret > value.length) return null;
  let start = caret - 1;
  while (start >= 0 && value[start] !== '/') {
    if (SPACE.test(value[start])) return null;
    start -= 1;
  }
  if (start < 0) return null;
  if (start > 0 && !SPACE.test(value[start - 1])) return null;
  const query = value.slice(start + 1, caret);
  if (query.length > SLASH_QUERY_MAX) return null;
  let end = caret;
  while (end < value.length && !SPACE.test(value[end])) end += 1;
  return { start, end, query };
}
