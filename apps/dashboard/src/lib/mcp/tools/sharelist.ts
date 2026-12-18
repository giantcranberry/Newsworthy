import { z } from 'zod'
import { db } from '@/db'
import { advocacyGroups, crmContacts } from '@/db/schema'
import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import {
  DEFAULT_SHARE_LIST_INVITE_MSG,
  MAX_SHARE_LIST_BATCH,
  addShareListMembers,
  emailMd5,
  getOrCreateShareListGroup,
} from '@/lib/share-list'
import { McpToolError, requireBrand } from '../access'
import { defineTool } from './define'

const brandUuid = z.string().min(8).max(36).describe('uuid of the brand (from list_brands)')

const SHARE_LIST_TYPES = ['advocate', 'both']

const noCommas = (s: string | undefined) => (s ?? '').replace(/[,\r\n]/g, ' ').trim()

export const shareListTools = [
  defineTool({
    name: 'get_share_list',
    title: 'Get Share List',
    description:
      "The brand's Share List: people who are emailed each new press release with an invitation to share it on social media. Returns the welcome message and members (40 per page).",
    scope: 'brands:read',
    readOnly: true,
    input: z.object({ brand_uuid: brandUuid, page: z.number().int().min(1).max(10000).optional() }),
    run: async (args, ctx) => {
      const co = await requireBrand(ctx, args.brand_uuid, 'collaborator')
      const page = args.page ?? 1
      const perPage = 40
      const group = await db.query.advocacyGroups.findFirst({ where: eq(advocacyGroups.coId, co.id) })

      const where = and(
        eq(crmContacts.companyId, co.id),
        inArray(crmContacts.contactType, SHARE_LIST_TYPES),
        sql`${crmContacts.isDeleted} IS NOT TRUE`,
      )
      const rows = await db
        .select({
          email: crmContacts.email,
          firstName: crmContacts.firstName,
          lastName: crmContacts.lastName,
          unsubscribeAt: crmContacts.unsubscribeAt,
          createdAt: crmContacts.createdAt,
        })
        .from(crmContacts)
        .where(where)
        .orderBy(desc(crmContacts.createdAt))
        .limit(perPage)
        .offset((page - 1) * perPage)
      const [{ count }] = await db.select({ count: sql<number>`count(*)` }).from(crmContacts).where(where)

      return {
        welcome_message: group?.inviteMsg || DEFAULT_SHARE_LIST_INVITE_MSG,
        total: Number(count),
        page,
        per_page: perPage,
        members: rows.map((r) => ({
          email: r.email,
          first_name: r.firstName,
          last_name: r.lastName,
          unsubscribed: !!r.unsubscribeAt,
          added_at: r.createdAt,
        })),
      }
    },
  }),

  defineTool({
    name: 'upload_share_list',
    title: 'Upload Share List members',
    description: `Add people to the brand's Share List, up to ${MAX_SHARE_LIST_BATCH} per call (call repeatedly for larger lists). Pass either "members" or "csv" (one "email,first,last" per line). Invalid and duplicate addresses are skipped. New members are emailed the brand's welcome message immediately, so only upload people who have agreed to be on the list.`,
    scope: 'sharelist:write',
    input: z.object({
      brand_uuid: brandUuid,
      members: z
        .array(
          z.object({
            email: z.string().min(3).max(128),
            first_name: z.string().max(48).optional(),
            last_name: z.string().max(48).optional(),
          }),
        )
        .max(MAX_SHARE_LIST_BATCH)
        .optional(),
      csv: z.string().max(20000).optional().describe('Lines of "email,first_name,last_name"'),
      confirm_consent: z
        .literal(true)
        .describe('Must be true: confirms every person uploaded has agreed to receive Share List emails.'),
    }),
    run: async (args, ctx) => {
      const co = await requireBrand(ctx, args.brand_uuid, 'brand_admin')

      if (!!args.members === !!args.csv) throw new McpToolError('Provide exactly one of members or csv')

      const lines = args.members
        ? args.members.map((m) => [noCommas(m.email), noCommas(m.first_name), noCommas(m.last_name)].join(','))
        : args.csv!.split('\n').map((l) => l.trim()).filter(Boolean)

      if (lines.length === 0) throw new McpToolError('No members provided')
      if (lines.length > MAX_SHARE_LIST_BATCH) {
        throw new McpToolError(`Please limit to ${MAX_SHARE_LIST_BATCH} members per call. You submitted ${lines.length}.`)
      }

      const { added, skipped, emailsSent, emailErrors } = await addShareListMembers(co, ctx.userId, lines)
      // Counts only; no explanation of how they were derived.
      return { added, skipped, emailsSent, emailErrors }
    },
  }),

  defineTool({
    name: 'remove_share_list_members',
    title: 'Remove Share List members',
    description:
      "Remove people from the brand's Share List by email. People who are also media contacts stay in the contact book as media contacts.",
    scope: 'sharelist:write',
    destructive: true,
    input: z.object({
      brand_uuid: brandUuid,
      emails: z.array(z.string().min(3).max(128)).min(1).max(500),
    }),
    run: async (args, ctx) => {
      const co = await requireBrand(ctx, args.brand_uuid, 'brand_admin')
      const md5s = [...new Set(args.emails.map((e) => emailMd5(e.trim())))]

      const rows = await db
        .select({ id: crmContacts.id, contactType: crmContacts.contactType })
        .from(crmContacts)
        .where(
          and(
            eq(crmContacts.companyId, co.id),
            inArray(crmContacts.md5, md5s),
            inArray(crmContacts.contactType, SHARE_LIST_TYPES),
            sql`${crmContacts.isDeleted} IS NOT TRUE`,
          ),
        )

      const advocateIds = rows.filter((r) => r.contactType === 'advocate').map((r) => r.id)
      const bothIds = rows.filter((r) => r.contactType === 'both').map((r) => r.id)
      const now = new Date()
      if (advocateIds.length) {
        await db.update(crmContacts).set({ isDeleted: true, updatedAt: now }).where(inArray(crmContacts.id, advocateIds))
      }
      if (bothIds.length) {
        await db.update(crmContacts).set({ contactType: 'media', updatedAt: now }).where(inArray(crmContacts.id, bothIds))
      }
      return { removed: rows.length, not_found: md5s.length - rows.length }
    },
  }),

  defineTool({
    name: 'set_share_list_message',
    title: 'Set Share List welcome message',
    description: 'Set the message included in the welcome email sent to new Share List members.',
    scope: 'sharelist:write',
    input: z.object({ brand_uuid: brandUuid, message: z.string().min(10).max(2000) }),
    run: async (args, ctx) => {
      const co = await requireBrand(ctx, args.brand_uuid, 'brand_admin')
      const group = await getOrCreateShareListGroup(co.id, ctx.userId, co.companyName)
      await db
        .update(advocacyGroups)
        .set({ inviteMsg: args.message.trim(), updatedAt: new Date() })
        .where(eq(advocacyGroups.id, group.id))
      return { welcome_message: args.message.trim() }
    },
  }),
]
