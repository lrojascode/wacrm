import { supabaseAdminTyped } from '@/lib/supabase/admin';
import { decrypt, encrypt } from '@/lib/whatsapp/encryption';
import type { MetaSettingsRow } from '../types';
import { findDataset } from './client';
import { loadMetaSetup } from './credentials';

/** Lo que la pantalla de ajustes sabe. Nunca incluye el token. */
export interface MetaSettingsView {
  /** Hay línea de WhatsApp guardada. */
  whatsapp_connected: boolean;
  /** Esa línea tiene el identificador de la cuenta de WhatsApp Business. */
  waba_id_present: boolean;
  enabled: boolean;
  enabled_at: string | null;
  dataset_id: string | null;
  dataset_source: 'api' | 'manual' | null;
  /** De dónde sale el token. Nunca el token. */
  token_source: 'own' | 'whatsapp' | 'none';
  test_event_code: string | null;
  attribution_window_days: number;
  qualified_lead_enabled: boolean;
  last_check_at: string | null;
  last_check_code: string | null;
  /** Envíos de los últimos 7 días que piden atención. */
  recent: { failed: number; unknown: number };
}

export interface SettingsPatch {
  enabled?: boolean;
  dataset_id?: string | null;
  access_token?: string | null;
  test_event_code?: string | null;
  attribution_window_days?: number;
  qualified_lead_enabled?: boolean;
}

export type SettingsErrorCode =
  | 'invalid'
  | 'whatsapp_missing'
  | 'waba_missing'
  | 'token_missing'
  | 'dataset_missing'
  | 'token_invalid'
  | 'permission_denied'
  | 'unreachable'
  | 'dataset_mismatch'
  | 'rejected';

export type SetupCheck =
  | {
      ok: true;
      code: 'ok' | 'ok_unverified' | 'ok_manual_dataset';
      metaDatasetId: string | null;
    }
  | { ok: false; code: Exclude<SettingsErrorCode, 'invalid' | 'rejected'> };

const DAY = 86_400_000;
const KEYS = [
  'enabled',
  'dataset_id',
  'access_token',
  'test_event_code',
  'attribution_window_days',
  'qualified_lead_enabled',
] as const;

const DATASET_RE = /^\d{5,32}$/;
const TEST_CODE_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** Valida el cuerpo de un cambio de ajustes. Pura. */
export function parseSettingsPatch(
  body: unknown
): { ok: true; patch: SettingsPatch } | { ok: false; field: string } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { ok: false, field: 'body' };
  }
  const input = body as Record<string, unknown>;
  const names = Object.keys(input);
  if (
    names.length === 0 ||
    names.some((name) => !(KEYS as readonly string[]).includes(name))
  ) {
    return { ok: false, field: 'body' };
  }
  const patch: SettingsPatch = {};
  for (const key of KEYS) {
    if (!(key in input)) continue;
    const value = input[key];
    switch (key) {
      case 'enabled':
      case 'qualified_lead_enabled':
        if (typeof value !== 'boolean') return { ok: false, field: key };
        patch[key] = value;
        break;
      case 'attribution_window_days':
        if (
          typeof value !== 'number' ||
          !Number.isInteger(value) ||
          value < 1 ||
          value > 30
        ) {
          return { ok: false, field: key };
        }
        patch[key] = value;
        break;
      case 'dataset_id': {
        if (value === null) {
          patch[key] = null;
          break;
        }
        const text = typeof value === 'string' ? value.trim() : '';
        if (!DATASET_RE.test(text)) return { ok: false, field: key };
        patch[key] = text;
        break;
      }
      case 'access_token': {
        if (value === null || value === '') {
          patch[key] = null;
          break;
        }
        if (typeof value !== 'string') return { ok: false, field: key };
        const text = value.trim();
        if (text.length < 20 || text.length > 2000 || !/^\S+$/.test(text)) {
          return { ok: false, field: key };
        }
        patch[key] = text;
        break;
      }
      case 'test_event_code': {
        if (value === null || value === '') {
          patch[key] = null;
          break;
        }
        if (typeof value !== 'string') return { ok: false, field: key };
        const text = value.trim();
        if (!TEST_CODE_RE.test(text)) return { ok: false, field: key };
        patch[key] = text;
        break;
      }
    }
  }
  return { ok: true, patch };
}

