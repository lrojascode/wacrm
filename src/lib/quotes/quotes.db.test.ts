import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from 'vitest';

import {
  admin,
  createChat,
  createCompany,
  dropCompany,
  must,
  type Company,
} from '@/test/db/harness';

import { centsToString, toCents } from './money';
import { computeTotals } from './totals';
import { DEFAULT_QUOTE_SETTINGS } from './types';

let a: Company;
let b: Company;
let n: Company;

type Payload = Record<string, unknown>;

const free = (name: string, quantity: string, unit_price: string) => ({
  product_id: null,
  name,
  quantity,
  unit_price,
});

async function save(
  company: Company,
  userId: string,
  payload: Payload,
  quote: string | null = null
) {
  return admin.rpc('save_quote_draft', {
    p_account: company.accountId,
    p_user: userId,
    p_quote: quote,
    p_payload: payload,
  });
}

/** Crea un borrador con el propietario (que puede poner precios) y devuelve su id. */
async function draftOf(
  company: Company,
  lines: unknown[],
  extra: Payload = {}
) {
  const { contactId } = await createChat(company);
  const { data, error } = await save(company, company.ownerId, {
    contact_id: contactId,
    discount_type: 'none',
    discount_value: '0',
    lines,
    ...extra,
  });
  if (error) throw new Error(error.message);
  return { id: data as string, contactId };
}

const quoteRow = async (id: string) =>
  await must(admin.from('quotes').select('*').eq('id', id).single());

const product = async (company: Company, fields: Payload = {}) =>
  (
    await must(
      admin
        .from('products')
        .insert({
          account_id: company.accountId,
          name: 'Polo básico M',
          unit_price: 10,
          currency: 'USD',
          ...fields,
        })
        .select('id')
        .single()
    )
  ).id as string;

const setSettings = (company: Company, fields: Payload) =>
  must(
    admin
      .from('quote_settings')
      .upsert({ account_id: company.accountId, ...fields })
      .select('account_id')
  );

beforeAll(async () => {
  a = await createCompany('quo-a');
  b = await createCompany('quo-b');
  n = await createCompany('quo-n');
});
afterAll(async () => {
  await dropCompany(a);
  await dropCompany(b);
  await dropCompany(n);
});
beforeEach(async () => {
  for (const c of [a, b]) {
    await admin.from('quotes').delete().eq('account_id', c.accountId);
    await admin.from('quote_settings').delete().eq('account_id', c.accountId);
    await admin.from('products').delete().eq('account_id', c.accountId);
    await admin
      .from('accounts')
      .update({ default_currency: 'USD' })
      .eq('id', c.accountId);
  }
});

describe('aritmética', () => {
  const cases: {
    name: string;
    currency?: string;
    lines: [string, string][];
    discount?: ['percent' | 'amount', string];
    tax?: string;
  }[] = [
    { name: '2 × 19.90', lines: [['2', '19.90']] },
    { name: '0.333 × 9.99', lines: [['0.333', '9.99']] },
    { name: '0.5 × 0.01', lines: [['0.5', '0.01']] },
    {
      name: '12.5 % sobre 100',
      lines: [['1', '100.00']],
      discount: ['percent', '12.5'],
    },
    {
      name: '50 % sobre 0.05',
      lines: [['1', '0.05']],
      discount: ['percent', '50'],
    },
    {
      name: 'importe mayor que el subtotal',
      lines: [['1', '100.00']],
      discount: ['amount', '150'],
    },
    {
      name: 'CLP 3 × 1990 con 10 %',
      currency: 'CLP',
      lines: [['3', '1990']],
      discount: ['percent', '10'],
    },
    {
      name: 'CLP 1 × 995 con 50 %',
      currency: 'CLP',
      lines: [['1', '995']],
      discount: ['percent', '50'],
    },
    { name: 'impuesto 18 % sobre 118', lines: [['1', '118.00']], tax: '18' },
    { name: 'impuesto 18 % sobre 100', lines: [['1', '100.00']], tax: '18' },
  ];

  test.each(cases)(
    'la base y la aplicación dan los mismos totales: $name',
    async (c) => {
      const currency = c.currency ?? 'USD';
      await admin
        .from('accounts')
        .update({ default_currency: currency })
        .eq('id', a.accountId);
      await setSettings(
        a,
        c.tax
          ? { tax_mode: 'included', tax_label: 'IGV', tax_rate: Number(c.tax) }
          : { tax_mode: 'hidden' }
      );
      const { id } = await draftOf(
        a,
        c.lines.map(([q, p], i) => free(`Línea ${i}`, q, p)),
        c.discount
          ? { discount_type: c.discount[0], discount_value: c.discount[1] }
          : {}
      );
      const row = await quoteRow(id);
      const lines = await must(
        admin
          .from('quote_lines')
          .select('*')
          .eq('quote_id', id)
          .order('position')
      );
      const t = computeTotals({
        currency,
        lines: c.lines.map(([quantity, unitPrice]) => ({
          quantity,
          unitPrice,
        })),
        discountType: c.discount?.[0] ?? 'none',
        discountValue: c.discount?.[1] ?? '0',
        taxMode: c.tax ? 'included' : 'hidden',
        taxRate: c.tax ?? '0',
      });
      const norm = (v: unknown) => centsToString(toCents(v as number));
      expect(norm(row.subtotal)).toBe(t.subtotal);
      expect(norm(row.discount_total)).toBe(t.discountTotal);
      expect(norm(row.total)).toBe(t.total);
      expect(norm(row.tax_amount)).toBe(t.taxAmount);
      expect(lines.map((l) => norm(l.line_total))).toEqual(t.lineTotals);
    }
  );
});

