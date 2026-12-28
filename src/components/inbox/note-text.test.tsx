import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { NoteText } from './note-text';

const ID = '3f2a9c10-1b2c-4d3e-8f40-5a6b7c8d9e0f';
const OTHER = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const text = `Hola @[Ana](user:${ID}) y @[Luis](user:${OTHER}), gracias`;

it('una nota sin menciones se pinta igual', () => {
  const { container } = render(<NoteText text="Llamar mañana" />);
  expect(container.textContent).toBe('Llamar mañana');
  expect(container.querySelector('[data-mention]')).toBeNull();
});

it('la mención muestra el nombre actual', () => {
  const { container } = render(
    <NoteText
      text={`@[Ana](user:${ID})`}
      names={new Map([[ID, 'Ana Pérez Ruiz']])}
    />
  );
  expect(container.textContent).toBe('@Ana Pérez Ruiz');
});

it('sin nombre conocido, usa el de la ficha', () => {
  const { container } = render(<NoteText text={`@[Ana](user:${ID})`} />);
  expect(container.textContent).toBe('@Ana');
});

it('la mención propia se distingue', () => {
  const { container } = render(<NoteText text={text} meId={ID} />);
  expect(container.querySelector(`[data-mention="${ID}"]`)).toHaveClass(
    'bg-primary/25'
  );
  expect(container.querySelector(`[data-mention="${OTHER}"]`)).toHaveClass(
    'bg-primary/10'
  );
});

it('nunca se ve el identificador', () => {
  const { container } = render(<NoteText text={text} meId={ID} />);
  expect(container.textContent).toBe('Hola @Ana y @Luis, gracias');
  expect(container.textContent).not.toContain('user:');
  expect(container.textContent).not.toContain(ID);
});

it('una nota con mención y enlace pinta los dos', () => {
  const { container } = render(
    <NoteText text={`@[Ana](user:${ID}) mira https://ejemplo.com/a`} />
  );
  expect(container.querySelector(`[data-mention="${ID}"]`)).toHaveTextContent(
    '@Ana'
  );
  const link = container.querySelector('a');
  expect(link).toHaveAttribute('href', 'https://ejemplo.com/a');
  expect(link).not.toHaveAttribute('tabindex');
});
