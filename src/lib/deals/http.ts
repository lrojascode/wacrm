import { isUuid } from '@/lib/http/uuid';
import type { Target } from './transitions';
export const SALES_ACCESS = {
  minRole: 'agent',
  permissions: ['pipeline.read', 'pipeline.write'],
} as const;
export type DealParams = { params: Promise<{ id: string }> };

export async function readBody(
  request: Request
): Promise<Record<string, unknown> | null> {
  const value: unknown = await request.json().catch(() => null);
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
export function badRequest(code = 'invalid_request') {
  return Response.json(
    { error: code.replaceAll('_', ' '), code },
    { status: 400 }
  );
}
export function optionalId(value: unknown): value is string | null | undefined {
  return value == null || (typeof value === 'string' && isUuid(value));
}
export function readTarget(body: Record<string, unknown>): Target | null {
  if ('deal_id' in body) {
    return !('contact_id' in body) &&
      typeof body.deal_id === 'string' &&
      isUuid(body.deal_id)
      ? { dealId: body.deal_id }
      : null;
  }
  if (
    typeof body.contact_id !== 'string' ||
    !isUuid(body.contact_id) ||
    !('expected_deal_id' in body) ||
    !optionalId(body.expected_deal_id) ||
    !optionalId(body.conversation_id)
  )
    return null;
  return {
    contactId: body.contact_id,
    expectedDealId: body.expected_deal_id ?? null,
    conversationId: body.conversation_id,
  };
}
export function readSource(value: unknown): value is 'chat' | 'board' | 'form' {
  return value === 'chat' || value === 'board' || value === 'form';
}
export function optionalNote(
  value: unknown,
  max: number
): value is string | null | undefined {
  return (
    value == null || (typeof value === 'string' && value.trim().length <= max)
  );
}
