import { screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { renderEs } from '@/components/contacts/testing';
import { DealStateDot } from './deal-state-dot';

it.each([
  ['quoting', 'Cotizando', 'Negocio: Cotizando'],
  ['won', 'Ganado', 'Negocio: Ganado'],
  ['lost', 'Perdido', 'Negocio: Perdido'],
  ['open', 'Nuevo', 'Negocio abierto: Nuevo'],
] as const)('cada estado tiene nombre accesible: %s', (state, stage, name) => {
  renderEs(<DealStateDot state={state} stage={stage} />);
  const dot = screen.getByRole('img', { name });
  expect(dot).toHaveAttribute('data-deal-state', state);
  expect(dot).toHaveAttribute('title', name);
});
