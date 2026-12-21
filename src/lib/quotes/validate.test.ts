import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isOwnProductImage } from './validate';

const BASE = 'http://127.0.0.1:54321';
const own = `${BASE}/storage/v1/object/public/chat-media/account-a/`;

describe('isOwnProductImage', () => {
  beforeEach(() => vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', BASE));
  afterEach(() => vi.unstubAllEnvs());

  it('acepta una foto de la carpeta de la empresa', () => {
    expect(isOwnProductImage(`${own}1-polo.png`, 'a')).toBe(true);
  });

  it('rechaza la carpeta de otra empresa', () => {
    expect(
      isOwnProductImage(
        `${BASE}/storage/v1/object/public/chat-media/account-b/1-polo.png`,
        'a'
      )
    ).toBe(false);
  });

  it('rechaza una ruta que sale de la carpeta de la empresa', () => {
    expect(isOwnProductImage(`${own}../account-b/1.png`, 'a')).toBe(false);
    expect(isOwnProductImage(`${own}%2e%2e/account-b/1.png`, 'a')).toBe(false);
    expect(isOwnProductImage(`${own}..%2Faccount-b%2F1.png`, 'a')).toBe(false);
  });

  it('rechaza otro dominio', () => {
    expect(isOwnProductImage('https://ejemplo.invalid/a.png', 'a')).toBe(false);
  });
});
