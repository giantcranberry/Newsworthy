import { db } from '@/db'
import { releases, queue, company, brandCredits } from '@/db/schema'
import { eq, and, or, isNull, gt, inArray, sql } from 'drizzle-orm'
import { v4 as uuidv4 } from 'uuid'
import { prCreditScopes, qualifiesForFreeFirstPr } from '@/lib/pr-checkout'

// Shared by the dashboard finalize route (POST /api/pr/[uuid]/finalize) and
// the MCP submit tool, so both enforce the same required fields and charge a
// credit the same way.

export class InsufficientCreditsError extends Error {
  constructor() {
    super('INSUFFICIENT_CREDITS')
  }
}

/** Statuses from which a release has already been handed to editorial. */
export const SUBMITTED_STATUSES = ['review', 'approved', 'published', 'sent'] as const

export function isAlreadySubmitted(status: string | null | undefined): boolean {
  return !!status && (SUBMITTED_STATUSES as readonly string[]).includes(status)
}

type ReleaseForSubmit = {
  id: number
  companyId: number
  title: string | null
  abstract: string | null
  body: string | null
  location: string | null
  primaryContactId: number | null
  bannerId: number | null
}

/** Fields that must be present before a release can enter the editorial queue. */
export async function getMissingSubmitFields(release: ReleaseForSubmit): Promise<string[]> {
  const missing: string[] = []
  if (!release.title) missing.push('title')
  if (!release.abstract) missing.push('abstract')
  if (!release.body) missing.push('body')
  if (!release.location) missing.push('location')
  if (!release.primaryContactId) missing.push('primaryContactId')
  if (!release.bannerId) missing.push('bannerId')

  const comp = await db.query.company.findFirst({
    where: eq(company.id, release.companyId),
    columns: { logoUrl: true },
  })
  if (!comp?.logoUrl) missing.push('companyLogo')

  return missing
}

/**
 * Whether a manual release can be charged right now, without charging it.
 * True when it already carries a deduction (resubmission), or any pr/credits
 * scope for this brand/account holds a positive balance.
 */
export async function hasSubmitCredit(
  userId: number,
  release: { id: number; companyId: number },
  { allowFreeFirstPr = true }: { allowFreeFirstPr?: boolean } = {},
): Promise<boolean> {
  const charged = await db
    .select({ id: brandCredits.id })
    .from(brandCredits)
    .where(
      and(
        eq(brandCredits.prId, release.id),
        sql`${brandCredits.credits} < 0`,
        inArray(brandCredits.productType, ['pr', 'credits']),
      ),
    )
    .limit(1)
  if (charged.length > 0) return true

  const now = new Date()
  for (const [companyId, productType] of prCreditScopes(release.companyId)) {
    const [row] = await db
      .select({ balance: sql<number>`COALESCE(SUM(${brandCredits.credits}), 0)` })
      .from(brandCredits)
      .where(
        and(
          eq(brandCredits.userId, userId),
          companyId === null ? isNull(brandCredits.companyId) : eq(brandCredits.companyId, companyId),
          eq(brandCredits.productType, productType),
          or(isNull(brandCredits.expiresAt), gt(brandCredits.expiresAt, now)),
        ),
      )
    if (Number(row?.balance || 0) > 0) return true
  }

  return allowFreeFirstPr ? qualifiesForFreeFirstPr(userId) : false
}

export interface SubmitOptions {
  /** Feed-sourced PRs consume their own credit type ('podcast_pr' | 'blog_pr'). */
  feedProductType?: 'podcast_pr' | 'blog_pr' | null
  releaseAt?: Date
  timezone?: string
  /** The dashboard's first-release-free offer. MCP submissions never use it. */
  allowFreeFirstPr?: boolean
}

/**
 * Flip a release to 'review', record the credit deduction atomically, and
 * create/refresh its editorial queue entry. Throws InsufficientCreditsError
 * (or lets the DB nonnegative-balance trigger error through) when no credit
 * is available; callers map that to a 402.
 *
 * Flipping status and recording the -1 row happen in one transaction with row
 * locks on the scope being charged, so two concurrent submits can't both
 * spend the same last credit. The DB trigger
 * (drizzle/manual/2026-05-27-brand-credits-nonnegative.sql) is a backstop.
 *
 * Returns whether this was a resubmission (queue row already existed).
 */
