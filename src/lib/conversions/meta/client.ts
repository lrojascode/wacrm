import { metaFetch, MetaTimeoutError } from '@/lib/whatsapp/meta-api-request';
import { graphError, type MetaCallResult } from './errors';
import type { MetaEventsBody } from './payload';

/** Versión de la Graph API de esta integración. Único sitio donde se fija. */
export const META_CONVERSIONS_API_VERSION = 'v27.0';
const BASE = `https://graph.facebook.com/${META_CONVERSIONS_API_VERSION}`;

/** Fallos anteriores a conectar: la petición no salió. */
const NOT_SENT = [
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
];

const authHeader = (accessToken: string) => ({
  Authorization: `Bearer ${accessToken}`,
});

function errorCode(error: unknown): string | null {
  const e = error as { cause?: { code?: unknown }; code?: unknown } | null;
  const code = e?.cause?.code ?? e?.code;
  return typeof code === 'string' ? code : null;
}

/** Envía un evento al conjunto de datos. No lanza por fallos de red ni por respuestas de error. */
export async function postMetaEvents(args: {
  datasetId: string;
  accessToken: string;
  body: MetaEventsBody;
}): Promise<MetaCallResult> {
  const url = `${BASE}/${encodeURIComponent(args.datasetId)}/events`;
  let response: Response;
  try {
    response = await metaFetch('send', url, {
      method: 'POST',
      headers: {
        ...authHeader(args.accessToken),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(args.body),
    });
  } catch (error) {
    const code = errorCode(error);
    if (code && NOT_SENT.includes(code))
      return { kind: 'no_response', sent: 'no', cause: code };
    const cause =
      error instanceof MetaTimeoutError
        ? 'timeout'
        : (code ??
          (error instanceof Error && error.name ? error.name : 'unknown'));
    return { kind: 'no_response', sent: 'maybe', cause };
  }
  const body: unknown = await response.json().catch(() => null);
  return { kind: 'response', status: response.status, body };
}

export type DatasetResult =
  | { ok: true; datasetId: string }
  | {
      ok: false;
      code:
        | 'token_invalid'
        | 'permission_denied'
        | 'not_found'
        | 'unreachable'
        | 'rejected';
      metaCode: number | null;
      metaSubcode: number | null;
    };

function datasetIdOf(body: unknown): string | null {
  if (typeof body !== 'object' || body === null) return null;
  const b = body as { id?: unknown; data?: unknown };
  let id: unknown = b.id;
  if (typeof id !== 'string' && typeof id !== 'number') {
    id =
      Array.isArray(b.data) && b.data.length > 0
        ? (b.data[0] as { id?: unknown } | null)?.id
        : undefined;
  }
  if (typeof id !== 'string' && typeof id !== 'number') return null;
  return /^\d{5,32}$/.test(String(id)) ? String(id) : null;
}

async function datasetCall(
  kind: 'query' | 'manage',
  init: RequestInit,
  wabaId: string,
  fallback: 'not_found' | 'rejected'
): Promise<DatasetResult> {
  const url = `${BASE}/${encodeURIComponent(wabaId)}/dataset`;
  let response: Response;
  try {
    response = await metaFetch(kind, url, init);
  } catch {
    return {
      ok: false,
      code: 'unreachable',
      metaCode: null,
      metaSubcode: null,
    };
  }
  const body: unknown = await response.json().catch(() => null);
  if (response.status >= 200 && response.status <= 299) {
    const datasetId = datasetIdOf(body);
    if (datasetId) return { ok: true, datasetId };
    return { ok: false, code: fallback, metaCode: null, metaSubcode: null };
  }
  const envelope = graphError(body);
  const metaCode = envelope?.code ?? null;
  const metaSubcode = envelope?.subcode ?? null;
  const fail = (
    code: Exclude<DatasetResult, { ok: true }>['code']
  ): DatasetResult => ({
    ok: false,
    code,
    metaCode,
    metaSubcode,
  });
  if (envelope) {
    if (
      (metaCode !== null && [190, 102].includes(metaCode)) ||
      (metaCode === null && envelope.type === 'OAuthException')
    ) {
      return fail('token_invalid');
    }
    if (
      metaCode !== null &&
      (metaCode === 3 ||
        metaCode === 10 ||
        (metaCode >= 200 && metaCode <= 299))
    ) {
      return fail('permission_denied');
    }
    if (metaCode !== null && [1, 2, 4, 17, 341, 368, 613].includes(metaCode))
      return fail('unreachable');
    return fail(fallback);
  }
  if (response.status === 429 || response.status >= 500)
    return fail('unreachable');
  return fail(fallback);
}

/** Lee el conjunto de datos de la cuenta de WhatsApp. No crea nada. */
export function findDataset(args: {
  wabaId: string;
  accessToken: string;
}): Promise<DatasetResult> {
  return datasetCall(
    'query',
    { headers: authHeader(args.accessToken) },
    args.wabaId,
    'not_found'
  );
}

/** Lo crea, o devuelve el que ya tenga la cuenta. */
export function createDataset(args: {
  wabaId: string;
  accessToken: string;
}): Promise<DatasetResult> {
  return datasetCall(
    'manage',
    { method: 'POST', headers: authHeader(args.accessToken) },
    args.wabaId,
    'rejected'
  );
}
