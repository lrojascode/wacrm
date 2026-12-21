import { describe, expect, it } from 'vitest';
import { MAX_QUOTE_LINES } from './limits';
import {
  MATCH_MAX_QUANTITY,
  matchProductsFromText,
  stem,
  tokenize,
  type MatchableProduct,
} from './match-products';

const CATALOG: MatchableProduct[] = [
  { id: 'polo-m', name: 'Polo básico M' },
  { id: 'polo-l', name: 'Polo básico L' },
  { id: 'polo', name: 'Polo' },
  { id: 'pantalon', name: 'Pantalón drill beige' },
  { id: 'gorra', name: 'Gorra bordada' },
];

function one(text: string, products = CATALOG) {
  return matchProductsFromText([{ id: 'm1', text }], products);
}
const summary = (lines: { productId: string; quantity: number }[]) =>
  lines.map((l) => [l.productId, l.quantity]);

describe('tokenize y stem', () => {
  it('quita tildes, pasa a minúsculas y parte por lo que no es letra ni cifra', () => {
    expect(tokenize('¡Pantalón, DRILL! x2')).toEqual([
      'pantalon',
      'drill',
      'x2',
    ]);
    expect(tokenize('   ')).toEqual([]);
  });

  it('quita el plural', () => {
    expect(stem('polos')).toBe('polo');
    expect(stem('pantalones')).toBe('pantalon');
    expect(stem('gorras')).toBe('gorra');
    expect(stem('mes')).toBe('mes');
    expect(stem('m')).toBe('m');
  });
});

describe('matchProductsFromText', () => {
  it('cantidad en cifra antes del producto', () => {
    expect(summary(one('quiero 3 polos basicos M'))).toEqual([['polo-m', 3]]);
  });

  it('cantidad en letra', () => {
    expect(summary(one('una gorra'))).toEqual([['gorra', 1]]);
    expect(summary(one('dos pantalones drill'))).toEqual([['pantalon', 2]]);
    expect(summary(one('three gorras'))).toEqual([['gorra', 3]]);
    expect(summary(one('five gorras'))).toEqual([['gorra', 5]]);
  });

  it('sin cantidad es 1', () => {
    expect(summary(one('busco gorra'))).toEqual([['gorra', 1]]);
  });

  it('la cantidad puede estar dos palabras antes', () => {
    expect(summary(one('4 de gorras'))).toEqual([['gorra', 4]]);
  });

  it('plurales', () => {
    expect(summary(one('2 polos'))).toEqual([['polo', 2]]);
    expect(summary(one('2 pantalones drill'))).toEqual([['pantalon', 2]]);
    expect(summary(one('3 gorras'))).toEqual([['gorra', 3]]);
  });

  it('tildes y mayúsculas', () => {
    expect(summary(one('PANTALÓN DRILL'))).toEqual([['pantalon', 1]]);
    expect(summary(one('pantalon drill'))).toEqual([['pantalon', 1]]);
  });

  it('la talla tiene que estar cerca', () => {
    const lines = one('polo azul con logo bordado M');
    expect(lines.map((l) => l.productId)).not.toContain('polo-m');
    expect(summary(lines)).toEqual([['polo', 1]]);
  });

  it('el más concreto gana', () => {
    expect(summary(one('2 polos basicos M'))).toEqual([['polo-m', 2]]);
    expect(summary(one('1 polo basico L'))).toEqual([['polo-l', 1]]);
  });

  it('suma el mismo producto entre mensajes, con los ids', () => {
    const lines = matchProductsFromText(
      [
        { id: 'a', text: '2 polos M' },
        { id: 'b', text: 'y otro polo M' },
      ],
      CATALOG
    );
    expect(lines).toEqual([
      { productId: 'polo-m', quantity: 3, messageIds: ['a', 'b'] },
    ]);
  });

  it('una vez por mensaje', () => {
    expect(summary(one('polo M, sí, polo M'))).toEqual([['polo-m', 1]]);
  });

  it('x2 y 2x son cantidades', () => {
    expect(summary(one('x2 gorras'))).toEqual([['gorra', 2]]);
    expect(summary(one('2x gorra'))).toEqual([['gorra', 2]]);
    expect(summary(one('gorra 2x'))).toEqual([['gorra', 1]]);
  });

  it('una cifra fuera de 1 a 999 no es cantidad', () => {
    expect(summary(one('1000 gorras'))).toEqual([['gorra', 1]]);
    expect(summary(one('0 gorras'))).toEqual([['gorra', 1]]);
  });

  it('mensaje sin productos da []', () => {
    expect(one('¿hacen envíos?')).toEqual([]);
    expect(one('')).toEqual([]);
    expect(matchProductsFromText([], CATALOG)).toEqual([]);
    expect(one('2 polos', [])).toEqual([]);
  });

  it('orden de aparición', () => {
    const lines = matchProductsFromText(
      [
        { id: 'a', text: 'una gorra y 2 pantalones drill' },
        { id: 'b', text: '3 polos M' },
      ],
      CATALOG
    );
    expect(lines.map((l) => l.productId)).toEqual([
      'gorra',
      'pantalon',
      'polo-m',
    ]);
    const reversed = one('2 pantalones drill y una gorra');
    expect(reversed.map((l) => l.productId)).toEqual(['pantalon', 'gorra']);
  });

  it('tope de 999 por línea', () => {
    expect(MATCH_MAX_QUANTITY).toBe(999);
    const lines = matchProductsFromText(
      [
        { id: 'a', text: '999 gorras' },
        { id: 'b', text: 'x500 gorras' },
      ],
      CATALOG
    );
    expect(lines).toEqual([
      { productId: 'gorra', quantity: 999, messageIds: ['a', 'b'] },
    ]);
  });

  it('tope de 60 líneas', () => {
    const many: MatchableProduct[] = Array.from(
      { length: MAX_QUOTE_LINES + 10 },
      (_, i) => ({
        id: `p${i}`,
        name: `Articulo${i}`,
      })
    );
    const text = many.map((p) => p.name).join(' ');
    const lines = one(text, many);
    expect(lines).toHaveLength(MAX_QUOTE_LINES);
    expect(lines[0].productId).toBe('p0');
  });

  it('un producto sin clave no se propone', () => {
    expect(one('A1', [{ id: 'x', name: 'A1' }])).toEqual([]);
    expect(one('12 345', [{ id: 'x', name: '12 345' }])).toEqual([]);
  });
});
