import { withCron } from '@/lib/observability/cron';
import { log } from '@/lib/observability/log';
import { purgeTechnicalRecords } from '@/lib/observability/retention';
import { mediaLimitBytes } from '@/lib/storage/media-store';
import { supabaseAdmin } from '@/lib/supabase/admin';

export const maxDuration = 60;

/** Daily: deletes technical records past their term. See retention.ts. */
export const GET = withCron('maintenance', async () => {
  // Copies the trigger could not write down, while Meta still has the file.
  const { data, error } = await supabaseAdmin().rpc(
    'queue_recent_inbound_media'
  );
  if (error) log.error('media.sweep_failed', { error });
  // Deletions left halfway, and files that did not fit and now do.
  const retry = await supabaseAdmin().rpc('retry_inbound_media', {
    p_total: mediaLimitBytes(),
  });
  if (retry.error) log.error('media.retry_failed', { error: retry.error });
  const purged = await purgeTechnicalRecords();
  return {
    ...purged,
    media_queued: data ?? 0,
    media_retried: retry.data ?? 0,
    failed: (purged.failed ?? 0) + (error ? 1 : 0) + (retry.error ? 1 : 0),
  };
});
