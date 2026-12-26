// ============================================================
// /api/ads/accounts/[id]
//
//   PATCH  — set the campaign name filter of a Meta account (owner).
//            Body `{ campaignNamePrefix: string | null }`; empty or
//            null clears it. Only changes what /campaigns shows: the
//            sync keeps reading every campaign.
//   DELETE — disconnect an ad platform (owner). Cascades to its
//            campaigns / metrics / ad_entities (all FK ON DELETE
//            CASCADE from ad_account_id) — deliberately: the point of
//            disconnecting is to remove the connection and stop the
//            sync from touching this account's data again, not to
//            keep orphaned rows around.
// ============================================================

import { isUuid } from '@/lib/http/uuid'
import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { SAFE_COLUMNS } from '@/lib/ads/account-columns'

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireRole('owner')

    const limit = checkRateLimit(`admin:adAccountFilter:${ctx.userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const { id } = await params
    if (!isUuid(id)) return NextResponse.json({ error: 'Ad account not found' }, { status: 404 })

    const body = (await request.json().catch(() => null)) as { campaignNamePrefix?: unknown } | null
    const value = body?.campaignNamePrefix
    const prefix = typeof value === 'string' ? value.trim() : ''
    // Se cuentan caracteres, como el CHECK de la columna.
    if ((value !== null && typeof value !== 'string') || [...prefix].length > 60) {
      return NextResponse.json(
        { error: "'campaignNamePrefix' must be null or a string of up to 60 characters" },
        { status: 400 },
      )
    }

    const { data, error } = await ctx.supabase
      .from('ad_accounts')
      .update({ campaign_name_prefix: prefix || null, updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .eq('platform', 'meta')
      .select(SAFE_COLUMNS)
      .maybeSingle()

    if (error) {
      console.error('[PATCH /api/ads/accounts/[id]] update error:', error)
      return NextResponse.json({ error: 'Failed to update ad account' }, { status: 500 })
    }
    if (!data) return NextResponse.json({ error: 'Ad account not found' }, { status: 404 })

    return NextResponse.json({ adAccount: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireRole('owner')
    const { id } = await params
    if (!isUuid(id)) return NextResponse.json({ error: 'Ad account not found' }, { status: 404 })

    const { error, count } = await ctx.supabase
      .from('ad_accounts')
      .delete({ count: 'exact' })
      .eq('id', id)
      .eq('account_id', ctx.accountId)

    if (error) {
      console.error('[DELETE /api/ads/accounts/[id]] delete error:', error)
      return NextResponse.json({ error: 'Failed to disconnect ad account' }, { status: 500 })
    }
    if (!count) {
      return NextResponse.json({ error: 'Ad account not found' }, { status: 404 })
    }

    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
