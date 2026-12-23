// Migración 100: el informe de pérdidas se suma en la base. Estas pruebas
// llaman a `loss_report`, `loss_report_list` y `loss_report_facts` con el
// cliente de servicio, como hará el servidor.
//
// Todos los casos comparten empresa: cada uno usa su propio mes para que sus
// negocios no se mezclen con los de otro. Los instantes van en UTC; la zona de
// la empresa es America/Lima (UTC-5 todo el año).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';

import {
  admin,
  anonClient,
  createChat,
  createCompany,
  dropCompany,
  must,
  type Company,
} from '@/test/db/harness';

type Fila = {
  key: string;
  lost: number;
  won: number;
  prev_lost: number;
  prev_won: number;
  lost_value: Array<{ currency: string; value: number }>;
};
type Informe = {
  from: string;
  to: string;
  previous_from: string;
  previous_to: string;
  current: {
    lost: number;
    won: number;
    without_reason: number;
    timed: number;
    avg_hours: number | null;
    median_hours: number | null;
  };
  previous: { lost: number; won: number };
  lost_value: Array<{ currency: string; value: number; deals: number }>;
  rows: Record<string, Fila[]>;
  reasons: Record<string, { label: string; archived: boolean }>;
  sellers: Record<string, string>;
  stages: Record<string, { name: string; pipeline_id: string }>;
  pipelines: Array<{ id: string; name: string }>;
  ads: Record<string, { campaign: string | null; ad: string | null }>;
};
type FilaLista = {
  deal_id: string;
  reason: string | null;
  entry_at: string | null;
  response_minutes: number | null;
  contact: string | null;
  conversation_id: string | null;
};
type Lista = { total: number; rows: FilaLista[] };
type Papeles = 'open' | 'quoting' | 'won' | 'lost';

let a: Company;
let b: Company;
let pipelineA: string;
let pipelineB: string;
const etapa: Record<Papeles, string> = {
  open: '',
  quoting: '',
  won: '',
  lost: '',
};
const etapaB: Record<Papeles, string> = {
  open: '',
  quoting: '',
  won: '',
  lost: '',
};
let motivoPrecio: string;
let motivoViejo: string;
let motivoDeB: string;
let vendedora: string;
let supervisora: string;

const lossRate = (lost: number, won: number) =>
  lost + won === 0 ? null : lost / (lost + won);

async function crearEmbudo(company: Company, nombre: string) {
  const id = (
    await must(
      admin
        .from('pipelines')
        .insert({
          account_id: company.accountId,
          user_id: company.ownerId,
          name: nombre,
        })
        .select('id')
        .single()
    )
  ).id as string;
  const roles: Array<[Papeles, string | null]> = [
    ['open', null],
    ['quoting', 'quoting'],
    ['won', 'won'],
    ['lost', 'lost'],
  ];
  const stages = {} as Record<Papeles, string>;
  for (const [position, [clave, papel]] of roles.entries()) {
    const nombreEtapa = {
      open: 'Nuevo',
      quoting: 'Cotizando',
      won: 'Ganado',
      lost: 'Perdido',
    }[clave];
    stages[clave] = (
      await must(
        admin
          .from('pipeline_stages')
          .insert({ pipeline_id: id, name: nombreEtapa, position, role: papel })
          .select('id')
          .single()
      )
    ).id as string;
  }
  return { id, stages };
}

async function perfil(userId: string) {
  return (
    await must(
      admin.from('profiles').select('id').eq('user_id', userId).single()
    )
  ).id as string;
}

/** Inserta un negocio de `a` (perdido por defecto). `closed_at` va en `campos`. */
async function negocio(campos: Record<string, unknown>) {
  return (
    await must(
      admin
        .from('deals')
        .insert({
          account_id: a.accountId,
          user_id: a.ownerId,
          pipeline_id: pipelineA,
          stage_id: etapa.lost,
          title: 'Negocio sintético',
          value: 0,
          currency: 'PEN',
          status: 'lost',
          ...campos,
        })
        .select('id')
        .single()
    )
  ).id as string;
}

