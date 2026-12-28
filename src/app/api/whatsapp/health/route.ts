import { NextResponse } from 'next/server';

import { withRoute } from '@/lib/auth/guard';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { getPhoneHealth } from '@/lib/whatsapp/phone-health-server';

/**
 * GET /api/whatsapp/health → `PhoneHealth`. A failure of Meta is a 200 with
 * `state: 'unavailable'`. Never returns the token, Meta's ids or its errors.
 */
export const GET = withRoute({ minRole: 'viewer' }, async (ctx) => {
  const limit = checkRateLimit(
    `whatsapp-health:${ctx.userId}`,
    RATE_LIMITS.whatsappHealth
  );
  if (!limit.success) return rateLimitResponse(limit);
  return NextResponse.json(await getPhoneHealth(ctx.accountId), {
    headers: { 'Cache-Control': 'private, no-store' },
  });
});
