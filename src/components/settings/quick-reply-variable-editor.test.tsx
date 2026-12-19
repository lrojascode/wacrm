import { fireEvent, screen } from '@testing-library/react';
import { useState } from 'react';
import { expect, it } from 'vitest';
import { renderEs } from '@/components/contacts/testing';
import { QuickReplyVariableEditor } from './quick-reply-variable-editor';

function Editor() {
  const [text, setText] = useState('Hola, ¿qué tal?');
  return <QuickReplyVariableEditor value={text} onChange={setText} />;
}

it('inserta en el cursor y muestra la reserva en la vista previa sin datos', () => {
  renderEs(<Editor />);
  const editor = screen.getByRole<HTMLTextAreaElement>('textbox');
  editor.setSelectionRange(4, 4);
  fireEvent.click(screen.getByRole('button', { name: 'Nombre' }));
  expect(editor).toHaveValue('Hola{{nombre}}, ¿qué tal?');
  fireEvent.change(screen.getByRole('textbox', { name: /Si no hay.*Nombre/ }), {
    target: { value: 'estimado cliente' },
  });
  expect(editor).toHaveValue('Hola{{nombre|estimado cliente}}, ¿qué tal?');
  expect(screen.getByText('HolaAna, ¿qué tal?')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Sin datos' }));
  expect(screen.getByText('Holaestimado cliente, ¿qué tal?')).toBeVisible();
  fireEvent.change(editor, { target: { value: 'Hola {{nombres}}' } });
  expect(screen.getByRole('alert')).toHaveTextContent('{{nombres}}');
});
