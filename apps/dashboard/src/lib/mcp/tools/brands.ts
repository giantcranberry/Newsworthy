import { z } from 'zod'
import { randomUUID } from 'crypto'
import { db } from '@/db'
import { company, contact, newsroomRedirects, releases } from '@/db/schema'
import { and, eq, ne, sql } from 'drizzle-orm'
import { v4 as uuidv4 } from 'uuid'
import { generateUniqueNrUri } from '@/lib/newsroom-slug'
import { creditBalance } from '@/lib/brand-credits'
import { prCreditScopes } from '@/lib/pr-checkout'
import { getPostHog } from '@/lib/posthog'
import { McpToolError, listReachableBrands, requireBrand, type BrandRow } from '../access'
import { htmlToText, stripActiveHtml } from '../html'
import { defineTool } from './define'
import { brandView, contactView } from './serialize'

// ── shared field definitions ──

const httpUrl = (max: number) =>
  z
    .string()
    .max(max)
    .refine((s) => s === '' || /^https?:\/\/\S+$/i.test(s), 'must be a full http(s) URL, or "" to clear')

const brandUuid = z.string().min(8).max(36).describe('uuid of the brand (from list_brands)')

const profileFields = {
  website: httpUrl(128).describe('Brand website, e.g. https://acme.com'),
  address_line1: z.string().max(100),
  address_line2: z.string().max(100),
  city: z.string().max(60),
  state: z.string().max(2).describe('2-letter US state code'),
  postal_code: z.string().max(10),
  country_code: z.string().max(5).describe('e.g. US'),
  phone: z.string().max(30),
  email: z.string().max(128),
  linkedin_url: httpUrl(255),
  x_url: httpUrl(255),
  youtube_url: httpUrl(255),
  instagram_url: httpUrl(255),
  facebook_url: httpUrl(255),
  tiktok_url: httpUrl(255),
  blog_url: httpUrl(255),
  podcast_feed_url: httpUrl(500),
  google_drive_url: httpUrl(500),
  dropbox_url: httpUrl(500),
  box_url: httpUrl(500),
  google_business_profile: z.string().max(5000),
  agency_name: z.string().max(128),
  agency_website: httpUrl(128),
  agency_contact_name: z.string().max(128),
  agency_contact_phone: z.string().max(30),
  agency_contact_email: z.string().max(128),
}

/** Map of tool argument -> company column, for the plain string fields. */
const COLUMN_FOR_FIELD = {
  website: 'website',
  address_line1: 'addr1',
  address_line2: 'addr2',
  city: 'city',
  state: 'state',
  postal_code: 'postalCode',
  country_code: 'countryCode',
  phone: 'phone',
  email: 'email',
  linkedin_url: 'linkedinUrl',
  x_url: 'xUrl',
  youtube_url: 'youtubeUrl',
  instagram_url: 'instagramUrl',
  facebook_url: 'facebookUrl',
  tiktok_url: 'tiktokUrl',
  blog_url: 'blogUrl',
  podcast_feed_url: 'podcastFeedUrl',
  google_drive_url: 'googleDriveUrl',
  dropbox_url: 'dropboxUrl',
  box_url: 'boxUrl',
  google_business_profile: 'gmb',
  agency_name: 'agencyName',
  agency_website: 'agencyWebsite',
  agency_contact_name: 'agencyContactName',
  agency_contact_phone: 'agencyContactPhone',
  agency_contact_email: 'agencyContactEmail',
} as const satisfies Record<keyof typeof profileFields, keyof typeof company.$inferInsert>

function columnsFrom(args: Partial<Record<keyof typeof COLUMN_FOR_FIELD, string | undefined>>) {
  const out: Record<string, string | null> = {}
  for (const [field, column] of Object.entries(COLUMN_FOR_FIELD)) {
    const value = args[field as keyof typeof COLUMN_FOR_FIELD]
    if (value !== undefined) out[column] = value.trim() === '' ? null : value.trim()
  }
  return out
}

// ── readiness & credits ──

export async function brandReadiness(co: BrandRow) {
  const [row] = await db
    .select({ count: sql<number>`count(*)` })
    .from(contact)
    .where(and(eq(contact.companyId, co.id), sql`${contact.isDeleted} IS NOT TRUE`, sql`${contact.isArchived} IS NOT TRUE`))
  const contactCount = Number(row?.count || 0)

  // Mirrors evaluateBrandSetup (lib/brand-setup.ts): press releases can't be
  // created until all four are in place.
  const missing: { requirement: string; fix: string }[] = []
  if (!co.website) missing.push({ requirement: 'website', fix: 'update_brand with website' })
  if (!co.logoUrl) missing.push({ requirement: 'logo', fix: 'upload_brand_logo' })
  if (contactCount === 0) missing.push({ requirement: 'at least one PR contact', fix: 'add_contact' })
  if (!co.nrTitle || !co.nrDesc) {
    missing.push({ requirement: 'newsroom title and description', fix: 'update_brand with newsroom_title and newsroom_description' })
  }
  return { ready_for_press_releases: missing.length === 0, missing }
}

