import { NextResponse } from 'next/server';
import { withRoute } from '@/lib/auth/guard';
import { supabaseAdmin } from '@/lib/supabase/admin';

export const GET = withRoute(
  {
    minRole: 'agent',
    permissions: ['contacts.read', 'contacts.write'],
    mobile: true,
  },
  async (ctx) => {
    // Con la sesión de quien pregunta: solo ve a quien su rol puede ver.
    const { data: profiles, error } = await ctx.supabase
      .from('profiles')
      .select('user_id, full_name, email, avatar_url')
      .eq('account_id', ctx.accountId)
      .neq('user_id', ctx.userId)
      .order('full_name')
      .limit(500);
    if (error)
      return NextResponse.json(
        { error: 'members_unavailable' },
        { status: 500 }
      );

    const ids = (profiles ?? []).map((profile) => profile.user_id as string);
    let allowed = new Set<string>();
    if (ids.length) {
      const { data, error: permissionError } = await supabaseAdmin().rpc(
        'mentionable_members',
        {
          p_account_id: ctx.accountId,
          p_user_ids: ids,
        }
      );
      if (permissionError)
        return NextResponse.json(
          { error: 'members_unavailable' },
          { status: 500 }
        );
      allowed = new Set((data ?? []) as string[]);
    }

    const members = (profiles ?? []).map((profile) => ({
      user_id: profile.user_id as string,
      full_name:
        (profile.full_name as string | null)?.trim() ||
        String(profile.email ?? '').split('@')[0] ||
        '?',
      avatar_url: (profile.avatar_url as string | null) ?? null,
      mentionable: allowed.has(profile.user_id as string),
    }));
    return NextResponse.json(
      { members },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }
);
