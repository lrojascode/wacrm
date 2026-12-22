// Montaje común de las pruebas con base real del envío a anuncios.
import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { admin, createChat, must, type Company } from '@/test/db/harness';

export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const DAY = 24 * 60 * MINUTE;
export const iso = (ms: number) => new Date(ms).toISOString();
export const ago = (ms: number) => iso(Date.now() - ms);
export const ahead = (ms: number) => iso(Date.now() + ms);

export interface Sale {
  contactId: string;
  conversationId: string;
  phone: string;
  dealId: string;
  transitionId: string;
  accountId: string;
}

/** Un embudo con las etapas que hacen de Cotizando, Ganado y Perdido. */
export async function withPipeline(company: Company) {
  const pipeline = await must(
    admin
      .from('pipelines')
      .insert({
        account_id: company.accountId,
        user_id: company.ownerId,
        name: 'Embudo sintético',
      })
      .select('id')
      .single()
  );
  await must(
    admin
      .from('pipeline_stages')
      .insert([
        { pipeline_id: pipeline.id, name: 'Nuevo', position: 0, role: null },
        {
          pipeline_id: pipeline.id,
          name: 'Cotizando',
          position: 1,
          role: 'quoting',
        },
        { pipeline_id: pipeline.id, name: 'Ganado', position: 2, role: 'won' },
        {
          pipeline_id: pipeline.id,
          name: 'Perdido',
          position: 3,
          role: 'lost',
        },
      ])
      .select('id')
  );
}

/** Enciende el envío a Meta (desde hace un minuto, salvo que se indique otra cosa). */
export async function enable(
  company: Company,
  extra: Record<string, unknown> = {}
) {
  await must(
    admin
      .from('whatsapp_config')
      .update({ waba_id: '100000000000001' })
      .eq('account_id', company.accountId)
      .select('account_id')
  );
  await must(
    admin
      .from('meta_conversion_settings')
      .upsert({
        account_id: company.accountId,
        enabled: true,
        enabled_at: ago(MINUTE),
        dataset_id: '900000000000001',
        dataset_source: 'api',
        ...extra,
      })
      .select('account_id')
  );
}

/** Una entrada por anuncio del contacto, de hace `days` días. */
export async function adTouch(
  company: Company,
  chat: { contactId: string; conversationId: string },
  days: number,
  clid: string | null,
  occurredAt?: string
) {
  return await must(
    admin
      .from('attribution_events')
      .insert({
        account_id: company.accountId,
        contact_id: chat.contactId,
        conversation_id: chat.conversationId,
        source: 'meta_ads',
        ad_id: '120210000000000',
        ctwa_clid: clid,
        occurred_at: occurredAt ?? ago(days * DAY),
      })
      .select('id')
      .single()
  );
}

export async function newChat(company: Company) {
  return createChat(company);
}

/**
 * Una venta ganada. Si no se da el chat, de un contacto nuevo. `again`: el
 * vendedor confirma otra venta a quien acaba de comprar.
 */
export async function sell(
  company: Company,
  value = 150.5,
  chat?: { contactId: string; conversationId: string; phone: string },
  again = false
): Promise<Sale> {
  const c = chat ?? (await createChat(company));
  const result = await must(
    admin.rpc('deal_close', {
      p_account: company.accountId,
      p_actor: company.ownerId,
      p_request: randomUUID(),
      p_action: 'won',
      p_contact: c.contactId,
      p_value: value,
      p_allow_recent: again,
    })
  );
  expect(result.ok).toBe(true);
  return {
    contactId: c.contactId,
    conversationId: c.conversationId,
    phone: c.phone,
    dealId: result.deal.id,
    transitionId: result.transition_id,
    accountId: company.accountId,
  };
}

/** Pasa la venta al pasado: sin plazo de deshacer y con el envío vencido. */
export async function due(sale: Sale) {
  await must(
    admin
      .from('deal_transitions')
      .update({ undo_until: ago(MINUTE) })
      .eq('id', sale.transitionId)
      .select('id')
  );
  await must(
    admin
      .from('conversion_events')
      .update({ next_attempt_at: ago(MINUTE) })
      .eq('transition_id', sale.transitionId)
      .select('id')
  );
}

export interface EventRow {
  id: string;
  account_id: string;
  event_name: string;
  event_id: string;
  transition_id: string;
  status: string;
  reason: string | null;
  detail: string | null;
  attempts: number;
  next_attempt_at: string;
  sent_at: string | null;
  window_days: number | null;
  attribution_event_id: string | null;
  http_status: number | null;
  error_code: number | null;
  error_subcode: number | null;
  provider_trace: string | null;
  response_body: { events_received?: number } | null;
  request_body: unknown;
  is_new_customer: boolean | null;
  test_event: boolean;
  lease_until: string | null;
  dispatched_at: string | null;
}

export async function rowOf(transitionId: string): Promise<EventRow> {
  return (await must(
    admin
      .from('conversion_events')
      .select('*')
      .eq('transition_id', transitionId)
      .single()
  )) as EventRow;
}

export async function rowsOf(accountId: string): Promise<EventRow[]> {
  return (await must(
    admin.from('conversion_events').select('*').eq('account_id', accountId)
  )) as EventRow[];
}

/** Cada prueba parte sin ajustes, sin registro, sin negocios y sin entradas. */
export async function cleanCompany(company: Company) {
  for (const table of [
    'conversion_events',
    'meta_conversion_settings',
    'deal_transitions',
    'deals',
    'notifications',
    'attribution_events',
  ] as const) {
    await admin.from(table).delete().eq('account_id', company.accountId);
  }
}
