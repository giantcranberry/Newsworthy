/**
 * Pitch sender: emails a distributed release to the media lists the brand
 * picked for it (user lists + Newsworthy Curated), through Resend.
 *
 * Flow (run by /api/cron/pitch-send):
 *   1. Releases that are distributed (status 'sent', released in the last
 *      PITCH_MAX_AGE_DAYS) with unprocessed release_media_lists rows are
 *      queued: queueReleasePitches() writes one pitch_sends row per address,
 *      skipping unsubscribed, bounced and suppressed addresses and applying the
 *      curated 28-day rule.
 *   2. Queued pitch_sends rows are sent in Resend batches of up to 100, each
 *      with its own signed unsubscribe link and List-Unsubscribe headers.
 *   3. /api/webhooks/resend records delivery, bounces and complaints;
 *      /unsubscribe/pitch/[token] records unsubscribes. Both write
 *      `suppressions`, which step 1 reads, so those addresses are never
 *      emailed again.
 *
 * Env: PITCH_SENDER_ENABLED=true, PITCH_FROM_EMAIL (on a Resend-verified
 * domain), PITCH_POSTAL_ADDRESS, PITCH_UNSUBSCRIBE_SECRET, RESEND_API_KEY.
 */
import { createHmac, timingSafeEqual } from 'crypto'
import { Resend } from 'resend'
import { db } from '@/db'
import {
  company,
  contact,
  pitchCampaigns,
  pitchSends,
  releaseMediaLists,
  releases,
} from '@/db/schema'
import { and, asc, desc, eq, inArray, isNull, lt, sql } from 'drizzle-orm'
import { getAppBaseUrl } from '@/lib/email'
import { buildCrmWorthyReleaseUrl } from '@/lib/crmworthy'
import { queueReleasePitches } from '@/lib/media-lists'

/** Releases older than this are never pitched (protects against backlogs). */
export const PITCH_MAX_AGE_DAYS = 7
const BATCH_SIZE = 100
const MAX_ATTEMPTS = 3
/** Resend's default limit is a few requests per second; stay well under it. */
const BATCH_PAUSE_MS = 600

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

export interface PitchConfig {
  enabled: boolean
  fromEmail: string
  postalAddress: string
  unsubscribeSecret: string
  /** What's missing, if anything, before sending is allowed. */
  missing: string[]
}

export function pitchConfig(): PitchConfig {
  const fromEmail = (process.env.PITCH_FROM_EMAIL || '').trim()
  const postalAddress = (process.env.PITCH_POSTAL_ADDRESS || '').trim()
  const unsubscribeSecret = (process.env.PITCH_UNSUBSCRIBE_SECRET || '').trim()
  const missing: string[] = []
  if (!process.env.RESEND_API_KEY) missing.push('RESEND_API_KEY')
  if (!fromEmail) missing.push('PITCH_FROM_EMAIL')
  if (!postalAddress) missing.push('PITCH_POSTAL_ADDRESS')
  if (unsubscribeSecret.length < 16) missing.push('PITCH_UNSUBSCRIBE_SECRET (16+ characters)')
  return {
    enabled: process.env.PITCH_SENDER_ENABLED === 'true',
    fromEmail,
    postalAddress,
    unsubscribeSecret,
    missing,
  }
}

// ---------------------------------------------------------------------------
// Unsubscribe tokens: "<pitch_sends.id>.<hmac>"
// ---------------------------------------------------------------------------

function tokenSignature(sendId: number, secret: string) {
  return createHmac('sha256', secret).update(`pitch-unsub:${sendId}`).digest('base64url').slice(0, 32)
}

export function unsubscribeToken(sendId: number, secret = pitchConfig().unsubscribeSecret) {
  return `${sendId}.${tokenSignature(sendId, secret)}`
}

/** The pitch_sends id the token was issued for, or null if it's not genuine. */
export function verifyUnsubscribeToken(token: string, secret = pitchConfig().unsubscribeSecret): number | null {
  const match = /^(\d{1,12})\.([A-Za-z0-9_-]{32})$/.exec(token || '')
  if (!match || secret.length < 16) return null
  const sendId = Number(match[1])
  const expected = Buffer.from(tokenSignature(sendId, secret))
  const given = Buffer.from(match[2])
  return expected.length === given.length && timingSafeEqual(expected, given) ? sendId : null
}