async function cierre(
  dealId: string,
  {
    creado,
    etapaAntes,
    deshecho,
  }: { creado: boolean; etapaAntes?: string; deshecho?: string }
) {
  await must(
    admin
      .from('deal_transitions')
      .insert({
        account_id: a.accountId,
        deal_id: dealId,
        request_id: randomUUID(),
        action: 'lost',
        created_deal: creado,
        previous: etapaAntes ? { stage_id: etapaAntes } : {},
        undone_at: deshecho ?? null,
      })
      .select('id')
  );
}

async function mensaje(
  conversationId: string,
  quien: 'customer' | 'agent' | 'bot',
  instante: string,
  extra: Record<string, unknown> = {}
) {
  await must(
    admin
      .from('messages')
      .insert({
        conversation_id: conversationId,
        sender_type: quien,
        content_type: 'text',
        content_text: 'x',
        created_at: instante,
        ...extra,
      })
      .select('id')
  );
}

const informe = (
  desde: string,
  hasta: string,
  extra: Record<string, unknown> = {}
) =>
  must(
    admin.rpc('loss_report', {
      p_account: a.accountId,
      p_from: desde,
      p_to: hasta,
      ...extra,
    })
  ) as Promise<Informe>;
const lista = (
  desde: string,
  hasta: string,
  extra: Record<string, unknown> = {}
) =>
  must(
    admin.rpc('loss_report_list', {
      p_account: a.accountId,
      p_from: desde,
      p_to: hasta,
      ...extra,
    })
  ) as Promise<Lista>;
const fila = (inf: Informe, dim: string, key: string) =>
  inf.rows[dim]?.find((r) => r.key === key);

/** Ejecuta `sembrar` una sola vez aunque varios casos compartan datos. */
function una<T>(sembrar: () => Promise<T>) {
  let promesa: Promise<T> | undefined;
  return () => (promesa ??= sembrar());
}

/** Contacto con chat y un mensaje del cliente en `entrada`. */
async function chatConEntrada(entrada: string) {
  const chat = await createChat(a);
  await mensaje(chat.conversationId, 'customer', entrada);
  return chat;
}

beforeAll(async () => {
  a = await createCompany('perdidas');
  b = await createCompany('perdidas-otra');
  for (const company of [a, b]) {
    await must(
      admin
        .from('accounts')
        .update({ timezone: 'America/Lima' })
        .eq('id', company.accountId)
        .select('id')
    );
  }
  const ea = await crearEmbudo(a, 'Ventas');
  pipelineA = ea.id;
  Object.assign(etapa, ea.stages);
  const eb = await crearEmbudo(b, 'Ventas');
  pipelineB = eb.id;
  Object.assign(etapaB, eb.stages);

  const motivo = async (company: Company, label: string, archivado = false) =>
    (
      await must(
        admin
          .from('deal_loss_reasons')
          .insert({
            account_id: company.accountId,
            label,
            archived_at: archivado ? new Date().toISOString() : null,
          })
          .select('id')
          .single()
      )
    ).id as string;
  motivoPrecio = await motivo(a, 'Precio');
  await motivo(a, 'No respondió');
  motivoViejo = await motivo(a, 'Viejo', true);
  motivoDeB = await motivo(b, 'Precio de la otra empresa');

  vendedora = await perfil(a.members.agent.userId);
  await must(
    admin
      .from('profiles')
      .update({ full_name: 'Vendedora sintética' })
      .eq('id', vendedora)
      .select('id')
  );
  supervisora = await perfil(a.members.supervisor.userId);
}, 120_000);

afterAll(async () => {
  await dropCompany(a);
  await dropCompany(b);
});

