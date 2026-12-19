import { supabaseAdminTyped } from '@/lib/supabase/admin';

export async function schedulerRunning(now = Date.now()): Promise<boolean> {
  if (process.env.NODE_ENV !== 'production') return true;
  const { data, error } = await supabaseAdminTyped()
    .from('cron_heartbeats')
    .select('last_run_at')
    .eq('name', 'scheduled-messages')
    .maybeSingle();
  if (error) throw error;
  return Boolean(
    data?.last_run_at && now - Date.parse(data.last_run_at) < 5 * 60_000
  );
}
