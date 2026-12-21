import { describe, expect, it } from 'vitest';
import {
  mentionLabel,
  mentionToken,
  mentionedUserIds,
  parseNote,
  plainNoteText,
  serializeMentions,
} from './mentions';

const U1 = '3f2a1b4c-0d5e-4f60-8a71-92b3c4d5e6f7';
const U2 = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';

describe('mentionLabel', () => {
  it('quita corchetes y paréntesis', () =>
    expect(mentionLabel('Ana [Ventas] (Lima)')).toBe('Ana Ventas Lima'));
  it('junta espacios y saltos de línea', () =>
    expect(mentionLabel('  Ana\nPérez  ')).toBe('Ana Pérez'));
  it('no deja una etiqueta vacía', () =>
    expect(mentionLabel('[]()')).toBe('?'));
  it('corta a 80 letras', () =>
    expect(mentionLabel('a'.repeat(100))).toBe('a'.repeat(80)));
});

describe('mentionToken', () => {
  it('escribe el identificador en minúsculas', () =>
    expect(mentionToken('Ana', U1.toUpperCase())).toBe(`@[Ana](user:${U1})`));
});

describe('parseNote', () => {
  it('parte el texto en texto y mención', () =>
    expect(parseNote(`Hola @[Ana](user:${U1}), mira esto`)).toEqual([
      { type: 'text', text: 'Hola ' },
      { type: 'mention', label: 'Ana', userId: U1 },
      { type: 'text', text: ', mira esto' },
    ]));
  it('un texto sin menciones es un solo texto', () =>
    expect(parseNote('sin menciones')).toEqual([
      { type: 'text', text: 'sin menciones' },
    ]));
  it('un identificador que no es uuid no es una ficha', () =>
    expect(parseNote('@[Ana](user:no-es-uuid)')).toEqual([
      { type: 'text', text: '@[Ana](user:no-es-uuid)' },
    ]));
  it('dos menciones seguidas no dejan texto vacío', () =>
    expect(parseNote(`@[Ana](user:${U1})@[Lucas](user:${U2})`)).toEqual([
      { type: 'mention', label: 'Ana', userId: U1 },
      { type: 'mention', label: 'Lucas', userId: U2 },
    ]));
  it('llamadas seguidas dan el mismo resultado', () => {
    const text = `@[Ana](user:${U1})`;
    expect(parseNote(text)).toEqual(parseNote(text));
  });
});

describe('mentionedUserIds', () => {
  it('sin repetir y en orden', () =>
    expect(
      mentionedUserIds(
        `@[Ana](user:${U1}) y @[Ana](user:${U1}) y @[Lucas](user:${U2})`
      )
    ).toEqual([U1, U2]));
});

describe('plainNoteText', () => {
  it('muestra @Nombre en lugar de la ficha', () =>
    expect(plainNoteText(`Hola @[Ana Pérez](user:${U1})`)).toBe(
      'Hola @Ana Pérez'
    ));
});

describe('serializeMentions', () => {
  const ana = { name: 'Ana', userId: U1 };
  it('convierte lo elegido en ficha', () =>
    expect(serializeMentions('Hola @Ana, mira', [ana])).toBe(
      `Hola @[Ana](user:${U1}), mira`
    ));
  it('el nombre más largo va primero', () =>
    expect(
      serializeMentions('@Ana María y @Ana', [
        ana,
        { name: 'Ana María', userId: U2 },
      ])
    ).toBe(`@[Ana María](user:${U2}) y @[Ana](user:${U1})`));
  it('no convierte si hay letras detrás', () =>
    expect(serializeMentions('@Anabel', [ana])).toBe('@Anabel'));
  it('no convierte si la arroba no empieza palabra', () =>
    expect(serializeMentions('correo@Ana', [ana])).toBe('correo@Ana'));
  it('sin elegidos no cambia nada', () =>
    expect(serializeMentions('@Ana', [])).toBe('@Ana'));
  it('con dos elegidos del mismo nombre vale el primero', () =>
    expect(serializeMentions('@Ana', [ana, { name: 'Ana', userId: U2 }])).toBe(
      `@[Ana](user:${U1})`
    ));
  it('una ficha escrita a mano pasa sin cambios', () => {
    const text = `ver @[Lucas](user:${U2}) y @Ana`;
    expect(serializeMentions(text, [ana])).toBe(
      `ver @[Lucas](user:${U2}) y @[Ana](user:${U1})`
    );
  });
});