it('el día se corta en la hora de la empresa', async () => {
  await negocio({ closed_at: '2025-03-01T04:30:00Z' });
  try {
    expect((await informe('2025-02-28', '2025-02-28')).current.lost).toBe(1);
    expect((await informe('2025-03-01', '2025-03-01')).current.lost).toBe(0);
    await must(
      admin
        .from('accounts')
        .update({ timezone: 'UTC' })
        .eq('id', a.accountId)
        .select('id')
    );
    expect((await informe('2025-02-28', '2025-02-28')).current.lost).toBe(0);
    expect((await informe('2025-03-01', '2025-03-01')).current.lost).toBe(1);
  } finally {
    await must(
      admin
        .from('accounts')
        .update({ timezone: 'America/Lima' })
        .eq('id', a.accountId)
        .select('id')
    );
  }
});

const abril = una(async () => {
  for (const dia of ['05', '06', '07'])
    await negocio({ closed_at: `2025-04-${dia}T15:00:00Z` });
  await negocio({
    closed_at: '2025-04-08T15:00:00Z',
    status: 'won',
    stage_id: etapa.won,
  });
  for (const dia of ['09', '10']) {
    await negocio({
      status: 'open',
      stage_id: etapa.open,
      created_at: `2025-04-${dia}T15:00:00Z`,
    });
  }
});

it('la tasa es perdidos entre cerrados', async () => {
  await abril();
  const inf = await informe('2025-04-01', '2025-04-30');
  expect(inf.current.lost).toBe(3);
  expect(inf.current.won).toBe(1);
  expect(lossRate(inf.current.lost, inf.current.won)).toBe(0.75);
  // Los abiertos no aparecen en ninguna fila.
  const total = (inf.rows.seller ?? []).reduce(
    (suma, r) => suma + r.lost + r.won,
    0
  );
  expect(total).toBe(4);
});

it('el monto perdido no mezcla monedas', async () => {
  await negocio({
    closed_at: '2025-05-05T15:00:00Z',
    value: 100,
    currency: 'PEN',
  });
  await negocio({
    closed_at: '2025-05-06T15:00:00Z',
    value: 50,
    currency: 'PEN',
  });
  await negocio({
    closed_at: '2025-05-07T15:00:00Z',
    value: 20,
    currency: 'usd',
  });
  await negocio({
    closed_at: '2025-05-08T15:00:00Z',
    value: 0,
    currency: 'PEN',
  });
  const inf = await informe('2025-05-01', '2025-05-31');
  expect(inf.lost_value).toEqual([
    { currency: 'PEN', value: 150, deals: 2 },
    { currency: 'USD', value: 20, deals: 1 },
  ]);
});

const junio = una(async () => {
  const conPrecio = await negocio({
    closed_at: '2025-06-10T15:00:00Z',
    lost_reason_id: motivoPrecio,
  });
  const sinMotivo = await negocio({ closed_at: '2025-06-11T15:00:00Z' });
  const motivoAjeno = await negocio({
    closed_at: '2025-06-12T15:00:00Z',
    lost_reason_id: randomUUID(),
  });
  return { conPrecio, sinMotivo, motivoAjeno };
});

it('los perdidos sin motivo se cuentan aparte', async () => {
  await junio();
  const inf = await informe('2025-06-01', '2025-06-30');
  expect(inf.current.without_reason).toBe(2);
  expect(fila(inf, 'reason', 'none')?.lost).toBe(2);
  expect(fila(inf, 'reason', motivoPrecio)?.lost).toBe(1);
});

it('un motivo archivado sigue saliendo con su nombre', async () => {
  await negocio({
    closed_at: '2025-07-10T15:00:00Z',
    lost_reason_id: motivoViejo,
  });
  const inf = await informe('2025-07-01', '2025-07-31');
  expect(inf.reasons[motivoViejo]).toEqual({ label: 'Viejo', archived: true });
  expect(fila(inf, 'reason', motivoViejo)?.lost).toBe(1);
});

it('un motivo de otra empresa no vale', async () => {
  await negocio({
    closed_at: '2023-06-10T15:00:00Z',
    lost_reason_id: motivoDeB,
  });
  const inf = await informe('2023-06-01', '2023-06-30');
  expect(fila(inf, 'reason', 'none')?.lost).toBe(1);
  expect(fila(inf, 'reason', motivoDeB)).toBeUndefined();
});

