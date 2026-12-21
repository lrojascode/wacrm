// Migración 101: el análisis de pérdidas con IA. Estas pruebas llaman a las
// funciones de la base y a los trabajos con el cliente de servicio, como hace
// el servidor, y a un doble de la IA (`provider.ai`).
//
// Las dos empresas comparten datos entre casos: cada caso empieza con los
// negocios, chats, análisis y trabajos de las dos borrados.
import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

import type { JobContext } from '@/lib/jobs';
import { encrypt } from '@/lib/whatsapp/encryption';
import {
  admin,
  anonClient,
  createChat,
  createCompany,
  dropCompany,
  must,
  provider,
  type Company,
} from '@/test/db/harness';

import {
  armWeeklyLossAnalysis,
  lastWeek,
  nextMonday,
  readLossAnalysisRun,
  startLossAnalysis,
  stopLossAnalysis,
} from './loss-analysis';
import { runLossAnalysisSlice, runWeekly } from './loss-analysis-job';

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

let a: Company;
let b: Company;
const embudo = {
  a: { id: '', lost: '', won: '' },
  b: { id: '', lost: '', won: '' },
};
let motivoPrecio: string;
let motivoSinRespuesta: string;

const OK = JSON.stringify({
  category: 'price',
  secondary: null,
  label: 'Muy caro',
  quote: 'está muy caro',
  agrees_with_seller: 'no',
  confidence: 'high',
});
const TEXTO_VENDEDORA = 'Le ofrezco un descuento especial por tres';

/** Día UTC de hoy más `offset` días. */
const hoy = (offset = 0) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const periodo = () => ({ from: hoy(-1), to: hoy(1) });
const haceMinutos = (minutos: number) =>
  new Date(Date.now() - minutos * 60_000).toISOString();

async function crearEmbudo(company: Company, clave: 'a' | 'b') {
  const id = (
    await must(
      admin
        .from('pipelines')
        .insert({
          account_id: company.accountId,
          user_id: company.ownerId,
          name: 'Ventas',
        })
        .select('id')
        .single()
    )
  ).id as string;
  const etapas = {} as Record<'won' | 'lost', string>;
  for (const [position, role] of (['won', 'lost'] as const).entries()) {
    etapas[role] = (
      await must(
        admin
          .from('pipeline_stages')
          .insert({
            pipeline_id: id,
            name: role === 'won' ? 'Ganado' : 'Perdido',
            position,
            role,
          })
          .select('id')
          .single()
      )
    ).id as string;
  }
  embudo[clave] = { id, ...etapas };
}

type Mensaje = ['customer' | 'agent' | 'bot', string, number];
const TRES_MENSAJES: Mensaje[] = [
  ['customer', 'Hola, ¿cuánto cuesta?', 50],
  ['agent', TEXTO_VENDEDORA, 45],
  ['customer', 'Está muy caro', 40],
];

/**
 * Contacto con chat y un negocio perdido. Los mensajes llevan `minutos` de
 * antigüedad; el cierre, por defecto, hace 5 minutos.
 */
async function chatPerdido(
  company: Company,
  extra: {
    motivo?: string | null;
    mensajes?: Mensaje[];
    cierre?: number;
    estado?: 'lost' | 'won';
    sinContacto?: boolean;
    contacto?: { contactId: string; conversationId: string };
  } = {}
) {
  const clave = company === a ? 'a' : 'b';
  const chat = extra.sinContacto
    ? null
    : (extra.contacto ?? (await createChat(company)));
  if (chat) {
    const mensajes = extra.mensajes ?? TRES_MENSAJES;
    if (mensajes.length > 0) {
      await must(
        admin
          .from('messages')
          .insert(
            mensajes.map(([quien, texto, minutos]) => ({
              conversation_id: chat.conversationId,
              sender_type: quien,
              content_type: 'text',
              content_text: texto,
              created_at: haceMinutos(minutos),
            }))
          )
          .select('id')
      );
    }
  }
  const estado = extra.estado ?? 'lost';
  const dealId = (
    await must(
      admin
        .from('deals')
        .insert({
          account_id: company.accountId,
          user_id: company.ownerId,
          pipeline_id: embudo[clave].id,
          stage_id: embudo[clave][estado],
          contact_id: chat?.contactId ?? null,
          title: 'Negocio sintético',
          value: 0,
          currency: 'PEN',
          status: estado,
          lost_reason_id: extra.motivo ?? null,
          closed_at: haceMinutos(extra.cierre ?? 5),
        })
        .select('id')
        .single()
    )
  ).id as string;
  return {
    dealId,
    contactId: chat?.contactId ?? null,
    conversationId: chat?.conversationId ?? null,
  };
}

