import type { QuickReply } from '@/types';
import { foldForSearch } from './shortcut';

export const SLASH_MENU_LIMIT = 8;

export interface RankedQuickReplies {
  /** Las primeras `limit`, ya ordenadas. */
  items: QuickReply[];
  /** Cuántas coinciden en total. */
  total: number;
}

export function rankQuickReplies(
  all: readonly QuickReply[],
  query: string,
  limit = SLASH_MENU_LIMIT
): RankedQuickReplies {
  const needle = foldForSearch(query);
  const ranked = all.flatMap((item) => {
    const shortcut = item.shortcut ?? '';
    const title = foldForSearch(item.title);
    const score =
      !needle || shortcut === needle
        ? 0
        : shortcut.startsWith(needle)
          ? 1
          : title.split(/[\s\-_/]+/).some((word) => word.startsWith(needle))
            ? 2
            : shortcut.includes(needle)
              ? 3
              : title.includes(needle)
                ? 4
                : null;
    return score === null ? [] : [{ item, shortcut, score }];
  });
  ranked.sort(
    (a, b) =>
      a.score - b.score ||
      Number(!a.shortcut) - Number(!b.shortcut) ||
      (a.shortcut < b.shortcut ? -1 : a.shortcut > b.shortcut ? 1 : 0) ||
      a.item.title.localeCompare(b.item.title) ||
      a.item.id.localeCompare(b.item.id)
  );
  return {
    total: ranked.length,
    items: ranked.slice(0, limit).map(({ item }) => item),
  };
}
