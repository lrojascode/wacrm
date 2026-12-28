// Meta recibe la muestra firmada; la fila guarda la dirección original.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ORIGINAL = 'https://files.example.com/muestra';
const SIGNED = 'https://files.example.com/muestra?token=t';

const state = vi.hoisted(() => ({
  written: [] as Array<Record<string, unknown>>,
  metaLink: vi.fn(),
  handle: vi.fn(),
  submit: vi.fn(),
  edit: vi.fn(),
}));

vi.mock('@/lib/storage/media-access', () => ({ metaLink: state.metaLink }));
vi.mock('@/lib/whatsapp/meta-api', () => ({
  submitMessageTemplate: state.submit,
  editMessageTemplate: state.edit,
  deleteMessageTemplate: vi.fn(),
}));
vi.mock('@/lib/whatsapp/template-header-handle', () => ({
  ensureImageHeaderHandle: state.handle,
}));
vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: () => 'token' }));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: () => {
      const query = {
        select: () => query,
        eq: () => query,
        single: async () => ({
          data: { waba_id: 'waba', access_token: 'x', meta_app_id: 'app' },
          error: null,
        }),
      };
      return query;
    },
  }),
}));

const session = () => {
  const query: Record<string, unknown> = {
    select: () => query,
    eq: () => query,
    upsert: (row: Record<string, unknown>) => {
      state.written.push(row);
      return query;
    },
    update: (row: Record<string, unknown>) => {
      state.written.push(row);
      return query;
    },
    maybeSingle: async () => ({
      data: { id: 'x', status: 'APPROVED', meta_template_id: '9' },
      error: null,
    }),
    single: async () => ({ data: {}, error: null }),
  };
  return { from: () => query };
};
vi.mock('@/lib/auth/guard', () => ({
  withRoute:
    (
      _access: unknown,
      handler: (ctx: unknown, req: Request, context: unknown) => unknown
    ) =>
    (req: Request, context: unknown) =>
      handler(
        { supabase: session(), userId: 'u', accountId: 'acme' },
        req,
        context
      ),
}));

import { PATCH } from './[id]/route';
import { POST } from './submit/route';

const body = (header_type: 'image' | 'video') => ({
  name: 'promo',
  language: 'es',
  category: 'Marketing',
  body_text: 'Hola',
  header_type,
  header_media_url: ORIGINAL,
});
const request = (header_type: 'image' | 'video') =>
  new Request('http://localhost/api/whatsapp/templates', {
    method: 'POST',
    body: JSON.stringify(body(header_type)),
  });
const ID = '11111111-1111-4111-8111-111111111111';
const routes = [
  [
    'alta',
    (kind: 'image' | 'video') => POST(request(kind)),
    () => state.submit.mock.calls[0]?.[0].payload.components,
  ],
  [
    'edición',
    (kind: 'image' | 'video') =>
      PATCH(request(kind), { params: Promise.resolve({ id: ID }) }),
    () => state.edit.mock.calls[0]?.[0].components,
  ],
] as const;

beforeEach(() => {
  state.written = [];
  state.metaLink.mockReset().mockResolvedValue(SIGNED);
  state.submit.mockReset().mockResolvedValue({ id: '1', status: 'PENDING' });
  state.edit.mockReset().mockResolvedValue({ success: true });
  state.handle
    .mockReset()
    .mockImplementation(async (payload: Record<string, unknown>) => {
      if (payload.header_type === 'image') payload.header_handle = 'handle';
    });
});

describe.each(routes)('%s de plantilla', (_name, call, components) => {
  it('el ejemplo de vídeo va firmado 7 días y la fila guarda la original', async () => {
    expect((await call('video')).status).toBe(200);
    expect(state.metaLink).toHaveBeenCalledWith(ORIGINAL, 'acme', 604_800);
    expect(components()[0].example).toEqual({ header_url: [SIGNED] });
    expect(state.written[0]).toMatchObject({ header_media_url: ORIGINAL });
  });

  it('la imagen se descarga por el enlace firmado y se guarda su identificador', async () => {
    expect((await call('image')).status).toBe(200);
    expect(state.handle.mock.calls[0][0].header_media_url).toBe(SIGNED);
    expect(state.written[0]).toMatchObject({
      header_media_url: ORIGINAL,
      header_handle: 'handle',
    });
  });

  it('si el archivo no se puede firmar responde 400 sin llamar a Meta', async () => {
    state.metaLink.mockRejectedValue(new Error('Media file not found'));
    expect((await call('video')).status).toBe(400);
    expect(state.submit).not.toHaveBeenCalled();
    expect(state.edit).not.toHaveBeenCalled();
    expect(state.written).toEqual([]);
  });
});
