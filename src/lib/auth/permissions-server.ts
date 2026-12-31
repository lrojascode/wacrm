import {
  ForbiddenError,
  isUnanswered,
  requireRole,
  ServiceUnavailableError,
  type AccountContext,
} from '@/lib/auth/account';
import type { WorkspacePermission } from './permissions';

export async function hasAccountPermission(
  ctx: AccountContext,
  permission: WorkspacePermission
): Promise<boolean> {
  const { data, error, status } = await ctx.supabase.rpc(
    'has_account_permission',
    {
      target_account_id: ctx.accountId,
      target_permission: permission,
    }
  );
  if (error && isUnanswered(status)) throw new ServiceUnavailableError();
  if (error) throw error;
  return data === true;
}

export async function assertAccountPermission(
  ctx: AccountContext,
  permission: WorkspacePermission
): Promise<void> {
  if (!(await hasAccountPermission(ctx, permission))) {
    throw new ForbiddenError('Insufficient workspace permissions');
  }
}

export async function requirePermission(
  permission: WorkspacePermission
): Promise<AccountContext> {
  const ctx = await requireRole('viewer');
  await assertAccountPermission(ctx, permission);
  return ctx;
}
