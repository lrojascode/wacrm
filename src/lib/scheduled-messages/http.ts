import type { AccountContext } from '@/lib/auth/account';
import { isUuid } from '@/lib/http/uuid';
import {
  checkScheduledAt,
  floorMinute,
  scheduleBounds,
  SCHEDULED_TEXT_MAX,
  SERVER_MIN_LEAD_MS,
} from '@/lib/inbox/schedule-window';
import { canManage, findScheduled } from './store';

export const SCHEDULE_ACCESS = {
  minRole: 'agent',
  permissions: ['conversations.read', 'conversations.write'],
} as const;
export type ScheduleParams = { params: Promise<{ id: string }> };
const ISO =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

export function scheduleError(
  status: number,
  code: string,
  extra?: { latest: string }
) {
  return Response.json(
    { error: code.replaceAll('_', ' '), code, ...extra },
    { status }
  );
}
export async function scheduledInput(request: Request, creating: boolean) {
  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body))
    return scheduleError(400, 'invalid');
  const {
    conversation_id,
    content_text,
    scheduled_at,
    cancel_on_reply = creating ? true : undefined,
  } = body as Record<string, unknown>;
  if (creating && !isUuid(conversation_id))
    return scheduleError(404, 'not_found');
  if (
    typeof content_text !== 'string' ||
    typeof scheduled_at !== 'string' ||
    !ISO.test(scheduled_at) ||
    typeof cancel_on_reply !== 'boolean'
  )
    return scheduleError(400, 'invalid');
  const text = content_text.trim();
  const at = floorMinute(Date.parse(scheduled_at));
  if (!text || !Number.isFinite(at)) return scheduleError(400, 'invalid');
  if (text.length > SCHEDULED_TEXT_MAX)
    return scheduleError(400, 'text_too_long');
  return {
    conversationId: typeof conversation_id === 'string' ? conversation_id : '',
    at,
    text,
    cancelOnReply: cancel_on_reply,
  };
}
export function checkWindow(
  at: number,
  anchor: string | null,
  skipLead = false
) {
  const now = Date.now();
  const result = checkScheduledAt(at, anchor, now, {
    skipLead,
    lead: SERVER_MIN_LEAD_MS,
  });
  if (result === 'ok' && anchor) return anchor;
  if (result === 'too_late') {
    const bounds = scheduleBounds(
      anchor,
      now,
      skipLead ? 0 : SERVER_MIN_LEAD_MS
    );
    return scheduleError(
      422,
      result,
      bounds.state === 'open'
        ? { latest: new Date(bounds.latest).toISOString() }
        : undefined
    );
  }
  if (result === 'invalid' || result === 'ok')
    return scheduleError(400, 'invalid');
  const codes = {
    never: 'no_customer_message',
    expired: 'window_closed',
    closing: 'window_closing',
    too_soon: 'too_soon',
  };
  return scheduleError(422, codes[result]);
}
export async function manageableScheduled(ctx: AccountContext, id: string) {
  if (!isUuid(id)) return scheduleError(404, 'not_found');
  const found = await findScheduled(ctx.accountId, id);
  if (!found) return scheduleError(404, 'not_found');
  if (!canManage(ctx, found.row, found.assignedAgentId))
    return scheduleError(403, 'forbidden');
  return found.row;
}
