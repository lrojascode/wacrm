// Lo que cada persona fija o marca como no leído en su bandeja, contra la base:
// es suyo, no toca los mensajes sin leer de la empresa y no cambia las páginas.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  admin,
  createChat,
  createCompany,
  dropCompany,
  inRollback,
  must,
  type Company,
} from '@/test/db/harness';
import type { InboxView } from './store';
import { viewPage } from './view-pages';

const signal = new AbortController().signal;
const everything: InboxView = {
  filter: 'all',
  queue: 'all',
  search: '',
  selectedTagIds: [],
  selectedCompany: null,
  unreplied: false,
  oldestFirst: false,
};

let a: Company;
let b: Company;
let chats: string[];
let foreign: string;

beforeAll(async () => {
  a = await createCompany('estado-a');
  b = await createCompany('estado-b');
  chats = [];
  for (let i = 0; i < 7; i++) chats.push((await createChat(a)).conversationId);
  foreign = (await createChat(b)).conversationId;
  // Horas repetidas de dos en dos: el desempate es por id.
  for (const [i, id] of chats.entries()) {
    await must(
      admin
        .from('conversations')
        .update({
          last_message_at: new Date(
            Date.UTC(2026, 10, 1, 0, Math.floor(i / 2))
          ).toISOString(),
        })
        .eq('id', id)
        .select('id')
    );
  }
}, 120_000);

afterAll(async () => {
  await dropCompany(a);
  await dropCompany(b);
});

beforeEach(async () => {
  await must(
    admin
      .from('conversation_user_state')
      .delete()
      .in('account_id', [a.accountId, b.accountId])
      .select('conversation_id')
  );
});

const set = (
  who: Company['members']['agent'],
  id: string,
  args: { p_pinned?: boolean | null; p_marked_unread?: boolean | null } = {}
) =>
  who.client.rpc('set_conversation_user_state', {
    p_conversation_id: id,
    ...args,
  });
const stateOf = async (who: Company['members']['agent']) =>
  (await who.client.rpc('inbox_user_state')).data as {
    rows: {
      conversation_id: string;
      pinned_at: string | null;
      marked_unread_at: string | null;
    }[];
  };

