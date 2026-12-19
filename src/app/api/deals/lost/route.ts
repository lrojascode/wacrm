import { withRoute } from '@/lib/auth/guard';
import {
  badRequest,
  optionalId,
  optionalNote,
  readBody,
  readSource,
  readTarget,
  SALES_ACCESS,
} from '@/lib/deals/http';
import { closeDealAsLost, dealResponse } from '@/lib/deals/transitions';
import { isUuid } from '@/lib/http/uuid';

export const POST = withRoute(SALES_ACCESS, async (ctx, request) => {
  const body = await readBody(request);
  if (!body) return badRequest();
  const { request_id, source, reason_id, reason_note } = body;
  const target = readTarget(body);
  if (
    !target ||
    typeof request_id !== 'string' ||
    !isUuid(request_id) ||
    !readSource(source) ||
    !optionalId(reason_id) ||
    !optionalNote(reason_note, 300)
  )
    return badRequest();
  return dealResponse(
    await closeDealAsLost(ctx, {
      ...target,
      requestId: request_id,
      source,
      reasonId: reason_id,
      reasonNote: reason_note,
    })
  );
});