async function encender(company: Company, extra: Record<string, unknown> = {}) {
  await must(
    admin
      .from('loss_analysis_settings')
      .upsert(
        { account_id: company.accountId, enabled: true, ...extra },
        { onConflict: 'account_id' }
      )
      .select('account_id')
  );
}

const plan = (company: Company, extra: Record<string, unknown> = {}) =>
  must(
    admin.rpc('loss_analysis_plan', {
      p_account: company.accountId,
      p_from: periodo().from,
      p_to: periodo().to,
      p_pipeline: null,
      p_sample: 60,
      p_budget: 300_000,
      ...extra,
    })
  ) as Promise<Json>;

const empezar = (company: Company, extra: Record<string, unknown> = {}) =>
  must(
    admin.rpc('start_loss_analysis', {
      p_account: company.accountId,
      p_actor: company.ownerId,
      p_request: randomUUID(),
      p_from: periodo().from,
      p_to: periodo().to,
      ...extra,
    })
  ) as Promise<Json>;

/** Lo mismo con las reglas del servidor: IA lista y trabajo encolado. */
const arrancar = async (company: Company = a) => {
  const result = await startLossAnalysis(company.accountId, company.ownerId, {
    requestId: randomUUID(),
    period: periodo(),
    pipelineId: null,
    origin: 'manual',
  });
  if (!result.ok) throw new Error(`no arrancó: ${result.error}`);
  return result.runId;
};

const contexto = (company: Company = a): JobContext => ({
  id: 1,
  accountId: company.accountId,
  kind: 'loss.analysis',
  attempt: 1,
  createdAt: new Date().toISOString(),
  startedAt: new Date().toISOString(),
  signal: new AbortController().signal,
});

const estadoDe = async (runId: string) =>
  (await must(
    admin.from('loss_analysis_runs').select('*').eq('id', runId).single()
  )) as Json;
const elementosDe = async (runId: string) =>
  (await must(
    admin
      .from('loss_analysis_items')
      .select('*')
      .eq('run_id', runId)
      .order('seq')
  )) as Json[];

/** Un tramo tras otro hasta que el análisis deja de estar en marcha (máximo 20). */
async function leerTodo(runId: string, company: Company = a) {
  for (let vuelta = 0; vuelta < 20; vuelta++) {
    await runLossAnalysisSlice({ runId, slice: vuelta }, contexto(company));
    const { status } = await estadoDe(runId);
    if (status !== 'queued' && status !== 'running') return;
  }
}

const trabajos = async (company: Company, kind: string) =>
  (await must(
    admin
      .from('background_jobs')
      .select('id, dedupe_key, run_at')
      .eq('account_id', company.accountId)
      .eq('kind', kind)
  )) as Json[];

async function limpiar(company: Company) {
  const cuenta = company.accountId;
  await must(
    admin
      .from('loss_analysis_runs')
      .delete()
      .eq('account_id', cuenta)
      .select('id')
  );
  await must(
    admin
      .from('loss_analysis_settings')
      .delete()
      .eq('account_id', cuenta)
      .select('account_id')
  );
  await must(
    admin
      .from('background_jobs')
      .delete()
      .eq('account_id', cuenta)
      .like('kind', 'loss.analysis%')
      .select('id')
  );
  await must(
    admin.from('ai_usage_log').delete().eq('account_id', cuenta).select('id')
  );
  await must(
    admin.from('deals').delete().eq('account_id', cuenta).select('id')
  );
  await must(
    admin.from('contacts').delete().eq('account_id', cuenta).select('id')
  );
}

async function configurarIa(company: Company, activa = true) {
  await must(
    admin
      .from('ai_configs')
      .upsert(
        {
          account_id: company.accountId,
          provider: 'openai',
          model: 'm',
          api_key: encrypt('k'),
          is_active: activa,
        },
        { onConflict: 'account_id' }
      )
      .select('account_id')
  );
}

