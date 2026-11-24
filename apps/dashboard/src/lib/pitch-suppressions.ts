/**
 * Unsubscribes, bounces and complaints for pitch emails.
 *
 * Every event writes the shared `suppressions` table, which the pitch sender
 * checks before queueing (see notSuppressed in media-lists.ts):
 *   - hard bounce, complaint, Resend suppression, global unsubscribe -> scope 'all'
 *   - "stop emails from this brand" unsubscribe -> scope = company.uuid
 * The recipient's own record is marked too, so the dashboard shows it: the
 * brand's crm_contacts row, or the curated_journalists row (global, so only for
 * scope 'all').
 */
import { db } from '@/db'
import { company, crmContacts, curatedJournalists, pitchSends, suppressions } from '@/db/schema'
import { and, eq, isNull, sql } from 'drizzle-orm'

export type SuppressionReason = 'unsub' | 'bounced' | 'complaint'

export type PitchSendRow = typeof pitchSends.$inferSelect

export async function getPitchSend(id: number) {
  const [row] = await db.select().from(pitchSends).where(eq(pitchSends.id, id))
  return row ?? null
}

export async function getPitchSendByResendId(resendId: string) {
  const [row] = await db.select().from(pitchSends).where(eq(pitchSends.resendId, resendId))
  return row ?? null
}

export async function brandNameAndUuid(companyId: number) {
  const [row] = await db
    .select({ name: company.companyName, uuid: company.uuid })
    .from(company)
    .where(eq(company.id, companyId))
  return row ?? null
}

/** Add a suppressions row unless an equivalent one exists. */
async function suppress(email: string, reason: SuppressionReason, scope: string, otag: string) {
  const address = email.trim().toLowerCase()
  const [existing] = await db
    .select({ id: suppressions.id })
    .from(suppressions)
    .where(and(eq(suppressions.email, address), eq(suppressions.reason, reason), eq(suppressions.scope, scope)))
    .limit(1)
  if (existing) return
  await db.insert(suppressions).values({
    email: address,
    emailMd5: sql`md5(${address})`,
    reason,
    scope,
    otag: otag.slice(0, 20),
    listCohort: scope === 'all' ? null : 'company',
    createdAt: new Date(),
  })
}

/** Mark the recipient's own record (brand contact, or the global curated journalist). */
async function markRecipient(send: PitchSendRow, field: 'unsubscribe' | 'bounced', global: boolean) {
  const now = new Date()
  if (send.crmContactId) {
    await db.update(crmContacts)
      .set(field === 'bounced' ? { bouncedAt: now } : { unsubscribeAt: now })
      .where(and(
        eq(crmContacts.id, send.crmContactId),
        field === 'bounced' ? isNull(crmContacts.bouncedAt) : isNull(crmContacts.unsubscribeAt),
      ))
  }
  if (send.curatedJournalistId && global) {
    await db.update(curatedJournalists)
      .set(field === 'bounced' ? { bouncedAt: now, updatedAt: now } : { unsubscribeAt: now, updatedAt: now })
      .where(and(
        eq(curatedJournalists.id, send.curatedJournalistId),
        field === 'bounced' ? isNull(curatedJournalists.bouncedAt) : isNull(curatedJournalists.unsubscribeAt),
      ))
  }
}

/**
 * Unsubscribe the recipient of a pitch. 'all' stops every pitch sent through
 * Newsworthy; 'brand' stops only this brand's.
 */
export async function unsubscribePitchRecipient(send: PitchSendRow, scope: 'all' | 'brand') {
  let scopeValue = 'all'
  if (scope === 'brand') {
    const brand = await brandNameAndUuid(send.companyId)
    if (!brand?.uuid) throw new Error('Brand not found')
    scopeValue = brand.uuid.replace(/-/g, '')
  }
  await suppress(send.email, 'unsub', scopeValue, `pitch_${send.prId}`)
  await markRecipient(send, 'unsubscribe', scope === 'all')
  await db.update(pitchSends).set({ unsubscribedAt: new Date() })
    .where(and(eq(pitchSends.id, send.id), isNull(pitchSends.unsubscribedAt)))
}

/** Hard bounce or Resend suppression: never email this address again, from any brand. */
export async function recordPitchBounce(send: PitchSendRow, detail: string, status: 'bounced' | 'suppressed') {
  await suppress(send.email, 'bounced', 'all', `pitch_${send.prId}`)
  await markRecipient(send, 'bounced', true)
  await db.update(pitchSends)
    .set({ status, bouncedAt: new Date(), error: detail.slice(0, 500) })
    .where(eq(pitchSends.id, send.id))
}

/** Spam complaint: treated as a global unsubscribe. */
export async function recordPitchComplaint(send: PitchSendRow) {
  await suppress(send.email, 'complaint', 'all', `pitch_${send.prId}`)
  await markRecipient(send, 'unsubscribe', true)
  await db.update(pitchSends)
    .set({ status: 'complained', complainedAt: new Date() })
    .where(eq(pitchSends.id, send.id))
}
