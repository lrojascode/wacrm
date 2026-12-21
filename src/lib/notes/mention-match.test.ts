import { describe, expect, it } from 'vitest';
import { MENTION_MENU_LIMIT, rankMembers } from './mention-match';
import type { MentionMember } from './mention-members';

const member = (name: string, mentionable = true): MentionMember => ({
  user_id: `u-${name}`,
  full_name: name,
  avatar_url: null,
  mentionable,
});

const team = [
  member('Ana Pérez'),
  member('Mariana Soto'),
  member('Lucas Anaya'),
  member('María José'),
  member('Anabel Ruiz', false),
];
const names = (list: MentionMember[]) => list.map((m) => m.full_name);

describe('rankMembers', () => {
  it.each([
    [
      '',
      ['Ana Pérez', 'Lucas Anaya', 'María José', 'Mariana Soto'],
      ['Anabel Ruiz'],
    ],
    ['ana', ['Ana Pérez', 'Lucas Anaya', 'Mariana Soto'], ['Anabel Ruiz']],
    ['maria', ['María José', 'Mariana Soto'], []],
    ['MARÍA', ['María José', 'Mariana Soto'], []],
    ['soto', ['Mariana Soto'], []],
    ['zzz', [], []],
  ])('con %j', (query, items, unavailable) => {
    const ranked = rankMembers(team, query);
    expect(names(ranked.items)).toEqual(items);
    expect(names(ranked.unavailable)).toEqual(unavailable);
  });

  it('limita a ocho y cuenta el total', () => {
    const many = Array.from({ length: 12 }, (_, i) =>
      member(`Persona ${String(i).padStart(2, '0')}`)
    );
    const ranked = rankMembers(many, '');
    expect(ranked.items).toHaveLength(MENTION_MENU_LIMIT);
    expect(ranked.total).toBe(12);
    expect(ranked.unavailable).toEqual([]);
  });
});
