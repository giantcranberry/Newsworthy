import { NextRequest, NextResponse } from 'next/server'
import { Resend } from 'resend'
import { db } from '@/db'
import { pitchSends } from '@/db/schema'
import { and, eq, inArray, isNull } from 'drizzle-orm'
import {
  getPitchSendByResendId,
  recordPitchBounce,
  recordPitchComplaint,
} from '@/lib/pitch-suppressions'

/**
 * POST /api/webhooks/resend
 *
 * Resend delivery events for pitch emails (rows in pitch_sends). Events for
 * other emails sent from the same Resend account are acknowledged and ignored.
 *
 * Subscribe in Resend to: email.delivered, email.bounced, email.complained,
 * email.suppressed, email.failed, email.opened (optional).
 * Env: RESEND_WEBHOOK_SECRET (the endpoint's signing secret, whsec_...).
 */
export async function POST(request: NextRequest) {
  const secret = process.env.RESEND_WEBHOOK_SECRET
  if (!secret) {
    console.error('[resend-webhook] RESEND_WEBHOOK_SECRET is not set')
    return NextResponse.json({ error: 'Not configured' }, { status: 503 })
  }

  const payload = await request.text()
  let event
  try {
    event = new Resend(process.env.RESEND_API_KEY).webhooks.verify({
      payload,
      headers: {
        id: request.headers.get('svix-id') || '',
        timestamp: request.headers.get('svix-timestamp') || '',
        signature: request.headers.get('svix-signature') || '',
      },
      webhookSecret: secret,
    })
  } catch {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }

  if (!event.type.startsWith('email.') || !('email_id' in event.data)) {
    return NextResponse.json({ ok: true, ignored: true })
  }
  const send = await getPitchSendByResendId(event.data.email_id)
  if (!send) return NextResponse.json({ ok: true, ignored: true })

  const now = new Date()
  switch (event.type) {
    case 'email.delivered':
      await db.update(pitchSends)
        .set({ status: 'delivered', deliveredAt: now })
        .where(and(eq(pitchSends.id, send.id), inArray(pitchSends.status, ['sent', 'queued'])))
      break
    case 'email.opened':
      await db.update(pitchSends)
        .set({ openedAt: now })
        .where(and(eq(pitchSends.id, send.id), isNull(pitchSends.openedAt)))
      break
    case 'email.bounced': {
      const bounce = event.data.bounce
      const detail = [bounce?.type, bounce?.subType, bounce?.message].filter(Boolean).join(': ')
      if (bounce?.type === 'Permanent') {
        await recordPitchBounce(send, detail, 'bounced')
      } else {
        // Transient (mailbox full, etc.): note it, keep the address.
        await db.update(pitchSends).set({ error: detail.slice(0, 500) }).where(eq(pitchSends.id, send.id))
      }
      break
    }
    case 'email.suppressed':
      // Resend refused: the address is on Resend's suppression list (earlier bounce/complaint).
      await recordPitchBounce(send, `suppressed: ${event.data.suppressed?.message || ''}`, 'suppressed')
      break
    case 'email.complained':
      await recordPitchComplaint(send)
      break
    case 'email.failed':
      await db.update(pitchSends)
        .set({ status: 'failed', error: (event.data.failed?.reason || 'failed').slice(0, 500) })
        .where(eq(pitchSends.id, send.id))
      break
  }
  return NextResponse.json({ ok: true })
}