beforeAll(async () => {
  a = await createCompany('analisis');
  b = await createCompany('analisis-otra');
  for (const company of [a, b]) {
    await must(
      admin
        .from('accounts')
        .update({ timezone: 'America/Lima' })
        .eq('id', company.accountId)
        .select('id')
    );
  }
  await crearEmbudo(a, 'a');
  await crearEmbudo(b, 'b');
  motivoPrecio = (
    await must(
      admin
        .from('deal_loss_reasons')
        .insert({ account_id: a.accountId, label: 'Precio' })
        .select('id')
        .single()
    )
  ).id as string;
  motivoSinRespuesta = (
    await must(
      admin
        .from('deal_loss_reasons')
        .insert({ account_id: a.accountId, label: 'No respondió' })
        .select('id')
        .single()
    )
  ).id as string;
}, 120_000);

afterAll(async () => {
  await dropCompany(a);
  await dropCompany(b);
});

beforeEach(async () => {
  provider.reset();
  await limpiar(a);
  await limpiar(b);
  await configurarIa(a);
});

// ---------------------------------------------------------------- la muestra

it('apagado no empieza', async () => {
  await chatPerdido(a);
  expect(await empezar(a)).toMatchObject({ ok: false, error: 'disabled' });
  await encender(a, { enabled: false });
  expect(await empezar(a)).toMatchObject({ ok: false, error: 'disabled' });
  const filas = await must(
    admin.from('loss_analysis_runs').select('id').eq('account_id', a.accountId)
  );
  expect(filas).toHaveLength(0);
});

it('la muestra: quién entra', async () => {
  const entra = await chatPerdido(a);
  await chatPerdido(a, { sinContacto: true });
  await chatPerdido(a, { mensajes: TRES_MENSAJES.slice(0, 2) });
  await chatPerdido(a, {
    mensajes: [
      ['agent', 'Hola', 50],
      ['agent', 'Buenas', 45],
      ['bot', 'Aviso', 40],
    ],
  });
  await chatPerdido(a, { estado: 'won' });
  const resultado = await plan(a);
  expect(resultado.lost).toBe(4);
  expect(resultado.eligible).toBe(1);
  expect(resultado.items).toHaveLength(1);
  expect(resultado.items[0].conversation_id).toBe(entra.conversationId);
});

it('un chat con dos pérdidas entra una vez', async () => {
  const primero = await chatPerdido(a, {
    cierre: 30,
    mensajes: [
      ['customer', 'Hola', 120],
      ['agent', 'Buenas', 110],
      ['customer', 'Lo pienso', 100],
    ],
  });
  const segundo = await chatPerdido(a, {
    cierre: 5,
    contacto: {
      contactId: primero.contactId!,
      conversationId: primero.conversationId!,
    },
    mensajes: [
      ['customer', 'Otra vez', 20],
      ['agent', 'Dime', 15],
      ['customer', 'Muy caro', 10],
    ],
  });
  const resultado = await plan(a);
  expect(resultado.items).toHaveLength(1);
  expect(resultado.items[0].deal_id).toBe(segundo.dealId);
});

it('la muestra reparte por motivo', async () => {
  for (let i = 0; i < 30; i++) await chatPerdido(a, { motivo: motivoPrecio });
  for (let i = 0; i < 9; i++)
    await chatPerdido(a, { motivo: motivoSinRespuesta });
  await chatPerdido(a);
  const resultado = await plan(a, { p_sample: 10 });
  expect(resultado.items).toHaveLength(10);
  const por = (motivo: string | null) =>
    resultado.items.filter((x: Json) => x.reason_id === motivo).length;
  expect(por(motivoPrecio)).toBeGreaterThanOrEqual(6);
  expect(por(motivoPrecio)).toBeLessThanOrEqual(8);
  expect(por(motivoSinRespuesta)).toBeGreaterThanOrEqual(1);
  expect(por(null)).toBeGreaterThanOrEqual(1);
}, 120_000);

it('la misma pregunta da la misma muestra', async () => {
  for (let i = 0; i < 8; i++) await chatPerdido(a);
  const primera = await plan(a, { p_sample: 5 });
  const segunda = await plan(a, { p_sample: 5 });
  const ids = (r: Json) => r.items.map((x: Json) => x.deal_id);
  expect(ids(primera)).toHaveLength(5);
  expect(ids(segunda)).toEqual(ids(primera));
}, 60_000);

