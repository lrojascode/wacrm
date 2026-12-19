import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { renderEs } from '@/components/contacts/testing';
import { fromWallTime, toWallTimeInput } from '@/lib/i18n/time-zone';
import { ScheduleMessageDialog } from './schedule-message-dialog';

afterEach(() => vi.unstubAllGlobals());

it('explica por qué no se puede programar si el cliente nunca escribió', () => {
  renderEs(
    <ScheduleMessageDialog
      conversationId="chat"
      windowAnchor={null}
      initial={{ mode: 'create', text: 'Hola' }}
      onSaved={vi.fn()}
      onClose={vi.fn()}
    />
  );
  expect(screen.getByText(/Este cliente todavía no ha escrito/)).toBeVisible();
});

it('programa con la hora de la empresa y conserva la cancelación cuando responde el cliente', async () => {
  const saved = vi.fn();
  const close = vi.fn();
  const fetcher = vi
    .fn()
    .mockResolvedValue(
      Response.json({ scheduled: { id: 'mensaje' } }, { status: 201 })
    );
  vi.stubGlobal('fetch', fetcher);
  renderEs(
    <ScheduleMessageDialog
      conversationId="chat"
      windowAnchor={new Date().toISOString()}
      initial={{ mode: 'create', text: '  Hola  ' }}
      onSaved={saved}
      onClose={close}
    />
  );
  const field = screen.getByLabelText<HTMLInputElement>(
    'Fecha y hora de envío'
  );
  const schedule = screen.getByRole('button', { name: 'Programar' });

  fireEvent.change(field, {
    target: { value: toWallTimeInput(new Date(Date.now() + 60_000)) },
  });
  fireEvent.click(schedule);
  expect(screen.getByRole('alert')).toHaveTextContent(/al menos 2 minutos/);
  expect(fetcher).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: /en 1 hora/i }));
  const scheduledAt = fromWallTime(field.value).toISOString();
  fireEvent.click(schedule);
  await waitFor(() => expect(saved).toHaveBeenCalledWith({ id: 'mensaje' }));
  expect(close).toHaveBeenCalledTimes(1);
  const [url, options] = fetcher.mock.calls[0];
  expect(url).toBe('/api/scheduled-messages');
  expect(options.method).toBe('POST');
  expect(JSON.parse(options.body)).toEqual({
    content_text: 'Hola',
    conversation_id: 'chat',
    scheduled_at: scheduledAt,
    cancel_on_reply: true,
  });
});