/** Footer link: a page where the recipient confirms (link scanners don't unsubscribe anyone). */
export function unsubscribePageUrl(sendId: number) {
  return `${getAppBaseUrl()}/unsubscribe/pitch/${unsubscribeToken(sendId)}`
}

/** RFC 8058 one-click endpoint for the List-Unsubscribe header (POST). */
export function oneClickUnsubscribeUrl(sendId: number) {
  return `${getAppBaseUrl()}/api/pitch/unsubscribe/${unsubscribeToken(sendId)}`
}

// ---------------------------------------------------------------------------
// Email content
// ---------------------------------------------------------------------------

export interface ReleasePitchContext {
  prId: number
  companyName: string
  title: string
  url: string | null
  subject: string
  /** Paragraphs of the pitch (plain text). */
  paragraphs: string[]
  /** True when the paragraphs come from a pitch_campaigns row (own greeting). */
  customPitch: boolean
  contact: { name: string; title: string | null; email: string | null; phone: string | null } | null
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function htmlToText(html: string) {
  return html
    .replace(/<\s*(br|\/p|\/div|\/h[1-6]|\/li)\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
}

function paragraphsOf(text: string) {
  return text.split(/\n\s*\n|\n/).map((p) => p.trim()).filter(Boolean)
}

/** First paragraphs of the release body, up to roughly `limit` characters. */
function lede(body: string, limit = 700) {
  const out: string[] = []
  let used = 0
  for (const p of paragraphsOf(htmlToText(body))) {
    if (used > 0 && used + p.length > limit) break
    out.push(p.length > limit ? `${p.slice(0, limit).replace(/\s+\S*$/, '')}…` : p)
    used += p.length
  }
  return out
}

function cleanHeaderText(value: string) {
  return value.replace(/[\r\n"<>]/g, ' ').replace(/\s+/g, ' ').trim()
}

export async function loadReleasePitchContext(prId: number): Promise<ReleasePitchContext | null> {
  const [release] = await db
    .select({
      id: releases.id,
      title: releases.title,
      abstract: releases.abstract,
      body: releases.body,
      slug: releases.slug,
      releaseAt: releases.releaseAt,
      companyId: releases.companyId,
      primaryContactId: releases.primaryContactId,
      companyName: company.companyName,
    })
    .from(releases)
    .innerJoin(company, eq(company.id, releases.companyId))
    .where(eq(releases.id, prId))
  if (!release?.title) return null

  const contactWhere = release.primaryContactId
    ? eq(contact.id, release.primaryContactId)
    : and(eq(contact.companyId, release.companyId), eq(contact.isPrimary, true), sql`${contact.isDeleted} IS NOT TRUE`)
  const [pr] = await db
    .select({ name: contact.name, title: contact.title, email: contact.email, phone: contact.phone })
    .from(contact)
    .where(contactWhere)
    .limit(1)

  // A pitch written for this release (legacy pitch_campaigns) wins over the default.
  const [campaign] = await db
    .select({ subject: pitchCampaigns.subject, pitch: pitchCampaigns.pitch })
    .from(pitchCampaigns)
    .where(eq(pitchCampaigns.prId, prId))
    .orderBy(desc(pitchCampaigns.id))
    .limit(1)

  const custom = campaign?.pitch?.trim() ? paragraphsOf(campaign.pitch) : null
  const summary = release.abstract?.trim() ? paragraphsOf(htmlToText(release.abstract)) : lede(release.body || '')

  return {
    prId,
    companyName: release.companyName,
    title: release.title,
    url: buildCrmWorthyReleaseUrl(release),
    subject: cleanHeaderText(campaign?.subject?.trim() || release.title),
    paragraphs: custom ?? summary,
    customPitch: !!custom,
    contact: pr ? { name: pr.name, title: pr.title, email: pr.email, phone: pr.phone } : null,
  }
}

export interface PitchEmail {
  subject: string
  html: string
  text: string
  replyTo?: string
}

export function buildPitchEmail(
  ctx: ReleasePitchContext,
  recipient: { firstName: string | null },
  links: { unsubscribe: string },
  postalAddress: string,
): PitchEmail {
  const greeting = ctx.customPitch ? null : `Hi ${recipient.firstName?.trim() || 'there'},`
  const intro = ctx.customPitch ? null : `${ctx.companyName} just released news you may want to cover:`
  const c = ctx.contact
  const contactLines = c
    ? [c.name + (c.title ? `, ${c.title}` : ''), ctx.companyName, c.email, c.phone].filter(Boolean) as string[]
    : []
  const why = `You're receiving this because you're on ${ctx.companyName}'s media list, sent through Newsworthy.`

  const p = (t: string) => `<p style="margin:0 0 16px">${escapeHtml(t)}</p>`
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#ffffff;color:#1f2937;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.6">
<div style="max-width:600px;margin:0 auto">
${greeting ? p(greeting) : ''}${intro ? p(intro) : ''}
${ctx.customPitch ? '' : `<p style="margin:0 0 16px;font-size:17px;font-weight:600">${escapeHtml(ctx.title)}</p>`}
${ctx.paragraphs.map(p).join('\n')}
${ctx.url ? `<p style="margin:0 0 24px"><a href="${escapeHtml(ctx.url)}" style="color:#2563eb">Read the full release</a></p>` : ''}
${contactLines.length ? `<p style="margin:0 0 24px">Media contact:<br>${contactLines.map(escapeHtml).join('<br>')}</p>` : ''}
<hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0">
<p style="margin:0 0 8px;font-size:12px;color:#6b7280">${escapeHtml(why)} <a href="${escapeHtml(links.unsubscribe)}" style="color:#6b7280">Unsubscribe</a></p>
<p style="margin:0;font-size:12px;color:#6b7280">${escapeHtml(postalAddress)}</p>
</div></body></html>`

  const text = [
    greeting,
    intro,
    ctx.customPitch ? null : ctx.title,
    ...ctx.paragraphs,
    ctx.url ? `Read the full release: ${ctx.url}` : null,
    contactLines.length ? `Media contact:\n${contactLines.join('\n')}` : null,
    '--',
    why,
    `Unsubscribe: ${links.unsubscribe}`,
    postalAddress,
  ].filter(Boolean).join('\n\n')

  return { subject: ctx.subject, html, text, replyTo: c?.email || undefined }
}

// ---------------------------------------------------------------------------
// Sender
// ---------------------------------------------------------------------------

export interface PitchRunReport {
  enabled: boolean
  missing: string[]
  queued: { prId: number; queued: number }[]
  sent: number
  failed: number
  errors: string[]
}

/** Distributed releases with selected lists the sender hasn't processed yet. */
async function releasesToQueue(limit: number) {
  return db
    .selectDistinct({ id: releases.id, companyId: releases.companyId })
    .from(releases)
    .innerJoin(releaseMediaLists, eq(releaseMediaLists.prId, releases.id))
    .where(and(
      isNull(releaseMediaLists.sentAt),
      eq(releases.status, 'sent'),
      sql`${releases.isDeleted} IS NOT TRUE`,
      eq(releases.editorialHold, false),
      sql`coalesce(${releases.releasedAt}, ${releases.releaseAt}) <= now()`,
      sql`coalesce(${releases.releasedAt}, ${releases.releaseAt}) > now() - make_interval(days => ${PITCH_MAX_AGE_DAYS})`,
    ))
    .limit(limit)
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function errorText(error: unknown) {
  if (error && typeof error === 'object' && 'message' in error) return String((error as { message: unknown }).message)
  return String(error)
}

async function sendQueuedForRelease(resend: Resend, cfg: PitchConfig, prId: number, report: PitchRunReport) {
  const ctx = await loadReleasePitchContext(prId)
  if (!ctx) {
    await db.update(pitchSends)
      .set({ status: 'failed', error: 'release has no title or was not found' })
      .where(and(eq(pitchSends.prId, prId), eq(pitchSends.status, 'queued')))
    report.errors.push(`pr ${prId}: release not found`)
    return
  }
  const from = `${cleanHeaderText(ctx.companyName).slice(0, 60)} via Newsworthy <${cfg.fromEmail}>`

  for (;;) {
    const rows = await db
      .select({ id: pitchSends.id, email: pitchSends.email, firstName: pitchSends.firstName, attempts: pitchSends.attempts })
      .from(pitchSends)
      .where(and(eq(pitchSends.prId, prId), eq(pitchSends.status, 'queued'), lt(pitchSends.attempts, MAX_ATTEMPTS)))
      .orderBy(asc(pitchSends.id))
      .limit(BATCH_SIZE)
    if (rows.length === 0) return

    const ids = rows.map((r) => r.id)
    await db.update(pitchSends).set({ attempts: sql`${pitchSends.attempts} + 1` }).where(inArray(pitchSends.id, ids))

    const payload = rows.map((r) => {
      const email = buildPitchEmail(ctx, r, { unsubscribe: unsubscribePageUrl(r.id) }, cfg.postalAddress)
      return {
        from,
        to: [r.email],
        subject: email.subject,
        html: email.html,
        text: email.text,
        replyTo: email.replyTo,
        headers: {
          'List-Unsubscribe': `<${oneClickUnsubscribeUrl(r.id)}>`,
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        },
        tags: [
          { name: 'kind', value: 'pitch' },
          { name: 'pr_id', value: String(prId) },
          { name: 'pitch_send_id', value: String(r.id) },
        ],
      }
    })

    // Same rows + same attempt => same key, so a retried request can't double-send.
    const idempotencyKey = `pitch-${prId}-${ids[0]}-${ids[ids.length - 1]}-${rows[0].attempts + 1}`
    try {
      const { data, error } = await resend.batch.send(payload, { idempotencyKey })
      if (error || !data) throw new Error(errorText(error ?? 'empty response'))
      const now = new Date()
      await db.transaction(async (tx) => {
        for (let i = 0; i < rows.length; i++) {
          await tx.update(pitchSends)
            .set({ status: 'sent', resendId: data.data[i]?.id ?? null, sentAt: now, error: null })
            .where(eq(pitchSends.id, rows[i].id))
        }
      })
      report.sent += rows.length
    } catch (err) {
      const message = errorText(err).slice(0, 500)
      report.errors.push(`pr ${prId}: ${message}`)
      // Give up on rows that reached MAX_ATTEMPTS; the rest retry next run.
      await db.update(pitchSends)
        .set({ error: message, status: sql`case when ${pitchSends.attempts} >= ${MAX_ATTEMPTS} then 'failed' else 'queued' end` })
        .where(inArray(pitchSends.id, ids))
      report.failed += rows.filter((r) => r.attempts + 1 >= MAX_ATTEMPTS).length
      return // try this release again on the next run
    }
    await sleep(BATCH_PAUSE_MS)
  }
}

/**
 * One sender pass. `dryRun` only reports what's due; it queues and sends nothing.
 */
export async function runPitchSender({ maxReleases = 10, dryRun = false } = {}): Promise<PitchRunReport> {
  const cfg = pitchConfig()
  const report: PitchRunReport = { enabled: cfg.enabled, missing: cfg.missing, queued: [], sent: 0, failed: 0, errors: [] }

  const due = await releasesToQueue(maxReleases)
  if (dryRun || !cfg.enabled || cfg.missing.length) {
    report.queued = due.map((r) => ({ prId: r.id, queued: 0 }))
    return report
  }

  for (const r of due) {
    try {
      const { queued } = await queueReleasePitches(r.id, r.companyId)
      report.queued.push({ prId: r.id, queued })
    } catch (err) {
      report.errors.push(`queue pr ${r.id}: ${errorText(err)}`)
    }
  }

  const work = await db
    .selectDistinct({ prId: pitchSends.prId })
    .from(pitchSends)
    .where(and(eq(pitchSends.status, 'queued'), lt(pitchSends.attempts, MAX_ATTEMPTS)))
    .limit(maxReleases)

  const resend = new Resend(process.env.RESEND_API_KEY)
  for (const { prId } of work) {
    await sendQueuedForRelease(resend, cfg, prId, report)
  }
  return report
}