async function countRecent(accountId: string, status: 'failed' | 'unknown') {
  const { count, error } = await supabaseAdminTyped()
    .from('conversion_events')
    .select('id', { count: 'exact', head: true })
    .eq('account_id', accountId)
    .eq('status', status)
    .gte('created_at', new Date(Date.now() - 7 * DAY).toISOString());
  if (error) throw error;
  return count ?? 0;
}

function viewOf(
  setup: Awaited<ReturnType<typeof loadMetaSetup>>,
  recent: MetaSettingsView['recent']
): MetaSettingsView {
  const s = setup.settings;
  return {
    whatsapp_connected: setup.problem !== 'whatsapp_missing',
    waba_id_present: setup.wabaId !== null,
    enabled: s?.enabled ?? false,
    enabled_at: s?.enabled_at ?? null,
    dataset_id: s?.dataset_id ?? null,
    dataset_source:
      s?.dataset_source === 'api' || s?.dataset_source === 'manual'
        ? s.dataset_source
        : null,
    token_source: setup.tokenSource ?? 'none',
    test_event_code: s?.test_event_code ?? null,
    attribution_window_days: s?.attribution_window_days ?? 7,
    qualified_lead_enabled: s?.qualified_lead_enabled ?? false,
    last_check_at: s?.last_check_at ?? null,
    last_check_code: s?.last_check_code ?? null,
    recent,
  };
}

export async function readMetaSettingsView(
  accountId: string
): Promise<MetaSettingsView> {
  const setup = await loadMetaSetup(accountId);
  const [failed, unknown] = await Promise.all([
    countRecent(accountId, 'failed'),
    countRecent(accountId, 'unknown'),
  ]);
  return viewOf(setup, { failed, unknown });
}

/** Lee en Meta el conjunto de datos de la cuenta y lo compara con el guardado. */
export async function checkMetaSetup(input: {
  wabaId: string;
  accessToken: string;
  datasetId: string;
  datasetSource: 'api' | 'manual';
}): Promise<SetupCheck> {
  const r = await findDataset({
    wabaId: input.wabaId,
    accessToken: input.accessToken,
  });
  if (r.ok) {
    if (r.datasetId === input.datasetId) {
      return { ok: true, code: 'ok', metaDatasetId: r.datasetId };
    }
    if (input.datasetSource === 'manual') {
      return {
        ok: true,
        code: 'ok_manual_dataset',
        metaDatasetId: r.datasetId,
      };
    }
    return { ok: false, code: 'dataset_mismatch' };
  }
  if (
    r.code === 'token_invalid' ||
    r.code === 'permission_denied' ||
    r.code === 'unreachable'
  ) {
    return { ok: false, code: r.code };
  }
  return { ok: true, code: 'ok_unverified', metaDatasetId: null };
}

/** Token de WhatsApp de la empresa, ya descifrado, o null. */
async function whatsappToken(accountId: string): Promise<string | null> {
  const { data, error } = await supabaseAdminTyped()
    .from('whatsapp_config')
    .select('access_token')
    .eq('account_id', accountId)
    .maybeSingle();
  if (error) throw error;
  if (!data?.access_token) return null;
  try {
    return decrypt(data.access_token);
  } catch {
    return null;
  }
}

type SettingsUpsert = Omit<MetaSettingsRow, 'created_at' | 'updated_at'>;

export async function saveMetaSettings(
  accountId: string,
  userId: string,
  patch: SettingsPatch
): Promise<
  | { ok: true; view: MetaSettingsView; check: SetupCheck | null }
  | { ok: false; status: 422; code: SettingsErrorCode }