describe('copia del catálogo', () => {
  test('cambiar el precio del producto no cambia un borrador guardado hasta volver a guardar', async () => {
    const p = await product(a);
    const { id, contactId } = await draftOf(a, [
      { product_id: p, quantity: '1', unit_price: null },
    ]);
    await admin.from('products').update({ unit_price: 20 }).eq('id', p);
    const first = await must(
      admin.from('quote_lines').select('*').eq('quote_id', id).single()
    );
    expect(Number(first.unit_price)).toBe(10);

    const { error } = await save(
      a,
      a.ownerId,
      {
        discount_type: 'none',
        discount_value: '0',
        lines: [{ product_id: p, quantity: '1', unit_price: null }],
      },
      id
    );
    expect(error).toBeNull();
    const again = await must(
      admin.from('quote_lines').select('*').eq('quote_id', id).single()
    );
    expect(Number(again.unit_price)).toBe(20);
    expect(contactId).toBeTruthy();
  });

  test('un producto archivado no se añade, pero el que ya estaba se conserva', async () => {
    const p = await product(a);
    const { id, contactId } = await draftOf(a, [
      { product_id: p, quantity: '1', unit_price: null },
    ]);
    await admin.from('products').update({ is_active: false }).eq('id', p);

    const kept = await save(
      a,
      a.ownerId,
      {
        discount_type: 'none',
        discount_value: '0',
        lines: [{ product_id: p, quantity: '3', unit_price: null }],
      },
      id
    );
    expect(kept.error).toBeNull();
    const line = await must(
      admin.from('quote_lines').select('*').eq('quote_id', id).single()
    );
    expect(line.name).toBe('Polo básico M');
    expect(Number(line.quantity)).toBe(3);

    const fresh = await save(a, a.ownerId, {
      contact_id: contactId,
      discount_type: 'none',
      discount_value: '0',
      lines: [{ product_id: p, quantity: '1', unit_price: null }],
    });
    expect(fresh.error?.message).toBe('quote_product_unavailable');
  });

  test('borrar el producto deja la línea con su nombre y product_id nulo', async () => {
    const p = await product(a);
    const { id } = await draftOf(a, [
      { product_id: p, quantity: '1', unit_price: null },
    ]);
    await must(admin.from('products').delete().eq('id', p).select('id'));
    const line = await must(
      admin.from('quote_lines').select('*').eq('quote_id', id).single()
    );
    expect(line.product_id).toBeNull();
    expect(line.name).toBe('Polo básico M');
  });
});

