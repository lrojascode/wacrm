import { screen } from '@testing-library/react';
import { expect, it } from 'vitest';

import { renderEs } from '@/components/contacts/testing';
import type { DealConversion } from './conversion-text';
import { DealConversionStatus } from './deal-conversion-status';

let n = 0;
const event = (over: Partial<DealConversion> = {}): DealConversion => ({
  id: `e${++n}`,
  destination: 'meta',
  event_name: 'Purchase',
  status: 'sent',
  reason: null,
  value: 150.5,
  currency: 'PEN',
  occurred_at: '2026-06-10T12:00:00Z',
  sent_at: '2026-06-10T12:01:00Z',
  attempts: 1,
  next_attempt_at: '2026-06-10T12:00:00Z',
  test_event: false,
  window_days: null,
  ...over,
});

it('sin envíos no pinta nada', () => {
  const { container } = renderEs(<DealConversionStatus events={[]} />);
  expect(container).toBeEmptyDOMElement();
});

it('compra enviada: fecha, monto y la nota de que no se retira', () => {
  renderEs(<DealConversionStatus events={[event()]} />);
  expect(screen.getByText(/Venta enviada a Meta el .* por/)).toBeVisible();
  expect(screen.getByText(/Meta no permite retirarla/)).toBeVisible();
});

it('con prueba, lo dice', () => {
  renderEs(<DealConversionStatus events={[event({ test_event: true })]} />);
  expect(screen.getByText('Prueba')).toBeVisible();
});

it('pendiente sin intentos', () => {
  renderEs(
    <DealConversionStatus
      events={[event({ status: 'pending', attempts: 0, sent_at: null })]}
    />
  );
  expect(screen.getByText('Se enviará a Meta en unos segundos.')).toBeVisible();
});

it('pendiente con intentos dice cuándo se reintenta', () => {
  renderEs(
    <DealConversionStatus
      events={[event({ status: 'pending', attempts: 2, sent_at: null })]}
    />
  );
  expect(
    screen.getByText(/Meta no respondió. Se reintentará a las/)
  ).toBeVisible();
});

it('enviando se lee como pendiente', () => {
  renderEs(
    <DealConversionStatus
      events={[event({ status: 'sending', sent_at: null })]}
    />
  );
  expect(screen.getByText('Se enviará a Meta en unos segundos.')).toBeVisible();
});

it('no enviado dice el motivo', () => {
  renderEs(
    <DealConversionStatus
      events={[event({ status: 'skipped', reason: 'no_ad', sent_at: null })]}
    />
  );
  expect(
    screen.getByText('No se envió a Meta: el contacto no llegó por un anuncio.')
  ).toBeVisible();
});

it('un motivo fuera de ventana dice los días', () => {
  renderEs(
    <DealConversionStatus
      events={[
        event({
          status: 'skipped',
          reason: 'outside_window',
          window_days: 7,
          sent_at: null,
        }),
      ]}
    />
  );
  expect(screen.getByText(/más de 7 días/)).toBeVisible();
});

it('deshecho', () => {
  renderEs(
    <DealConversionStatus
      events={[event({ status: 'cancelled', reason: 'undone', sent_at: null })]}
    />
  );
  expect(
    screen.getByText('No se envió a Meta: la venta se deshizo.')
  ).toBeVisible();
});

it('fallido manda al propietario', () => {
  renderEs(
    <DealConversionStatus
      events={[
        event({ status: 'failed', reason: 'token_invalid', sent_at: null }),
      ]}
    />
  );
  expect(
    screen.getByText('No se pudo enviar a Meta: Meta no aceptó el token.')
  ).toBeVisible();
  expect(screen.getByText(/El propietario puede revisarlo/)).toBeVisible();
});

it('sin confirmar manda al propietario', () => {
  renderEs(
    <DealConversionStatus
      events={[
        event({ status: 'unknown', reason: 'no_response', sent_at: null }),
      ]}
    />
  );
  expect(
    screen.getByText('Meta no confirmó si recibió esta venta.')
  ).toBeVisible();
  expect(screen.getByText(/El propietario puede revisarlo/)).toBeVisible();
});

it('cliente potencial enviado se pinta; otro estado no', () => {
  const { unmount } = renderEs(
    <DealConversionStatus events={[event({ event_name: 'QualifiedLead' })]} />
  );
  expect(
    screen.getByText(/Cliente potencial calificado enviado a Meta el/)
  ).toBeVisible();
  unmount();
  const { container } = renderEs(
    <DealConversionStatus
      events={[
        event({
          event_name: 'QualifiedLead',
          status: 'failed',
          reason: 'rejected',
          sent_at: null,
        }),
      ]}
    />
  );
  expect(container).toBeEmptyDOMElement();
});

it('con una compra enviada y otra fila posterior, manda la enviada', () => {
  renderEs(
    <DealConversionStatus
      events={[
        event(),
        event({
          status: 'skipped',
          reason: 'already_sent',
          sent_at: null,
        }),
      ]}
    />
  );
  expect(screen.getByText(/Venta enviada a Meta el/)).toBeVisible();
  expect(screen.queryByText(/No se envió a Meta/)).toBeNull();
});