it('la etapa en que se perdió es la de antes del cierre', async () => {
  const cotizando = await negocio({ closed_at: '2025-08-05T15:00:00Z' });
  await cierre(cotizando, { creado: false, etapaAntes: etapa.quoting });
  const directo = await negocio({ closed_at: '2025-08-06T15:00:00Z' });
  await cierre(directo, { creado: true });
  await negocio({ closed_at: '2025-08-07T15:00:00Z', stage_id: etapa.open });
  await negocio({ closed_at: '2025-08-08T15:00:00Z', stage_id: etapa.lost });
  const inexistente = await negocio({ closed_at: '2025-08-09T15:00:00Z' });
  await cierre(inexistente, { creado: false, etapaAntes: randomUUID() });

  // Hasta el día 30: el 31 de agosto es del caso del periodo anterior.
  const inf = await informe('2025-08-01', '2025-08-30');
  expect(fila(inf, 'stage', etapa.quoting)?.lost).toBe(1);
  expect(fila(inf, 'stage', 'direct')?.lost).toBe(1);
  expect(fila(inf, 'stage', etapa.open)?.lost).toBe(1);
  expect(fila(inf, 'stage', 'unknown')?.lost).toBe(2);
});

it('un cierre deshecho no cuenta para la etapa', async () => {
  const id = await negocio({ closed_at: '2023-07-10T15:00:00Z' });
  await cierre(id, { creado: false, etapaAntes: etapa.open });
  // El más reciente, deshecho: se ignora aunque sea posterior.
  await new Promise((resolve) => setTimeout(resolve, 20));
  await cierre(id, {
    creado: false,
    etapaAntes: etapa.quoting,
    deshecho: new Date().toISOString(),
  });
  const inf = await informe('2023-07-01', '2023-07-31');
  expect(fila(inf, 'stage', etapa.open)?.lost).toBe(1);
  expect(fila(inf, 'stage', etapa.quoting)).toBeUndefined();
});

it('el periodo anterior dura lo mismo', async () => {
  await negocio({ closed_at: '2025-09-09T15:00:00Z' });
  await negocio({ closed_at: '2025-09-10T15:00:00Z' });
  await negocio({ closed_at: '2025-09-03T15:00:00Z' });
  await negocio({
    closed_at: '2025-09-04T15:00:00Z',
    status: 'won',
    stage_id: etapa.won,
  });
  await negocio({ closed_at: '2025-08-31T15:00:00Z' });
  const inf = await informe('2025-09-08', '2025-09-14');
  expect(inf.previous_from).toBe('2025-09-01');
  expect(inf.previous_to).toBe('2025-09-07');
  expect(inf.current.lost).toBe(2);
  expect(inf.previous.lost).toBe(1);
  expect(inf.previous.won).toBe(1);
  const sinVendedor = fila(inf, 'seller', 'none');
  expect(sinVendedor?.lost).toBe(2);
  expect(sinVendedor?.prev_lost).toBe(1);
  expect(sinVendedor?.prev_won).toBe(1);
});

const octubre = una(async () => {
  await negocio({ closed_at: '2025-10-05T15:00:00Z', assigned_to: vendedora });
  await negocio({ closed_at: '2025-10-06T15:00:00Z', assigned_to: vendedora });
  await negocio({
    closed_at: '2025-10-07T15:00:00Z',
    assigned_to: vendedora,
    status: 'won',
    stage_id: etapa.won,
  });
  await negocio({ closed_at: '2025-10-08T15:00:00Z' });
});

it('por vendedor, y los que nadie tiene', async () => {
  await octubre();
  const inf = await informe('2025-10-01', '2025-10-31');
  expect(fila(inf, 'seller', vendedora)).toMatchObject({ lost: 2, won: 1 });
  expect(fila(inf, 'seller', 'none')).toMatchObject({ lost: 1, won: 0 });
  expect(inf.sellers[vendedora]).toBe('Vendedora sintética');
});

