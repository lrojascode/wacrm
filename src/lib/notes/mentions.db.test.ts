// Menciones en notas internas (migración 099), contra la base: a quién se avisa,
// qué queda anotado y que el navegador no toca nada de esto.
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  admin,
  createChat,
  createCompany,
  dropCompany,
  inRollback,
  must,
  type Company,
} from '@/test/db/harness';

let a: Company;
let b: Company;
let chat: { contactId: string; conversationId: string };
let bareContactId: string;

beforeAll(async () => {
  a = await createCompany('mencion-a');
  b = await createCompany('mencion-b');
  chat = await createChat(a);
  // Contacto de `a` sin conversación.
  const bare = await must(
    admin
      .from('contacts')
      .insert({
        account_id: a.accountId,
        user_id: a.ownerId,
        phone: `518${Date.now().toString().slice(-8)}`,
        name: 'Contacto sin chat',
      })
      .select('id')
      .single()
  );
  bareContactId = bare.id as string;
}, 120_000);

afterAll(async () => {
  await dropCompany(a);
  await dropCompany(b);
});

/** Una nota del agente de `a`; devuelve su id. */
async function note(text = 'texto de prueba', contactId = chat.contactId) {
  const row = await must(
    admin
      .from('contact_notes')
      .insert({
        account_id: a.accountId,
        user_id: a.members.agent.userId,
        contact_id: contactId,
        note_text: text,
      })
      .select('id')
      .single()
  );
  return row.id as string;
}

interface Result {
  notified: string[];
  skipped: string[];
  conversation_id: string | null;
}

const record = (
  accountId: string,
  noteId: string,
  author: string,
  users: string[]
) =>
  admin.rpc('record_note_mentions', {
    p_account_id: accountId,
    p_note_id: noteId,
    p_author: author,
    p_user_ids: users,
  });

const author = () => a.members.agent.userId;
const noticesOf = async (userId: string) =>
  must(
    admin
      .from('notifications')
      .select('*')
      .eq('user_id', userId)
      .eq('type', 'note_mention')
  );
const mentionsOf = async (noteId: string) =>
  must(admin.from('contact_note_mentions').select('*').eq('note_id', noteId));

