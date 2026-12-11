import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveAiAttachment } from './attachments'

vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: () => 'meta-token' }))

const getMediaUrl = vi.hoisted(() => vi.fn())
vi.mock('@/lib/whatsapp/meta-api', () => ({ getMediaUrl }))

const SUPABASE = 'https://project.supabase.co'
const PDF_URL = `${SUPABASE}/storage/v1/object/public/chat-media/account-acme/123-file.pdf`
const PNG = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01)

function createDb(): SupabaseClient {
  const chain = {
    from: () => chain,
    select: () => chain,
    eq: () => chain,
    abortSignal: () => chain,
    maybeSingle: async () => ({ data: { access_token: 'encrypted' }, error: null }),
  }
  return chain as unknown as SupabaseClient
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', SUPABASE)
  vi.stubGlobal('fetch', vi.fn())
  getMediaUrl.mockReset()
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('resolveAiAttachment', () => {
  it('resolves a Meta PNG through the account token and returns verified image bytes', async () => {
    const url = 'https://lookaside.fbsbx.com/media/1200'
    getMediaUrl.mockResolvedValue({ url, mimeType: 'application/octet-stream' })
    vi.mocked(fetch).mockResolvedValue(new Response(PNG))

    const result = await resolveAiAttachment(createDb(), 'acme', {
      content_type: 'image', media_url: '/api/whatsapp/media/1200',
    })

    expect(getMediaUrl).toHaveBeenCalledWith(expect.objectContaining({
      mediaId: '1200', accessToken: 'meta-token',
    }))
    expect(fetch).toHaveBeenCalledWith(new URL(url), expect.objectContaining({
      headers: { Authorization: 'Bearer meta-token' }, redirect: 'error',
    }))
    expect(result).toEqual({ type: 'image', mediaType: 'image/png', base64: Buffer.from(PNG).toString('base64') })
  })

  it('reads a valid PDF from the configured storage account and retains the filename', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response('%PDF-1.7\nfixture'))
    const result = await resolveAiAttachment(createDb(), 'acme', {
      content_type: 'document', media_url: PDF_URL, content_text: 'receipt.pdf',
    })

    expect(fetch).toHaveBeenCalledWith(new URL(PDF_URL), expect.objectContaining({ redirect: 'error' }))
    expect(result).toMatchObject({ type: 'document', mediaType: 'application/pdf', filename: 'receipt.pdf' })
  })

  it.each([
    'https://example.com/storage/v1/object/public/chat-media/account-acme/file.pdf',
    `${SUPABASE}/storage/v1/object/public/chat-media/account-other/file.pdf`,
    `${SUPABASE}/storage/v1/object/public/another-bucket/account-acme/file.pdf`,
  ])('rejects untrusted and cross-account media without a request: %s', async (media_url) => {
    expect(await resolveAiAttachment(createDb(), 'acme', { content_type: 'document', media_url })).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('rejects a Meta media lookup pointing outside the Meta CDN', async () => {
    getMediaUrl.mockResolvedValue({ url: 'https://example.com/image.png', mimeType: 'image/png' })
    expect(await resolveAiAttachment(createDb(), 'acme', {
      content_type: 'image', media_url: '/api/whatsapp/media/1200',
    })).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('rejects oversized responses and bytes that do not match the document type', async () => {
    const row = { content_type: 'document', media_url: PDF_URL }
    vi.mocked(fetch).mockResolvedValueOnce(new Response('%PDF-1.7', {
      headers: { 'Content-Length': String(16 * 1024 * 1024 + 1) },
    }))
    vi.mocked(fetch).mockResolvedValueOnce(new Response('<html>not a PDF</html>'))
    expect(await resolveAiAttachment(createDb(), 'acme', row)).toBeNull()
    expect(await resolveAiAttachment(createDb(), 'acme', row)).toBeNull()
  })
})
