import { dispatchDueConversions } from '@/lib/conversions/dispatch';
import { withCron } from '@/lib/observability/cron';

export const maxDuration = 60;

/** Cada minuto: anota y envía los avisos de ventas a anuncios que ya tocan. */
export const GET = withCron('conversions', () => dispatchDueConversions());
