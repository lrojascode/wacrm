import { expect, it } from 'vitest';
import { findSlashToken } from './slash-token';
it.each(['https://ejemplo.invalid/a|', '12/34|', 'hola / dos|'])(
  'ignora %s fuera de un atajo completo',
  (draft) => {
    const caret = draft.indexOf('|');
    expect(findSlashToken(draft.replace('|', ''), caret)).toBeNull();
  }
);
it('encuentra el atajo sin consumir lo anterior', () => {
  expect(findSlashToken('Hola /Salúdo', 12)).toMatchObject({
    start: 5,
    end: 12,
    query: 'Salúdo',
  });
});
