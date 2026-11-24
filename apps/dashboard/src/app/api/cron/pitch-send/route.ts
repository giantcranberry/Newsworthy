import { timingSafeEqual } from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { runPitchSender } from '@/lib/pitch-sender'

/**
 * GET|POST /api/cron/pitch-send[?dry=1]
 *
 * Queues and sends media-list pitches for distributed releases. Safe to call
 * often (every 5-15 minutes): work is claimed in the database, and a release's
 * lists are only processed once.
 *
 * curl -X POST -H "Authorization: Bearer $CRON_SECRET" \
 *   "https://app.newsworthy.ai/api/cron/pitch-send?dry=1"
 *
 * Does nothing unless PITCH_SENDER_ENABLED=true (dry runs always work).
 */
export const maxDuration = 300

function authorized(request: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  const given = Buffer.from(request.headers.get('authorization') || '')
  const expected = Buffer.from(`Bearer ${secret}`)
  return given.length === expected.length && timingSafeEqual(given, expected)
}

async function handle(request: NextRequest) {
  if (!authorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const dryRun = request.nextUrl.searchParams.get('dry') === '1'
  const report = await runPitchSender({ dryRun })
  if (report.errors.length) console.error('[pitch-send]', report.errors)
  return NextResponse.json({ dryRun, ...report })
}

export const GET = handle
export const POST = handle
