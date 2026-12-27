// Los archivos del chat no tienen enlaces públicos (116).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client } from 'pg';
import { describe, expect, test } from 'vitest';

import { inRollback } from '@/test/db/harness';

const MIGRATION = readFileSync(
  join(process.cwd(), 'supabase/migrations/116_private_media_buckets.sql'),
  'utf8'
);

async function state(db: Client) {
  const buckets = await db.query(
    `SELECT id, public FROM storage.buckets
      WHERE id IN ('avatars', 'brand-assets', 'chat-media', 'flow-media')
      ORDER BY id`
  );
  const release = await db.query(
    `SELECT version, bundle, applied_at FROM public.schema_release
      WHERE version = '116'`
  );
  return { buckets: buckets.rows, release: release.rows };
}

const EXPECTED = [
  { id: 'avatars', public: true },
  { id: 'brand-assets', public: true },
  { id: 'chat-media', public: false },
  { id: 'flow-media', public: false },
];

describe('buckets privados', () => {
  test('chat-media y flow-media son privados; avatars y brand-assets, públicos', async () => {
    const { buckets } = await inRollback(state);
    expect(buckets).toEqual(EXPECTED);
  });

  test('aplicar la migración dos veces no cambia nada', async () => {
    await inRollback(async (db) => {
      await db.query(MIGRATION);
      const first = await state(db);
      await db.query(MIGRATION);
      expect(await state(db)).toEqual(first);
      expect(first.buckets).toEqual(EXPECTED);
      expect(first.release).toHaveLength(1);
    });
  });
});