export async function creditSummary(userId: number, companyId: number) {
  const scopes = prCreditScopes(companyId)
  const balances = await Promise.all(scopes.map(([cid, type]) => creditBalance(userId, cid, type)))
  const brand = balances[0] + balances[2] // brand-level 'pr' + legacy 'credits'
  const account = balances[1] + balances[3] // account-level
  return {
    brand_credits: brand,
    account_credits: account,
    available_for_this_brand: brand + account,
    note: 'One press release credit is consumed when a release is submitted to the editorial queue. Brand credits are used before account credits.',
  }
}

// ── tools ──

export const brandTools = [
  defineTool({
    name: 'list_brands',
    title: 'List brands',
    description:
      'List the brands (companies) this API key can manage, with logo/newsroom basics. Use the returned brand_uuid in other tools.',
    scope: 'brands:read',
    readOnly: true,
    input: z.object({}),
    run: async (_args, ctx) => {
      const brands = await listReachableBrands(ctx)
      return {
        count: brands.length,
        brands: brands.map((b) => ({
          brand_uuid: b.uuid,
          name: b.companyName,
          website: b.website,
          logo_url: b.logoUrl,
          newsroom_uri: b.nrUri,
        })),
      }
    },
  }),

  defineTool({
    name: 'get_brand',
    title: 'Get brand profile',
    description:
      'Full brand profile, PR contacts, press-release readiness (what is still missing before a release can be created) and credit balances.',
    scope: 'brands:read',
    readOnly: true,
    input: z.object({ brand_uuid: brandUuid }),
    run: async ({ brand_uuid }, ctx) => {
      const co = await requireBrand(ctx, brand_uuid, 'collaborator')
      const contacts = await db
        .select()
        .from(contact)
        .where(and(eq(contact.companyId, co.id), sql`${contact.isDeleted} IS NOT TRUE`))
      return {
        ...brandView(co),
        contacts: contacts.map(contactView),
        readiness: await brandReadiness(co),
        credits: await creditSummary(ctx.userId, co.id),
      }
    },
  }),

  defineTool({
    name: 'create_brand',
    title: 'Create brand',
    description:
      'Create a new brand (company profile) in the agency account. A brand needs a website, logo, at least one PR contact and a newsroom title/description before press releases can be created: follow up with upload_brand_logo, add_contact and update_brand. Not available to keys restricted to specific brands.',
    scope: 'brands:write',
    input: z.object({
      name: z.string().min(1).max(100).describe('Brand / company name'),
      website: profileFields.website.min(1),
      newsroom_title: z.string().max(128).optional(),
      newsroom_description: z.string().max(10000).optional().describe('HTML or plain text shown on the public newsroom'),
      address_line1: profileFields.address_line1.optional(),
      address_line2: profileFields.address_line2.optional(),
      city: profileFields.city.optional(),
      state: profileFields.state.optional(),
      postal_code: profileFields.postal_code.optional(),
      country_code: profileFields.country_code.optional(),
      phone: profileFields.phone.optional(),
      email: profileFields.email.optional(),
      linkedin_url: profileFields.linkedin_url.optional(),
      x_url: profileFields.x_url.optional(),
      youtube_url: profileFields.youtube_url.optional(),
      instagram_url: profileFields.instagram_url.optional(),
      facebook_url: profileFields.facebook_url.optional(),
      tiktok_url: profileFields.tiktok_url.optional(),
    }),
    run: async (args, ctx) => {
      if (ctx.companyIds !== null) {
        throw new McpToolError(
          'This API key is restricted to specific brands and cannot create new ones. Use an unrestricted key.',
          'forbidden',
        )
      }
      const name = args.name.trim()
      if (!name) throw new McpToolError('name is required')

      const nrUri = await generateUniqueNrUri(name).catch(() => {
        throw new McpToolError('Could not derive a newsroom address from that brand name; use letters or numbers.')
      })

      const description = args.newsroom_description ? stripActiveHtml(args.newsroom_description) : undefined
      const [created] = await db
        .insert(company)
        .values({
          uuid: uuidv4(),
          userId: ctx.userId,
          companyName: name,
          nrUri,
          nrTitle: args.newsroom_title?.trim() || null,
          nrDesc: description && htmlToText(description) ? description : null,
          ...columnsFrom(args),
        })
        .returning()

      ctx.audit.companyId = created.id
      getPostHog().capture({
        distinctId: String(ctx.userId),
        event: 'company_created',
        properties: { company_id: created.id, company_uuid: created.uuid, via: 'mcp' },
      })

      return { ...brandView(created), readiness: await brandReadiness(created) }
    },
  }),

  defineTool({
    name: 'update_brand',
    title: 'Update brand profile',
    description:
      'Update any brand profile field, including newsroom settings. Only the fields you pass are changed; pass "" to clear an optional field. Changing newsroom_uri keeps a redirect from the old address.',
    scope: 'brands:write',
    input: z.object({ brand_uuid: brandUuid }).extend(
      z
        .object({
          name: z.string().min(1).max(100),
          newsroom_uri: z.string().min(3).max(32).describe('Public newsroom address: letters, numbers, hyphens'),
          newsroom_title: z.string().min(1).max(128),
          newsroom_description: z.string().min(1).max(10000).describe('HTML or plain text'),
          ...profileFields,
        })
        .partial().shape,
    ),
    run: async (args, ctx) => {
      const co = await requireBrand(ctx, args.brand_uuid, 'brand_admin')

      const set: Record<string, unknown> = columnsFrom(args)
      if (args.website !== undefined && !args.website.trim()) {
        throw new McpToolError('website cannot be cleared; every brand needs one')
      }
      if (args.name !== undefined) {
        if (!args.name.trim()) throw new McpToolError('name cannot be empty')
        set.companyName = args.name.trim()
      }
      if (args.newsroom_title !== undefined) {
        if (!args.newsroom_title.trim()) throw new McpToolError('newsroom_title cannot be empty')
        set.nrTitle = args.newsroom_title.trim().slice(0, 128)
      }
      if (args.newsroom_description !== undefined) {
        const cleaned = stripActiveHtml(args.newsroom_description)
        if (!htmlToText(cleaned)) throw new McpToolError('newsroom_description cannot be empty')
        set.nrDesc = cleaned
      }

      if (args.newsroom_uri !== undefined) {
        const slug = args.newsroom_uri.trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '').slice(0, 32)
        if (slug.length < 3) throw new McpToolError('newsroom_uri must be at least 3 characters (letters, numbers, hyphens)')
        if (slug !== co.nrUri) {
          const taken = await db.query.company.findFirst({
            where: and(eq(company.nrUri, slug), ne(company.id, co.id)),
            columns: { id: true },
          })
          if (taken) throw new McpToolError('That newsroom address is already taken', 'conflict')
          if (co.nrUri) await db.insert(newsroomRedirects).values({ companyId: co.id, oldUri: co.nrUri, newUri: slug })
          set.nrUri = slug
        }
      }

      if (Object.keys(set).length === 0) throw new McpToolError('No fields to update were provided')

      const [updated] = await db.update(company).set(set).where(eq(company.id, co.id)).returning()
      return { ...brandView(updated), readiness: await brandReadiness(updated) }
    },
  }),

  defineTool({
    name: 'get_credits',
    title: 'Get press release credit balance',
    description:
      'Press release credits available to a brand (brand credits first, then account credits). A release needs one credit to be created and consumes it on submission.',
    scope: 'brands:read',
    readOnly: true,
    input: z.object({ brand_uuid: brandUuid }),
    run: async ({ brand_uuid }, ctx) => {
      const co = await requireBrand(ctx, brand_uuid, 'collaborator')
      return creditSummary(ctx.userId, co.id)
    },
  }),

  // ── PR contacts ──

  defineTool({
    name: 'list_contacts',
    title: 'List PR contacts',
    description: "A brand's PR contacts. The primary contact is used on new press releases by default.",
    scope: 'brands:read',
    readOnly: true,
    input: z.object({ brand_uuid: brandUuid }),
    run: async ({ brand_uuid }, ctx) => {
      const co = await requireBrand(ctx, brand_uuid, 'collaborator')
      const rows = await db
        .select()
        .from(contact)
        .where(and(eq(contact.companyId, co.id), sql`${contact.isDeleted} IS NOT TRUE`))
      return { contacts: rows.map(contactView) }
    },
  }),

  defineTool({
    name: 'add_contact',
    title: 'Add PR contact',
    description:
      "Add a PR contact to a brand. The brand's first contact automatically becomes primary; pass is_primary to make a later one primary.",
    scope: 'brands:write',
    input: z.object({
      brand_uuid: brandUuid,
      name: z.string().min(1).max(64),
      title: z.string().max(128).optional(),
      email: z.string().max(128).optional(),
      phone: z.string().max(30).optional(),
      is_primary: z.boolean().optional(),
    }),
    run: async (args, ctx) => {
      const co = await requireBrand(ctx, args.brand_uuid, 'brand_admin')
      const created = await db.transaction(async (tx) => {
        const [live] = await tx
          .select({ count: sql<number>`count(*)` })
          .from(contact)
          .where(and(eq(contact.companyId, co.id), sql`${contact.isDeleted} IS NOT TRUE`))
        const makePrimary = !!args.is_primary || Number(live?.count || 0) === 0
        if (makePrimary) {
          await tx.update(contact).set({ isPrimary: false }).where(and(eq(contact.companyId, co.id), eq(contact.isPrimary, true)))
        }
        const [row] = await tx
          .insert(contact)
          .values({
            uuid: randomUUID(),
            userId: ctx.userId,
            companyId: co.id,
            name: args.name.trim(),
            title: args.title?.trim() || null,
            email: args.email?.trim() || null,
            phone: args.phone?.trim() || null,
            isPrimary: makePrimary,
          })
          .returning()
        return row
      })
      return contactView(created)
    },
  }),

  defineTool({
    name: 'update_contact',
    title: 'Update PR contact',
    description: 'Change a PR contact. Only the fields you pass change; pass "" to clear title/email/phone.',
    scope: 'brands:write',
    input: z.object({
      brand_uuid: brandUuid,
      contact_uuid: z.string().min(8).max(36),
      name: z.string().min(1).max(64).optional(),
      title: z.string().max(128).optional(),
      email: z.string().max(128).optional(),
      phone: z.string().max(30).optional(),
      is_primary: z.boolean().optional().describe('true to make this the primary contact (it cannot be switched off directly)'),
    }),
    run: async (args, ctx) => {
      const co = await requireBrand(ctx, args.brand_uuid, 'brand_admin')
      const existing = await db.query.contact.findFirst({
        where: and(eq(contact.uuid, args.contact_uuid), eq(contact.companyId, co.id), sql`${contact.isDeleted} IS NOT TRUE`),
      })
      if (!existing) throw new McpToolError('Contact not found', 'not_found')

      const makePrimary = !!args.is_primary && !existing.isPrimary
      const updated = await db.transaction(async (tx) => {
        if (makePrimary) {
          await tx.update(contact).set({ isPrimary: false }).where(and(eq(contact.companyId, co.id), eq(contact.isPrimary, true)))
        }
        const [row] = await tx
          .update(contact)
          .set({
            ...(args.name !== undefined ? { name: args.name.trim() } : {}),
            ...(args.title !== undefined ? { title: args.title.trim() || null } : {}),
            ...(args.email !== undefined ? { email: args.email.trim() || null } : {}),
            ...(args.phone !== undefined ? { phone: args.phone.trim() || null } : {}),
            ...(makePrimary ? { isPrimary: true } : {}),
          })
          .where(eq(contact.id, existing.id))
          .returning()
        return row
      })
      return contactView(updated)
    },
  }),

  defineTool({
    name: 'delete_contact',
    title: 'Delete PR contact',
    description: 'Remove a PR contact. Refused while the contact is assigned to a press release.',
    scope: 'brands:write',
    destructive: true,
    input: z.object({ brand_uuid: brandUuid, contact_uuid: z.string().min(8).max(36) }),
    run: async (args, ctx) => {
      const co = await requireBrand(ctx, args.brand_uuid, 'brand_admin')
      const existing = await db.query.contact.findFirst({
        where: and(eq(contact.uuid, args.contact_uuid), eq(contact.companyId, co.id), sql`${contact.isDeleted} IS NOT TRUE`),
      })
      if (!existing) throw new McpToolError('Contact not found', 'not_found')

      const assigned = await db.query.releases.findFirst({
        where: and(eq(releases.primaryContactId, existing.id), sql`${releases.isDeleted} IS NOT TRUE`),
        columns: { id: true },
      })
      if (assigned) {
        throw new McpToolError('This contact is assigned to a press release and cannot be removed. Edit it instead.', 'conflict')
      }
      await db.update(contact).set({ isDeleted: true, isPrimary: false }).where(eq(contact.id, existing.id))
      return { deleted: true }
    },
  }),
]
