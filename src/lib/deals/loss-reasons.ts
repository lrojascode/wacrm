import { supabaseAdminTyped } from '@/lib/supabase/admin';
export const LOSS_REASON_COLUMNS =
  'id, label, allows_note, position, archived_at';
export const DEFAULT_LOSS_REASONS: Record<string, readonly string[]> = {
  es: ['Precio', 'No respondió', 'Compró en otro lado', 'Otro'],
  en: ['Price', 'No reply', 'Bought elsewhere', 'Other'],
  ko: ['가격', '응답 없음', '다른 곳에서 구매', '기타'],
};
export interface LossReason {
  id: string;
  label: string;
  allows_note: boolean;
  position: number;
  archived_at: string | null;
}
export async function listLossReasons(
  accountId: string,
  includeArchived: boolean
): Promise<LossReason[]> {
  const labels =
    DEFAULT_LOSS_REASONS[process.env.NEXT_PUBLIC_APP_LOCALE ?? 'en'] ??
    DEFAULT_LOSS_REASONS.en;
  const admin = supabaseAdminTyped();
  const seeded = await admin.rpc('seed_deal_loss_reasons', {
    p_account: accountId,
    p_labels: [...labels],
    p_with_note: labels[labels.length - 1],
  });
  if (seeded.error) throw seeded.error;
  const query = admin
    .from('deal_loss_reasons')
    .select(LOSS_REASON_COLUMNS)
    .eq('account_id', accountId)
    .order('position')
    .order('id');
  const { data, error } = await (includeArchived
    ? query
    : query.is('archived_at', null));
  if (error) throw error;
  return data ?? [];
}
export function reasonLabel(label: unknown): string | null {
  if (typeof label !== 'string') return null;
  const value = label.trim();
  return value.length >= 1 && value.length <= 60 ? value : null;
}
export function duplicateReason() {
  return Response.json(
    { error: 'Duplicate loss reason', code: 'duplicate' },
    { status: 409 }
  );
}
