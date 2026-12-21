import { fireEvent, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { renderEs } from '@/components/contacts/testing';
import type { Message } from '@/types';
import { QuoteSourceStrip } from './quote-source-strip';

const msg = (id: string, text: string, at: string) =>
  ({
    id,
    conversation_id: 'c1',
    sender_type: 'customer',
    content_type: 'text',
    content_text: text,
    created_at: at,
  }) as Message;

// Lima es UTC-5: 15:05Z son las 10:05.
const first = msg('m1', 'quiero 3 polos básicos M', '2026-12-21T15:05:00Z');
const second = msg('m2', 'y una gorra', '2026-12-21T15:09:00Z');

afterEach(() => vi.restoreAllMocks());

function strip(
  props: Partial<React.ComponentProps<typeof QuoteSourceStrip>> = {}
) {
  return renderEs(
    <QuoteSourceStrip
      run={[first]}
      contactName="Ana"
      proposal={null}
      expanded={false}
      onToggle={vi.fn()}
      onClear={vi.fn()}
      {...props}
    />
  );
}

it('un mensaje: muestra su hora', () => {
  strip();
  const group = screen.getByRole('group', {
    name: 'Lo que pidió Ana a las 10:05',
  });
  expect(group).toHaveAttribute('tabindex', '0');
  expect(group).toHaveTextContent('quiero 3 polos básicos M');
  expect(group).toHaveTextContent('10:05');
});

it('varios: dice cuántos y los lista con hora', () => {
  strip({ run: [first, second] });
  const group = screen.getByRole('group', {
    name: 'Lo que pidió Ana (2 mensajes)',
  });
  expect(group).toHaveTextContent('quiero 3 polos básicos M');
  expect(group).toHaveTextContent('y una gorra');
  expect(group).toHaveTextContent('10:09');
});

it('Ver más cambia aria-expanded', () => {
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(200);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(60);
  const onToggle = vi.fn();
  strip({ run: [first, second], onToggle });
  const button = screen.getByRole('button', { name: 'Ver más' });
  expect(button).toHaveAttribute('aria-expanded', 'false');
  expect(button).toHaveAttribute('aria-controls', screen.getByRole('group').id);
  fireEvent.click(button);
  expect(onToggle).toHaveBeenCalledOnce();
});

it('sin desbordar no hay botón Ver más', () => {
  strip({ run: [first] });
  expect(screen.queryByRole('button', { name: /Ver m/ })).toBeNull();
});

it('con propuesta, el aviso es role=status y Quitar propuesta llama a onClear', () => {
  const onClear = vi.fn();
  strip({
    run: [first, second],
    onClear,
    proposal: {
      messageIds: ['m1', 'm2'],
      count: 2,
      from: first.created_at,
      to: second.created_at,
    },
  });
  const status = screen.getByRole('status');
  expect(status).toHaveTextContent(
    'Propuesto desde 2 mensajes de Ana (10:05–10:09).'
  );
  expect(status).toHaveTextContent(
    'Revisa productos y cantidades antes de la vista previa.'
  );
  // Con propuesta ya no se lista la racha.
  expect(screen.queryByRole('group')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Quitar propuesta' }));
  expect(onClear).toHaveBeenCalledOnce();
});

it('con propuesta de un mensaje usa la frase del singular', () => {
  strip({
    proposal: {
      messageIds: ['m1'],
      count: 1,
      from: first.created_at,
      to: first.created_at,
    },
  });
  expect(screen.getByRole('status')).toHaveTextContent(
    'Propuesto desde el mensaje de Ana (10:05).'
  );
});

it('sin mensajes no pinta nada', () => {
  const view = strip({ run: [] });
  expect(view.container).toBeEmptyDOMElement();
});

it('expandida, el botón dice Ver menos con aria-expanded=true', () => {
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(200);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(60);
  strip({ run: [first, second], expanded: true });
  expect(screen.getByRole('button', { name: 'Ver menos' })).toHaveAttribute(
    'aria-expanded',
    'true'
  );
});
