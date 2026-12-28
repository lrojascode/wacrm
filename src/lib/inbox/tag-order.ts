import type { Conversation, Tag } from '@/types';

/** Tag ids, the ones on most of these chats first; a tie goes by name. */
export function tagsByUse(
  tags: readonly Tag[],
  conversations: readonly Conversation[]
): string[] {
  const uses = new Map<string, number>();
  for (const { contact } of conversations)
    for (const { id } of contact?.tags ?? [])
      uses.set(id, (uses.get(id) ?? 0) + 1);
  return tags
    .toSorted(
      (a, b) =>
        (uses.get(b.id) ?? 0) - (uses.get(a.id) ?? 0) ||
        a.name.localeCompare(b.name)
    )
    .map((tag) => tag.id);
}

/** The tags in that order. One created since then goes last. */
export function inTagOrder(tags: readonly Tag[], order: readonly string[]) {
  const position = new Map(order.map((id, index) => [id, index]));
  const at = (tag: Tag) => position.get(tag.id) ?? order.length;
  return tags.toSorted((a, b) => at(a) - at(b));
}
