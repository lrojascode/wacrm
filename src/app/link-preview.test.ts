import { afterEach, expect, it, vi } from 'vitest';

const request = new Headers({
  'x-forwarded-host': 'crm.example.com',
  'x-forwarded-proto': 'https',
});
vi.mock('next/headers', () => ({ headers: async () => request }));
vi.mock('next/font/google', () => ({
  Inter: () => ({ variable: '' }),
  Geist_Mono: () => ({ variable: '' }),
}));
vi.mock('next-intl/server', async () => {
  const { default: es } = await import('../../messages/es.json');
  return {
    getLocale: async () => 'es',
    getMessages: async () => es,
    getTranslations:
      async (path = '') =>
      (key: string) =>
        [...path.split('.'), ...key.split('.')]
          .filter(Boolean)
          .reduce<unknown>(
            (at, part) => (at as Record<string, unknown>)[part],
            es
          ),
  };
});
vi.mock('@/lib/branding/server', () => ({ getBrand: async () => ({}) }));

afterEach(() => vi.unstubAllEnvs());

it('la descripción sale en el idioma de la instalación', async () => {
  const { generateMetadata } = await import('./layout');
  const { description, openGraph } = await generateMetadata();
  expect(description).toMatch(/^El CRM para atender WhatsApp/);
  expect(openGraph).toMatchObject({ siteName: 'CRM', locale: 'es' });
});

it('la invitación lleva su imagen con la dirección de la instalación', async () => {
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', '');
  const { generateMetadata } = await import('./join/layout');
  const metadata = await generateMetadata();
  expect(metadata.title).toBe('Invitación');
  expect(String(metadata.metadataBase)).toBe('https://crm.example.com/');
  expect(metadata.openGraph?.images).toEqual([
    expect.objectContaining({ url: '/opengraph-image', width: 1200 }),
  ]);
  // Sigue fuera de los buscadores y sin decir de dónde viene la visita.
  expect(metadata.robots).toEqual({ index: false, follow: false });
  expect(metadata.referrer).toBe('no-referrer');
});

it('con la dirección configurada, manda esa', async () => {
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://panel.example.com');
  const { generateMetadata } = await import('./join/layout');
  expect(String((await generateMetadata()).metadataBase)).toBe(
    'https://panel.example.com/'
  );
});
