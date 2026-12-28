import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sendMediaMessage, sendTemplateMessage } from './meta-api';
import type { MessageTemplate } from '@/types';

const OURS = 'https://ours.test/file';
const signed = (accountId: string, url: string) => `${url}?token=${accountId}`;
const metaLink = vi.hoisted(() => vi.fn());
vi.mock('@/lib/storage/media-access', () => ({ metaLink }));

// Capture the JSON body each helper POSTs to Meta so we can assert the
// exact payload shape per media kind without hitting the network.
interface CapturedBody {
  type?: string;
  image?: Record<string, unknown>;
  video?: Record<string, unknown>;
  document?: Record<string, unknown>;
  audio?: Record<string, unknown>;
  template?: { components?: unknown[] };
}
let captured: CapturedBody | null = null;

function okFetch() {
  return vi.fn(async (_url: string, init?: RequestInit) => {
    captured = init?.body
      ? (JSON.parse(init.body as string) as CapturedBody)
      : null;
    return {
      ok: true,
      json: async () => ({ messages: [{ id: 'wamid.TEST' }] }),
    } as Response;
  });
}

const BASE = {
  phoneNumberId: 'test-phone',
  accessToken: 'test-token',
  to: '1234567890',
  accountId: 'acme',
  link: 'https://cdn.example.com/file',
} as const;

describe('sendMediaMessage — payload shape', () => {
  beforeEach(() => {
    captured = null;
    vi.stubGlobal('fetch', okFetch());
    metaLink.mockImplementation(async (url: string, accountId: string) =>
      url.startsWith('https://ours.test/') ? signed(accountId, url) : url
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends image with a caption and no filename', async () => {
    await sendMediaMessage({
      ...BASE,
      kind: 'image',
      caption: 'hello',
      filename: 'x.png',
    });
    expect(captured?.type).toBe('image');
    expect(captured?.image).toEqual({ link: BASE.link, caption: 'hello' });
    expect(captured?.image?.filename).toBeUndefined();
  });

  it('sends document with both caption and filename', async () => {
    await sendMediaMessage({
      ...BASE,
      kind: 'document',
      caption: 'invoice',
      filename: 'invoice.pdf',
    });
    expect(captured?.type).toBe('document');
    expect(captured?.document).toEqual({
      link: BASE.link,
      caption: 'invoice',
      filename: 'invoice.pdf',
    });
  });

  it('sends audio with NO caption and NO filename (Meta rejects both)', async () => {
    await sendMediaMessage({
      ...BASE,
      kind: 'audio',
      caption: 'should be dropped',
      filename: 'voice.ogg',
    });
    expect(captured?.type).toBe('audio');
    expect(captured?.audio).toEqual({ link: BASE.link });
  });

  it('throws when no link is provided', async () => {
    await expect(
      sendMediaMessage({ ...BASE, link: '', kind: 'image' })
    ).rejects.toThrow(/requires a link/);
  });
});

describe('Meta recibe el enlace firmado', () => {
  beforeEach(() => {
    captured = null;
    vi.stubGlobal('fetch', okFetch());
    metaLink
      .mockReset()
      .mockImplementation(async (url: string, accountId: string) =>
        url.startsWith('https://ours.test/') ? signed(accountId, url) : url
      );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const template = (header_type: string, header_media_url?: string) =>
    ({
      name: 'promo',
      body_text: 'Hola',
      header_type,
      header_content: 'Hola',
      header_media_url,
    }) as MessageTemplate;
  const header = (kind: string, media: Record<string, unknown>) => ({
    type: 'header',
    parameters: [{ type: kind, [kind]: media }],
  });
  const send = (args: Partial<Parameters<typeof sendTemplateMessage>[0]>) =>
    sendTemplateMessage({ ...BASE, templateName: 'promo', ...args });

  it('en un adjunto', async () => {
    await sendMediaMessage({ ...BASE, link: OURS, kind: 'image' });
    expect(captured?.image).toEqual({ link: signed('acme', OURS) });
  });

  it('no llama a Meta si el archivo no se puede firmar', async () => {
    metaLink.mockRejectedValueOnce(new Error('Media file not found'));
    await expect(
      sendMediaMessage({ ...BASE, link: OURS, kind: 'image' })
    ).rejects.toThrow('Media file not found');
    expect(captured).toBeNull();
  });

  it.each(['image', 'video', 'document'])(
    'en la cabecera %s de la fila de la plantilla',
    async (kind) => {
      await send({ template: template(kind, OURS) });
      expect(captured?.template?.components).toEqual([
        header(kind, { link: signed('acme', OURS) }),
      ]);
    }
  );

  it('en la cabecera de la campaña, que manda sobre la de la fila', async () => {
    await send({
      template: template('image', 'https://ours.test/fila'),
      messageParams: { headerMediaUrl: OURS },
    });
    expect(captured?.template?.components).toEqual([
      header('image', { link: signed('acme', OURS) }),
    ]);
    expect(metaLink).toHaveBeenCalledTimes(1);
  });

  it('no firma con un id de Meta ni una cabecera de texto', async () => {
    await send({
      template: template('image', OURS),
      messageParams: { headerMediaId: '123' },
    });
    expect(captured?.template?.components).toEqual([
      header('image', { id: '123' }),
    ]);
    await send({ template: template('text', OURS) });
    expect(metaLink).not.toHaveBeenCalled();
  });
});
