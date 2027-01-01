import { after } from 'next/server';
import {
  isUnanswered,
  ServiceUnavailableError,
  toErrorResponse,
} from '@/lib/auth/account';
import { withRoute } from '@/lib/auth/guard';
import { canReply } from '@/lib/automations/can-reply';
import { sendAccountPush } from '@/lib/push/deliver';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { readBearerToken } from '@/lib/supabase/bearer';

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

// La app móvil no debe leer una caída de Supabase como que la persona o el chat
// no existen. La web recibe lo de siempre.
const unreachable = (request: Request, status: number) =>
  readBearerToken(request) !== null && isUnanswered(status);

export const PATCH = withRoute(
  { minRole: 'viewer', permissions: ['conversations.write'], mobile: true },
  async (
    { accountId, userId, supabase },
    request,
    { params }: { params: Promise<{ id: string }> }
  ) => {
    const { id } = await params;
    const { assignedAgentId } = ((await request.json().catch(() => null)) ??
      {}) as { assignedAgentId?: unknown };
    if (
      !UUID.test(id) ||
      (assignedAgentId !== null &&
        (typeof assignedAgentId !== 'string' || !UUID.test(assignedAgentId)))
    ) {
      return Response.json({ error: 'Invalid assignment' }, { status: 400 });
    }

    if (assignedAgentId) {
      const { data, error, status } = await supabase
        .from('profiles')
        .select('user_id')
        .eq('account_id', accountId)
        .eq('user_id', assignedAgentId)
        .maybeSingle();
      if (error && unreachable(request, status))
        return toErrorResponse(new ServiceUnavailableError());
      if (error || !data)
        return Response.json({ error: 'Assignee not found' }, { status: 404 });
      if (!(await canReply(supabaseAdmin(), accountId, assignedAgentId))) {
        return Response.json(
          { error: 'Assignee cannot reply to conversations' },
          { status: 422 }
        );
      }
    }

    const update = supabase
      .from('conversations')
      .update({ assigned_agent_id: assignedAgentId })
      .eq('account_id', accountId)
      .eq('id', id);
    const { data, error } = await (
      assignedAgentId
        ? update.or(
            `assigned_agent_id.is.null,assigned_agent_id.neq.${assignedAgentId}`
          )
        : update.not('assigned_agent_id', 'is', null)
    )
      .select('id')
      .maybeSingle();

    if (error)
      return Response.json(
        { error: 'Could not update the assignment' },
        { status: 500 }
      );
    if (!data) {
      const {
        data: existing,
        error: readError,
        status,
      } = await supabase
        .from('conversations')
        .select('assigned_agent_id')
        .eq('account_id', accountId)
        .eq('id', id)
        .maybeSingle();
      if (readError && unreachable(request, status))
        return toErrorResponse(new ServiceUnavailableError());
      if (!existing)
        return Response.json(
          { error: 'Conversation not found' },
          { status: 404 }
        );
      if (existing.assigned_agent_id !== assignedAgentId)
        return Response.json({ error: 'Assignment changed' }, { status: 409 });
    } else if (assignedAgentId && assignedAgentId !== userId) {
      after(() =>
        sendAccountPush({
          accountId,
          userIds: [assignedAgentId],
          kind: 'transfer',
          conversationId: id,
        })
      );
    }
    return new Response(null, { status: 204 });
  }
);
