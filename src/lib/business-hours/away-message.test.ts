import { expect, it } from 'vitest';
import {
  describeOpening,
  greetingName,
  renderAwayMessage,
  unknownVariables,
} from './away-message';
it('renderiza un saludo sin nombre y conserva el salto de línea', () => {
  expect(greetingName(' 123 👋 ')).toBe('');
  expect(unknownVariables('{{ Nombre }} {{ EMPRESA }} {{empresa}}')).toEqual([
    'empresa',
  ]);
  expect(
    renderAwayMessage('Hola {{ nombre }},\nvolvemos {{proxima_apertura}}.', {
      nombre: '',
      proxima_apertura: 'mañana',
    })
  ).toBe('Hola,\nvolvemos mañana.');
});
it('describe la apertura con la fecha de la empresa', () => {
  const now = new Date('2026-12-21T03:00:00Z');
  const opening = new Date('2026-12-21T06:00:00Z');
  expect(describeOpening(opening, now, 'America/Lima', 'es-PE')).toBe(
    'mañana a la 1:00'
  );
  expect(describeOpening(opening, now, 'America/Lima', 'en')).toBe(
    'tomorrow at 1:00'
  );
  expect(describeOpening(opening, now, 'America/Lima', 'ko')).toBe(
    '내일 1:00에'
  );
});
