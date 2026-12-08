import { NextRequest, NextResponse } from 'next/server'
import { getEffectiveSession } from '@/lib/auth'
import { db } from '@/db'
import { releases, users, verify } from '@/db/schema'
import { eq } from 'drizzle-orm'
import { v4 as uuidv4 } from 'uuid'
import { getPostHog } from '@/lib/posthog'
import { sendSmsNotification } from '@/lib/twilio'
import { getUserCompanyIds } from '@/lib/team-auth'
import { getPodcastCreditsForCompany } from '@/lib/podcasts/access'
import { getBlogCreditsForCompany } from '@/lib/blogs/access'
import { sendVerificationEmail } from '@/lib/email'
import { isInsufficientCreditsDbError } from '@/lib/brand-credits'
import {
  InsufficientCreditsError,
  getMissingSubmitFields,
  isAlreadySubmitted,
  submitReleaseToQueue,
} from '@/lib/pr-submit'

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ uuid: string }> }
) {
  const session = await getEffectiveSession()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const userId = parseInt(session.user.id)
  const { uuid } = await params

  try {
    // Find the release
    const release = await db.query.releases.findFirst({
      where: eq(releases.uuid, uuid),
    })

    if (!release) {
      return NextResponse.json({ error: 'Release not found' }, { status: 404 })
    }

    if (release.userId !== userId) {
      const companyIds = await getUserCompanyIds(userId)
      if (!companyIds.includes(release.companyId)) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
      }
    }

    // Validate required fields before allowing submission
    const missingFields = await getMissingSubmitFields(release)

    if (missingFields.length > 0) {
      return NextResponse.json(
        { error: 'Missing required fields', missingFields },
        { status: 400 }
      )
    }

    // Check if already submitted
    if (isAlreadySubmitted(release.status)) {
      return NextResponse.json(
        { error: 'Release has already been submitted' },
        { status: 400 }
      )
    }

    // Feed-sourced PRs consume their own credit type at editorial submit.
    const feedProductType =
      release.source === 'podcast' ? 'podcast_pr' : release.source === 'blog' ? 'blog_pr' : null

    if (feedProductType === 'podcast_pr') {
      const { totalCredits } = await getPodcastCreditsForCompany(release.companyId)
      if (totalCredits <= 0) {
        return NextResponse.json(
          { error: 'No podcast PR credits available. Add credits before submitting.' },
          { status: 402 }
        )
      }
    } else if (feedProductType === 'blog_pr') {
      const { totalCredits } = await getBlogCreditsForCompany(release.companyId)
      if (totalCredits <= 0) {
        return NextResponse.json(
          { error: 'No blog PR credits available. Add credits before submitting.' },
          { status: 402 }
        )
      }
    }

    // Upgrades selected at the wizard but not yet paid must be settled (or
    // removed) in the finalize checkout before the release can be submitted.
    if (!feedProductType && release.pendingUpgrades) {
      return NextResponse.json(
        {
          error: 'Selected upgrades have not been paid for yet. Complete the checkout or remove the upgrades before submitting.',
          code: 'payment_required',
        },
        { status: 402 }
      )
    }

    // Optional schedule overrides from the request body
    const body = await request.json().catch(() => ({}))
    let releaseAt: Date | undefined
    if (body.releaseAt) {
      const newDate = new Date(body.releaseAt)
      if (!isNaN(newDate.getTime())) releaseAt = newDate
    }

    // Flip status, record the credit deduction and create the queue entry.
    // See submitReleaseToQueue for the locking / atomicity notes.
    let isResubmission = false
    try {
      ;({ isResubmission } = await submitReleaseToQueue(release, userId, {
        feedProductType: feedProductType as 'podcast_pr' | 'blog_pr' | null,
        releaseAt,
        timezone: body.timezone || undefined,
      }))
    } catch (err) {
      if (err instanceof InsufficientCreditsError || isInsufficientCreditsDbError(err)) {
        return NextResponse.json(
          feedProductType === 'podcast_pr'
            ? { error: 'No podcast PR credits available. Add credits before submitting.' }
            : feedProductType === 'blog_pr'
            ? { error: 'No blog PR credits available. Add credits before submitting.' }
            : {
                error: 'No press release credits available. Purchase a credit to submit this release.',
                code: 'no_pr_credit',
              },
          { status: 402 }
        )
      }
      throw err
    }

    // SMS notification (non-blocking)
    sendSmsNotification(`PR submitted for review: "${release.title}"`)

    // Verification is advisory, not a submission gate: if the submitter's
    // email is still unverified, re-send a fresh verification link so it's
    // at the top of their inbox. Never blocks or fails the submit.
    try {
      const submitter = await db.query.users.findFirst({
        where: eq(users.id, userId),
        columns: { email: true, emailVerified: true, },
      })
      if (submitter && !submitter.emailVerified) {
        const token = uuidv4().replace(/-/g, '')
        await db.insert(verify).values({
          userId,
          uuid: token,
          verified: false,
          createdAt: new Date(),
        })
        await sendVerificationEmail(submitter.email, token, submitter.email)
      }
    } catch (verifyErr) {
      console.error('Failed to re-send verification email at submit:', verifyErr)
    }

    getPostHog().capture({
      distinctId: String(userId),
      event: 'press_release_submitted',
      properties: {
        release_uuid: release.uuid,
        release_id: release.id,
        company_id: release.companyId,
        is_resubmission: isResubmission,
      },
    })

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Error finalizing release:', error)
    getPostHog().captureException(error, String(userId))
    return NextResponse.json(
      { error: 'Failed to submit release' },
      { status: 500 }
    )
  }
}
