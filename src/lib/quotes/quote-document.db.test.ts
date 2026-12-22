import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import {
  admin,
  createChat,
  createCompany,
  dropCompany,
  must,
  type Company,
} from '@/test/db/harness';

let a: Company;
let b: Company;

beforeAll(async () => {
  a = await createCompany('qdoc-a');
  b = await createCompany('qdoc-b');
});
afterAll(async () => {
  await dropCompany(a);
  await dropCompany(b);
});

async function draft(company: Company) {
  const { contactId } = await createChat(company);
  const { data, error } = await admin.rpc('save_quote_draft', {
    p_account: company.accountId,
    p_user: company.ownerId,
    p_quote: null,
    p_payload: {
      contact_id: contactId,
      discount_type: 'none',
      discount_value: '0',
      lines: [
        {
          product_id: null,
          name: 'Polo básico M',
          quantity: '1',
          unit_price: '10',
        },
      ],
    },
  });
  if (error) throw new Error(error.message);
  return data as string;
}

const prepare = async (company: Company, id: string) =>
  await must(
    admin.rpc('prepare_quote', {
      p_account: company.accountId,
      p_quote: id,
      p_locale: 'es',
    })
  );

describe('set_quote_next_number', () => {
  test('la numeración empieza en el número elegido y solo sube', async () => {
    await must(
      admin.rpc('set_quote_next_number', {
        p_account: a.accountId,
        p_next: 145,
      })
    );
    const first = await prepare(a, await draft(a));
    expect(first.number).toBe(145);
    const second = await prepare(a, await draft(a));
    expect(second.number).toBe(146);

    const back = await admin.rpc('set_quote_next_number', {
      p_account: a.accountId,
      p_next: 146,
    });
    expect(back.error?.message).toBe('quote_number_used');
  });

  test('cambiar la numeración de una empresa no toca la de otra', async () => {
    const other = await prepare(b, await draft(b));
    expect(other.number).toBe(1);
  });

  test('fuera de rango: quote_invalid_number', async () => {
    const { error } = await admin.rpc('set_quote_next_number', {
      p_account: a.accountId,
      p_next: 0,
    });
    expect(error?.message).toBe('quote_invalid_number');
  });
});

describe('prepare_quote: cliente, asesor y datos de pago', () => {
  test('sin nada escrito: el contacto y el perfil; luego el nombre guardado', async () => {
    await must(
      admin
        .from('profiles')
        .update({ full_name: 'Luisa Perfil' })
        .eq('user_id', a.ownerId)
        .eq('account_id', a.accountId)
    );
    const id = await draft(a);
    const plain = await prepare(a, id);
    expect(plain.doc_settings).toMatchObject({ seller_name: 'Luisa Perfil' });

    await must(
      admin.from('quote_sellers').upsert({
        account_id: a.accountId,
        user_id: a.ownerId,
        name: 'Luisa Guardada',
      })
    );
    const saved = await prepare(a, id);
    expect(saved.doc_settings).toMatchObject({ seller_name: 'Luisa Guardada' });
  });

  test('lo escrito en el cotizador manda', async () => {
    const id = await draft(a);
    await must(
      admin
        .from('quotes')
        .update({ customer_name_input: 'Ana María', seller_name: 'Luisa E.' })
        .eq('id', id)
        .eq('account_id', a.accountId)
    );
    const named = await prepare(a, id);
    expect(named.customer_name).toBe('Ana María');
    expect(named.doc_settings).toMatchObject({ seller_name: 'Luisa E.' });
  });

  test('copia los datos de pago y el diseño de Ajustes', async () => {
    await must(
      admin.from('quote_settings').upsert({
        account_id: a.accountId,
        payment_title: 'Tienda Ejemplo',
        payment_blocks: [{ title: 'Banco Uno', body: 'Cuenta: 000-111' }],
        doc_header: 'light',
        doc_accent: '#D4A537',
      })
    );
    const doc = (await prepare(a, await draft(a))).doc_settings;
    expect(doc).toMatchObject({
      payment_title: 'Tienda Ejemplo',
      payment_blocks: [{ title: 'Banco Uno', body: 'Cuenta: 000-111' }],
      doc_header: 'light',
      doc_accent: '#D4A537',
    });
  });
});
