import { describe, expect, it } from 'vitest';
import { findTriggerToken } from './trigger-token';

const at = (draft: string) =>
  findTriggerToken(draft.replace('|', ''), draft.indexOf('|'), '@', 32);

describe('findTriggerToken con @', () => {
  it.each([
    ['@|', { start: 0, end: 1, query: '' }],
    ['@an|', { start: 0, end: 3, query: 'an' }],
    ['Avisa a @lu|', { start: 8, end: 11, query: 'lu' }],
    ['linea\n@lu|', { start: 6, end: 9, query: 'lu' }],
    ['@lu|is ven', { start: 0, end: 5, query: 'lu' }],
  ])('encuentra la palabra en %j', (draft, expected) => {
    expect(at(draft)).toEqual(expected);
  });

  it.each([
    'correo@dominio|',
    '@@|',
    '@ana |',
    '|@ana',
    `@${'a'.repeat(33)}|`,
    'hola|',
  ])('no abre el menú en %j', (draft) => {
    expect(at(draft)).toBeNull();
  });
});

describe('findTriggerToken con /', () => {
  it('reproduce casos del plan 01', () => {
    expect(findTriggerToken('/sal', 4, '/', 32)).toEqual({
      start: 0,
      end: 4,
      query: 'sal',
    });
    expect(findTriggerToken('http://', 7, '/', 32)).toBeNull();
    expect(findTriggerToken('1/2', 3, '/', 32)).toBeNull();
  });
});
