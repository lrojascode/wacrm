import { describe, expect, it } from 'vitest';
import {
  foldForSearch,
  isValidShortcut,
  normalizeShortcut,
  shortcutWhileTyping,
} from './shortcut';

describe('atajos de respuestas rápidas', () => {
  it.each([
    ['saludo', 'saludo', 'saludo'],
    ['/Saludo', 'saludo', 'saludo'],
    ['  Catálogo Nuevo ', 'catalogo-nuevo-', 'catalogo-nuevo'],
    ['catalogo ', 'catalogo-', 'catalogo'],
    ['AÑO_2026', 'ano_2026', 'ano_2026'],
    ['-precios', 'precios', 'precios'],
    ['¡¡¡', '', ''],
    ['인사', '', ''],
    ['a'.repeat(40), 'a'.repeat(32), 'a'.repeat(32)],
    ['a/b', 'ab', 'ab'],
  ])('normaliza %s al escribir y al guardar', (raw, typing, saved) => {
    expect(shortcutWhileTyping(raw)).toBe(typing);
    expect(normalizeShortcut(raw)).toBe(saved);
    expect(saved === '' || isValidShortcut(saved)).toBe(true);
  });

  it.each(['', 'Saludo', 'salúdo', 'a b', '-a', 'a'.repeat(33)])(
    'rechaza %s como atajo guardado',
    (value) => {
      expect(isValidShortcut(value)).toBe(false);
    }
  );

  it('quita tildes y distingue los límites del atajo', () => {
    expect(foldForSearch('ÁRBOL Ñandú')).toBe('arbol nandu');
    expect(isValidShortcut('a_b-1')).toBe(true);
    expect(isValidShortcut('a'.repeat(32))).toBe(true);
  });
});
