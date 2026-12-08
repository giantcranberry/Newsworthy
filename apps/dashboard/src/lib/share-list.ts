import { db } from '@/db'
import { advocacyGroups, crmContacts } from '@/db/schema'
import { and, eq, sql } from 'drizzle-orm'
import { createHash, randomUUID } from 'crypto'
import { sendEmail } from '@/lib/email'
import { buildShareListWelcomeEmail } from '@/lib/share-list-welcome-email'
import { getPrimaryContactName } from '@/lib/primary-contact'

// Share List (advocacy) batch upload, shared by the dashboard route
// (POST /api/company/[uuid]/advocacy) and the MCP share-list tools.

export const MAX_SHARE_LIST_BATCH = 100

export const DEFAULT_SHARE_LIST_INVITE_MSG =
  'The purpose of this advocacy group is to help bring more attention to our press releases. As a member of this advocacy group, you will be notified via email when we distribute a new press release — with an invitation to share the news with your social networks.'

export function emailMd5(email: string) {
  return createHash('md5').update(email.toLowerCase()).digest('hex')
}

export async function getOrCreateShareListGroup(companyId: number, userId: number, companyName: string) {
  let group = await db.query.advocacyGroups.findFirst({
    where: eq(advocacyGroups.coId, companyId),
  })

  if (!group) {
    const [newGroup] = await db.insert(advocacyGroups).values({
      uuid: randomUUID().replace(/-/g, ''),
      userId,
      coId: companyId,
      groupName: companyName,
      inviteMsg: DEFAULT_SHARE_LIST_INVITE_MSG,
    }).returning()
    group = newGroup
  }

  return group
}

export interface ShareListBatchResult {
  added: number
  skipped: number
  emailsSent: number
  emailErrors: number
}

/**
 * Add Share List members from lines of `email[,firstName[,lastName]]`.
 * Invalid and duplicate addresses are skipped; new members are sent the
 * brand's welcome email. Callers enforce MAX_SHARE_LIST_BATCH.
 */
export async function addShareListMembers(
  co: { id: number; userId: number; companyName: string },
  actingUserId: number,
  lines: string[],
): Promise<ShareListBatchResult> {
  let added = 0
  let skipped = 0
  const seenInBatch = new Set<string>()
  // Contacts newly on the Share List; they get the welcome email
  const welcome: { email: string; name: string }[] = []

  for (const line of lines) {
    const parts = line.split(',').map((s: string) => s.trim())
    const email = parts[0]?.toLowerCase()

    if (!email || !email.includes('@')) {
      skipped++
      continue
    }

    const md5 = emailMd5(email)

    // Within-batch dedup
    if (seenInBatch.has(md5)) {
      skipped++
      continue
    }
    seenInBatch.add(md5)

    const firstName = parts[1] || null
    const lastName = parts[2] || null

    // Check for duplicate in crm_contacts for this company
    const existing = await db.query.crmContacts.findFirst({
      where: and(
        eq(crmContacts.md5, md5),
        eq(crmContacts.companyId, co.id),
        sql`${crmContacts.isDeleted} IS NOT TRUE`
      ),
    })

    if (existing) {
      // If exists as media only, upgrade to 'both'
      if (existing.contactType === 'media') {
        await db.update(crmContacts)
          .set({ contactType: 'both', updatedAt: new Date() })
          .where(eq(crmContacts.id, existing.id))
        added++
        welcome.push({
          email,
          name: [existing.firstName, existing.lastName].filter(Boolean).join(' '),
        })
      } else {
        skipped++
      }
      continue
    }

    await db.insert(crmContacts).values({
      uuid: randomUUID().replace(/-/g, ''),
      userId: co.userId,
      companyId: co.id,
      contactType: 'advocate',
      email,
      md5,
      firstName,
      lastName,
      fullName: [firstName, lastName].filter(Boolean).join(' ') || null,
      source: 'upload',
    })

    added++
    welcome.push({ email, name: [firstName, lastName].filter(Boolean).join(' ') })
  }

  // Send welcome emails to newly added contacts
  let emailsSent = 0
  let emailErrors = 0
  if (welcome.length) {
    const group = await getOrCreateShareListGroup(co.id, actingUserId, co.companyName)
    const inviteMsg = group.inviteMsg || DEFAULT_SHARE_LIST_INVITE_MSG
    const addedBy = await getPrimaryContactName(co.id)

    for (const w of welcome) {
      try {
        const message = buildShareListWelcomeEmail({
          companyName: co.companyName,
          inviteMsg,
          recipientName: w.name,
          addedBy,
        })
        await sendEmail({ to: w.email, ...message })
        // Mark as welcomed so the Flask advocacy_invite cron doesn't send it again
        await db.update(crmContacts)
          .set({ latest: new Date() })
          .where(and(eq(crmContacts.companyId, co.id), eq(crmContacts.md5, emailMd5(w.email))))
        emailsSent++
      } catch (err) {
        console.error(`[ShareList] Failed to send welcome email to ${w.email}:`, err)
        emailErrors++
      }
    }
  }

  return { added, skipped, emailsSent, emailErrors }
}
