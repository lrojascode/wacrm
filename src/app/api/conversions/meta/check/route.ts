import { withRoute } from '@/lib/auth/guard';
import { loadMetaSetup } from '@/lib/conversions/meta/credentials';
import { checkMetaSetup, recordCheck } from '@/lib/conversions/meta/settings';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

// Comprueba que el token lee el conjunto de datos. El resultado es el dato: siempre 200.

export const POST = withRoute({ minRole: 'owner' }, async (ctx) => {
  const limit = checkRateLimit(
    `admin:conversions:${ctx.userId}`,
    RATE_LIMITS.adminAction
  );
  if (!limit.success) return rateLimitResponse(limit);

  const setup = await loadMetaSetup(ctx.accountId);
  const datasetId = setup.settings?.dataset_id ?? null;
  if (setup.problem || !datasetId || !setup.wabaId || !setup.accessToken) {
    const code =
      setup.problem === 'token_unreadable'
        ? 'token_invalid'
        : (setup.problem ?? 'dataset_missing');
    await recordCheck(ctx.accountId, ctx.userId, code);
    return Response.json({ ok: false, code, meta_dataset_id: null });
  }
  const check = await checkMetaSetup({
    wabaId: setup.wabaId,
    accessToken: setup.accessToken,
    datasetId,
    datasetSource: setup.settings?.dataset_source === 'api' ? 'api' : 'manual',
  });
  await recordCheck(ctx.accountId, ctx.userId, check.code);
  return Response.json({
    ok: check.ok,
    code: check.code,
    meta_dataset_id: check.ok ? check.metaDatasetId : null,
  });
});