it('el filtro de vendedor y el de sin asignar', async () => {
  await octubre();
  const desde = '2025-10-01';
  const hasta = '2025-10-31';
  expect(
    (await informe(desde, hasta, { p_assignee: vendedora })).current.lost
  ).toBe(2);
  expect(
    (await informe(desde, hasta, { p_unassigned: true })).current.lost
  ).toBe(1);
  expect(
    (await informe(desde, hasta, { p_assignee: supervisora })).current.lost
  ).toBe(0);
});

it('el filtro de embudo', async () => {
  const otro = await crearEmbudo(a, 'Otro embudo');
  await negocio({
    closed_at: '2025-11-05T15:00:00Z',
    pipeline_id: otro.id,
    stage_id: otro.stages.lost,
  });
  await negocio({ closed_at: '2025-11-06T15:00:00Z' });
  expect(
    (await informe('2025-11-01', '2025-11-30', { p_pipeline: otro.id })).current
      .lost
  ).toBe(1);
  expect(
    (await informe('2025-11-01', '2025-11-30', { p_pipeline: pipelineA }))
      .current.lost
  ).toBe(1);
  expect((await informe('2025-11-01', '2025-11-30')).current.lost).toBe(2);
});

// Lunes 6 de enero de 2025, 09:15 en Lima.
const enero = una(async () => {
  const chat = await chatConEntrada('2025-01-06T14:15:00Z');
  await mensaje(chat.conversationId, 'customer', '2025-01-06T15:00:00Z');
  const dealId = await negocio({
    closed_at: '2025-01-08T15:00:00Z',
    contact_id: chat.contactId,
  });
  return { chat, dealId };
});

it('la entrada es el primer mensaje del cliente de esa venta', async () => {
  const { dealId } = await enero();
  const inf = await informe('2025-01-01', '2025-01-09');
  expect(fila(inf, 'slot', '0:9')?.lost).toBe(1);
  const l = await lista('2025-01-01', '2025-01-09');
  const propia = l.rows.find((r) => r.deal_id === dealId);
  expect(new Date(propia?.entry_at as string).toISOString()).toBe(
    '2025-01-06T14:15:00.000Z'
  );
});

it('lo anterior a un cierre previo es de otra venta', async () => {
  const chat = await createChat(a);
  await mensaje(chat.conversationId, 'customer', '2025-01-09T15:00:00Z');
  await negocio({
    closed_at: '2025-01-10T15:00:00Z',
    contact_id: chat.contactId,
    status: 'won',
    stage_id: etapa.won,
  });
  // Lunes 13 de enero, 15:30 en Lima.
  await mensaje(chat.conversationId, 'customer', '2025-01-13T20:30:00Z');
  await negocio({
    closed_at: '2025-01-14T15:00:00Z',
    contact_id: chat.contactId,
  });
  const inf = await informe('2025-01-10', '2025-01-14');
  expect(fila(inf, 'slot', '0:15')?.lost).toBe(1);
  // El jueves es la entrada de la venta ganada, no de la pérdida.
  expect(fila(inf, 'slot', '3:10')).toMatchObject({ lost: 0, won: 1 });
});

it('un mensaje de hace más de 90 días no es la entrada', async () => {
  const chat = await chatConEntrada('2024-10-23T15:00:00Z');
  await negocio({
    closed_at: '2025-02-20T15:00:00Z',
    contact_id: chat.contactId,
  });
  const inf = await informe('2025-02-01', '2025-02-27');
  // Las filas que solo tienen periodo anterior son de otros casos.
  expect((inf.rows.slot ?? []).filter((r) => r.lost + r.won > 0)).toEqual([]);
  expect(fila(inf, 'response', 'na')?.lost).toBe(1);
  expect(inf.current.timed).toBe(0);
});

