// What a company's inbound files take up, as its owner sees it. Server only;
// every route that answers with this state reads it here.

import { pages } from '@/lib/export/paginate';
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/time-zone';
import { isUuid } from '@/lib/http/uuid';
import { supabaseAdmin, supabaseAdminTyped } from '@/lib/supabase/admin';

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
  /** Stored, with no confirmed download. */
  exportable: MediaCount;
  /** Confirmed as downloaded and still in the store. */
  exported: MediaCount;
  /** The part waiting to be confirmed. */
  open: OpenMediaExport | null;
}

export interface MediaCount {
  files: number;
  bytes: number;
}

export interface OpenMediaExport extends MediaCount {
  id: string;
  /** When the oldest and the newest of its messages arrived. */
  from: string;
  to: string;
  delivered: boolean;
}

/** Where the company's days start, for names and dates in a download. */
export async function accountTimeZone(accountId: string): Promise<string> {
  const { data, error } = await supabaseAdminTyped()
    .from('accounts')
    .select('timezone')
    .eq('id', accountId)
    .single();
  if (error) throw error;
  return data.timezone || DEFAULT_TIME_ZONE;
}

/** A part of this company, or null. */
export async function findMediaExport(accountId: string, id: string) {
  if (!isUuid(id)) return null;
  const { data, error } = await supabaseAdminTyped()
    .from('media_exports')
    .select('created_at')
    .eq('account_id', accountId)
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return data ? { createdAt: data.created_at } : null;
}

/** What is still stored of one part; `from` and `to` are null when nothing is. */
export async function mediaExportStats(accountId: string, exportId: string) {
  const stats = {
    files: 0,
    bytes: 0,
    from: null as string | null,
    to: null as string | null,
  };
  const rows = pages<{ bytes: number; messages: { created_at: string } }>(
    (first, last) =>
      supabaseAdmin()
        .from('inbound_media')
        .select('bytes, messages!inner(created_at)')
        .eq('account_id', accountId)
        .eq('export_id', exportId)
        .eq('status', 'stored')
        .order('message_id')
        .range(first, last) as unknown as PromiseLike<{
        data: { bytes: number; messages: { created_at: string } }[] | null;
        error: unknown;
      }>
  );
  for await (const page of rows) {
    for (const { bytes, messages } of page) {
      const at = messages.created_at;
      stats.files += 1;
      stats.bytes += Number(bytes);
      if (!stats.from || at < stats.from) stats.from = at;
      if (!stats.to || at > stats.to) stats.to = at;
    }
  }
  return stats;
}

/** The part not yet confirmed. A part whose chats were deleted does not count. */
export async function openMediaExport(
  accountId: string
): Promise<OpenMediaExport | null> {
  const { data, error } = await supabaseAdminTyped()
    .from('media_exports')
    .select('id, delivered_at')
    .eq('account_id', accountId)
    .is('confirmed_at', null)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const { files, bytes, from, to } = await mediaExportStats(accountId, data.id);
  if (!from || !to) return null;
  return {
    id: data.id,
    files,
    bytes,
    from,
    to,
    delivered: data.delivered_at !== null,
  };
}

export async function inboundMediaState(
  accountId: string
): Promise<InboundMediaState> {
  const db = supabaseAdminTyped();
  const [account, usage, summary, open] = await Promise.all([
    db
      .from('accounts')
      .select('save_inbound_media, media_limit_bytes')
      .eq('id', accountId)
      .single(),
    db.rpc('inbound_media_usage', { p_account: accountId }).single(),
    db.rpc('media_export_summary', { p_account: accountId }).single(),
    openMediaExport(accountId),
  ]);
  if (account.error) throw account.error;
  if (usage.error) throw usage.error;
  if (summary.error) throw summary.error;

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
    exportable: {
      files: summary.data.exportable_files,
      bytes: summary.data.exportable_bytes,
    },
    exported: {
      files: summary.data.exported_files,
      bytes: summary.data.exported_bytes,
    },
    open,
  };
}