export async function submitReleaseToQueue(
  release: { id: number; companyId: number },
  userId: number,
  opts: SubmitOptions = {},
): Promise<{ isResubmission: boolean }> {
  const { feedProductType = null, allowFreeFirstPr = true } = opts

  const updateData: Record<string, unknown> = { status: 'review' }
  if (opts.releaseAt && !isNaN(opts.releaseAt.getTime())) updateData.releaseAt = opts.releaseAt
  if (opts.timezone) updateData.timezone = opts.timezone

  await db.transaction(async (tx) => {
    if (feedProductType) {
      const now = new Date()
      const lockedRows = await tx
        .select({ credits: brandCredits.credits })
        .from(brandCredits)
        .where(
          and(
            eq(brandCredits.companyId, release.companyId),
            eq(brandCredits.productType, feedProductType),
            or(isNull(brandCredits.expiresAt), gt(brandCredits.expiresAt, now)),
          ),
        )
        .for('update')
      const liveBalance = lockedRows.reduce((sum, r) => sum + (r.credits || 0), 0)
      if (liveBalance <= 0) throw new InsufficientCreditsError()
    } else {
      // Manual releases consume a 'pr' credit at editorial submit. Skip the
      // charge when this release already carries a deduction — that covers
      // resubmissions after an editorial return and drafts created under the
      // old charge-at-creation model.
      const alreadyCharged = await tx
        .select({ id: brandCredits.id })
        .from(brandCredits)
        .where(
          and(
            eq(brandCredits.prId, release.id),
            sql`${brandCredits.credits} < 0`,
            inArray(brandCredits.productType, ['pr', 'credits']),
          ),
        )
        .limit(1)

      if (alreadyCharged.length === 0) {
        // Charge the first scope holding a positive balance: brand-level
        // before account-level, 'pr' before the legacy 'credits' type. The
        // deduction row must land in the scope that actually holds the
        // balance or the nonnegative trigger rejects it.
        const scopes = prCreditScopes(release.companyId).map(([companyId, productType]) => ({
          companyId,
          productType,
        }))

        const now = new Date()
        let charged = false
        for (const scope of scopes) {
          const lockedRows = await tx
            .select({ credits: brandCredits.credits })
            .from(brandCredits)
            .where(
              and(
                eq(brandCredits.userId, userId),
                scope.companyId === null
                  ? isNull(brandCredits.companyId)
                  : eq(brandCredits.companyId, scope.companyId),
                eq(brandCredits.productType, scope.productType),
                or(isNull(brandCredits.expiresAt), gt(brandCredits.expiresAt, now)),
              ),
            )
            .for('update')
          const balance = lockedRows.reduce((sum, r) => sum + (r.credits || 0), 0)
          if (balance > 0) {
            await tx.insert(brandCredits).values({
              userId,
              companyId: scope.companyId,
              prId: release.id,
              credits: -1,
              productType: scope.productType,
              notes: 'editorial submit',
            })
            charged = true
            break
          }
        }

        // First-press-release-free offer: while the admin toggle is on, a
        // user with zero credits and no press releases gets this submit free
        // — grant the credit and consume it in one step so the ledger shows
        // both the offer and the charge.
        if (!charged && allowFreeFirstPr && (await qualifiesForFreeFirstPr(userId))) {
          await tx.insert(brandCredits).values({
            userId,
            companyId: null,
            prId: null,
            credits: 1,
            productType: 'pr',
            notes: 'first release free',
          })
          await tx.insert(brandCredits).values({
            userId,
            companyId: null,
            prId: release.id,
            credits: -1,
            productType: 'pr',
            notes: 'editorial submit',
          })
          charged = true
        }

        if (!charged) throw new InsufficientCreditsError()
      }
    }

    await tx.update(releases).set(updateData).where(eq(releases.id, release.id))

    if (feedProductType) {
      await tx.insert(brandCredits).values({
        userId,
        companyId: release.companyId,
        prId: release.id,
        credits: -1,
        productType: feedProductType,
        notes: 'editorial submit',
      })
    }
  })

  // Create or refresh the queue entry
  const existingQueue = await db.query.queue.findFirst({ where: eq(queue.releaseId, release.id) })
  if (!existingQueue) {
    await db.insert(queue).values({
      uuid: uuidv4(),
      releaseId: release.id,
      submitted: new Date(),
    })
  } else {
    await db
      .update(queue)
      .set({
        submitted: new Date(),
        approved: null,
        returned: null,
        checkedout: null,
        editorId: null,
        editorName: '',
      })
      .where(eq(queue.releaseId, release.id))
  }

  return { isResubmission: !!existingQueue }
}
