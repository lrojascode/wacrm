// Las credenciales guardadas solo las lee el servidor, ni siquiera cifradas.
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import {
  admin,
  createCompany,
  dropCompany,
  must,
  type Company,
} from '@/test/db/harness';

let a: Company;
beforeAll(async () => {
  a = await createCompany('secretos');
  await must(
    admin
      .from('webhook_endpoints')
      .insert({
        account_id: a.accountId,
        created_by: a.ownerId,
        url: 'https://example.invalid/hook',
        secret: 'synthetic',
      })
      .select('id')
  );
});
afterAll(() => dropCompany(a));

const read = (table: string, columns: string) =>
  a.members.owner.client
    .from(table)
    .select(columns)
    .eq('account_id', a.accountId);

describe('con sesión de propietario', () => {
  test.each([
    ['whatsapp_config', 'access_token'],
    ['whatsapp_config', 'verify_token'],
    ['whatsapp_config', 'meta_app_secret_encrypted'],
    ['whatsapp_config', 'webhook_token'],
    ['whatsapp_config', '*'],
    ['webhook_endpoints', 'secret'],
    ['webhook_endpoints', '*'],
  ])('%s.%s no se lee', async (table, column) => {
    const { data, error } = await read(table, column);
    expect([data, error?.code]).toEqual([null, '42501']);
  });

  test('el resto de la conexión y de los webhooks sí se lee', async () => {
    const config = await must(
      read(
        'whatsapp_config',
        'id, account_id, user_id, phone_number_id, waba_id, status, connected_at, created_at, updated_at, registered_at, subscribed_apps_at, last_registration_error'
      )
    );
    expect(config).toHaveLength(1);
    const hooks = await must(
      read(
        'webhook_endpoints',
        'id, account_id, created_by, url, events, is_active, last_delivery_at, failure_count, created_at, failing_since, warned_at'
      )
    );
    expect(hooks).toHaveLength(1);
  });
});