it('el tope de tokens recorta la muestra', async () => {
  for (let i = 0; i < 10; i++) await chatPerdido(a);
  const completo = await plan(a);
  expect(completo.items).toHaveLength(10);
  const tres = completo.items
    .slice(0, 3)
    .reduce((suma: number, x: Json) => suma + x.tokens, 0);
  const recortado = await plan(a, { p_budget: tres });
  expect(recortado.items).toHaveLength(3);
  expect(recortado.wanted).toBe(10);
  expect(recortado.tokens).toBeLessThanOrEqual(tres);
}, 60_000);

// ---------------------------------------------------------------- empezar

it('empezar crea el análisis y sus elementos', async () => {
  await encender(a, { sample_size: 60, token_budget: 300_000 });
  const chat = await chatPerdido(a, { motivo: motivoPrecio });
  const resultado = await empezar(a);
  expect(resultado.ok).toBe(true);
  const run = await estadoDe(resultado.run_id);
  expect(run).toMatchObject({
    status: 'queued',
    sample_total: 1,
    lost_total: 1,
    token_budget: 300_000,
  });
  const [elemento] = await elementosDe(resultado.run_id);
  const cierre = (
    await must(
      admin.from('deals').select('closed_at').eq('id', chat.dealId).single()
    )
  ).closed_at as string;
  expect(elemento).toMatchObject({
    status: 'pending',
    reason_id: motivoPrecio,
    conversation_id: chat.conversationId,
  });
  expect(Date.parse(elemento.window_end) - Date.parse(cierre)).toBe(
    48 * 3_600_000
  );
  expect(elemento.window_start).toBeTruthy();
});

it('la misma petición no empieza dos', async () => {
  await encender(a);
  await chatPerdido(a);
  const request = randomUUID();
  const primera = await empezar(a, { p_request: request });
  const segunda = await empezar(a, { p_request: request });
  expect(segunda).toMatchObject({
    ok: true,
    replayed: true,
    run_id: primera.run_id,
  });
  const filas = await must(
    admin.from('loss_analysis_runs').select('id').eq('account_id', a.accountId)
  );
  expect(filas).toHaveLength(1);
});

it('uno a la vez', async () => {
  await encender(a);
  await chatPerdido(a);
  const primera = await empezar(a);
  expect(await empezar(a)).toMatchObject({
    ok: false,
    error: 'already_running',
    run_id: primera.run_id,
  });
});

it('uno que no avanza no bloquea', async () => {
  await encender(a);
  await chatPerdido(a);
  const viejo = await empezar(a);
  await must(
    admin
      .from('loss_analysis_runs')
      .update({
        heartbeat_at: new Date(Date.now() - 20 * 60_000).toISOString(),
      })
      .eq('id', viejo.run_id)
      .select('id')
  );
  const nuevo = await empezar(a);
  expect(nuevo.ok).toBe(true);
  expect(nuevo.run_id).not.toBe(viejo.run_id);
  expect(await estadoDe(viejo.run_id)).toMatchObject({
    status: 'failed',
    stop_reason: 'interrupted',
  });
  for (const elemento of await elementosDe(viejo.run_id)) {
    expect(elemento.status).toBe('skipped');
  }
});

it('cinco a mano al día', async () => {
  await encender(a, { weekly_enabled: true });
  await chatPerdido(a);
  for (let i = 0; i < 5; i++) {
    await must(
      admin
        .from('loss_analysis_runs')
        .insert({
          account_id: a.accountId,
          request_id: randomUUID(),
          origin: 'manual',
          period_from: '2026-01-01',
          period_to: '2026-01-07',
          token_budget: 300_000,
          status: 'done',
        })
        .select('id')
    );
  }
  expect(await empezar(a)).toMatchObject({ ok: false, error: 'too_many_runs' });
  expect(await empezar(a, { p_origin: 'weekly' })).toMatchObject({ ok: true });
});

it('la semana se analiza sola una vez', async () => {
  await encender(a, { weekly_enabled: true });
  await chatPerdido(a);
  const primero = await empezar(a, { p_origin: 'weekly' });
  expect(primero.ok).toBe(true);
  await must(
    admin
      .from('loss_analysis_runs')
      .update({ status: 'done' })
      .eq('id', primero.run_id)
      .select('id')
  );
  expect(await empezar(a, { p_origin: 'weekly' })).toMatchObject({
    ok: false,
    error: 'already_done',
  });
});

it('sin chats que leer lo dice', async () => {
  await encender(a);
  await chatPerdido(a, { sinContacto: true });
  expect(await empezar(a)).toMatchObject({
    ok: false,
    error: 'nothing_to_read',
    lost: 1,
    eligible: 0,
  });
});

