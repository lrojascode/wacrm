import { withRoute } from '@/lib/auth/guard';
import {
  badRequest,
  optionalId,
  readBody,
  SALES_ACCESS,
  type DealParams,
} from '@/lib/deals/http';
import { dealResponse, reopenDeal } from '@/lib/deals/transitions';
import { isUuid } from '@/lib/http/uuid';

export const POST = withRoute(
  SALES_ACCESS,
  async (ctx, request, { params }: DealParams) => {
    const { id } = await params;
    const body = await readBody(request);
    if (!body || !isUuid(id)) return badRequest();
    const { request_id, stage_id, source = 'board' } = body;
    if (
      typeof request_id !== 'string' ||
      !isUuid(request_id) ||
      !optionalId(stage_id) ||
      (source !== 'board' && source !== 'form')
    )
      return badRequest();
    return dealResponse(
      await reopenDeal(ctx, {
        dealId: id,
        requestId: request_id,
        stageId: stage_id,
        source,
      })
    );
  }
);
