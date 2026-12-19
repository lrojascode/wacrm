import { hasMinRole, type AccountRole } from '@/lib/auth/roles';
import { supabaseAdminTyped } from '@/lib/supabase/admin';
import { SCHEDULED_COLUMNS } from './types';

export const SCHEDULE_LEASE_SECONDS = 120;
const OPEN = ['pending', 'sending'];

export async function lastCustomerMessageAt(
  accountId: string,
  conversationId: string
): Promise<string | null> {
  const { data, error } = await supabaseAdminTyped()
    .from('messages')
    .select('created_at, conversations!inner(account_id)')
    .eq('conversation_id', conversationId)
    .eq('sender_type', 'customer')
    .eq('conversations.account_id', accountId)
    .not('created_at', 'is', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data?.created_at ?? null;
}

export async function findScheduled(accountId: string, id: string) {
  const admin = supabaseAdminTyped();
  const { data: row, error } = await admin
    .from('scheduled_messages')
    .select(SCHEDULED_COLUMNS)
    .eq('id', id)
    .eq('account_id', accountId)
    .maybeSingle();
  if (error) throw error;
  if (!row) return null;
  const { data: chat, error: chatError } = await admin
    .from('conversations')
    .select('assigned_agent_id')
    .eq('id', row.conversation_id)
    .eq('account_id', accountId)
    .maybeSingle();
  if (chatError) throw chatError;
  return chat ? { row, assignedAgentId: chat.assigned_agent_id } : null;
}

export async function countOpen(
  accountId: string,
  conversationId: string
): Promise<[number, number]> {
  const count = () =>
    supabaseAdminTyped()
      .from('scheduled_messages')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', accountId)
      .in('status', OPEN);
  const [conversation, account] = await Promise.all([
    count().eq('conversation_id', conversationId),
    count(),
  ]);
  if (conversation.error || account.error)
    throw conversation.error ?? account.error;
  return [conversation.count ?? 0, account.count ?? 0];
}

export function canManage(
  ctx: { userId: string; role: AccountRole },
  row: { created_by: string | null },
  assignedAgentId: string | null
): boolean {
  return (
    row.created_by === ctx.userId ||
    hasMinRole(ctx.role, 'supervisor') ||
    assignedAgentId === ctx.userId
  );
}