describe('record_note_mentions', () => {
  it('1. avisa a quien puede ver el chat', async () => {
    const id = await note();
    const target = a.members.admin.userId;
    const { data, error } = await record(a.accountId, id, author(), [target]);
    expect(error).toBeNull();
    const result = data as Result;
    expect(result.notified).toEqual([target]);
    expect(result.skipped).toEqual([]);
    expect(result.conversation_id).toBe(chat.conversationId);
    const notices = (await noticesOf(target)).filter(
      (n) => n.data?.note_id === id
    );
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      account_id: a.accountId,
      actor_user_id: author(),
      contact_id: chat.contactId,
      conversation_id: chat.conversationId,
    });
    const rows = await mentionsOf(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      account_id: a.accountId,
      contact_id: chat.contactId,
      mentioned_user_id: target,
      mentioned_by: author(),
      notification_id: notices[0].id,
    });
  });

  it('2. el aviso se entiende sin la aplicación nueva', async () => {
    const id = await note('contenido que no debe salir en el aviso');
    const target = a.members.supervisor.userId;
    await record(a.accountId, id, author(), [target]);
    const [notice] = (await noticesOf(target)).filter(
      (n) => n.data?.note_id === id
    );
    expect(notice.title).toBe('Te mencionaron en una nota');
    expect(notice.body).toContain(' te mencionó en una nota sobre ');
    expect(notice.body).not.toContain('contenido que no debe salir');
  });

  it('3. a quien escribe no se le avisa', async () => {
    const id = await note();
    const { data, error } = await record(a.accountId, id, author(), [author()]);
    expect(error).toBeNull();
    expect(data).toMatchObject({ notified: [], skipped: [] });
    expect(await mentionsOf(id)).toHaveLength(0);
    expect(
      (await noticesOf(author())).filter((n) => n.data?.note_id === id)
    ).toHaveLength(0);
  });

  it('4. alguien de otra empresa no recibe nada', async () => {
    const id = await note();
    const foreign = b.ownerId;
    const { data } = await record(a.accountId, id, author(), [foreign]);
    expect((data as Result).skipped).toEqual([foreign]);
    expect((data as Result).notified).toEqual([]);
    expect(await noticesOf(foreign)).toHaveLength(0);
    expect(await mentionsOf(id)).toHaveLength(0);
  });

  it('5. quien no puede ver el chat no recibe nada', async () => {
    const viewer = a.members.viewer.userId;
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
      const id = await note();
      const { data } = await record(a.accountId, id, author(), [viewer]);
      expect((data as Result).skipped).toEqual([viewer]);
      expect((data as Result).notified).toEqual([]);
      expect(await mentionsOf(id)).toHaveLength(0);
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
    const again = await note();
    const { data } = await record(a.accountId, again, author(), [viewer]);
    expect((data as Result).notified).toEqual([viewer]);
  });

  it('6. repetir no duplica', async () => {
    const id = await note();
    const target = a.members.admin.userId;
    await record(a.accountId, id, author(), [target]);
    await record(a.accountId, id, author(), [target]);
    expect(await mentionsOf(id)).toHaveLength(1);
    expect(
      (await noticesOf(target)).filter((n) => n.data?.note_id === id)
    ).toHaveLength(1);
  });

  it('7. más de diez se rechaza', async () => {
    const id = await note();
    const eleven = Array.from({ length: 11 }, () => randomUUID());
    const refused = await record(a.accountId, id, author(), eleven);
    expect(refused.error?.code).toBe('22023');
    expect(await mentionsOf(id)).toHaveLength(0);
    const ten = eleven.slice(0, 10);
    const ok = await record(a.accountId, id, author(), ten);
    expect(ok.error).toBeNull();
    expect((ok.data as Result).skipped.slice().sort()).toEqual(
      ten.slice().sort()
    );
    expect((ok.data as Result).notified).toEqual([]);
  });

  it('8. la nota de otra empresa no vale', async () => {
    const id = await note();
    const { error } = await record(b.accountId, id, b.ownerId, [
      b.members.admin.userId,
    ]);
    expect(error?.code).toBe('22023');
  });

  it('9. un contacto sin conversación', async () => {
    const id = await note('sin chat', bareContactId);
    const target = a.members.admin.userId;
    const { data } = await record(a.accountId, id, author(), [target]);
    expect((data as Result).conversation_id).toBeNull();
    const [notice] = (await noticesOf(target)).filter(
      (n) => n.data?.note_id === id
    );
    expect(notice.conversation_id).toBeNull();
    expect(notice.contact_id).toBe(bareContactId);
  });

  it('10. borrar la nota borra la mención y el aviso', async () => {
    const id = await note();
    const target = a.members.admin.userId;
    await record(a.accountId, id, author(), [target]);
    expect(await mentionsOf(id)).toHaveLength(1);
    await must(
      a.members.agent.client
        .from('contact_notes')
        .delete()
        .eq('id', id)
        .select('id')
    );
    expect(await mentionsOf(id)).toHaveLength(0);
    expect(
      (await noticesOf(target)).filter((n) => n.data?.note_id === id)
    ).toHaveLength(0);
  });

  it('11. borrar el aviso conserva la mención', async () => {
    const id = await note();
    const target = a.members.admin.userId;
    await record(a.accountId, id, author(), [target]);
    const [notice] = (await noticesOf(target)).filter(
      (n) => n.data?.note_id === id
    );
    await must(
      admin.from('notifications').delete().eq('id', notice.id).select('id')
    );
    const rows = await mentionsOf(id);
    expect(rows).toHaveLength(1);
    expect(rows[0].notification_id).toBeNull();
  });

  it('12. el navegador no lee ni escribe menciones', async () => {
    const id = await note();
    const target = a.members.admin.userId;
    await record(a.accountId, id, author(), [target]);
    const { client } = a.members.agent;
    const read = await client.from('contact_note_mentions').select('*');
    expect(read.error ? true : read.data).toEqual(read.error ? true : []);
    const write = await client.from('contact_note_mentions').insert({
      account_id: a.accountId,
      note_id: id,
      contact_id: chat.contactId,
      mentioned_user_id: a.members.supervisor.userId,
    });
    expect(write.error).not.toBeNull();
    const rec = await client.rpc('record_note_mentions', {
      p_account_id: a.accountId,
      p_note_id: id,
      p_author: author(),
      p_user_ids: [target],
    });
    expect(rec.error).not.toBeNull();
    const who = await client.rpc('mentionable_members', {
      p_account_id: a.accountId,
      p_user_ids: [target],
    });
    expect(who.error).not.toBeNull();
  });

  it('13. quien pierde contacts.read deja de leer el aviso', async () => {
    const viewer = a.members.viewer;
    const id = await note();
    await record(a.accountId, id, author(), [viewer.userId]);
    const query = () =>
      viewer.client
        .from('notifications')
        .select('id')
        .eq('type', 'note_mention')
        .eq('data->>note_id', id);
    expect((await query()).data).toHaveLength(1);
    await must(
      admin
        .from('workspace_role_permissions')
        .insert({
          account_id: a.accountId,
          role: 'viewer',
          permission: 'contacts.read',
          allowed: false,
        })
        .select()
    );
    try {
      expect((await query()).data).toEqual([]);
    } finally {
      await must(
        admin
          .from('workspace_role_permissions')
          .delete()
          .eq('account_id', a.accountId)
          .eq('role', 'viewer')
          .eq('permission', 'contacts.read')
          .select()
      );
    }
  });

  it('14. el CHECK conserva los tipos de otras migraciones', async () => {
    const dir = join(process.cwd(), 'supabase/migrations');
    const file = readdirSync(dir).find((f) => f.endsWith('_note_mentions.sql'));
    expect(file).toBeDefined();
    const sql = readFileSync(join(dir, file as string), 'utf8');
    await inRollback(async (db) => {
      const definition = async () =>
        (
          await db.query(
            `select pg_get_constraintdef(oid) as d from pg_constraint
             where conrelid = 'public.notifications'::regclass
               and conname = 'notifications_type_check'`
          )
        ).rows[0].d as string;
      // Los tipos que haya ahora, sin `note_mention`, más uno de otro plan.
      const types = [...(await definition()).matchAll(/'([a-z0-9_]+)'::text/g)]
        .map((m) => m[1])
        .filter((t) => t !== 'note_mention');
      types.push('tipo_de_otro_plan');
      // Los avisos de los casos anteriores no caben en ese CHECK.
      await db.query(
        `delete from public.notifications where type = 'note_mention'`
      );
      await db.query(
        'alter table public.notifications drop constraint notifications_type_check'
      );
      await db.query(
        `alter table public.notifications add constraint notifications_type_check check (type in (${types
          .map((t) => `'${t}'`)
          .join(', ')}))`
      );
      await db.query(sql);
      const first = await definition();
      expect(first).toContain("'tipo_de_otro_plan'");
      expect(first).toContain("'note_mention'");
      await db.query(sql);
      expect(await definition()).toBe(first);
    });
  });

  it('15. mentionable_members', async () => {
    const members = Object.values(a.members).map((m) => m.userId);
    const { data, error } = await admin.rpc('mentionable_members', {
      p_account_id: a.accountId,
      p_user_ids: [...members, b.ownerId],
    });
    expect(error).toBeNull();
    const ids = data as string[];
    expect(ids).not.toContain(b.ownerId);
    expect(ids.slice().sort()).toEqual(members.slice().sort());
    const empty = await admin.rpc('mentionable_members', {
      p_account_id: a.accountId,
      p_user_ids: [],
    });
    expect(empty.data).toEqual([]);
  });
});
