import { NextRequest, NextResponse } from 'next/server'
import { verifyUnsubscribeToken } from '@/lib/pitch-sender'
import { getPitchSend, unsubscribePitchRecipient } from '@/lib/pitch-suppressions'
import { getAppBaseUrl } from '@/lib/email'

/**
 * POST /api/pitch/unsubscribe/[token]
 *
 * - RFC 8058 one-click (mail client "Unsubscribe" button, body
 *   "List-Unsubscribe=One-Click"): unsubscribes from all pitches; returns 200.
 * - Form from /unsubscribe/pitch/[token] with scope=brand|all: redirects back
 *   to that page with the result.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const sendId = verifyUnsubscribeToken(token)
  const send = sendId ? await getPitchSend(sendId) : null
  if (!send) return NextResponse.json({ error: 'Invalid link' }, { status: 404 })

  let form: FormData | null = null
  try {
    form = await request.formData()
  } catch {
    form = null
  }
  const scopeField = form?.get('scope')
  const fromPage = scopeField === 'brand' || scopeField === 'all'
  const scope = scopeField === 'brand' ? 'brand' : 'all'

  await unsubscribePitchRecipient(send, scope)

  if (!fromPage) return NextResponse.json({ ok: true })
  return NextResponse.redirect(`${getAppBaseUrl()}/unsubscribe/pitch/${token}?done=${scope}`, 303)
}
