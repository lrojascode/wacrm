import { fireEvent, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { renderEs } from '@/components/contacts/testing';
import type { LossRow } from '@/lib/reports/loss-math';
import { LossHeatGrid } from './loss-heat-grid';
import { row } from './testing';

const show = (rows: LossRow[], totalLost: number) => {
  const onOpen = vi.fn();
  renderEs(
    <LossHeatGrid
      id="mapa"
      title="Por día y hora de entrada"
      help="Ayuda del mapa"
      rows={rows}
      totalLost={totalLost}
      minCases={10}
      currency="PEN"
      onOpen={onOpen}
    />
  );
  return onOpen;
};

it('cada celda dice cuántos perdidos de cuántos cerrados', () => {
  show([row('0:9', 3, 1)], 3);
  expect(
    screen.getByRole('button', {
      name: 'Lunes, 9–12 h: 3 perdidos de 4 cerrados',
    })
  ).toBeTruthy();
});

it('una celda abre sus negocios', () => {
  const onOpen = show([row('0:9', 3, 1)], 3);
  fireEvent.click(
    screen.getByRole('button', {
      name: 'Lunes, 9–12 h: 3 perdidos de 4 cerrados',
    })
  );
  expect(onOpen).toHaveBeenCalledWith('cell', '0:3', expect.any(String));
});

it('avisa de los que no tienen entrada', () => {
  show([row('0:9', 4, 1), row('1:10', 3, 1)], 10);
  expect(
    screen.getByText(/3 negocios perdidos no tienen mensaje de entrada/)
  ).toBeTruthy();
});
