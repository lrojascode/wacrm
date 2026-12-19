import { expect, it } from 'vitest';
import {
  buildVariableValues,
  canonicalVariable,
  resolveVariables,
  unknownVariables,
} from './variables';
it('resuelve alias y reservas sin añadir espacios antes de signos', () => {
  const values = buildVariableValues({ contact: { name: 'ana garcía 🌸' } });
  expect(
    resolveVariables(
      'Hola {{ Nombre }}. Le escribe {{mi_nombre|su asesor}}.',
      values
    ).text
  ).toBe('Hola Ana. Le escribe su asesor.');
  expect(unknownVariables('{{name}} {{nombres}} {{nombres}}')).toEqual([
    'nombres',
  ]);
  expect(canonicalVariable('constructor')).toBeNull();
});
