import { fireEvent, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { renderEs } from '@/components/contacts/testing';
import type { DealChatState } from '@/lib/deals/state';
import { DealStateButtons } from './deal-state-buttons';

const actions = () => ({ onQuoting: vi.fn(), onWon: vi.fn(), onLost: vi.fn() });
const show = (
  props: Partial<{
    state: DealChatState;
    loaded: boolean;
    canWrite: boolean;
    busy: boolean;
  }> = {},
  handlers = actions()
) => {
  renderEs(
    <DealStateButtons
      state="none"
      loaded
      canWrite
      busy={false}
      {...props}
      {...handlers}
    />
  );
  return handlers;
};
const button = (name: string) => screen.getByRole('button', { name });

it('son tres botones dentro de un grupo con nombre', () => {
  show();
  const group = screen.getByRole('group', { name: 'Estado del negocio' });
  expect(
    within(group)
      .getAllByRole('button')
      .map((node) => node.textContent)
  ).toEqual(['Cotizando', 'Ganado', 'Perdido']);
});

it('el del estado actual está resaltado', () => {
  show({ state: 'quoting' });
  expect(button('Cotizando')).toHaveAttribute('aria-pressed', 'true');
  expect(button('Ganado')).toHaveAttribute('aria-pressed', 'false');
  expect(button('Perdido')).toHaveAttribute('aria-pressed', 'false');
});

it.each(['open', 'none'] as const)('con %s ninguno está resaltado', (state) => {
  show({ state });
  for (const name of ['Cotizando', 'Ganado', 'Perdido'])
    expect(button(name)).toHaveAttribute('aria-pressed', 'false');
});

it('sin permiso se ven y no se pueden pulsar', () => {
  show({ canWrite: false });
  for (const name of ['Cotizando', 'Ganado', 'Perdido'])
    expect(button(name)).toBeDisabled();
  expect(
    screen.getByTitle('Tu rol no puede cambiar negocios')
  ).toContainElement(button('Ganado'));
});

it.each([{ loaded: false }, { busy: true }])(
  'mientras carga o guarda no se pueden pulsar (%o)',
  (props) => {
    show(props);
    for (const name of ['Cotizando', 'Ganado', 'Perdido'])
      expect(button(name)).toBeDisabled();
  }
);

it('cada botón llama a su acción', () => {
  const handlers = show();
  fireEvent.click(button('Cotizando'));
  fireEvent.click(button('Ganado'));
  fireEvent.click(button('Perdido'));
  expect(handlers.onQuoting).toHaveBeenCalledOnce();
  expect(handlers.onWon).toHaveBeenCalledOnce();
  expect(handlers.onLost).toHaveBeenCalledOnce();
});