it('la primera respuesta es la de una persona', async () => {
  const chat = await chatConEntrada('2023-01-10T14:00:00Z');
  await mensaje(chat.conversationId, 'bot', '2023-01-10T14:00:05Z');
  await mensaje(chat.conversationId, 'agent', '2023-01-10T14:02:00Z', {
    status: 'failed',
  });
  await mensaje(chat.conversationId, 'agent', '2023-01-10T14:20:00Z');
  await negocio({
    closed_at: '2023-01-12T15:00:00Z',
    contact_id: chat.contactId,
  });
  const inf = await informe('2023-01-01', '2023-01-31');
  expect(fila(inf, 'response', 'h1')?.lost).toBe(1);
  const l = await lista('2023-01-01', '2023-01-31');
  expect(l.rows[0].response_minutes).toBeCloseTo(20, 5);
});

it('los tramos de primera respuesta', async () => {
  const entrada = Date.parse('2023-02-10T14:00:00Z');
  const tramos = [299, 300, 899, 3599, 86400];
  for (const segundos of tramos) {
    const chat = await chatConEntrada(new Date(entrada).toISOString());
    await mensaje(
      chat.conversationId,
      'agent',
      new Date(entrada + segundos * 1000).toISOString()
    );
    await negocio({
      closed_at: '2023-02-15T15:00:00Z',
      contact_id: chat.contactId,
    });
  }
  // Sin respuesta humana.
  const sinRespuesta = await chatConEntrada(new Date(entrada).toISOString());
  await negocio({
    closed_at: '2023-02-15T15:00:00Z',
    contact_id: sinRespuesta.contactId,
  });
  // Sin chat.
  await negocio({ closed_at: '2023-02-15T15:00:00Z' });

  const inf = await informe('2023-02-01', '2023-02-28');
  expect(fila(inf, 'response', 'm5')?.lost).toBe(1);
  expect(fila(inf, 'response', 'm15')?.lost).toBe(2);
  expect(fila(inf, 'response', 'h1')?.lost).toBe(1);
  expect(fila(inf, 'response', 'over')?.lost).toBe(1);
  expect(fila(inf, 'response', 'never')?.lost).toBe(1);
  expect(fila(inf, 'response', 'na')?.lost).toBe(1);
});

it('una respuesta posterior al cierre no cuenta', async () => {
  const chat = await chatConEntrada('2023-03-10T14:00:00Z');
  await mensaje(chat.conversationId, 'agent', '2023-03-12T16:00:00Z');
  await negocio({
    closed_at: '2023-03-12T15:00:00Z',
    contact_id: chat.contactId,
  });
  const inf = await informe('2023-03-01', '2023-03-31');
  expect(fila(inf, 'response', 'never')?.lost).toBe(1);
  expect(fila(inf, 'response', 'h1')?.lost ?? 0).toBe(0);
});

it('tiempo hasta perder: media y mediana', async () => {
  const cierreEn = Date.parse('2023-04-15T20:00:00Z');
  for (const horas of [2, 4, 12]) {
    const chat = await chatConEntrada(
      new Date(cierreEn - horas * 3600_000).toISOString()
    );
    await negocio({
      closed_at: new Date(cierreEn).toISOString(),
      contact_id: chat.contactId,
    });
  }
  await negocio({ closed_at: new Date(cierreEn).toISOString() });
  const inf = await informe('2023-04-01', '2023-04-30');
  expect(inf.current.timed).toBe(3);
  expect(inf.current.avg_hours).toBeCloseTo(6, 5);
  expect(inf.current.median_hours).toBeCloseTo(4, 5);
});

