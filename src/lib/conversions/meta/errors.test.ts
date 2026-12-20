import { describe, expect, it } from 'vitest';
import {
  classifyMetaResult,
  graphError,
  storableResponse,
  type MetaCallResult,
} from './errors';

const env = (
  code: number | undefined,
  extra: Record<string, unknown> = {}
) => ({
  error: { message: 'x', ...(code === undefined ? {} : { code }), ...extra },
});
const res = (status: number, body: unknown): MetaCallResult => ({
  kind: 'response',
  status,
  body,
});

type Row = [string, MetaCallResult, Record<string, unknown>];
const rows: Row[] = [
  [
    '1 sin conectar',
    { kind: 'no_response', sent: 'no', cause: 'ECONNREFUSED' },
    { outcome: 'retry', detail: 'net:ECONNREFUSED' },
  ],
  [
    '2 pudo salir',
    { kind: 'no_response', sent: 'maybe', cause: 'timeout' },
    { outcome: 'unknown', reason: 'no_response', detail: 'net:timeout' },
  ],
  [
    '3 cero recibidos',
    res(200, { events_received: 0 }),
    { outcome: 'failed', reason: 'rejected', detail: 'events_received:0' },
  ],
  [
    '4 recibido',
    res(200, { events_received: 1, fbtrace_id: 'T' }),
    { outcome: 'sent', detail: null, trace: 'T' },
  ],
  [
    '4b 200 sin cuerpo',
    res(200, null),
    { outcome: 'sent', detail: null, trace: null },
  ],
  [
    '5 token 190',
    res(400, env(190)),
    { outcome: 'failed', reason: 'token_invalid', detail: 'meta:190' },
  ],
  [
    '5b token 102 con subcódigo',
    res(400, env(102, { error_subcode: 7 })),
    {
      outcome: 'failed',
      reason: 'token_invalid',
      detail: 'meta:102/7',
      subcode: 7,
    },
  ],
  [
    '6 OAuth sin código',
    res(400, env(undefined, { type: 'OAuthException' })),
    { outcome: 'failed', reason: 'token_invalid', detail: 'meta:oauth' },
  ],
  [
    '7 permiso 200',
    res(403, env(200)),
    { outcome: 'failed', reason: 'permission_denied', detail: 'meta:200' },
  ],
  [
    '7b permiso 10',
    res(403, env(10)),
    { outcome: 'failed', reason: 'permission_denied', detail: 'meta:10' },
  ],
  [
    '8 temporal 613',
    res(400, env(613)),
    { outcome: 'retry', detail: 'meta:613' },
  ],
  [
    '9 rechazado 100',
    res(400, env(100)),
    { outcome: 'failed', reason: 'rejected', detail: 'meta:100' },
  ],
  [
    '10 otro código 500',
    res(500, env(999)),
    { outcome: 'retry', detail: 'meta:999' },
  ],
  [
    '11 otro código 400',
    res(400, env(999)),
    { outcome: 'failed', reason: 'rejected', detail: 'meta:999' },
  ],
  ['12 429 sin sobre', res(429, 'x'), { outcome: 'retry', detail: 'http:429' }],
  [
    '13 500 sin sobre',
    res(502, null),
    { outcome: 'unknown', reason: 'no_response', detail: 'http:502' },
  ],
  [
    '14 404 sin sobre',
    res(404, null),
    { outcome: 'failed', reason: 'rejected', detail: 'http:404' },
  ],
];

describe('classifyMetaResult', () => {
  it.each(rows)('%s', (_n, result, expected) => {
    expect(classifyMetaResult(result, 'hold')).toMatchObject(expected);
  });

  it('con la política de reintentar, lo ambiguo se reintenta', () => {
    expect(classifyMetaResult(rows[1][1], 'retry').outcome).toBe('retry');
    expect(classifyMetaResult(rows[15][1], 'retry').outcome).toBe('retry');
  });

  it('por defecto no se repite solo', () => {
    expect(classifyMetaResult(rows[1][1]).outcome).toBe('unknown');
  });

  it('un error con tipo OAuth y código 100 no es un token caducado', () => {
    expect(
      classifyMetaResult(
        res(400, { error: { type: 'OAuthException', code: 100 } })
      )
    ).toMatchObject({
      outcome: 'failed',
      reason: 'rejected',
    });
  });

  it('el texto del error no decide', () => {
    const a = classifyMetaResult(
      res(400, { error: { code: 190, message: 'Session expired' } })
    );
    const b = classifyMetaResult(
      res(400, { error: { code: 190, message: 'otra cosa' } })
    );
    expect(a).toEqual(b);
  });
});

describe('graphError', () => {
  it('lee el sobre completo', () => {
    expect(
      graphError({
        error: {
          code: 190,
          error_subcode: 463,
          type: 'OAuthException',
          fbtrace_id: 'A',
        },
      })
    ).toEqual({ code: 190, subcode: 463, type: 'OAuthException', trace: 'A' });
  });
  it('sin sobre es null', () => {
    expect(graphError({})).toBeNull();
    expect(graphError(null)).toBeNull();
    expect(graphError({ error: 'texto' })).toBeNull();
  });
});

describe('storableResponse', () => {
  it('deja solo campos conocidos', () => {
    const out = storableResponse({
      events_received: 1,
      messages: [],
      fbtrace_id: 'A',
      extra: 'x',
    });
    expect(Object.keys(out!).sort()).toEqual([
      'events_received',
      'fbtrace_id',
      'messages',
    ]);
  });
  it('de un error quedan los siete campos y el mensaje se recorta', () => {
    const out = storableResponse({
      error: {
        message: 'm'.repeat(500),
        type: 'T',
        code: 1,
        error_subcode: 2,
        error_user_title: 't',
        error_user_msg: 'u',
        fbtrace_id: 'F',
        otro: 1,
      },
    }) as { error: Record<string, unknown> };
    expect(Object.keys(out.error).sort()).toEqual([
      'code',
      'error_subcode',
      'error_user_msg',
      'error_user_title',
      'fbtrace_id',
      'message',
      'type',
    ]);
    expect((out.error.message as string).length).toBeLessThanOrEqual(300);
  });
  it('lo que no es objeto da null', () => {
    expect(storableResponse('texto')).toBeNull();
  });
});
