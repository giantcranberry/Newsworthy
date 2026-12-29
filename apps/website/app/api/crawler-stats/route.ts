import { NextResponse } from 'next/server'
import { getCrawlerStatsLast24h } from '@/lib/crawler-stats'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Live 24h crawler counts for the header stats bar, always for the whole network. */
export async function GET() {
  const stats = await getCrawlerStatsLast24h()

  // A partial count is never sent or cached: the bar keeps showing the numbers it has.
  if (!stats.complete) {
    return NextResponse.json({ error: 'stats temporarily unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } })
  }

  return NextResponse.json(stats, {
    headers: {
      'Cache-Control': 'public, s-maxage=20, stale-while-revalidate=40',
    },
  })
}
