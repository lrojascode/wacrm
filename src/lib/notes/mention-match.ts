import type { MentionMember } from './mention-members';

export const MENTION_MENU_LIMIT = 8;
const UNAVAILABLE_LIMIT = 5;

/** Sin tildes ni mayúsculas: «maria» encuentra a «María». */
const fold = (value: string) =>
  value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export interface RankedMembers {
  /** A quién se puede mencionar, hasta el límite. */
  items: MentionMember[];
  /** Cuántos coinciden en total. */
  total: number;
  /** Coinciden, pero no pueden ver el chat. */
  unavailable: MentionMember[];
}

/**
 * Orden: el nombre empieza por lo escrito; alguna palabra del nombre empieza
 * por ello; lo contiene. A igualdad, alfabético. Sin nada escrito, todos.
 */
export function rankMembers(
  members: readonly MentionMember[],
  query: string
): RankedMembers {
  const wanted = fold(query.trim());
  const scored = members
    .map((member) => {
      const name = fold(member.full_name);
      const score = !wanted
        ? 0
        : name.startsWith(wanted)
          ? 0
          : name.split(/\s+/).some((word) => word.startsWith(wanted))
            ? 1
            : name.includes(wanted)
              ? 2
              : -1;
      return { member, name, score };
    })
    .filter((entry) => entry.score >= 0)
    .sort(
      (a, b) =>
        a.score - b.score ||
        a.name.localeCompare(b.name) ||
        (a.member.user_id < b.member.user_id ? -1 : 1)
    );
  const available = scored
    .filter((entry) => entry.member.mentionable)
    .map((entry) => entry.member);
  return {
    items: available.slice(0, MENTION_MENU_LIMIT),
    total: available.length,
    unavailable: scored
      .filter((entry) => !entry.member.mentionable)
      .map((entry) => entry.member)
      .slice(0, UNAVAILABLE_LIMIT),
  };
}
