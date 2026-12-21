import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, test, vi } from 'vitest';

import es from '../../../messages/es.json';
import { QuoteStepper } from './quote-stepper';

afterEach(cleanup);

const STEPS = [
  { id: 1, label: 'Productos' },
  { id: 2, label: 'Ajustes' },
  { id: 3, label: 'Revisar y enviar' },
];
const ui = (props: Partial<React.ComponentProps<typeof QuoteStepper>> = {}) => (
  <NextIntlClientProvider locale="es" messages={es} timeZone="America/Lima">
    <QuoteStepper
      steps={STEPS}
      current={2}
      reachable={[1, 2]}
      onSelect={() => {}}
      {...props}
    />
  </NextIntlClientProvider>
);

test('una lista con un botón por paso y el actual marcado', () => {
  render(ui());
  expect(
    screen.getByRole('list', { name: es.Quotes.builder.stepsLabel })
  ).toBeInTheDocument();
  expect(screen.getAllByRole('button')).toHaveLength(3);
  expect(screen.getByRole('button', { name: /Ajustes/ })).toHaveAttribute(
    'aria-current',
    'step'
  );
  expect(screen.getByRole('button', { name: /Productos/ })).not.toHaveAttribute(
    'aria-current'
  );
});

test('un paso no alcanzable está deshabilitado y uno alcanzable avisa', () => {
  const onSelect = vi.fn();
  render(ui({ onSelect }));
  expect(screen.getByRole('button', { name: /Revisar/ })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: /Productos/ }));
  expect(onSelect).toHaveBeenCalledWith(1);
});

test('acepta dos pasos', () => {
  render(ui({ steps: STEPS.slice(0, 2), reachable: [1] }));
  expect(screen.getAllByRole('button')).toHaveLength(2);
});
