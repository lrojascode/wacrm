import { withRoute } from '@/lib/auth/guard';
import { createDataset, findDataset } from '@/lib/conversions/meta/client';
import { loadMetaSetup } from '@/lib/conversions/meta/credentials';
import { saveDataset } from '@/lib/conversions/meta/settings';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

// Pide a Meta el conjunto de datos de la cuenta de WhatsApp Business y lo guarda.

const fail = (code: string, status = 422) =>
  Response.json({ error: 'Could not get the dataset', code }, { status });

export const POST = withRoute({ minRole: 'owner' }, async (ctx, request) => {
  const limit = checkRateLimit(
    `admin:conversions:${ctx.userId}`,
    RATE_LIMITS.adminAction
  );
  if (!limit.success) return rateLimitResponse(limit);

  const body: unknown = await request.json().catch(() => null);
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return fail('invalid', 400);
  }
  const create = (body as { create?: unknown }).create;
  if (create !== undefined && typeof create !== 'boolean') {
    return fail('invalid', 400);
  }

  const setup = await loadMetaSetup(ctx.accountId);
  if (setup.problem === 'whatsapp_missing') return fail('whatsapp_missing');
  if (!setup.wabaId) return fail('waba_missing');
  if (setup.problem === 'token_unreadable') return fail('token_invalid');
  if (!setup.accessToken) return fail('token_missing');

  const args = { wabaId: setup.wabaId, accessToken: setup.accessToken };
  const r =
    create === true ? await createDataset(args) : await findDataset(args);
  if (r.ok) {
    const settings = await saveDataset(ctx.accountId, ctx.userId, r.datasetId);
    return Response.json({ dataset_id: r.datasetId, settings });
  }
  if (create !== true && r.code === 'not_found') {
    return Response.json({ dataset_id: null, can_create: true });
  }
  return fail(r.code);
});