it('origen y anuncio', async () => {
  const cuenta = await must(
    admin
      .from('ad_accounts')
      .insert({
        account_id: a.accountId,
        platform: 'meta',
        external_id: `act_${Date.now()}`,
        name: 'Cuenta sintética',
      })
      .select('id')
      .single()
  );
  await must(
    admin
      .from('ad_campaigns')
      .insert({
        account_id: a.accountId,
        ad_account_id: cuenta.id,
        external_id: 'c-1',
        name: 'Campaña sintética',
      })
      .select('id')
  );
  await must(
    admin
      .from('ad_entities')
      .insert({
        account_id: a.accountId,
        ad_account_id: cuenta.id,
        ad_id: 'ad-1',
        ad_name: 'Video sintético',
      })
      .select('id')
  );
  const chat = await createChat(a);
  await must(
    admin
      .from('contacts')
      .update({
        source: 'meta_ads',
        source_campaign_id: 'c-1',
        source_ad_id: 'ad-1',
      })
      .eq('id', chat.contactId)
      .select('id')
  );
  await negocio({
    closed_at: '2023-05-10T15:00:00Z',
    contact_id: chat.contactId,
  });
  await negocio({
    closed_at: '2023-05-11T15:00:00Z',
    contact_id: chat.contactId,
    status: 'won',
    stage_id: etapa.won,
  });
  await negocio({ closed_at: '2023-05-12T15:00:00Z' });

  const inf = await informe('2023-05-01', '2023-05-31');
  expect(fila(inf, 'source', 'meta_ads')).toMatchObject({ lost: 1, won: 1 });
  expect(fila(inf, 'ad', 'c-1|ad-1')).toMatchObject({ lost: 1, won: 1 });
  expect(inf.ads['c-1|ad-1']).toEqual({
    campaign: 'Campaña sintética',
    ad: 'Video sintético',
  });
  expect(fila(inf, 'source', 'no_contact')?.lost).toBe(1);
  expect((inf.rows.ad ?? []).map((r) => r.key)).toEqual(['c-1|ad-1']);
});

it('la lista devuelve los negocios de una fila', async () => {
  await junio();
  const desde = '2025-06-01';
  const hasta = '2025-06-30';
  const sin = await lista(desde, hasta, { p_dim: 'reason', p_key: 'none' });
  expect(sin.total).toBe(2);
  expect(sin.rows).toHaveLength(2);
  // La más reciente primero.
  const ids = (await junio()).sinMotivo;
  const ajeno = (await junio()).motivoAjeno;
  expect(sin.rows.map((r) => r.deal_id)).toEqual([ajeno, ids]);

  const precio = await lista(desde, hasta, {
    p_dim: 'reason',
    p_key: motivoPrecio,
  });
  expect(precio.rows).toHaveLength(1);
  expect(precio.rows[0].reason).toBe('Precio');

  const segunda = await lista(desde, hasta, {
    p_dim: 'reason',
    p_key: 'none',
    p_limit: 1,
    p_offset: 1,
  });
  expect(segunda.total).toBe(2);
  expect(segunda.rows.map((r) => r.deal_id)).toEqual([ids]);

  expect((await lista(desde, hasta)).rows).toHaveLength(3);
});

it('la lista por día, franja y celda', async () => {
  const { dealId } = await enero();
  const desde = '2025-01-01';
  const hasta = '2025-01-09';
  for (const [dim, key] of [
    ['weekday', '0'],
    ['band', '3'],
    ['cell', '0:3'],
  ]) {
    const l = await lista(desde, hasta, { p_dim: dim, p_key: key });
    expect(
      l.rows.map((r) => r.deal_id),
      `${dim}=${key}`
    ).toContain(dealId);
  }
  const otro = await lista(desde, hasta, { p_dim: 'weekday', p_key: '1' });
  expect(otro.total).toBe(0);
});

it('el contacto y el chat solo viajan si se piden', async () => {
  const { chat, dealId } = await enero();
  const sin = await lista('2025-01-01', '2025-01-09', {
    p_with_contact: false,
    p_with_chat: false,
  });
  expect(sin.rows.length).toBeGreaterThan(0);
  for (const r of sin.rows) {
    expect(r.contact).toBeNull();
    expect(r.conversation_id).toBeNull();
  }
  const con = await lista('2025-01-01', '2025-01-09', {
    p_with_contact: true,
    p_with_chat: true,
  });
  const propia = con.rows.find((r) => r.deal_id === dealId);
  expect(propia?.contact).toBe('Cliente sintético');
  expect(propia?.conversation_id).toBe(chat.conversationId);
});

it('una dimensión desconocida no devuelve nada', async () => {
  await enero();
  const l = await lista('2025-01-01', '2025-01-09', { p_dim: 'x', p_key: 'y' });
  expect(l.total).toBe(0);
  expect(l.rows).toEqual([]);
});

