import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { renderEs } from '@/components/contacts/testing';
import es from '../../../messages/es.json';
import type { MetaSettingsView } from '@/lib/conversions/meta/settings';

const { MetaConversionsCard } = await import('./meta-conversions-card');

const base: MetaSettingsView = {
  whatsapp_connected: true,
  waba_id_present: true,
  enabled: false,
  enabled_at: null,
  dataset_id: null,
  dataset_source: null,
  token_source: 'whatsapp',
  test_event_code: null,
  attribution_window_days: 7,
  qualified_lead_enabled: false,
  last_check_at: null,
  last_check_code: null,
  recent: { failed: 0, unknown: 0 },
};

type Answer = Response | ((init?: RequestInit) => Response);
let view: MetaSettingsView;
let answers: Record<string, Answer>;
const calls: { url: string; init?: RequestInit }[] = [];

beforeEach(() => {
  view = { ...base };
  answers = {};
  calls.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      const key = `${init?.method ?? 'GET'} ${url}`;
      const answer = answers[key];
      if (answer) return typeof answer === 'function' ? answer(init) : answer;
      if (key === 'GET /api/conversions/meta/settings') {
        return Response.json({ settings: view });
      }
      return Response.json({}, { status: 500 });
    })
  );
});

const SETTINGS = '/api/conversions/meta/settings';
const DATASET = '/api/conversions/meta/dataset';
const switchOf = (name: string) => screen.getByRole('switch', { name });

async function ready() {
  renderEs(<MetaConversionsCard />);
  await screen.findByText(es.Conversions.settings.metaTitle);
}

it('nace apagado', async () => {
  await ready();
  expect(screen.getByText('Apagado')).toBeVisible();
  expect(switchOf('Enviar las ventas ganadas a Meta')).not.toBeChecked();
});

it('sin cuenta de WhatsApp todo está deshabilitado', async () => {
  view = { ...base, waba_id_present: false };
  await ready();
  expect(screen.getByText(/Conecta primero tu número/)).toBeVisible();
  expect(screen.getByRole('link', { name: 'Ir a WhatsApp' })).toHaveAttribute(
    'href',
    '/settings?tab=whatsapp'
  );
  expect(screen.getByRole('button', { name: 'Buscar en Meta' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Guardar token' })).toBeDisabled();
});

it('guardar el token lo envía y vacía el campo, sin pintarlo nunca', async () => {
  answers[`PUT ${SETTINGS}`] = Response.json({
    settings: { ...view, token_source: 'own' },
  });
  await ready();
  const token = 'token-sintetico-valido-0001';
  fireEvent.change(screen.getByLabelText(/Token para eventos/), {
    target: { value: token },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar token' }));
  await waitFor(() =>
    expect(screen.getByLabelText(/Token para eventos/)).toHaveValue('')
  );
  const put = calls.find((c) => c.init?.method === 'PUT');
  expect(JSON.parse(String(put?.init?.body))).toEqual({ access_token: token });
  expect(document.body.innerHTML).not.toContain(token);
  expect(
    screen.getByText('Se usa un token propio para los eventos.')
  ).toBeVisible();
});

it('buscar enseña el identificador', async () => {
  answers[`POST ${DATASET}`] = Response.json({
    dataset_id: '900000000000001',
    settings: {
      ...view,
      dataset_id: '900000000000001',
      dataset_source: 'api',
    },
  });
  await ready();
  fireEvent.click(screen.getByRole('button', { name: 'Buscar en Meta' }));
  expect(
    await screen.findByText('Conjunto de datos: 900000000000001')
  ).toBeVisible();
});

it('si no hay ninguno aparece Crear en Meta', async () => {
  answers[`POST ${DATASET}`] = Response.json({
    dataset_id: null,
    can_create: true,
  });
  await ready();
  expect(screen.queryByRole('button', { name: 'Crear en Meta' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Buscar en Meta' }));
  expect(
    await screen.findByRole('button', { name: 'Crear en Meta' })
  ).toBeVisible();
  expect(screen.getByText(/Meta no devolvió ningún conjunto/)).toBeVisible();
});

it('el aviso del código de prueba está siempre a la vista', async () => {
  await ready();
  expect(
    screen.getByText(es.Conversions.settings.testCodeWarning)
  ).toBeVisible();
});

it('si Meta dice que falta el permiso, el interruptor no cambia', async () => {
  view = {
    ...base,
    dataset_id: '900000000000001',
    dataset_source: 'api',
  };
  answers[`PUT ${SETTINGS}`] = Response.json(
    { error: 'Could not save', code: 'permission_denied' },
    { status: 422 }
  );
  await ready();
  fireEvent.click(switchOf('Enviar las ventas ganadas a Meta'));
  await waitFor(() =>
    expect(JSON.parse(String(calls.at(-1)?.init?.body))).toEqual({
      enabled: true,
    })
  );
  await waitFor(() =>
    expect(switchOf('Enviar las ventas ganadas a Meta')).not.toBeChecked()
  );
  expect(calls.at(-1)?.init?.method).toBe('PUT');
});

it('encender', async () => {
  view = {
    ...base,
    dataset_id: '900000000000001',
    dataset_source: 'api',
  };
  answers[`PUT ${SETTINGS}`] = Response.json({
    settings: { ...view, enabled: true },
    check: 'ok',
    meta_dataset_id: '900000000000001',
  });
  await ready();
  fireEvent.click(switchOf('Enviar las ventas ganadas a Meta'));
  expect(await screen.findByText('Activo')).toBeVisible();
});

it('no se puede encender sin conjunto de datos', async () => {
  await ready();
  expect(switchOf('Enviar las ventas ganadas a Meta')).toHaveAttribute(
    'aria-disabled',
    'true'
  );
});

it('la lista de comprobaciones tiene seis puntos', async () => {
  await ready();
  for (const n of [1, 2, 3, 4, 5, 6]) {
    const title = es.Conversions.settings[
      `check${n}Title` as keyof typeof es.Conversions.settings
    ] as string;
    expect(screen.getByText(title)).toBeInTheDocument();
  }
});