describe('estado personal de cada chat', () => {
  it('cada persona tiene sus fijados y sus marcas', async () => {
    const { agent, admin: boss } = a.members;
    await set(agent, chats[0], { p_pinned: true });
    await set(agent, chats[1], { p_marked_unread: true });
    const mine = await stateOf(agent);
    expect(mine.rows.map((row) => row.conversation_id).sort()).toEqual(
      [chats[0], chats[1]].sort()
    );
    expect((await stateOf(boss)).rows).toEqual([]);
    expect(
      (await boss.client.from('conversation_user_state').select('*')).data
    ).toEqual([]);
    expect((await stateOf(b.members.owner)).rows).toEqual([]);
  });

  it('la tabla solo se escribe con su operación', async () => {
    const { agent } = a.members;
    await set(agent, chats[0], { p_pinned: true });
    const before = await must(
      admin
        .from('conversation_user_state')
        .select('*')
        .eq('user_id', agent.userId)
    );
    const inserted = await agent.client.from('conversation_user_state').insert({
      account_id: a.accountId,
      user_id: agent.userId,
      conversation_id: chats[1],
      pinned_at: new Date().toISOString(),
    });
    expect(inserted.error).not.toBeNull();
    await agent.client
      .from('conversation_user_state')
      .update({ pinned_at: null })
      .eq('conversation_id', chats[0]);
    await agent.client
      .from('conversation_user_state')
      .delete()
      .eq('conversation_id', chats[0]);
    const after = await must(
      admin
        .from('conversation_user_state')
        .select('*')
        .eq('user_id', agent.userId)
    );
    expect(after).toEqual(before);
  });

  it('un chat ajeno y uno que no existe se rechazan igual', async () => {
    const { agent } = a.members;
    const alien = await set(agent, foreign, { p_pinned: true });
    const missing = await set(agent, crypto.randomUUID(), { p_pinned: true });
    expect(alien.error?.code).toBe('42501');
    expect(missing.error?.code).toBe('42501');
    expect(alien.error?.message).toBe(missing.error?.message);
    const rows = await must(
      admin
        .from('conversation_user_state')
        .select('*')
        .eq('user_id', agent.userId)
    );
    expect(rows).toEqual([]);
  });

  it('sin nada que cambiar se rechaza', async () => {
    const { error } = await set(a.members.agent, chats[0]);
    expect(error?.code).toBe('22023');
  });

  it('el sexto fijado no entra', async () => {
    const { agent } = a.members;
    const pinnedAt: string[] = [];
    for (const id of chats.slice(0, 5)) {
      const { data } = await set(agent, id, { p_pinned: true });
      expect(data.ok).toBe(true);
      pinnedAt.push(data.pinned_at);
    }
    const sixth = await set(agent, chats[5], { p_pinned: true });
    expect(sixth.data).toEqual({ ok: false, reason: 'pin_limit', limit: 5 });
    const rows = await must(
      admin
        .from('conversation_user_state')
        .select('pinned_at')
        .eq('user_id', agent.userId)
        .eq('conversation_id', chats[5])
    );
    expect(rows).toEqual([]);
    const again = await set(agent, chats[0], { p_pinned: true });
    expect(again.data.ok).toBe(true);
    expect(again.data.pinned_at).toBe(pinnedAt[0]);
    await set(agent, chats[1], { p_pinned: false });
    const swapped = await set(agent, chats[5], { p_pinned: true });
    expect(swapped.data.ok).toBe(true);
  });

  it('fijar y marcar no se pisan', async () => {
    const { agent } = a.members;
    await set(agent, chats[0], { p_pinned: true });
    const marked = await set(agent, chats[0], { p_marked_unread: true });
    expect(marked.data.pinned_at).not.toBeNull();
    expect(marked.data.marked_unread_at).not.toBeNull();
    const unpinned = await set(agent, chats[0], { p_pinned: false });
    expect(unpinned.data.pinned_at).toBeNull();
    expect(unpinned.data.marked_unread_at).toBe(marked.data.marked_unread_at);
  });

  it('marcar no cambia el contador de la empresa', async () => {
    const { agent } = a.members;
    await must(
      admin
        .from('messages')
        .insert({
          conversation_id: chats[2],
          sender_type: 'customer',
          content_type: 'text',
          content_text: 'Hola',
        })
        .select('id')
    );
    const read = () =>
      must(
        admin
          .from('conversations')
          .select('unread_count, unread_revision, updated_at')
          .eq('id', chats[2])
          .single()
      );
    const before = await read();
    expect(before.unread_count).toBe(1);
    await set(agent, chats[2], { p_marked_unread: true });
    await set(agent, chats[2], { p_marked_unread: false });
    expect(await read()).toEqual(before);
    const messages = await must(
      admin
        .from('messages')
        .select('inbox_unread')
        .eq('conversation_id', chats[2])
    );
    expect(messages.every((row) => row.inbox_unread === true)).toBe(true);
  });

  it('«sin leer» incluye lo marcado por quien pregunta', async () => {
    const { agent, admin: boss } = a.members;
    await set(agent, chats[3], { p_marked_unread: true });
    const view = { ...everything, filter: 'unread' as const };
    const mine = await viewPage(agent.client, view, null, signal);
    expect(mine.map((row) => row.id)).toContain(chats[3]);
    const theirs = await viewPage(boss.client, view, null, signal);
    expect(theirs.map((row) => row.id)).not.toContain(chats[3]);
  });

  it('las páginas no cambian con chats fijados', async () => {
    const { agent } = a.members;
    const expected = (
      await must(
        admin
          .from('conversations')
          .select('id')
          .eq('account_id', a.accountId)
          .order('last_message_at', { ascending: false, nullsFirst: false })
          .order('id', { ascending: false })
      )
    ).map((row) => row.id);
    await set(agent, expected.at(-1)!, { p_pinned: true });
    const seen: string[] = [];
    let cursor: { at: string | null; id: string } | null = null;
    for (;;) {
      const { data, error } = await agent.client.rpc('inbox_page', {
        p_limit: 2,
        p_cursor_at: cursor?.at ?? null,
        p_cursor_id: cursor?.id ?? null,
      });
      expect(error).toBeNull();
      const page = data as { id: string; last_message_at: string | null }[];
      seen.push(...page.map((row) => row.id));
      if (page.length < 2) break;
      cursor = { at: page.at(-1)!.last_message_at, id: page.at(-1)!.id };
    }
    expect(seen).toEqual(expected);
  });

  it('inbox_pinned devuelve los fijados, el último primero', async () => {
    const { agent, admin: boss } = a.members;
    await set(agent, chats[0], { p_pinned: true });
    await set(agent, chats[1], { p_pinned: true });
    const mine = await agent.client.rpc('inbox_pinned');
    expect((mine.data as { id: string }[]).map((row) => row.id)).toEqual([
      chats[1],
      chats[0],
    ]);
    expect((await boss.client.rpc('inbox_pinned')).data).toEqual([]);
  });

  it('borrar el chat borra su estado', async () => {
    const { agent } = a.members;
    const { conversationId } = await createChat(a);
    await set(agent, conversationId, { p_pinned: true });
    await must(
      admin.from('conversations').delete().eq('id', conversationId).select('id')
    );
    const rows = await must(
      admin
        .from('conversation_user_state')
        .select('conversation_id')
        .eq('conversation_id', conversationId)
    );
    expect(rows).toEqual([]);
  });

  it('sin permiso de lectura no hay estado', async () => {
    const { viewer } = a.members;
    await must(
      admin
        .from('workspace_role_permissions')
        .insert({
          account_id: a.accountId,
          role: 'viewer',
          permission: 'conversations.read',
          allowed: false,
        })
        .select()
    );
    try {
      const denied = await set(viewer, chats[0], { p_pinned: true });
      expect(denied.error?.code).toBe('42501');
      expect((await stateOf(viewer)).rows).toEqual([]);
    } finally {
      await must(
        admin
          .from('workspace_role_permissions')
          .delete()
          .eq('account_id', a.accountId)
          .eq('role', 'viewer')
          .eq('permission', 'conversations.read')
          .select()
      );
    }
  });

  it('el rol de solo lectura puede fijar', async () => {
    const { data } = await set(a.members.viewer, chats[0], { p_pinned: true });
    expect(data.ok).toBe(true);
  });

  it('al salir de la empresa se borra lo suyo', async () => {
    const { agent } = a.members;
    await inRollback(async (db) => {
      await db.query(
        `INSERT INTO public.conversation_user_state (account_id, user_id, conversation_id, pinned_at)
         VALUES ($1, $2, $3, now())`,
        [a.accountId, agent.userId, chats[0]]
      );
      await db.query(
        'UPDATE public.profiles SET account_id = $1 WHERE user_id = $2',
        [b.accountId, agent.userId]
      );
      const left = await db.query(
        'SELECT 1 FROM public.conversation_user_state WHERE user_id = $1 AND account_id = $2',
        [agent.userId, a.accountId]
      );
      expect(left.rowCount).toBe(0);
    });
  });

  it('los demás filtros de la lista no cambian', async () => {
    const { agent } = a.members;
    const filters = ['all', 'open', 'closed', 'snoozed'] as const;
    const ids = async () =>
      Promise.all(
        filters.map(async (filter) =>
          (
            await viewPage(
              agent.client,
              { ...everything, filter },
              null,
              signal
            )
          ).map((row) => row.id)
        )
      );
    const before = await ids();
    await set(agent, chats[0], { p_pinned: true });
    await set(agent, chats[1], { p_marked_unread: true });
    expect(await ids()).toEqual(before);
  });

  it('hay una sola inbox_page', async () => {
    await inRollback(async (db) => {
      const { rows } = await db.query(
        `SELECT count(*)::int AS n FROM pg_proc p
         JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public' AND p.proname = 'inbox_page'`
      );
      expect(rows[0].n).toBe(1);
    });
  });
});