it('otra empresa no entra en las cifras', async () => {
  await abril();
  const antes = await informe('2025-04-01', '2025-04-30');
  const reasonB = motivoDeB;
  for (const dia of ['05', '06', '07']) {
    await must(
      admin
        .from('deals')
        .insert({
          account_id: b.accountId,
          user_id: b.ownerId,
          pipeline_id: pipelineB,
          stage_id: etapaB.lost,
          title: 'Negocio sintético',
          status: 'lost',
          closed_at: `2025-04-${dia}T15:00:00Z`,
          lost_reason_id: reasonB,
        })
        .select('id')
    );
  }
  const despues = await informe('2025-04-01', '2025-04-30');
  expect(despues.current).toEqual(antes.current);
  expect(despues.rows).toEqual(antes.rows);

  // Un embudo de otra empresa no devuelve nada de esta.
  expect(
    (await informe('2025-04-01', '2025-04-30', { p_pipeline: pipelineB }))
      .current.lost
  ).toBe(0);

  const deB = (await must(
    admin.rpc('loss_report', {
      p_account: b.accountId,
      p_from: '2025-04-01',
      p_to: '2025-04-30',
    })
  )) as Informe;
  expect(deB.current.lost).toBe(3);
  const idsDeA = [
    vendedora,
    supervisora,
    motivoPrecio,
    motivoViejo,
    ...Object.values(etapa),
  ];
  for (const id of idsDeA) {
    expect(deB.sellers[id]).toBeUndefined();
    expect(deB.reasons[id]).toBeUndefined();
    expect(deB.stages[id]).toBeUndefined();
  }
  expect(deB.pipelines.map((p) => p.id)).toEqual([pipelineB]);
});

it('más de mil cerrados se cuentan todos', async () => {
  const base = Date.parse('2025-12-10T15:00:00Z');
  const filas = Array.from({ length: 1200 }, (_, i) => ({
    account_id: a.accountId,
    user_id: a.ownerId,
    pipeline_id: pipelineA,
    stage_id: etapa.lost,
    title: 'Negocio sintético',
    value: 0,
    currency: 'PEN',
    status: 'lost',
    closed_at: new Date(base + i * 1000).toISOString(),
  }));
  for (let desde = 0; desde < filas.length; desde += 500) {
    await must(
      admin
        .from('deals')
        .insert(filas.slice(desde, desde + 500))
        .select('id')
    );
  }
  const inf = await informe('2025-12-01', '2025-12-31');
  expect(inf.current.lost).toBe(1200);
  const l = await lista('2025-12-01', '2025-12-31');
  expect(l.total).toBe(1200);
  expect(l.rows).toHaveLength(50);
}, 120_000);

it('solo el servidor las ejecuta', async () => {
  const llamadas: Array<[string, Record<string, unknown>]> = [
    [
      'loss_report',
      { p_account: a.accountId, p_from: '2025-04-01', p_to: '2025-04-30' },
    ],
    [
      'loss_report_list',
      { p_account: a.accountId, p_from: '2025-04-01', p_to: '2025-04-30' },
    ],
    [
      'loss_report_facts',
      {
        p_account: a.accountId,
        p_start: '2025-04-01T00:00:00Z',
        p_end: '2025-05-01T00:00:00Z',
      },
    ],
  ];
  for (const cliente of [a.members.owner.client, anonClient()]) {
    for (const [nombre, args] of llamadas) {
      const { error } = await cliente.rpc(nombre, args);
      expect(error, nombre).not.toBeNull();
    }
  }
});

it('sin cerrados, ceros y listas vacías', async () => {
  const inf = await informe('2024-06-01', '2024-06-30');
  expect(inf.current).toEqual({
    lost: 0,
    won: 0,
    without_reason: 0,
    timed: 0,
    avg_hours: null,
    median_hours: null,
  });
  expect(inf.lost_value).toEqual([]);
  expect(inf.rows).toEqual({});
});