describe('permisos de precio', () => {
  test('un agente no cambia el precio', async () => {
    const p = await product(a);
    const { contactId } = await createChat(a);
    const { error } = await save(a, a.members.agent.userId, {
      contact_id: contactId,
      discount_type: 'none',
      discount_value: '0',
      lines: [{ product_id: p, quantity: '1', unit_price: '5.00' }],
    });
    expect(error?.message).toBe('quote_price_locked');
  });

  test('un agente conserva el precio que puso un supervisor si no lo toca', async () => {
    const p = await product(a);
    const { id } = await (async () => {
      const { contactId } = await createChat(a);
      const r = await save(a, a.members.supervisor.userId, {
        contact_id: contactId,
        discount_type: 'none',
        discount_value: '0',
        lines: [{ product_id: p, quantity: '1', unit_price: '8.00' }],
      });
      expect(r.error).toBeNull();
      return { id: r.data as string };
    })();
    const r = await save(
      a,
      a.members.agent.userId,
      {
        discount_type: 'none',
        discount_value: '0',
        lines: [{ product_id: p, quantity: '4', unit_price: '8.00' }],
      },
      id
    );
    expect(r.error).toBeNull();
    const line = await must(
      admin.from('quote_lines').select('*').eq('quote_id', id).single()
    );
    expect(Number(line.unit_price)).toBe(8);
    expect(Number(line.quantity)).toBe(4);
  });

  test('un agente no añade una línea libre', async () => {
    const { contactId } = await createChat(a);
    const { error } = await save(a, a.members.agent.userId, {
      contact_id: contactId,
      discount_type: 'none',
      discount_value: '0',
      lines: [free('Envío', '1', '5.00')],
    });
    expect(error?.message).toBe('quote_price_locked');
  });

  test('el descuento por encima del tope se rechaza y dentro pasa', async () => {
    const p = await product(a);
    await setSettings(a, { max_discount_percent: 10 });
    const { contactId } = await createChat(a);
    const base = {
      contact_id: contactId,
      discount_type: 'percent',
      lines: [{ product_id: p, quantity: '1', unit_price: null }],
    };
    const over = await save(a, a.members.agent.userId, {
      ...base,
      discount_value: '15',
    });
    expect(over.error?.message).toBe('quote_discount_limit');
    const within = await save(a, a.members.agent.userId, {
      ...base,
      discount_value: '10',
    });
    expect(within.error).toBeNull();
  });

  test('con price_edit_min_role = agent el agente sí cambia el precio', async () => {
    const p = await product(a);
    await setSettings(a, { price_edit_min_role: 'agent' });
    const { contactId } = await createChat(a);
    const { error } = await save(a, a.members.agent.userId, {
      contact_id: contactId,
      discount_type: 'none',
      discount_value: '0',
      lines: [{ product_id: p, quantity: '1', unit_price: '5.00' }],
    });
    expect(error).toBeNull();
  });
});

describe('aislamiento', () => {
  test('no se crea con el contacto de otra empresa', async () => {
    const { contactId } = await createChat(b);
    const { error } = await save(a, a.ownerId, {
      contact_id: contactId,
      discount_type: 'none',
      discount_value: '0',
      lines: [],
    });
    expect(error?.message).toBe('quote_contact_not_found');
  });

  test('no se guarda con un producto de otra empresa', async () => {
    const foreign = await product(b);
    const { contactId } = await createChat(a);
    const { error } = await save(a, a.ownerId, {
      contact_id: contactId,
      discount_type: 'none',
      discount_value: '0',
      lines: [{ product_id: foreign, quantity: '1', unit_price: null }],
    });
    expect(error?.message).toBe('quote_product_unavailable');
  });

  test('no se edita la cotización de otra empresa', async () => {
    const { id } = await draftOf(a, [free('Envío', '1', '5.00')]);
    const { error } = await save(
      b,
      b.ownerId,
      { discount_type: 'none', discount_value: '0', lines: [] },
      id
    );
    expect(error?.message).toBe('quote_not_found');
  });

  test('con las sesiones: otra empresa no lee; un agente lee pero no escribe', async () => {
    const { id } = await draftOf(a, [free('Envío', '1', '5.00')]);

    const foreignQuotes = await b.members.owner.client
      .from('quotes')
      .select('id')
      .eq('id', id);
    expect(foreignQuotes.data).toEqual([]);
    const foreignLines = await b.members.owner.client
      .from('quote_lines')
      .select('id')
      .eq('quote_id', id);
    expect(foreignLines.data).toEqual([]);

    const agent = a.members.agent.client;
    const read = await agent.from('quotes').select('id').eq('id', id);
    expect(read.data).toHaveLength(1);
    const lines = await agent
      .from('quote_lines')
      .select('id')
      .eq('quote_id', id);
    expect(lines.data).toHaveLength(1);

    const insert = await agent
      .from('quotes')
      .insert({ account_id: a.accountId, currency: 'USD' });
    expect(insert.error).not.toBeNull();
    const update = await agent
      .from('quotes')
      .update({ note: 'x' })
      .eq('id', id)
      .select('id');
    expect(update.error !== null || update.data?.length === 0).toBe(true);
    const del = await agent.from('quotes').delete().eq('id', id).select('id');
    expect(del.error !== null || del.data?.length === 0).toBe(true);
    expect((await quoteRow(id)).note).toBeNull();
  });
});

