import { describe, expect, it } from 'vitest';
import { markParts, splitLinks } from './links';

const links = (text: string) => {
  const parts = splitLinks(text);
  // Nada se pierde ni se reescribe: los trozos dan el original.
  expect(parts.map((part) => part.text).join('')).toBe(text);
  return parts.flatMap((part) =>
    part.type === 'link' ? [[part.text, part.href]] : []
  );
};
const shown = (text: string) => links(text).map(([link]) => link);

describe('splitLinks', () => {
  it.each(['.', ',', '…', '!'])('deja fuera el «%s» que cierra', (end) => {
    expect(shown(`Mira https://ejemplo.com/a${end}`)).toEqual([
      'https://ejemplo.com/a',
    ]);
  });

  it('deja fuera los asteriscos que rodean la dirección', () => {
    expect(shown('Mira *https://ejemplo.com/a*')).toEqual([
      'https://ejemplo.com/a',
    ]);
  });

  it('conserva los paréntesis de la dirección y suelta el de la frase', () => {
    expect(shown('(https://ejemplo.com/a_(b))')).toEqual([
      'https://ejemplo.com/a_(b)',
    ]);
    expect(shown('[ver](https://ejemplo.com/x)')).toEqual([
      'https://ejemplo.com/x',
    ]);
  });

  it('el guion bajo final solo se suelta si también abre', () => {
    expect(shown('_https://ejemplo.com/a_')).toEqual(['https://ejemplo.com/a']);
    expect(shown('https://ejemplo.com/a_')).toEqual(['https://ejemplo.com/a_']);
  });

  it('completa las direcciones con www y los correos', () => {
    expect(links('WWW.Ejemplo.com')).toEqual([
      ['WWW.Ejemplo.com', 'https://www.ejemplo.com/'],
    ]);
    expect(links('ana@ejemplo.com.')).toEqual([
      ['ana@ejemplo.com', 'mailto:ana@ejemplo.com'],
    ]);
  });

  it.each([
    'precio.es',
    'foto.jpg',
    'S/ 1.200',
    '999 888 777',
    'http://localhost:3000',
    'https://',
    'www.',
    'https://usuario@ejemplo.com',
    'https://usuario:clave@ejemplo.com/a',
    'ftp://ejemplo.com',
    'javascript:alert(1)',
    'file:///etc/hosts',
    'tel:+51999888777',
    '',
  ])('«%s» queda como texto', (text) => {
    expect(links(text)).toEqual([]);
  });

  it('una dirección de más de 2.048 caracteres queda como texto', () => {
    const base = 'https://ejemplo.com/';
    expect(links(base + 'a'.repeat(2048 - base.length))).toHaveLength(1);
    expect(links(base + 'a'.repeat(2049 - base.length))).toEqual([]);
  });

  it('separa varios enlaces y el texto entre ellos', () => {
    expect(
      shown('a https://ejemplo.com y ana@ejemplo.com o www.ejemplo.org fin')
    ).toEqual(['https://ejemplo.com', 'ana@ejemplo.com', 'www.ejemplo.org']);
  });
});

describe('markParts', () => {
  it('marca a los dos lados una coincidencia que cruza el borde', () => {
    const parts = markParts('ver https://ejemplo.com ya', 'ver https');
    expect(parts.map((part) => part.href)).toEqual([
      undefined,
      'https://ejemplo.com/',
      undefined,
    ]);
    expect(parts[0].pieces).toEqual([{ text: 'ver ', match: true }]);
    expect(parts[1].pieces).toEqual([
      { text: 'https', match: true },
      { text: '://ejemplo.com', match: false },
    ]);
    expect(parts[2].pieces).toEqual([{ text: ' ya', match: false }]);
  });

  it('sin búsqueda, cada trozo va entero', () => {
    expect(markParts('a https://ejemplo.com')).toEqual([
      {
        text: 'a ',
        href: undefined,
        pieces: [{ text: 'a ', match: false }],
      },
      {
        text: 'https://ejemplo.com',
        href: 'https://ejemplo.com/',
        pieces: [{ text: 'https://ejemplo.com', match: false }],
      },
    ]);
  });
});
