// What a company's inbound files take up, as its owner sees it. Server only;
// every route that answers with this state reads it here.

import { supabaseAdminTyped } from '@/lib/supabase/admin';

import { mediaLimitBytes, mediaStore } from './media-store';

export interface InboundMediaState {
  /** The installation has a store. */
  configured: boolean;
  enabled: boolean;
  files: number;
  bytes: number;
  /** The company's share, within what the others leave free. Never below 0. */
  limitBytes: number;
  /** Did not fit in the last 30 days. */
  notSaved: number;
}

export async function inboundMediaState(
  accountId: string
): Promise<InboundMediaState> {
  const db = supabaseAdminTyped();
  const [account, usage] = await Promise.all([
    db
      .from('accounts')
      .select('save_inbound_media, media_limit_bytes')
      .eq('id', accountId)
      .single(),
    db.rpc('inbound_media_usage', { p_account: accountId }).single(),
  ]);
  if (account.error) throw account.error;
  if (usage.error) throw usage.error;

  const total = mediaLimitBytes();
  const limit = Math.min(
    account.data.media_limit_bytes ?? total,
    total - usage.data.others_bytes
  );
  return {
    configured: mediaStore() !== null,
    enabled: account.data.save_inbound_media,
    files: usage.data.files,
    bytes: usage.data.bytes,
    limitBytes: Math.max(0, limit),
    notSaved: usage.data.not_saved,
  };
}