describe('límites', () => {
  test('61 líneas → quote_too_many_lines', async () => {
    const { contactId } = await createChat(a);
    const lines = Array.from({ length: 61 }, (_, i) =>
      free(`L${i}`, '1', '1.00')
    );
    const { error } = await save(a, a.ownerId, {
      contact_id: contactId,
      discount_type: 'none',
      discount_value: '0',
      lines,
    });
    expect(error?.message).toBe('quote_too_many_lines');
  });

  test('un total que no cabe → quote_total_too_large', async () => {
    const { contactId } = await createChat(a);
    const { error } = await save(a, a.ownerId, {
      contact_id: contactId,
      discount_type: 'none',
      discount_value: '0',
      lines: [free('Grande', '999999.999', '9999999999.99')],
    });
    expect(error?.message).toBe('quote_total_too_large');
  });
});

describe('numeración', () => {
  const prepare = (company: Company, id: string) =>
    admin.rpc('prepare_quote', {
      p_account: company.accountId,
      p_quote: id,
      p_locale: 'es',
    });
  const counter = async (company: Company) =>
    (
      await admin
        .from('quote_counters')
        .select('last_number')
        .eq('account_id', company.accountId)
        .maybeSingle()
    ).data?.last_number as number | undefined;

  beforeEach(async () => {
    await admin.from('quotes').delete().eq('account_id', n.accountId);
    await admin.from('quote_counters').delete().eq('account_id', n.accountId);
    await admin.from('quote_counters').delete().eq('account_id', b.accountId);
  });

  test('empieza en 1 y sigue de uno en uno; volver a preparar no consume número', async () => {
    const first = await draftOf(n, [free('A', '1', '1.00')]);
    const second = await draftOf(n, [free('B', '1', '1.00')]);
    expect((await prepare(n, first.id)).error).toBeNull();
    expect((await prepare(n, second.id)).error).toBeNull();
    expect((await quoteRow(first.id)).number).toBe(1);
    expect((await quoteRow(second.id)).number).toBe(2);
    expect((await prepare(n, first.id)).error).toBeNull();
    expect((await quoteRow(first.id)).number).toBe(1);
    expect(await counter(n)).toBe(2);
  });

  test('cada empresa tiene su serie', async () => {
    const mine = await draftOf(n, [free('A', '1', '1.00')]);
    const theirs = await draftOf(b, [free('A', '1', '1.00')]);
    await prepare(n, mine.id);
    await prepare(b, theirs.id);
    expect((await quoteRow(mine.id)).number).toBe(1);
    expect((await quoteRow(theirs.id)).number).toBe(1);
  });

  test('veinte a la vez no repiten ni saltan número', async () => {
    const drafts = await Promise.all(
      Array.from({ length: 20 }, () => draftOf(n, [free('A', '1', '1.00')]))
    );
    const results = await Promise.all(drafts.map((d) => prepare(n, d.id)));
    for (const r of results) expect(r.error).toBeNull();
    const rows = await must(
      admin.from('quotes').select('number').eq('account_id', n.accountId)
    );
    expect(rows.map((r) => r.number as number).sort((x, y) => x - y)).toEqual(
      Array.from({ length: 20 }, (_, i) => i + 1)
    );
    expect(await counter(n)).toBe(20);
  });

  test('si la preparación falla, el número no se gasta', async () => {
    const full = await draftOf(n, [free('A', '1', '1.00')]);
    await prepare(n, full.id);
    const empty = await draftOf(n, []);
    const { error } = await prepare(n, empty.id);
    expect(error?.message).toBe('quote_empty');
    expect(await counter(n)).toBe(1);
    expect((await quoteRow(empty.id)).number).toBeNull();
  });

  test('prepare_quote fija la vigencia en horas desde la emisión', async () => {
    const d = await draftOf(n, [free('A', '1', '1.00')], {
      validity_unit: 'hours',
      validity_amount: 24,
    });
    const { data, error } = await prepare(n, d.id);
    expect(error).toBeNull();
    const row = data as { issued_at: string; valid_until: string };
    const hours =
      (Date.parse(row.valid_until) - Date.parse(row.issued_at)) / 3_600_000;
    expect(hours).toBeCloseTo(24, 1);
  });
});

