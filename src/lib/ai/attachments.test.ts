import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveAiAttachment } from './attachments';

vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: () => 'meta-token' }));

const getMediaUrl = vi.hoisted(() => vi.fn());
vi.mock('@/lib/whatsapp/meta-api', () => ({ getMediaUrl }));

const copy = vi.hoisted(() => ({
  findStoredMedia: vi.fn(),
  storedMediaUrl: vi.fn(),
}));
vi.mock('@/lib/storage/inbound-media', () => copy);

const signMedia = vi.hoisted(() => vi.fn());
vi.mock('@/lib/storage/media-access', () => ({ signMedia }));

const SUPABASE = 'https://project.supabase.co';
const PDF_URL = `${SUPABASE}/storage/v1/object/public/chat-media/account-acme/123-file.pdf`;
const SIGNED = `${SUPABASE}/storage/v1/object/sign/x?token=t`;
const PNG = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01);

function createDb(): SupabaseClient {
  const chain = {
    from: () => chain,
    select: () => chain,
    eq: () => chain,
    abortSignal: () => chain,
    maybeSingle: async () => ({
      data: { access_token: 'encrypted' },
      error: null,
    }),
  };
  return chain as unknown as SupabaseClient;
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', SUPABASE);
  vi.stubGlobal('fetch', vi.fn());
  getMediaUrl.mockReset();
  copy.findStoredMedia.mockReset().mockResolvedValue(null);
  copy.storedMediaUrl.mockReset();
  signMedia.mockReset().mockResolvedValue(SIGNED);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('resolveAiAttachment', () => {
  it('resolves a Meta PNG through the account token and returns verified image bytes', async () => {
    const url = 'https://lookaside.fbsbx.com/media/1200';
    getMediaUrl.mockResolvedValue({
      url,
      mimeType: 'application/octet-stream',
    });
    vi.mocked(fetch).mockResolvedValue(new Response(PNG));

    const result = await resolveAiAttachment(createDb(), 'acme', {
      content_type: 'image',
      media_url: '/api/whatsapp/media/1200',
    });

    expect(getMediaUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        mediaId: '1200',
        accessToken: 'meta-token',
      })
    );
    expect(fetch).toHaveBeenCalledWith(
      new URL(url),
      expect.objectContaining({
        headers: { Authorization: 'Bearer meta-token' },
        redirect: 'error',
      })
    );
    expect(result).toEqual({
      type: 'image',
      mediaType: 'image/png',
      base64: Buffer.from(PNG).toString('base64'),
    });
  });

  it('reads a valid PDF from the configured storage account and retains the filename', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response('%PDF-1.7\nfixture'));
    const result = await resolveAiAttachment(createDb(), 'acme', {
      content_type: 'document',
      media_url: PDF_URL,
      content_text: 'receipt.pdf',
    });

    expect(signMedia).toHaveBeenCalledWith(
      { bucket: 'chat-media', path: 'account-acme/123-file.pdf' },
      60
    );
    expect(fetch).toHaveBeenCalledWith(
      new URL(SIGNED),
      expect.objectContaining({ redirect: 'error' })
    );
    expect(result).toMatchObject({
      type: 'document',
      mediaType: 'application/pdf',
      filename: 'receipt.pdf',
    });
  });

  it.each([
    'https://example.com/storage/v1/object/public/chat-media/account-acme/file.pdf',
    `${SUPABASE}/storage/v1/object/public/chat-media/account-other/file.pdf`,
    `${SUPABASE}/storage/v1/object/public/another-bucket/account-acme/file.pdf`,
  ])(
    'rejects untrusted and cross-account media without a request: %s',
    async (media_url) => {
      expect(
        await resolveAiAttachment(createDb(), 'acme', {
          content_type: 'document',
          media_url,
        })
      ).toBeNull();
      expect(signMedia).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['is missing', () => signMedia.mockResolvedValue(null)],
    ['cannot be signed', () => signMedia.mockRejectedValue(new Error('down'))],
  ])('leaves out a file that %s', async (_label, broken) => {
    broken();
    expect(
      await resolveAiAttachment(createDb(), 'acme', {
        content_type: 'document',
        media_url: PDF_URL,
      })
    ).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not wait for a signature past its deadline', async () => {
    signMedia.mockReturnValue(new Promise(() => {}));
    const deadline = new AbortController();
    const result = resolveAiAttachment(
      createDb(),
      'acme',
      { content_type: 'document', media_url: PDF_URL },
      deadline.signal
    );
    deadline.abort();
    expect(await result).toBeNull();
  });

  it('rejects a Meta media lookup pointing outside the Meta CDN', async () => {
    getMediaUrl.mockResolvedValue({
      url: 'https://example.com/image.png',
      mimeType: 'image/png',
    });
    expect(
      await resolveAiAttachment(createDb(), 'acme', {
        content_type: 'image',
        media_url: '/api/whatsapp/media/1200',
      })
    ).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects oversized responses and bytes that do not match the document type', async () => {
    const row = { content_type: 'document', media_url: PDF_URL };
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response('%PDF-1.7', {
        headers: { 'Content-Length': String(16 * 1024 * 1024 + 1) },
      })
    );
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response('<html>not a PDF</html>')
    );
    expect(await resolveAiAttachment(createDb(), 'acme', row)).toBeNull();
    expect(await resolveAiAttachment(createDb(), 'acme', row)).toBeNull();
  });
});

describe('resolveAiAttachment with our copy', () => {
  const COPY = 'https://store.test/files/copy?signature=x';
  const META = 'https://lookaside.fbsbx.com/media/1200';
  const row = { content_type: 'image', media_url: '/api/whatsapp/media/1200' };
  const image = {
    type: 'image',
    mediaType: 'image/png',
    base64: Buffer.from(PNG).toString('base64'),
  };
  const stored = (bytes = PNG.length) => ({
    path: 'account-acme/m',
    contentType: 'image/png',
    bytes,
  });

  beforeEach(() => {
    getMediaUrl.mockResolvedValue({ url: META, mimeType: 'image/png' });
    copy.findStoredMedia.mockResolvedValue(stored());
    copy.storedMediaUrl.mockResolvedValue(COPY);
    vi.mocked(fetch).mockImplementation(async () => new Response(PNG));
  });

  it('reads the copy without asking Meta', async () => {
    expect(await resolveAiAttachment(createDb(), 'acme', row)).toEqual(image);
    expect(copy.findStoredMedia).toHaveBeenCalledWith('acme', '1200');
    expect(getMediaUrl).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(
      new URL(COPY),
      expect.objectContaining({ redirect: 'error' })
    );
  });

  it.each([
    ['there is no copy', () => copy.findStoredMedia.mockResolvedValue(null)],
    [
      'the lookup fails',
      () => copy.findStoredMedia.mockRejectedValue(new Error('db')),
    ],
    [
      'the object is missing',
      () =>
        vi
          .mocked(fetch)
          .mockResolvedValueOnce(new Response('missing', { status: 404 })),
    ],
  ])('goes back to Meta when %s', async (_label, broken) => {
    broken();
    expect(await resolveAiAttachment(createDb(), 'acme', row)).toEqual(image);
    expect(getMediaUrl).toHaveBeenCalled();
  });

  it('does not read a copy over 16 MB', async () => {
    copy.findStoredMedia.mockResolvedValue(stored(16 * 1024 * 1024 + 1));
    expect(await resolveAiAttachment(createDb(), 'acme', row)).toBeNull();
    expect(copy.storedMediaUrl).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
});