describe('archivar', () => {
  const archive = (who: Company['members']['agent'], id: string, on = true) =>
    set(who, id, { p_archived: on } as never);
  const ids = async (
    who: Company['members']['agent'],
    view: Partial<InboxView> = {}
  ) =>
    (await viewPage(who.client, { ...everything, ...view }, null, signal)).map(
      (row) => row.id
    );
  const touch = (id: string, at: Date | null) =>
    must(
      admin
        .from('conversations')
        .update({ last_message_at: at?.toISOString() ?? null })
        .eq('id', id)
        .select('id')
    );

  it('el chat archivado sale de la lista y entra en «Archivados»; solo para quien archiva', async () => {
    const { agent, admin: boss } = a.members;
    const { data } = await archive(agent, chats[4]);
    expect(data.ok).toBe(true);
    expect(data.archived_at).not.toBeNull();
    expect(await ids(agent)).not.toContain(chats[4]);
    expect(await ids(agent, { filter: 'archived' as never })).toEqual([
      chats[4],
    ]);
    expect(await ids(boss)).toContain(chats[4]);
    expect(await ids(boss, { filter: 'archived' as never })).toEqual([]);
    const state = await stateOf(agent);
    expect(state.rows).toEqual([
      expect.objectContaining({ conversation_id: chats[4] }),
    ]);
  });

  it('un mensaje posterior lo devuelve a la bandeja', async () => {
    const { agent } = a.members;
    const { conversationId } = await createChat(a);
    await touch(conversationId, new Date(Date.UTC(2026, 10, 1)));
    await archive(agent, conversationId);
    expect(await ids(agent)).not.toContain(conversationId);
    await touch(conversationId, new Date(Date.now() + 60_000));
    expect(await ids(agent)).toContain(conversationId);
    expect(await ids(agent, { filter: 'archived' as never })).toEqual([]);
    // Ya no está archivado: no viaja en el estado.
    expect((await stateOf(agent)).rows).toEqual([]);
  });

  it('archivar desfija, y fijar desarchiva', async () => {
    const { agent } = a.members;
    await set(agent, chats[0], { p_pinned: true });
    const archived = await archive(agent, chats[0]);
    expect(archived.data.pinned_at).toBeNull();
    expect((await agent.client.rpc('inbox_pinned')).data).toEqual([]);
    const pinned = await set(agent, chats[0], { p_pinned: true });
    expect(pinned.data.archived_at).toBeNull();
    expect(await ids(agent)).toContain(chats[0]);
  });

  it('desarchivar lo devuelve con su marca de no leído', async () => {
    const { agent } = a.members;
    await set(agent, chats[1], { p_marked_unread: true });
    await archive(agent, chats[1]);
    expect(await ids(agent, { filter: 'unread' })).not.toContain(chats[1]);
    const back = await archive(agent, chats[1], false);
    expect(back.data.archived_at).toBeNull();
    expect(back.data.marked_unread_at).not.toBeNull();
    expect(await ids(agent, { filter: 'unread' })).toContain(chats[1]);
  });

  it('una búsqueda también encuentra los archivados', async () => {
    const { agent } = a.members;
    const { conversationId } = await createChat(a);
    await must(
      admin
        .from('conversations')
        .update({
          last_message_text: 'Pedido archivable 7731',
          last_message_at: new Date(Date.UTC(2026, 10, 1)).toISOString(),
        })
        .eq('id', conversationId)
        .select('id')
    );
    await archive(agent, conversationId);
    expect(await ids(agent, { search: 'archivable 7731' })).toEqual([
      conversationId,
    ]);
    expect(
      await ids(agent, { search: 'archivable 7731', filter: 'open' })
    ).toEqual([]);
  });

  it('un chat ajeno no se archiva', async () => {
    const alien = await archive(a.members.agent, foreign);
    expect(alien.error?.code).toBe('42501');
  });

  it('hay una sola set_conversation_user_state', async () => {
    await inRollback(async (db) => {
      const { rows } = await db.query(
        `SELECT count(*)::int AS n FROM pg_proc p
         JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public' AND p.proname = 'set_conversation_user_state'`
      );
      expect(rows[0].n).toBe(1);
    });
  });
});
