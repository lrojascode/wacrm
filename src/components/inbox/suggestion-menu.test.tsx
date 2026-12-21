import { describe, expect, it, vi } from 'vitest';
import { createEvent, fireEvent, render, screen } from '@testing-library/react';
import { SuggestionMenu } from './suggestion-menu';

const items = [
  { id: 'a', name: 'Ana' },
  { id: 'b', name: 'Beto' },
];

function setup(overrides: Partial<React.ComponentProps<typeof SuggestionMenu<(typeof items)[number]>>> = {}) {
  const props = {
    id: 'menu',
    label: 'Compañeros',
    view: 'options' as const,
    message: 'Cargando',
    items,
    itemKey: (item: (typeof items)[number]) => item.id,
    renderItem: (item: (typeof items)[number]) => <span>{item.name}</span>,
    activeIndex: 0,
    onActiveChange: vi.fn(),
    onPick: vi.fn(),
    ...overrides,
  };
  const view = render(<SuggestionMenu {...props} />);
  return { props, ...view };
}

describe('SuggestionMenu', () => {
  it('pinta las opciones con la activa marcada', () => {
    setup();
    expect(screen.getByRole('listbox', { name: 'Compañeros' })).toBeTruthy();
    const options = screen.getAllByRole('option');
    expect(options[0].getAttribute('aria-selected')).toBe('true');
    expect(options[1].getAttribute('aria-selected')).toBe('false');
    expect(options[0].id).toBe('menu-a');
    expect(options[1].id).toBe('menu-b');
  });

  it('un clic elige', () => {
    const { props } = setup();
    fireEvent.click(screen.getByText('Beto'));
    expect(props.onPick).toHaveBeenCalledWith(items[1]);
  });

  it('mover el ratón activa', () => {
    const { props } = setup();
    fireEvent.mouseMove(screen.getByText('Beto'));
    expect(props.onActiveChange).toHaveBeenCalledWith(1);
  });

  it('el foco no sale de la caja', () => {
    setup();
    const option = screen.getAllByRole('option')[0];
    const event = createEvent.mouseDown(option);
    fireEvent(option, event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('sin opciones, el mensaje', () => {
    setup({ view: 'loading' });
    expect(screen.getByText('Cargando')).toBeTruthy();
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('arriba o abajo', () => {
    const below = setup({ placement: 'below' });
    expect(below.container.firstElementChild?.className).toContain('top-full');
    below.unmount();
    const above = setup();
    expect(above.container.firstElementChild?.className).toContain('bottom-full');
  });
});