describe('ciclo de los datos', () => {
  async function issued() {
    const { id, contactId } = await draftOf(a, [free('A', '1', '1.00')], {
      note: 'Nota del cliente',
    });
    await admin.rpc('prepare_quote', {
      p_account: a.accountId,
      p_quote: id,
      p_locale: 'es',
    });
    const path = `account-${a.accountId}/1-quote-1-0000000000000000.png`;
    await must(
      admin
        .from('quotes')
        .update({
          status: 'issued',
          file_path: path,
          file_format: 'image',
          customer_name: 'Ana',
        })
        .eq('id', id)
        .select('id')
    );
    return { id, contactId, path };
  }
  const jobFor = async (path: string) =>
    (
      await must(
        admin
          .from('background_jobs')
          .select('payload')
          .eq('account_id', a.accountId)
          .eq('kind', 'storage.delete')
      )
    ).filter((j) => JSON.stringify(j.payload).includes(path));

  test('borrar el contacto deja la cotización sin nombre, sin nota y sin archivo', async () => {
    const { id, contactId, path } = await issued();
    await must(
      admin.from('contacts').delete().eq('id', contactId).select('id')
    );
    const row = await quoteRow(id);
    expect(row.customer_name).toBeNull();
    expect(row.note).toBeNull();
    expect(row.file_path).toBeNull();
    expect(row.number).toBe(1);
    expect(await jobFor(path)).not.toHaveLength(0);
  });

  test('borrar la conversación quita el archivo y devuelve una issued a draft', async () => {
    const { id, path } = await issued();
    const chat = await createChat(a);
    await must(
      admin
        .from('quotes')
        .update({ conversation_id: chat.conversationId })
        .eq('id', id)
        .select('id')
    );
    await must(
      admin
        .from('conversations')
        .delete()
        .eq('id', chat.conversationId)
        .select('id')
    );
    const row = await quoteRow(id);
    expect(row.file_path).toBeNull();
    expect(row.status).toBe('draft');
    expect(await jobFor(path)).not.toHaveLength(0);
  });

  test('editar una issued anota su archivo para borrar', async () => {
    const { id, path } = await issued();
    const { error } = await save(
      a,
      a.ownerId,
      {
        discount_type: 'none',
        discount_value: '0',
        lines: [free('A', '2', '1.00')],
      },
      id
    );
    expect(error).toBeNull();
    expect(await jobFor(path)).not.toHaveLength(0);
    expect((await quoteRow(id)).file_path).toBeNull();
  });
});

describe('ajustes y vigencia', () => {
  test('los valores por defecto de la aplicación son los de la base', async () => {
    await must(
      admin
        .from('quote_settings')
        .insert({ account_id: a.accountId })
        .select('account_id')
    );
    const row = await must(
      admin
        .from('quote_settings')
        .select('*')
        .eq('account_id', a.accountId)
        .single()
    );
    const picked = Object.fromEntries(
      Object.keys(DEFAULT_QUOTE_SETTINGS).map((k) => [k, row[k]])
    );
    expect(picked).toEqual(DEFAULT_QUOTE_SETTINGS);
  });

  test('la base rechaza una vigencia fuera de rango', async () => {
    const { contactId } = await createChat(a);
    const base = {
      contact_id: contactId,
      discount_type: 'none',
      discount_value: '0',
      lines: [],
    };
    for (const v of [
      { validity_unit: 'days', validity_amount: 0 },
      { validity_unit: 'days', validity_amount: 366 },
      { validity_unit: 'hours', validity_amount: 721 },
      { validity_unit: 'weeks', validity_amount: 1 },
    ]) {
      const { error } = await save(a, a.ownerId, { ...base, ...v });
      expect(error?.message, JSON.stringify(v)).toBe('quote_invalid_validity');
    }
  });

  test('los CHECK de las tablas también la rechazan', async () => {
    const { id } = await draftOf(a, []);
    const quote = await admin
      .from('quotes')
      .update({ validity_unit: 'hours', validity_amount: 721 })
      .eq('id', id);
    expect(quote.error).not.toBeNull();
    const settings = await admin.from('quote_settings').upsert({
      account_id: a.accountId,
      validity_unit: 'hours',
      validity_amount: 721,
    });
    expect(settings.error).not.toBeNull();
  });

  test('sin vigencia en el borrador se toman los ajustes', async () => {
    await setSettings(a, { validity_unit: 'hours', validity_amount: 48 });
    const { id } = await draftOf(a, []);
    const row = await quoteRow(id);
    expect(row.validity_unit).toBe('hours');
    expect(row.validity_amount).toBe(48);
  });
});
