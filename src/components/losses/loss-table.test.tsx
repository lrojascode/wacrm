import { fireEvent, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { renderEs } from '@/components/contacts/testing';
import { byLost, rateRows } from '@/lib/reports/loss-math';
import { LossTable } from './loss-table';
import { row } from './testing';

const show = (
  rows: ReturnType<typeof row>[],
  props: Partial<Parameters<typeof LossTable>[0]> = {}
) => {
  const onOpen = vi.fn();
  const total = rows.reduce((sum, r) => sum + r.lost, 0);
  renderEs(
    <LossTable
      id="tabla"
      title="Por motivo"
      help="Ayuda de la tabla"
      rows={byLost(rateRows(rows, total))}
      name={(key) => ({ text: key === 'p' ? 'Precio' : key })}
      show={{ won: true, rate: true, value: false }}
      minCases={10}
      currency="PEN"
      onOpen={onOpen}
      {...props}
    />
  );
  return onOpen;
};

it('cada fila es un botón con nombre accesible', () => {
  const onOpen = show([row('p', 20, 10)]);
  const button = screen.getByRole('button', {
    name: 'Ver 20 negocios perdidos: Precio',
  });
  fireEvent.click(button);
  expect(onOpen).toHaveBeenCalledWith('p', 'Precio');
});

it('con muestra pequeña no hay tasa', () => {
  show([row('p', 3, 2)]);
  const cell = screen.getByText('Muestra pequeña').closest('td');
  expect(cell?.textContent).not.toContain('%');
});

it('una fila sin perdidos no se puede abrir', () => {
  show([row('p', 0, 5, { prev_lost: 1 })]);
  const button = screen.getByRole('button', {
    name: /Precio/,
  }) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
});

it('sin filas lo dice', () => {
  show([]);
  expect(screen.getByText('Sin datos en este periodo')).toBeTruthy();
  expect(screen.queryByRole('table')).toBeNull();
});

it('con más de diez filas, las demás van tras Ver más', () => {
  show(Array.from({ length: 12 }, (_, n) => row(`k${n}`, 20 - n, 1)));
  expect(
    screen.getAllByRole('button', { name: /^Ver \d+ negocios? perdidos?:/ })
  ).toHaveLength(10);
  fireEvent.click(screen.getByRole('button', { name: 'Ver más' }));
  expect(
    screen.getAllByRole('button', { name: /^Ver \d+ negocios? perdidos?:/ })
  ).toHaveLength(12);
  expect(screen.queryByRole('button', { name: 'Ver más' })).toBeNull();
});

it('la línea de referencia', () => {
  show([row('p', 20, 10)], { overallRate: 0.7 });
  expect(screen.getByText('Tasa del conjunto: 70 %')).toBeTruthy();
});
