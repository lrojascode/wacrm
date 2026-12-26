import { describe, expect, it } from 'vitest';

import { metaMediaUrl } from './meta-media-url';

describe('direcciones de archivos de Meta', () => {
  it.each([
    'https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1',
    'https://scontent.xx.fbcdn.net/v/foto.jpg',
    'https://graph.facebook.com/x',
    'https://mmg.whatsapp.net/d/file',
  ])('acepta %s', (url) => {
    expect(metaMediaUrl(url)?.href).toBe(url);
  });

  it.each([
    'http://lookaside.fbsbx.com/file',
    'https://lookaside.fbsbx.com:8443/file',
    'https://usuario@lookaside.fbsbx.com/file',
    'https://:clave@lookaside.fbsbx.com/file',
    'https://example.com/file',
    'https://notfbsbx.com/file',
    'https://fbsbx.com.example.com/file',
    'https://127.0.0.1/file',
    'no es una url',
    '/ruta/sin/base',
  ])('rechaza %s', (url) => {
    expect(metaMediaUrl(url)).toBeNull();
  });

  it('resuelve una dirección relativa contra la actual y la vuelve a comprobar', () => {
    const base = 'https://lookaside.fbsbx.com/a/b';
    expect(metaMediaUrl('/otra', base)?.href).toBe(
      'https://lookaside.fbsbx.com/otra'
    );
    expect(metaMediaUrl('//example.com/otra', base)).toBeNull();
  });
});
