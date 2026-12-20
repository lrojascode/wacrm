import { redactText } from '@/lib/observability/redact';
import { AMBIGUOUS_OUTCOME } from '../policy';

/** Lo que devolvió una llamada, sin interpretar. */
export type MetaCallResult =
  | { kind: 'response'; status: number; body: unknown }
  /** `sent: 'no'`: no se llegó a conectar. `'maybe'`: la petición pudo salir. */
  | { kind: 'no_response'; sent: 'no' | 'maybe'; cause: string };

export interface GraphError {
  code: number | null;
  subcode: number | null;
  type: string | null;
  trace: string | null;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const int = (value: unknown): number | null =>
  Number.isInteger(value) ? (value as number) : null;
const str = (value: unknown): string | null =>
  typeof value === 'string' ? value : null;

/** El sobre de error de la Graph API, o null si el cuerpo no lo trae. */
export function graphError(body: unknown): GraphError | null {
  if (!isObject(body) || !isObject(body.error)) return null;
  const error = body.error;
  return {
    code: int(error.code),
    subcode: int(error.error_subcode),
    type: str(error.type),
    trace: str(error.fbtrace_id),
  };
}

export type SendOutcome =
  | { outcome: 'sent'; detail: string | null; trace: string | null }
  | {
      outcome: 'retry';
      detail: string;
      code: number | null;
      subcode: number | null;
      trace: string | null;
    }
  | {
      outcome: 'failed';
      reason: 'token_invalid' | 'permission_denied' | 'rejected';
      detail: string;
      code: number | null;
      subcode: number | null;
      trace: string | null;
    }
  | { outcome: 'unknown'; reason: 'no_response'; detail: string };

const TOKEN_CODES = [190, 102];
const PERMISSION_CODES = (code: number) =>
  code === 3 || code === 10 || (code >= 200 && code <= 299);
const TEMPORARY_CODES = [1, 2, 4, 17, 341, 368, 613];

/** Clasifica la respuesta de Meta solo por códigos, nunca por el texto del mensaje. */
export function classifyMetaResult(
  result: MetaCallResult,
  onAmbiguous: 'hold' | 'retry' = AMBIGUOUS_OUTCOME
): SendOutcome {
  const ambiguous = (detail: string): SendOutcome =>
    onAmbiguous === 'hold'
      ? { outcome: 'unknown', reason: 'no_response', detail }
      : { outcome: 'retry', detail, code: null, subcode: null, trace: null };

  if (result.kind === 'no_response') {
    const detail = `net:${result.cause}`;
    if (result.sent === 'no') {
      return {
        outcome: 'retry',
        detail,
        code: null,
        subcode: null,
        trace: null,
      };
    }
    return ambiguous(detail);
  }

  const { status, body } = result;
  if (status >= 200 && status <= 299) {
    if (isObject(body) && body.events_received === 0) {
      return {
        outcome: 'failed',
        reason: 'rejected',
        detail: 'events_received:0',
        code: null,
        subcode: null,
        trace: isObject(body) ? str(body.fbtrace_id) : null,
      };
    }
    return {
      outcome: 'sent',
      detail: null,
      trace: isObject(body) ? str(body.fbtrace_id) : null,
    };
  }

  const envelope = graphError(body);
  if (!envelope) {
    if (status === 429)
      return {
        outcome: 'retry',
        detail: 'http:429',
        code: null,
        subcode: null,
        trace: null,
      };
    if (status >= 500 && status <= 599) return ambiguous(`http:${status}`);
    return {
      outcome: 'failed',
      reason: 'rejected',
      detail: `http:${status}`,
      code: null,
      subcode: null,
      trace: null,
    };
  }

  const { code, subcode, trace, type } = envelope;
  const meta = {
    code,
    subcode,
    trace,
  };
  const label =
    code === null
      ? type === 'OAuthException'
        ? 'oauth'
        : 'unknown'
      : subcode === null
        ? `${code}`
        : `${code}/${subcode}`;
  const detail = `meta:${label}`;

  if (code !== null && TOKEN_CODES.includes(code)) {
    return { outcome: 'failed', reason: 'token_invalid', detail, ...meta };
  }
  if (code === null && type === 'OAuthException') {
    return { outcome: 'failed', reason: 'token_invalid', detail, ...meta };
  }
  if (code !== null && PERMISSION_CODES(code)) {
    return { outcome: 'failed', reason: 'permission_denied', detail, ...meta };
  }
  if (code !== null && TEMPORARY_CODES.includes(code))
    return { outcome: 'retry', detail, ...meta };
  if (code === 100)
    return { outcome: 'failed', reason: 'rejected', detail, ...meta };
  if (status >= 500 && status <= 599)
    return { outcome: 'retry', detail, ...meta };
  return { outcome: 'failed', reason: 'rejected', detail, ...meta };
}

const clip = (text: string, max: number) => text.slice(0, max);

/** Lo que se guarda de la respuesta: solo campos conocidos, recortados. */
export function storableResponse(
  body: unknown
): Record<string, unknown> | null {
  if (!isObject(body)) return null;
  const out: Record<string, unknown> = {};
  if (typeof body.events_received === 'number')
    out.events_received = body.events_received;
  if (Array.isArray(body.messages)) {
    out.messages = body.messages
      .filter((m): m is string => typeof m === 'string')
      .slice(0, 10)
      .map((m) => clip(m, 300));
  }
  if (typeof body.fbtrace_id === 'string')
    out.fbtrace_id = clip(body.fbtrace_id, 200);
  if (isObject(body.error)) {
    const e = body.error;
    out.error = {
      message:
        typeof e.message === 'string' ? clip(redactText(e.message), 300) : null,
      type: str(e.type),
      code: int(e.code),
      error_subcode: int(e.error_subcode),
      error_user_title:
        typeof e.error_user_title === 'string'
          ? clip(e.error_user_title, 300)
          : null,
      error_user_msg:
        typeof e.error_user_msg === 'string'
          ? clip(redactText(e.error_user_msg), 300)
          : null,
      fbtrace_id:
        typeof e.fbtrace_id === 'string' ? clip(e.fbtrace_id, 200) : null,
    };
  }
  return out;
}
