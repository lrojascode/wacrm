import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { mediaPath, mediaRef, mediaSrc } from './media-ref';

const BASE = 'http://127.0.0.1:54321';
const SITE = 'https://crm.example.com';
const PUBLIC = `${BASE}/storage/v1/object/public`;

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', BASE);
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', SITE);
});
afterEach(() => vi.unstubAllEnvs());

const ref = { bucket: 'chat-media', path: 'account-a/1-foto.png' };

describe('mediaRef', () => {
  it.each([
    ['la URL pública', `${PUBLIC}/chat-media/account-a/1-foto.png`],
    ['la ruta propia', '/api/media/chat-media/account-a/1-foto.png'],
    [
      'la de la API pública',
      `${SITE}/api/v1/media/chat-media/account-a/1-foto.png`,
    ],
  ])('reconoce %s', (_name, url) => {
    expect(mediaRef(url)).toEqual(ref);
  });

  it('reconoce flow-media', () => {
    expect(mediaRef(`${PUBLIC}/flow-media/account-a/1.pdf`)).toEqual({
      bucket: 'flow-media',
      path: 'account-a/1.pdf',
    });
  });

  it('decodifica tildes y espacios una sola vez', () => {
    expect(
      mediaRef(`${PUBLIC}/chat-media/account-a/cotizaci%C3%B3n%20final.pdf`)
    ).toEqual({ bucket: 'chat-media', path: 'account-a/cotización final.pdf' });
    expect(mediaRef(`${PUBLIC}/chat-media/account-a/año nuevo.pdf`)).toEqual({
      bucket: 'chat-media',
      path: 'account-a/año nuevo.pdf',
    });
    expect(mediaRef(`${PUBLIC}/chat-media/account-a/100%2525.pdf`)).toEqual({
      bucket: 'chat-media',
      path: 'account-a/100%25.pdf',
    });
  });

  it('quita la consulta y el fragmento', () => {
    expect(
      mediaRef(`${PUBLIC}/chat-media/account-a/1-foto.png?v=2#page=1`)
    ).toEqual(ref);
    expect(mediaRef('/api/media/chat-media/account-a/1-foto.png#a?b')).toEqual(
      ref
    );
  });

  it.each([
    'account-a/../account-b/x.png',
    'account-a/./x.png',
    'account-a//x.png',
    'account-a/x.png/',
    'account-a/%2e%2e/x.png',
    'account-a/%2E./x.png',
    'account-a%2fx.png',
    'account-a/b%2F..%2Fx.png',
    'account-a\\x.png',
    'account-a/b%5Cx.png',
    'account-a/%09/x.png',
    'account-a/%E0%A4%A/x.png',
    'x.png',
    '',
  ])('rechaza la ruta %j', (path) => {
    expect(mediaRef(`${PUBLIC}/chat-media/${path}`)).toBeNull();
    expect(mediaRef(`/api/media/chat-media/${path}`)).toBeNull();
  });

  it.each([
    'https://otro.example.com/storage/v1/object/public/chat-media/account-a/x.png',
    'http://127.0.0.1:54322/storage/v1/object/public/chat-media/account-a/x.png',
    'https://127.0.0.1:54321/storage/v1/object/public/chat-media/account-a/x.png',
    'http://u:p@127.0.0.1:54321/storage/v1/object/public/chat-media/account-a/x.png',
    `${PUBLIC}/avatars/account-a/x.png`,
    `${PUBLIC}/brand-assets/account-a/x.png`,
    `${BASE}/storage/v1/object/sign/chat-media/account-a/x.png?token=t`,
    `${BASE}/api/v1/media/chat-media/account-a/x.png`,
    `${SITE}/api/media/avatars/account-a/x.png`,
    '/api/whatsapp/media/123',
    'no es una url',
  ])('deja como ajena %s', (url) => {
    expect(mediaRef(url)).toBeNull();
    expect(mediaSrc(url)).toBe(url);
  });

  it('sin dirección de la aplicación no reconoce la de la API pública', () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', '');
    expect(
      mediaRef(`${SITE}/api/v1/media/chat-media/account-a/1-foto.png`)
    ).toBeNull();
  });

  it('admite un Supabase bajo una ruta', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://host.example.com/sb/');
    expect(
      mediaRef(
        'https://host.example.com/sb/storage/v1/object/public/chat-media/account-a/1-foto.png'
      )
    ).toEqual(ref);
  });
});

describe('mediaPath y mediaSrc', () => {
  it('va y vuelve', () => {
    for (const path of [
      'account-a/1-foto.png',
      'account-a/año ¿nuevo? #1 100%.pdf',
      'account-a/ads/ad1',
    ]) {
      expect(mediaRef(mediaPath('chat-media', path))).toEqual({
        bucket: 'chat-media',
        path,
      });
    }
  });

  it('traduce la URL pública a la ruta propia', () => {
    expect(mediaSrc(`${PUBLIC}/chat-media/account-a/1-foto.png`)).toBe(
      '/api/media/chat-media/account-a/1-foto.png'
    );
  });
});