> {
  const setup = await loadMetaSetup(accountId);
  const current = setup.settings;
  const now = new Date().toISOString();
  const fail = (code: SettingsErrorCode) =>
    ({ ok: false, status: 422, code }) as const;

  const next: SettingsUpsert = {
    account_id: accountId,
    enabled: current?.enabled ?? false,
    enabled_at: current?.enabled_at ?? null,
    dataset_id: current?.dataset_id ?? null,
    dataset_source: current?.dataset_source ?? null,
    access_token_encrypted: current?.access_token_encrypted ?? null,
    test_event_code: current?.test_event_code ?? null,
    attribution_window_days: current?.attribution_window_days ?? 7,
    qualified_lead_enabled: current?.qualified_lead_enabled ?? false,
    qualified_lead_enabled_at: current?.qualified_lead_enabled_at ?? null,
    last_check_at: current?.last_check_at ?? null,
    last_check_code: current?.last_check_code ?? null,
    updated_by: userId,
  };

  if ('dataset_id' in patch) {
    const value = patch.dataset_id ?? null;
    if (value === null) {
      next.dataset_id = null;
      next.dataset_source = null;
    } else if (value !== current?.dataset_id) {
      next.dataset_id = value;
      next.dataset_source = 'manual';
    }
  }
  if ('access_token' in patch) {
    next.access_token_encrypted = patch.access_token
      ? encrypt(patch.access_token)
      : null;
  }
  if ('test_event_code' in patch)
    next.test_event_code = patch.test_event_code ?? null;
  if (patch.attribution_window_days !== undefined) {
    next.attribution_window_days = patch.attribution_window_days;
  }
  if (
    patch.qualified_lead_enabled !== undefined &&
    patch.qualified_lead_enabled !== next.qualified_lead_enabled
  ) {
    next.qualified_lead_enabled = patch.qualified_lead_enabled;
    next.qualified_lead_enabled_at = patch.qualified_lead_enabled ? now : null;
  }
  if (patch.enabled === false) {
    next.enabled = false;
    next.enabled_at = null;
  }

  // El token que quedaría en uso.
  let token: string | null;
  if (typeof patch.access_token === 'string') token = patch.access_token;
  else if ('access_token' in patch) token = await whatsappToken(accountId);
  else token = setup.accessToken;

  if (typeof patch.access_token === 'string') {
    if (!setup.wabaId) {
      return fail(
        setup.problem === 'whatsapp_missing'
          ? 'whatsapp_missing'
          : 'waba_missing'
      );
    }
    const r = await findDataset({
      wabaId: setup.wabaId,
      accessToken: patch.access_token,
    });
    if (
      !r.ok &&
      (r.code === 'token_invalid' ||
        r.code === 'permission_denied' ||
        r.code === 'unreachable')
    ) {
      return fail(r.code);
    }
  }

  let check: SetupCheck | null = null;
  if (patch.enabled === true && !current?.enabled) {
    if (setup.problem === 'whatsapp_missing') return fail('whatsapp_missing');
    if (!setup.wabaId) return fail('waba_missing');
    if (!next.dataset_id || !next.dataset_source)
      return fail('dataset_missing');
    if (!token) {
      return fail(
        setup.problem === 'token_unreadable' && !('access_token' in patch)
          ? 'token_invalid'
          : 'token_missing'
      );
    }
    check = await checkMetaSetup({
      wabaId: setup.wabaId,
      accessToken: token,
      datasetId: next.dataset_id,
      datasetSource: next.dataset_source === 'api' ? 'api' : 'manual',
    });
    if (!check.ok) return fail(check.code);
    next.enabled = true;
    next.enabled_at = now;
    next.last_check_at = now;
    next.last_check_code = check.code;
  }

  if (next.enabled && next.dataset_id === null) return fail('dataset_missing');

  const { error } = await supabaseAdminTyped()
    .from('meta_conversion_settings')
    .upsert(next, { onConflict: 'account_id' });
  if (error) throw error;
  return { ok: true, view: await readMetaSettingsView(accountId), check };
}

/** Guarda el conjunto de datos que Meta devolvió. No toca el resto de columnas. */
export async function saveDataset(
  accountId: string,
  userId: string,
  datasetId: string
): Promise<MetaSettingsView> {
  const { error } = await supabaseAdminTyped()
    .from('meta_conversion_settings')
    .upsert(
      {
        account_id: accountId,
        dataset_id: datasetId,
        dataset_source: 'api',
        updated_by: userId,
      },
      { onConflict: 'account_id' }
    );
  if (error) throw error;
  return readMetaSettingsView(accountId);
}

/** Anota el resultado de la última comprobación. No toca el resto de columnas. */
export async function recordCheck(
  accountId: string,
  userId: string,
  code: string
): Promise<void> {
  const { error } = await supabaseAdminTyped()
    .from('meta_conversion_settings')
    .upsert(
      {
        account_id: accountId,
        last_check_at: new Date().toISOString(),
        last_check_code: code.slice(0, 40),
        updated_by: userId,
      },
      { onConflict: 'account_id' }
    );
  if (error) throw error;
}