it('un periodo de más de 92 días no vale', async () => {
  await encender(a);
  expect(await empezar(a, { p_from: hoy(-92), p_to: hoy(0) })).toMatchObject({
    ok: false,
    error: 'invalid_period',
  });
});

// ---------------------------------------------------------------- lectura de chats

it('lee cada chat, guarda la conclusión y anota el consumo', async () => {
  await encender(a);
  await chatPerdido(a, { motivo: motivoPrecio });
  await chatPerdido(a);
  provider.ai = async () => OK;
  const runId = await arrancar();
  await leerTodo(runId);

  expect(await estadoDe(runId)).toMatchObject({
    status: 'done',
    provider: 'openai',
    model: 'm',
  });
  const elementos = await elementosDe(runId);
  expect(elementos).toHaveLength(2);
  for (const elemento of elementos) {
    expect(elemento).toMatchObject({
      status: 'done',
      category: 'price',
      quote: 'está muy caro',
      agrees: 'no',
      tokens_used: 2,
    });
  }
  const consumo = await must(
    admin.from('ai_usage_log').select('mode').eq('account_id', a.accountId)
  );
  expect(
    consumo.filter((fila: Json) => fila.mode === 'loss_analysis')
  ).toHaveLength(2);
  expect(provider.calls).toHaveLength(2);
}, 60_000);

it('lo que se envía es solo texto y no lleva datos del contacto', async () => {
  await encender(a);
  const chat = await chatPerdido(a, { motivo: motivoPrecio });
  const contacto = await must(
    admin
      .from('contacts')
      .select('name, phone')
      .eq('id', chat.contactId!)
      .single()
  );
  provider.ai = async () => OK;
  await leerTodo(await arrancar());

  const cuerpo = provider.calls[0].body;
  expect(cuerpo.store).toBe(false);
  const sistema = cuerpo.messages.find(
    (m: Json) => m.role === 'system'
  ).content;
  const usuario = cuerpo.messages.find((m: Json) => m.role === 'user').content;
  expect(sistema).toContain('Choose exactly one category');
  expect(usuario).toContain('Customer:');
  expect(usuario).toContain('Está muy caro');
  const entero = JSON.stringify(cuerpo);
  expect(entero).not.toContain(contacto.name as string);
  expect(entero).not.toContain(contacto.phone as string);
  expect(entero).not.toContain('image_url');
}, 60_000);

it('no se guarda el chat', async () => {
  await encender(a);
  await chatPerdido(a);
  provider.ai = async () => OK;
  const runId = await arrancar();
  await leerTodo(runId);
  const guardado = JSON.stringify([
    await estadoDe(runId),
    ...(await elementosDe(runId)),
  ]);
  expect(guardado).not.toContain(TEXTO_VENDEDORA);
  expect(guardado).not.toContain('Hola, ¿cuánto cuesta?');
}, 60_000);

it('una cita inventada no se guarda', async () => {
  await encender(a);
  await chatPerdido(a);
  provider.ai = async () =>
    JSON.stringify({ ...JSON.parse(OK), quote: 'me parece carísimo' });
  const runId = await arrancar();
  await leerTodo(runId);
  const [elemento] = await elementosDe(runId);
  expect(elemento).toMatchObject({ status: 'done', quote: null });
}, 60_000);

it('una salida que no vale se reintenta una vez', async () => {
  await encender(a);
  await chatPerdido(a);
  provider.ai = async () => 'no sé';
  const runId = await arrancar();
  await leerTodo(runId);
  const [elemento] = await elementosDe(runId);
  expect(elemento).toMatchObject({
    status: 'failed',
    error_code: 'invalid_output',
    tokens_used: 4,
  });
  expect(provider.calls).toHaveLength(2);
  expect(await estadoDe(runId)).toMatchObject({
    status: 'failed',
    stop_reason: 'no_results',
  });
}, 60_000);

it('una clave rechazada detiene el análisis', async () => {
  await encender(a);
  await chatPerdido(a);
  await chatPerdido(a);
  provider.ai = async () => new Response('{}', { status: 401 });
  const runId = await arrancar();
  await leerTodo(runId);
  expect(await estadoDe(runId)).toMatchObject({
    status: 'failed',
    stop_reason: 'invalid_key',
  });
  for (const elemento of await elementosDe(runId))
    expect(elemento.status).toBe('skipped');
  expect(provider.calls).toHaveLength(1);
}, 60_000);

