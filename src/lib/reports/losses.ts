// Informe de pérdidas: lectura en el servidor. Las funciones `loss_*` reciben la
// empresa por parámetro y no comprueban quién llama: el control está en la ruta.
import type { AccountContext } from '@/lib/auth/account';
import { hasMinRole } from '@/lib/auth/roles';
import { toCsv } from '@/lib/export/csv';
import { DEFAULT_TIME_ZONE, dayKey, isTimeZone } from '@/lib/i18n/time-zone';
import { supabaseAdminTyped } from '@/lib/supabase/admin';

import { MIN_CASES, type ListDimension, type LossReport } from './loss-math';
import type { Period } from './loss-period';

/** Un perfil que no existe: con él ninguna fila coincide. */
export const NOBODY = '00000000-0000-0000-0000-000000000000';

const LIMIT_MS = 25_000;
const PAGE = 1_000;

export type LossScope = { kind: 'team' } | { kind: 'own'; profileId: string };
export interface LossQuery {
  period: Period;
  pipelineId: string | null;
  assignee: string | null;
  unassigned: boolean;
}
export interface LossFilter {
  dim: ListDimension;
  key: string;
}

export interface LossDeal {
  deal_id: string;
  title: string;
  value: number;
  currency: string;
  closed_at: string;
  reason_key: string;
  reason: string | null;
  reason_note: string | null;
  seller_key: string;
  seller: string | null;
  pipeline: string | null;
  stage_key: string;
  stage: string | null;
  source: string;
  ad_key: string | null;
  campaign: string | null;
  ad: string | null;
  entry_at: string | null;
  response_key: string;
  response_minutes: number | null;
  hours_to_close: number | null;
  contact: string | null;
  conversation_id: string | null;
}
export interface LossDealsPage {
  total: number;
  rows: LossDeal[];
}

/** Un vendedor (agente o lector) ve solo lo suyo; supervisión en adelante, todo el equipo. */
export async function lossScope(
  ctx: Pick<AccountContext, 'accountId' | 'userId' | 'role'>
): Promise<LossScope> {
  if (hasMinRole(ctx.role, 'supervisor')) return { kind: 'team' };
  const { data, error } = await supabaseAdminTyped()
    .from('profiles')
    .select('id')
    .eq('account_id', ctx.accountId)
    .eq('user_id', ctx.userId)
    .maybeSingle();
  if (error) throw error;
  return { kind: 'own', profileId: data?.id ?? NOBODY };
}

export async function accountToday(
  accountId: string
): Promise<{ today: string; timeZone: string }> {
  const { data, error } = await supabaseAdminTyped()
    .from('accounts')
    .select('timezone')
    .eq('id', accountId)
    .single();
  if (error) throw error;
  const timeZone = isTimeZone(data.timezone)
    ? data.timezone
    : DEFAULT_TIME_ZONE;
  return { today: dayKey(new Date(), timeZone), timeZone };
}

/** Los parámetros comunes de las dos funciones; sin valor, la base usa su predeterminado. */
function common(accountId: string, query: LossQuery) {
  return {
    p_account: accountId,
    p_from: query.period.from,
    p_to: query.period.to,
    p_pipeline: query.pipelineId ?? undefined,
    p_assignee: query.assignee ?? undefined,
    p_unassigned: query.unassigned,
  };
}

export async function readLossReport(
  accountId: string,
  query: LossQuery,
  scope: LossScope
): Promise<LossReport> {
  const { data, error } = await supabaseAdminTyped()
    .rpc('loss_report', common(accountId, query))
    .abortSignal(AbortSignal.timeout(LIMIT_MS));
  if (error) throw error;
  if (data == null) throw new Error('The server did not return loss_report');
  const report = {
    ...(data as unknown as Omit<LossReport, 'scope' | 'min_cases'>),
    scope: scope.kind,
    min_cases: MIN_CASES,
  } as LossReport;
  if (scope.kind === 'own') {
    // Quien vende no recibe ni los nombres ni las cifras de los demás.
    delete report.rows.seller;
    const mine = report.sellers?.[scope.profileId];
    report.sellers = mine === undefined ? {} : { [scope.profileId]: mine };
  }
  return report;
}

export async function readLossDeals(
  accountId: string,
  query: LossQuery,
  filter: LossFilter | null,
  page: { limit: number; offset: number },
  see: { contact: boolean; chat: boolean }
): Promise<LossDealsPage> {
  const { data, error } = await supabaseAdminTyped()
    .rpc('loss_report_list', {
      ...common(accountId, query),
      p_dim: filter?.dim,
      p_key: filter?.key,
      p_with_contact: see.contact,
      p_with_chat: see.chat,
      p_limit: page.limit,
      p_offset: page.offset,
    })
    .abortSignal(AbortSignal.timeout(LIMIT_MS));
  if (error) throw error;
  return data as unknown as LossDealsPage;
}

/** `2026-12-01 14:03`, en la hora de la empresa. */
export function localStamp(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(iso));
}

const CSV_HEADER = [
  'closed_at',
  'deal',
  'amount',
  'currency',
  'reason',
  'reason_note',
  'seller',
  'pipeline',
  'stage_when_lost',
  'source',
  'campaign',
  'ad',
  'entry_at',
  'first_response',
  'first_response_minutes',
  'hours_to_loss',
  'contact',
];

function csvRow(row: LossDeal, timeZone: string): string[] {
  return [
    localStamp(row.closed_at, timeZone),
    row.title,
    String(row.value),
    row.currency,
    row.reason ?? '',
    row.reason_note ?? '',
    row.seller ?? '',
    row.pipeline ?? '',
    row.stage ?? row.stage_key,
    row.source,
    row.campaign ?? '',
    row.ad ?? '',
    row.entry_at ? localStamp(row.entry_at, timeZone) : '',
    row.response_key,
    row.response_minutes == null
      ? ''
      : String(Math.round(row.response_minutes)),
    row.hours_to_close == null
      ? ''
      : (Math.round(row.hours_to_close * 10) / 10).toString(),
    row.contact ?? '',
  ];
}

export async function* lossDealsCsv(
  accountId: string,
  query: LossQuery,
  filter: LossFilter | null,
  see: { contact: boolean },
  timeZone: string,
  maxRows: number
): AsyncGenerator<string> {
  yield toCsv([CSV_HEADER]);
  for (let offset = 0; offset < maxRows; offset += PAGE) {
    const { rows } = await readLossDeals(
      accountId,
      query,
      filter,
      { limit: PAGE, offset },
      { contact: see.contact, chat: false }
    );
    if (rows.length > 0)
      yield `\n${toCsv(rows.map((row) => csvRow(row, timeZone)))}`;
    if (rows.length < PAGE) return;
  }
}
