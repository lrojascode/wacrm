import { describe, expect, it } from 'vitest';
import { quoteDbErrorCode, quoteErrorResponse } from './errors';

describe('quoteDbErrorCode', () => {
  it('reconoce el texto de un RAISE EXCEPTION de la base', () => {
    expect(quoteDbErrorCode({ code: 'P0001', message: 'quote_locked' })).toBe(
      'quote_locked'
    );
  });

  it('ignora otros errores', () => {
    expect(
      quoteDbErrorCode({ code: '23505', message: 'quote_locked' })
    ).toBeNull();
    expect(
      quoteDbErrorCode({ code: 'P0001', message: 'otra cosa' })
    ).toBeNull();
    expect(quoteDbErrorCode(null)).toBeNull();
  });
});

describe('quoteErrorResponse', () => {
  it.each([
    ['quote_invalid_price', 400],
    ['quote_too_many_lines', 400],
    ['settings_invalid', 400],
    ['product_invalid_name', 400],
    ['quote_price_locked', 403],
    ['quote_discount_limit', 403],
    ['quote_not_found', 404],
    ['quote_contact_not_found', 404],
    ['quote_locked', 409],
    ['quote_product_unavailable', 409],
    ['quote_window_closed', 409],
    ['catalog_full', 409],
    ['quote_file_too_large', 413],
    ['quote_render_failed', 500],
  ])('%s responde %i', async (code, status) => {
    const res = quoteErrorResponse(code);
    expect(res.status).toBe(status);
    expect(await res.json()).toMatchObject({ code });
  });
});