it('el proveedor caído: cinco seguidos y se detiene', async () => {
  await encender(a);
  for (let i = 0; i < 7; i++) await chatPerdido(a);
  provider.ai = async () => new Response('{}', { status: 500 });
  const runId = await arrancar();
  await leerTodo(runId);
  expect(await estadoDe(runId)).toMatchObject({
    status: 'failed',
    stop_reason: 'provider_unavailable',
  });
  const estados = (await elementosDe(runId)).map((e) => e.status);
  expect(estados).toEqual([
    'failed',
    'failed',
    'failed',
    'failed',
    'failed',
    'skipped',
    'skipped',
  ]);
}, 120_000);

it('un fallo pasajero se reintenta en el tramo siguiente', async () => {
  await encender(a);
  await chatPerdido(a);
  let llamadas = 0;
  provider.ai = async () =>
    ++llamadas === 1 ? new Response('{}', { status: 429 }) : OK;
  const runId = await arrancar();

  await runLossAnalysisSlice({ runId, slice: 0 }, contexto());
  const [pendiente] = await elementosDe(runId);
  expect(pendiente).toMatchObject({ status: 'pending', attempts: 1 });
  const siguiente = (await trabajos(a, 'loss.analysis')).find(
    (t) => t.dedupe_key === `${runId}:1`
  );
  expect(siguiente).toBeTruthy();
  expect(Date.parse(siguiente.run_at)).toBeGreaterThan(Date.now());

  await runLossAnalysisSlice({ runId, slice: 1 }, contexto());
  expect((await elementosDe(runId))[0].status).toBe('done');
}, 60_000);

it('el tope real corta a mitad', async () => {
  await encender(a);
  for (let i = 0; i < 3; i++) await chatPerdido(a);
  provider.ai = async () => OK;
  const runId = await arrancar();
  const [primero] = await elementosDe(runId);
  await must(
    admin
      .from('loss_analysis_runs')
      .update({ token_budget: primero.tokens_estimated + 1 })
      .eq('id', runId)
      .select('id')
  );
  await leerTodo(runId);
  const elementos = await elementosDe(runId);
  expect(elementos.map((e) => e.status)).toEqual([
    'done',
    'skipped',
    'skipped',
  ]);
  expect(elementos[1].error_code).toBe('budget');
  expect(await estadoDe(runId)).toMatchObject({
    status: 'done',
    stop_reason: 'budget',
  });
}, 60_000);

it('detener', async () => {
  await encender(a);
  await chatPerdido(a);
  const runId = await arrancar();
  expect(await stopLossAnalysis(a.accountId, runId)).toBe(true);
  expect(await estadoDe(runId)).toMatchObject({
    status: 'stopped',
    stop_reason: 'requested',
  });
  for (const elemento of await elementosDe(runId))
    expect(elemento.status).toBe('skipped');
  await leerTodo(runId);
  expect(provider.calls).toHaveLength(0);
});

it('apagarlo a mitad lo detiene', async () => {
  await encender(a);
  await chatPerdido(a);
  const runId = await arrancar();
  await encender(a, { enabled: false });
  await runLossAnalysisSlice({ runId, slice: 0 }, contexto());
  expect(await estadoDe(runId)).toMatchObject({
    status: 'stopped',
    stop_reason: 'disabled',
  });
  expect(provider.calls).toHaveLength(0);
});

it('sin IA configurada no arranca ni gasta', async () => {
  await encender(a);
  await chatPerdido(a);
  await configurarIa(a, false);
  expect(
    await startLossAnalysis(a.accountId, a.ownerId, {
      requestId: randomUUID(),
      period: periodo(),
      pipelineId: null,
      origin: 'manual',
    })
  ).toEqual({ ok: false, error: 'ai_not_ready' });
  expect(provider.calls).toHaveLength(0);
});

// ---------------------------------------------------------------- resultado

