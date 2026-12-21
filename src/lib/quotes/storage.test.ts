import { afterEach, describe, expect, test, vi } from 'vitest';

import { supabaseAdmin } from '@/lib/supabase/admin';

import { loadLogo, quoteFilename, quoteObjectPath } from './storage';

vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:54321');
vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-role-de-prueba');

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('quoteObjectPath', () => {
  test('la ruta tiene dos segmentos y un tramo aleatorio', () => {
    expect(quoteObjectPath('acc', 42, 'png', 1, 'abcd')).toBe(
      'account-acc/1-quote-42-abcd.png'
    );
    const a = quoteObjectPath('acc', 42, 'png');
    const b = quoteObjectPath('acc', 42, 'png');
    expect(a).not.toBe(b);
    expect(a.split('/')).toHaveLength(2);
    expect(a).toMatch(/^account-acc\/\d+-quote-42-[0-9a-f]{16}\.png$/);
  });
});

describe('quoteFilename', () => {
  const base = { number: 42, file_path: 'account-x/1-quote-42-aa.png' };
  test('el nombre que ve el cliente', () => {
    expect(
      quoteFilename({
        ...base,
        file_format: 'pdf',
        doc_settings: { locale: 'es' },
      })
    ).toBe('Cotizacion-0042.pdf');
    expect(
      quoteFilename({
        ...base,
        file_format: 'image',
        doc_settings: { locale: 'en', number_prefix: 'A' },
      })
    ).toBe('Quote-A-0042.png');
    expect(
      quoteFilename({
        ...base,
        file_format: 'image',
        doc_settings: { locale: 'ko' },
      })
    ).toBe('Quote-0042.png');
  });
});

describe('loadLogo', () => {
  test('ignora una URL que no es del bucket de marca', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const from = vi.spyOn(supabaseAdmin().storage, 'from');
    for (const url of [
      'https://ejemplo.invalid/logo.png',
      'data:image/png;base64,AAAA',
      'http://127.0.0.1:54321/storage/v1/object/public/chat-media/x.png',
      null,
    ]) {
      expect(await loadLogo('acc', url)).toBeNull();
    }
    expect(from).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test('devuelve null si Storage falla', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    vi.spyOn(supabaseAdmin().storage, 'from').mockImplementation(
      () =>
        ({
          download: async () => ({ data: null, error: new Error('caído') }),
        }) as never
    );
    expect(
      await loadLogo(
        'acc',
        'http://127.0.0.1:54321/storage/v1/object/public/brand-assets/acc/logo.png'
      )
    ).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
