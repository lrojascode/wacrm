import { supabaseAdminTyped } from '@/lib/supabase/admin';
import { decrypt } from '@/lib/whatsapp/encryption';
import type { MetaSettingsRow } from '../types';

export type SetupProblem =
  | 'whatsapp_missing'
  | 'waba_missing'
  | 'dataset_missing'
  | 'token_missing'
  | 'token_unreadable';

export interface MetaSetup {
  /** Nulo si la empresa nunca guardó ajustes. */
  settings: MetaSettingsRow | null;
  wabaId: string | null;
  /** Ya descifrado. Solo en memoria: no se registra ni se devuelve por ninguna ruta. */
  accessToken: string | null;
  tokenSource: 'own' | 'whatsapp' | null;
  /** Lo primero que falta para poder enviar, o null. */
  problem: SetupProblem | null;
}

/** Lo que una empresa tiene configurado para enviar. No guarda nada en caché. */
export async function loadMetaSetup(accountId: string): Promise<MetaSetup> {
  const db = supabaseAdminTyped();
  const { data: settings, error: settingsError } = await db
    .from('meta_conversion_settings')
    .select('*')
    .eq('account_id', accountId)
    .maybeSingle();
  if (settingsError) throw settingsError;
  const { data: wa, error: waError } = await db
    .from('whatsapp_config')
    .select('waba_id, access_token')
    .eq('account_id', accountId)
    .maybeSingle();
  if (waError) throw waError;

  const wabaId = wa?.waba_id?.trim() || null;
  let accessToken: string | null = null;
  let tokenSource: MetaSetup['tokenSource'] = null;
  let unreadable = false;
  const read = (cipher: string) => {
    try {
      accessToken = decrypt(cipher);
    } catch {
      accessToken = null;
      unreadable = true;
    }
  };
  if (settings?.access_token_encrypted) {
    tokenSource = 'own';
    read(settings.access_token_encrypted);
  } else if (wa?.access_token) {
    tokenSource = 'whatsapp';
    read(wa.access_token);
  }

  let problem: SetupProblem | null = null;
  if (!wa) problem = 'whatsapp_missing';
  else if (!wabaId) problem = 'waba_missing';
  else if (!settings?.dataset_id) problem = 'dataset_missing';
  else if (unreadable) problem = 'token_unreadable';
  else if (!accessToken) problem = 'token_missing';

  return { settings, wabaId, accessToken, tokenSource, problem };
}
