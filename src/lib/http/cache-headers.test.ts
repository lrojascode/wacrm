import { unstable_getResponseFromNextConfig } from 'next/experimental/testing/server';
import { describe, expect, it } from 'vitest';
import nextConfig from '../../../next.config';

const header = async (path: string, name: string) =>
  (
    await unstable_getResponseFromNextConfig({
      url: `https://app.test${path}`,
      nextConfig,
    })
  ).headers.get(name);
const cacheControl = (path: string) => header(path, 'cache-control');

describe('what a shared cache may keep', () => {
  // Both answers depend on the moment: a link counts each visit and can
  // change its destination; an invitation can be used or expire.
  it.each(['/l/promo', '/join/token-123'])(
    'never stores %s (SEC-005)',
    async (path) => {
      expect(await cacheControl(path)).toBe('private, no-store');
    }
  );

  it('keeps the rest of the rules', async () => {
    expect(await cacheControl('/login')).toContain('s-maxage=300');
    expect(await cacheControl('/inbox')).toBe('private, no-store');
    expect(await cacheControl('/api/contacts')).toBe('no-store');
  });
});

it('isolates customer attachments from the app (SEC-002)', async () => {
  expect(
    await header('/api/whatsapp/media/123', 'content-security-policy')
  ).toBe("default-src 'none'; sandbox");
  expect(await header('/inbox', 'content-security-policy')).toContain(
    "default-src 'self'"
  );
});

// The route answers with its own policy, and this file must not replace it.
it.each([
  '/api/media/chat-media/account-a/f.png',
  '/api/v1/media/flow-media/account-a/f.pdf',
])('leaves caching of %s to the route and sends no referrer', async (path) => {
  expect(await cacheControl(path)).toBeNull();
  expect(await header(path, 'referrer-policy')).toBe('no-referrer');
  expect(await header(path, 'x-content-type-options')).toBe('nosniff');
});
