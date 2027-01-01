import { NextResponse } from 'next/server';
import { withRoute } from '@/lib/auth/guard';
import {
  ALL_SEARCH_PAGE,
  CHAT_SEARCH_LIMIT,
  normalizeSearchQuery,
  searchQueryProblem,
  type MessageSearchChat,
  type MessageSearchCursor,
  type MessageSearchHit,
  type MessageSearchResponse,
} from '@/lib/inbox/message-search';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { supabaseAdminTyped } from '@/lib/supabase/admin';

import { isUuid } from '@/lib/http/uuid';
/** Lo que devuelve PostgREST para un timestamptz. Nunca se convierte a Date. */
const TIMESTAMP =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
const NO_STORE = { 'Cache-Control': 'private, no-store' };

function limited(result: Parameters<typeof rateLimitResponse>[0]) {
  const response = rateLimitResponse(result);
  response.headers.set('Cache-Control', NO_STORE['Cache-Control']);
  return response;
}

const invalid = (code: string) =>
  NextResponse.json(
    { error: 'Invalid search', code },
    { status: 400, headers: NO_STORE }
  );

/**
 * POST /api/inbox/search
 *
 * Body: { q, conversation?, cursor? }. Messages of the caller's company whose
 * text contains `q`, newest first: inside one chat, or in all of them.
 * The text searched is never logged.
 */
export const POST = withRoute(
  { minRole: 'viewer', permissions: ['conversations.read'], mobile: true },
  async (ctx, request) => {
    const { supabase, userId, accountId } = ctx;

    // 1. Límites, antes de cualquier trabajo.
    const mine = checkRateLimit(`search:${userId}`, RATE_LIMITS.search);
    if (!mine.success) return limited(mine);
    const ours = checkRateLimit(
      `search-account:${accountId}`,
      RATE_LIMITS.searchAccount
    );
    if (!ours.success) return limited(ours);

    // 2. Validación.
    const body: unknown = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return invalid('invalid_body');
    const { q, conversation, cursor } = body as Record<string, unknown>;
    if (typeof q !== 'string') return invalid('query_required');
    if (
      conversation !== undefined &&
      (typeof conversation !== 'string' || !isUuid(conversation))
    )
      return invalid('invalid_conversation');
    const query = normalizeSearchQuery(q);
    const problem = searchQueryProblem(query, conversation ? 'chat' : 'all');
    if (problem)
      return invalid(
        problem === 'too_long' ? 'query_too_long' : 'query_too_short'
      );
    let after: MessageSearchCursor | null = null;
    if (cursor !== undefined) {
      const { at, id } = (cursor ?? {}) as Record<string, unknown>;
      if (
        typeof at !== 'string' ||
        typeof id !== 'string' ||
        !TIMESTAMP.test(at) ||
        !Number.isFinite(Date.parse(at)) ||
        !isUuid(id)
      )
        return invalid('invalid_cursor');
      after = { at, id };
    }

    // 3. El chat pedido es de esta empresa (con la sesión: RLS también lo comprueba).
    if (conversation) {
      const { data, error } = await supabase
        .from('conversations')
        .select('id')
        .eq('id', conversation)
        .eq('account_id', accountId)
        .maybeSingle();
      if (error) throw error;
      if (!data)
        return NextResponse.json(
          { error: 'Conversation not found' },
          { status: 404, headers: NO_STORE }
        );
    }

    // 4. La búsqueda. La función vuelve a comprobar empresa y permiso.
    const limit = conversation ? CHAT_SEARCH_LIMIT : ALL_SEARCH_PAGE;
    const { data, error } = await supabaseAdminTyped().rpc('search_messages', {
      p_account_id: accountId,
      p_user_id: userId,
      p_query: query,
      p_limit: limit,
      ...(conversation ? { p_conversation_id: conversation } : {}),
      ...(after ? { p_cursor_at: after.at, p_cursor_id: after.id } : {}),
    });
    if (error) {
      if (error.code === '57014')
        return NextResponse.json(
          { error: 'Search timed out', code: 'search_timeout' },
          { status: 503, headers: NO_STORE }
        );
      throw error;
    }

    // 5. La fila que sobra solo dice que hay más.
    const rows = data ?? [];
    const page = rows.slice(0, limit);
    const hits: MessageSearchHit[] = page.map((row) => ({
      id: row.message_id,
      conversation_id: row.conversation_id,
      created_at: row.created_at,
      sender_type: row.sender_type as MessageSearchHit['sender_type'],
      content_type: row.content_type,
      snippet: row.snippet,
    }));
    const last = page.at(-1);
    const hasMore = rows.length > limit;

    // 6. Nombre de cada chat, con la sesión: quien no puede leer contactos no los recibe.
    let chats: MessageSearchChat[] = [];
    if (!conversation && hits.length) {
      const ids = [...new Set(hits.map((hit) => hit.conversation_id))];
      const { data: found, error: failed } = await supabase
        .from('conversations')
        .select('id, contact:contacts(name, phone)')
        .eq('account_id', accountId)
        .in('id', ids);
      if (failed) throw failed;
      chats = (found ?? []).map((row) => {
        const contact = (
          Array.isArray(row.contact) ? row.contact[0] : row.contact
        ) as { name: string | null; phone: string | null } | null | undefined;
        return {
          id: row.id as string,
          name: contact?.name ?? null,
          phone: contact?.phone ?? null,
        };
      });
    }

    const payload: MessageSearchResponse = {
      hits,
      has_more: hasMore,
      next_cursor:
        hasMore && last ? { at: last.created_at, id: last.message_id } : null,
      chats,
    };
    return NextResponse.json(payload, { headers: NO_STORE });
  }
);
