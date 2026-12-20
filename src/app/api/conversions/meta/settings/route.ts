import { withRoute } from '@/lib/auth/guard';
import {
  parseSettingsPatch,
  readMetaSettingsView,
  saveMetaSettings,
} from '@/lib/conversions/meta/settings';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

// Ajustes de Meta de la empresa. Solo el propietario. La respuesta nunca trae el token.

export const GET = withRoute({ minRole: 'owner' }, async (ctx) => {
  return Response.json({ settings: await readMetaSettingsView(ctx.accountId) });
});

export const PUT = withRoute({ minRole: 'owner' }, async (ctx, request) => {
  const limit = checkRateLimit(
    `admin:conversions:${ctx.userId}`,
    RATE_LIMITS.adminAction
  );
  if (!limit.success) return rateLimitResponse(limit);

  const body = await request.json().catch(() => null);
  const parsed = parseSettingsPatch(body);
  if (!parsed.ok) {
    return Response.json(
      { error: 'Invalid settings', code: 'invalid', field: parsed.field },
      { status: 400 }
    );
  }
  const result = await saveMetaSettings(
    ctx.accountId,
    ctx.userId,
    parsed.patch
  );
  if (!result.ok) {
    return Response.json(
      { error: 'Could not save', code: result.code },
      { status: result.status }
    );
  }
  return Response.json({
    settings: result.view,
    check: result.check?.code ?? null,
    meta_dataset_id: result.check?.ok ? result.check.metaDatasetId : null,
  });
});
