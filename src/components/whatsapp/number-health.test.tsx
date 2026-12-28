// La salud del número: un caso por cada estado.
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PhoneHealth } from '@/lib/whatsapp/phone-health';
import messages from '../../../messages/es.json';
import { NumberHealth } from './number-health';

const hook = vi.hoisted(() => ({
  result: { health: null as PhoneHealth | null, failed: false },
}));
vi.mock('@/hooks/use-phone-health', () => ({
  usePhoneHealth: () => hook.result,
}));
afterEach(cleanup);

const ok = (
  extra: Partial<Extract<PhoneHealth, { state: 'ok' }>> = {}
): PhoneHealth => ({
  state: 'ok',
  displayPhoneNumber: '+1 555 0100',
  quality: 'GREEN',
  limit: { kind: 'tier', perDay: 10_000 },
  line: 'connected',
  checkedAt: '2026-01-01T12:00:00.000Z',
  stale: false,
  ...extra,
});

function show(
  variant: 'card' | 'line',
  health: PhoneHealth | null,
  failed = false
) {
  hook.result = { health, failed };
  return render(
    <NextIntlClientProvider locale="es" timeZone="UTC" messages={messages}>
      <NumberHealth variant={variant} />
    </NextIntlClientProvider>
  );
}

describe('salud del número', () => {
  it('cargando: la tarjeta lo dice y la línea no pinta nada', () => {
    show('card', null);
    expect(screen.getByRole('status')).toHaveTextContent('Consultando a Meta…');
    cleanup();
    expect(show('line', null).container).toBeEmptyDOMElement();
  });

  it.each(['card', 'line'] as const)('%s: sin configurar, nada', (variant) => {
    expect(
      show(variant, { state: 'not_connected' }).container
    ).toBeEmptyDOMElement();
  });

  it.each(['card', 'line'] as const)('%s: fallo de la ruta', (variant) => {
    show(variant, null, true);
    expect(document.body).toHaveTextContent(
      'No se pudo consultar la salud del número'
    );
  });

  it.each(['card', 'line'] as const)('%s: Meta no responde', (variant) => {
    show(variant, { state: 'unavailable', reason: 'meta' });
    expect(document.body).toHaveTextContent(
      'No se pudo consultar la salud del número'
    );
  });

  it.each(['card', 'line'] as const)('%s: acceso perdido', (variant) => {
    show(variant, { state: 'unavailable', reason: 'access' });
    expect(document.body).toHaveTextContent('Meta no acepta el acceso');
  });

  it('tarjeta con datos', () => {
    show('card', ok());
    expect(screen.getByText('Calidad alta')).toHaveClass('text-success');
    expect(document.body).toHaveTextContent('Hasta 10.000 personas en 24 h');
    expect(document.body).toHaveTextContent('Cuenta a las personas');
    expect(document.body).toHaveTextContent(/Consultado: 1 ene 2026/);
    const link = screen.getByRole('link', { name: /Ver en Meta/ });
    expect(link).toHaveAttribute(
      'href',
      'https://business.facebook.com/latest/whatsapp_manager/messaging_limits'
    );
    expect(link).toHaveAttribute('target', '_blank');
    expect(document.body).not.toHaveTextContent('no da este número');
  });

  it('línea con datos', () => {
    show('line', ok({ quality: 'YELLOW', limit: { kind: 'unlimited' } }));
    expect(document.body).toHaveTextContent(
      'Calidad media · Sin límite de personas'
    );
    expect(screen.getByText('Calidad media')).toHaveClass('text-warning');
    expect(screen.queryByRole('link')).toBeNull();
  });

  it.each(['card', 'line'] as const)('%s: línea sin conectar', (variant) => {
    show(variant, ok({ line: 'attention', quality: 'RED', limit: null }));
    expect(screen.getByText('Calidad baja')).toHaveClass('text-destructive');
    expect(document.body).toHaveTextContent('Meta no indica el límite');
    expect(screen.getByText(/no da este número por conectado/)).toHaveClass(
      'text-warning'
    );
  });

  it('dato anterior: la tarjeta lo dice', () => {
    show('card', ok({ stale: true, quality: 'UNKNOWN' }));
    expect(document.body).toHaveTextContent(
      /Meta no responde\. Último dato: 1 ene 2026/
    );
    expect(screen.getByText('Calidad sin datos todavía')).toHaveClass(
      'text-muted-foreground'
    );
  });
});
