import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { MessageText } from './message-text';

const URL = 'https://ejemplo.com/a';

it('el enlace abre en otra pestaña sin decir de dónde viene', () => {
  render(<MessageText text={`Mira ${URL}.`} />);
  const link = screen.getByRole('link', { name: URL });
  expect(link).toHaveAttribute('href', URL);
  expect(link).toHaveAttribute('target', '_blank');
  expect(link).toHaveAttribute('rel', 'noopener noreferrer nofollow');
  expect(link).toHaveAttribute('data-message-link');
});

it('lo buscado se marca también dentro del enlace', () => {
  render(<MessageText text={`Mira ${URL}`} query="ejemplo" />);
  expect(screen.getByRole('link').querySelector('mark')).toHaveTextContent(
    'ejemplo'
  );
});

it('solo en el hilo deja de ser parada de Tab', () => {
  const view = render(<MessageText text={URL} />);
  expect(screen.getByRole('link')).not.toHaveAttribute('tabindex');
  view.rerender(<MessageText text={URL} inThread />);
  expect(screen.getByRole('link')).toHaveAttribute('tabindex', '-1');
});

it('las etiquetas se ven como texto', () => {
  const { container } = render(<MessageText text="<b>hola</b>" />);
  expect(container.textContent).toBe('<b>hola</b>');
  expect(container.querySelector('b')).toBeNull();
});
