import { expect, it } from 'vitest';
import {
  foldSearchText,
  normalizeSearchQuery,
  searchQueryProblem,
  splitByMatches,
} from './message-search';
it('normaliza texto y conserva los signos literales', () => {
  expect(normalizeSearchQuery('  precio \n  890 ')).toBe('precio 890');
  expect(foldSearchText('CAMIO\u0301N y Niño')).toBe('camion y nino');
  expect(splitByMatches('100% real', '0%')).toContainEqual({
    text: '0%',
    match: true,
  });
});
it('requiere una consulta más específica para todos los chats', () => {
  expect(searchQueryProblem('ab', 'chat')).toBeNull();
  expect(searchQueryProblem('ab', 'all')).toBe('too_short');
  expect(searchQueryProblem('a.b.c', 'all')).toBe('too_short');
  expect(searchQueryProblem('a'.repeat(101), 'all')).toBe('too_long');
});
