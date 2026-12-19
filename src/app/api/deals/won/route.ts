import { withRoute } from '@/lib/auth/guard';
import { CANONICAL_AMOUNT } from '@/lib/deals/amount';
import {
  badRequest,
  optionalNote,
  readBody,
  readSource,
  readTarget,
  SALES_ACCESS,
} from '@/lib/deals/http';
import { closeDealAsWon, dealResponse } from '@/lib/deals/transitions';
import { isUuid } from '@/lib/http/uuid';

export const POST = withRoute(SALES_ACCESS, async (ctx, request) => {
  const body = await readBody(request);
  if (!body) return badRequest();
  const { value, request_id, source, products_note, allow_recent } = body;
  if (
    typeof value !== 'string' ||
    !CANONICAL_AMOUNT.test(value) ||
    Number(value) <= 0
  )
    return badRequest('invalid_value');
  const target = readTarget(body);
  if (
    !target ||
    typeof request_id !== 'string' ||
    !isUuid(request_id) ||
    !readSource(source) ||
    !optionalNote(products_note, 500) ||
    (allow_recent !== undefined && typeof allow_recent !== 'boolean')
  )
    return badRequest();
  return dealResponse(
    await closeDealAsWon(ctx, {
      ...target,
      requestId: request_id,
      value,
      source,
      productsNote: products_note,
      allowRecent: allow_recent,
    })
  );
});
