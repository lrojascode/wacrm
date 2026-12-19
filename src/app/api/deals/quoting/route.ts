import { withRoute } from '@/lib/auth/guard';
import {
  badRequest,
  readBody,
  readTarget,
  SALES_ACCESS,
} from '@/lib/deals/http';
import { dealResponse, setQuoting } from '@/lib/deals/transitions';

export const POST = withRoute(SALES_ACCESS, async (ctx, request) => {
  const body = await readBody(request);
  const target = body && readTarget(body);
  if (!target || !('contactId' in target)) return badRequest();
  return dealResponse(await setQuoting(ctx, target));
});