/** Un análisis hecho a mano con tres elementos ya leídos. */
async function analisisConTres() {
  const run = (await must(
    admin
      .from('loss_analysis_runs')
      .insert({
        account_id: a.accountId,
        request_id: randomUUID(),
        period_from: hoy(-1),
        period_to: hoy(1),
        token_budget: 300_000,
        status: 'done',
      })
      .select('id')
      .single()
  )) as Json;
  const chats = [];
  const veredictos = [
    ['price', 'high'],
    ['price', 'low'],
    ['shipping', 'medium'],
  ] as const;
  for (const [seq, [category, confidence]] of veredictos.entries()) {
    const chat = await chatPerdido(a);
    chats.push(chat);
    await must(
      admin
        .from('loss_analysis_items')
        .insert({
          run_id: run.id,
          account_id: a.accountId,
          seq: seq + 1,
          deal_id: chat.dealId,
          conversation_id: chat.conversationId,
          window_start: haceMinutos(60),
          window_end: haceMinutos(0),
          status: 'done',
          category,
          confidence,
          agrees: 'unknown',
        })
        .select('id')
    );
  }
  return { runId: run.id as string, chats };
}

it('el resultado agrupa, y la confianza baja no afirma nada', async () => {
  const { runId } = await analisisConTres();
  const resultado = (await must(
    admin.rpc('loss_analysis_result', {
      p_account: a.accountId,
      p_run: runId,
      p_with_chat: false,
    })
  )) as Json;
  expect(resultado.items.map((x: Json) => x.category)).toEqual([
    'price',
    'unclear',
    'shipping',
  ]);
  const vista = await readLossAnalysisRun(a.accountId, runId, false);
  const cuenta = (c: string) =>
    vista!.summary.objections.find((o) => o.category === c)?.chats;
  expect(cuenta('price')).toBe(1);
  expect(cuenta('shipping')).toBe(1);
  expect(cuenta('unclear')).toBe(1);
});

it('el chat solo viaja a quien puede abrirlo', async () => {
  const { runId } = await analisisConTres();
  const sin = (await must(
    admin.rpc('loss_analysis_result', {
      p_account: a.accountId,
      p_run: runId,
      p_with_chat: false,
    })
  )) as Json;
  const con = (await must(
    admin.rpc('loss_analysis_result', {
      p_account: a.accountId,
      p_run: runId,
      p_with_chat: true,
    })
  )) as Json;
  for (const item of sin.items) expect(item.conversation_id).toBeNull();
  for (const item of con.items) expect(item.conversation_id).toBeTruthy();
});

it('borrar el chat borra su cita', async () => {
  const { runId, chats } = await analisisConTres();
  await must(
    admin.from('contacts').delete().eq('id', chats[0].contactId!).select('id')
  );
  const quedan = await elementosDe(runId);
  expect(quedan).toHaveLength(2);
  expect(quedan.map((e) => e.conversation_id)).not.toContain(
    chats[0].conversationId
  );
  expect(await estadoDe(runId)).toMatchObject({ status: 'done' });
});

it('otra empresa no existe', async () => {
  await encender(a);
  await encender(b);
  const deB = await chatPerdido(b);
  const deA = await chatPerdido(a);

  expect(await empezar(a, { p_pipeline: embudo.b.id })).toMatchObject({
    ok: false,
    error: 'pipeline_not_found',
  });

  // La muestra de `a` no incluye chats de `b`.
  const muestra = await plan(a);
  expect(muestra.items.map((x: Json) => x.conversation_id)).toEqual([
    deA.conversationId,
  ]);

  const ajeno = await empezar(b);
  expect(ajeno.ok).toBe(true);
  const leido = await admin.rpc('loss_analysis_result', {
    p_account: a.accountId,
    p_run: ajeno.run_id,
    p_with_chat: true,
  });
  expect(leido.error).toBeNull();
  expect(leido.data).toBeNull();

  // Un tramo de `a` sobre un análisis de `b` no lo toca ni llama a la IA.
  provider.ai = async () => OK;
  await runLossAnalysisSlice({ runId: ajeno.run_id, slice: 0 }, contexto(a));
  expect(await estadoDe(ajeno.run_id)).toMatchObject({ status: 'queued' });
  expect(await elementosDe(ajeno.run_id)).toHaveLength(1);
  expect((await elementosDe(ajeno.run_id))[0].status).toBe('pending');
  expect(provider.calls).toHaveLength(0);
  expect(deB.conversationId).toBeTruthy();
});

