import { withRoute } from '@/lib/auth/guard';
import { badRequest, readBody, SALES_ACCESS } from '@/lib/deals/http';
import { dealResponse, undoDealClose } from '@/lib/deals/transitions';
import { isUuid } from '@/lib/http/uuid';

export const POST = withRoute(SALES_ACCESS, async (ctx, request) => {
  const id = (await readBody(request))?.transition_id;
  if (typeof id !== 'string' || !isUuid(id)) return badRequest();
  return dealResponse(await undoDealClose(ctx, id));
});