it('solo el servidor', async () => {
  const clientes = [a.members.owner.client, anonClient()];
  for (const cliente of clientes) {
    for (const tabla of [
      'loss_analysis_settings',
      'loss_analysis_runs',
      'loss_analysis_items',
    ]) {
      const { error } = await cliente.from(tabla).select('*').limit(1);
      expect(error, tabla).not.toBeNull();
    }
    const llamadas: Array<[string, Record<string, unknown>]> = [
      [
        'start_loss_analysis',
        {
          p_account: a.accountId,
          p_actor: a.ownerId,
          p_request: randomUUID(),
          p_from: hoy(-1),
          p_to: hoy(1),
        },
      ],
      [
        'loss_analysis_plan',
        {
          p_account: a.accountId,
          p_from: hoy(-1),
          p_to: hoy(1),
          p_pipeline: null,
          p_sample: 10,
          p_budget: 50_000,
        },
      ],
      ['loss_analysis_result', { p_account: a.accountId, p_run: randomUUID() }],
    ];
    for (const [nombre, parametros] of llamadas) {
      const { error } = await cliente.rpc(nombre, parametros);
      expect(error, nombre).not.toBeNull();
    }
  }
});

it('conservación', async () => {
  await encender(a);
  await chatPerdido(a);
  const fila = (extra: Record<string, unknown>) => ({
    account_id: a.accountId,
    request_id: randomUUID(),
    token_budget: 300_000,
    status: 'done',
    period_from: '2026-01-01',
    period_to: '2026-01-07',
    ...extra,
  });
  const viejo = await must(
    admin
      .from('loss_analysis_runs')
      .insert(
        fila({
          created_at: new Date(Date.now() - 401 * 86_400_000).toISOString(),
        })
      )
      .select('id')
      .single()
  );
  const recientes = Array.from({ length: 31 }, (_, i) =>
    fila({
      origin: 'weekly',
      period_from: hoy(-200 - i),
      period_to: hoy(-200 - i),
      created_at: new Date(Date.now() - (i + 1) * 3_600_000).toISOString(),
    })
  );
  await must(admin.from('loss_analysis_runs').insert(recientes).select('id'));

  const nuevo = await empezar(a);
  expect(nuevo.ok).toBe(true);
  const quedan = (await must(
    admin.from('loss_analysis_runs').select('id').eq('account_id', a.accountId)
  )) as Json[];
  expect(quedan).toHaveLength(30);
  expect(quedan.map((r) => r.id)).toContain(nuevo.run_id);
  expect(quedan.map((r) => r.id)).not.toContain((viejo as Json).id);
});

// ---------------------------------------------------------------- semana

it('la semana pasada y el lunes siguiente', () => {
  expect(lastWeek('2026-12-16')).toEqual({
    from: '2026-12-07',
    to: '2026-12-13',
  });
  expect(lastWeek('2026-12-14')).toEqual({
    from: '2026-12-07',
    to: '2026-12-13',
  });
  expect(nextMonday('2026-12-16')).toBe('2026-12-21');
  expect(nextMonday('2026-12-14')).toBe('2026-12-21');
});

it('el semanal se programa una vez por semana', async () => {
  await armWeeklyLossAnalysis(a.accountId);
  await armWeeklyLossAnalysis(a.accountId);
  const filas = await trabajos(a, 'loss.analysis.weekly');
  expect(filas).toHaveLength(1);
  const cuando = new Date(filas[0].run_at);
  // Lunes a las 06:00 de Lima, que son las 11:00 UTC.
  expect(cuando.getUTCDay()).toBe(1);
  expect(cuando.getUTCHours()).toBe(11);
  expect(cuando.getUTCMinutes()).toBe(0);
});

it('el semanal apagado no hace nada', async () => {
  await encender(a, { weekly_enabled: false });
  await chatPerdido(a);
  await runWeekly({}, { ...contexto(), kind: 'loss.analysis.weekly' });
  const filas = await must(
    admin.from('loss_analysis_runs').select('id').eq('account_id', a.accountId)
  );
  expect(filas).toHaveLength(0);
  expect(await trabajos(a, 'loss.analysis.weekly')).toHaveLength(0);
});

// ---------------------------------------------------------------- consumo

it('el modo de consumo es válido y los anteriores también', async () => {
  const fila = (mode: string) => ({
    account_id: a.accountId,
    mode,
    provider: 'openai',
    model: 'm',
    prompt_tokens: 1,
    completion_tokens: 1,
    total_tokens: 2,
  });
  for (const modo of ['loss_analysis', 'summary']) {
    const { error } = await admin.from('ai_usage_log').insert(fila(modo));
    expect(error, modo).toBeNull();
  }
  const { error } = await admin.from('ai_usage_log').insert(fila('x'));
  expect(error).not.toBeNull();
});
