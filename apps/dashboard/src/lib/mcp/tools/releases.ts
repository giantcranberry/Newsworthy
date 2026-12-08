import { z } from 'zod'
import { randomUUID } from 'crypto'
import slugify from 'slugify'
import { v4 as uuidv4 } from 'uuid'
import { db } from '@/db'
import {
  banners,
  category,
  contact,
  images,
  queue,
  region,
  releaseCategories,
  releaseImages,
  releaseNotes,
  releaseRegions,
  releases,
} from '@/db/schema'
import { and, asc, desc, eq, inArray, max, sql } from 'drizzle-orm'
import { getPostHog } from '@/lib/posthog'
import { sendSmsNotification } from '@/lib/twilio'
import { isInsufficientCreditsDbError } from '@/lib/brand-credits'
import {
  InsufficientCreditsError,
  getMissingSubmitFields,
  hasSubmitCredit,
  isAlreadySubmitted,
  submitReleaseToQueue,
} from '@/lib/pr-submit'
import { uploadPRImage, uploadPodcastBanner } from '@/services/s3'
import {
  McpToolError,
  assertEditable,
  listReachableBrands,
  requireBrand,
  requireRelease,
  type BrandRow,
  type ReleaseRow,
} from '../access'
import { cleanReleaseHtml, htmlToText } from '../html'
import { loadImageInput } from '../images'
import { brandReadiness, creditSummary } from './brands'
import { imageSource } from './assets'
import { defineTool } from './define'
import { contactView, newsImageView, socialImageView } from './serialize'

const brandUuid = z.string().min(8).max(36).describe('uuid of the brand (from list_brands)')
const releaseUuid = z.string().min(8).max(36).describe('uuid of the press release')

const MAX_RELEASE_IMAGES = 20

const releaseFields = {
  title: z.string().min(1).max(180).describe('Headline, up to 180 characters'),
  abstract: z.string().min(1).max(2000).describe('One-paragraph summary shown in listings and search results'),
  body: z.string().min(1).max(200_000).describe('Press release body as HTML (p, h3, ul, a, strong, em, blockquote...). Do not repeat the headline.'),
  location: z.string().min(1).max(120).describe('Dateline location, e.g. "Austin, TX"'),
  pullquote: z.string().max(1000).describe('Optional highlighted quote'),
  contact_uuid: z.string().min(8).max(36).describe('PR contact (from list_contacts). Defaults to the brand primary contact.'),
  category_ids: z.array(z.number().int().positive()).max(10).describe('Category ids from list_taxonomy; the first is the primary category'),
  region_ids: z.array(z.number().int().positive()).max(20).describe('Region ids from list_taxonomy'),
  video_url: z.string().max(254).refine((s) => s === '' || /^https?:\/\/\S+$/i.test(s), 'must be an http(s) URL'),
  release_at: z.string().max(40).describe('Requested publish time, ISO 8601 (e.g. 2026-12-15T14:00:00Z). Omit to publish when approved.'),
  timezone: z.string().max(32).describe('IANA timezone for release_at, e.g. America/Chicago'),
}

const slugFor = (title: string) => slugify(title, { lower: true, strict: true, trim: true }).slice(0, 200)

function parseReleaseAt(value: string | undefined): Date | null | undefined {
  if (value === undefined) return undefined
  if (value === '') return null
  const d = new Date(value)
  if (isNaN(d.getTime())) throw new McpToolError('release_at must be an ISO 8601 date-time')
  return d
}

async function resolveContactId(brand: BrandRow, contactUuid: string | undefined): Promise<number | null> {
  if (contactUuid) {
    const c = await db.query.contact.findFirst({
      where: and(eq(contact.uuid, contactUuid), eq(contact.companyId, brand.id), sql`${contact.isDeleted} IS NOT TRUE`),
      columns: { id: true },
    })
    if (!c) throw new McpToolError('contact_uuid does not match a contact on this brand', 'not_found')
    return c.id
  }
  const rows = await db
    .select({ id: contact.id, isPrimary: contact.isPrimary })
    .from(contact)
    .where(and(eq(contact.companyId, brand.id), sql`${contact.isDeleted} IS NOT TRUE`, sql`${contact.isArchived} IS NOT TRUE`))
    .orderBy(desc(contact.isPrimary), asc(contact.id))
    .limit(1)
  return rows[0]?.id ?? null
}

async function validateTaxonomy(categoryIds: number[] | undefined, regionIds: number[] | undefined) {
  if (categoryIds?.length) {
    const found = await db.select({ id: category.id }).from(category).where(inArray(category.id, categoryIds))
    if (found.length !== new Set(categoryIds).size) throw new McpToolError('One or more category_ids are invalid. See list_taxonomy.')
  }
  if (regionIds?.length) {
    const found = await db.select({ id: region.id }).from(region).where(inArray(region.id, regionIds))
    if (found.length !== new Set(regionIds).size) throw new McpToolError('One or more region_ids are invalid. See list_taxonomy.')
  }
}

async function replaceTaxonomy(releaseId: number, categoryIds: number[] | undefined, regionIds: number[] | undefined) {
  if (categoryIds !== undefined) {
    await db.delete(releaseCategories).where(eq(releaseCategories.releaseId, releaseId))
    const unique = [...new Set(categoryIds)]
    if (unique.length) await db.insert(releaseCategories).values(unique.map((categoryId) => ({ releaseId, categoryId })))
  }
  if (regionIds !== undefined) {
    await db.delete(releaseRegions).where(eq(releaseRegions.releaseId, releaseId))
    const unique = [...new Set(regionIds)]
    if (unique.length) await db.insert(releaseRegions).values(unique.map((regionId) => ({ releaseId, regionId })))
  }
}

async function syncPrimaryImage(releaseId: number) {
  const first = await db.query.releaseImages.findFirst({
    where: eq(releaseImages.releaseId, releaseId),
    orderBy: [asc(releaseImages.sortOrder)],
  })
  await db.update(releases).set({ primaryImageId: first?.imageId ?? null }).where(eq(releases.id, releaseId))
}

const MISSING_FIX: Record<string, string> = {
  title: 'update_press_release with title',
  abstract: 'update_press_release with abstract',
  body: 'update_press_release with body',
  location: 'update_press_release with location',
  primaryContactId: 'add_contact, then update_press_release with contact_uuid',
  bannerId: 'set_release_social_image (a social/share image is required)',
  companyLogo: 'upload_brand_logo',
}

async function readiness(userId: number, release: ReleaseRow) {
  const missing = await getMissingSubmitFields(release)
  const hasCredit = await hasSubmitCredit(userId, release, { allowFreeFirstPr: false })
  return {
    ready_to_submit: missing.length === 0 && hasCredit && !release.pendingUpgrades,
    missing: missing.map((m) => ({ requirement: m, fix: MISSING_FIX[m] ?? m })),
    has_credit: hasCredit,
  }
}

async function releaseView(userId: number, release: ReleaseRow, brand: BrandRow) {
  const [cats, regs, imgs, primary, banner, notes, q] = await Promise.all([
    db
      .select({ id: category.id, name: category.name })
      .from(releaseCategories)
      .innerJoin(category, eq(category.id, releaseCategories.categoryId))
      .where(eq(releaseCategories.releaseId, release.id)),
    db
      .select({ id: region.id, name: region.name })
      .from(releaseRegions)
      .innerJoin(region, eq(region.id, releaseRegions.regionId))
      .where(eq(releaseRegions.releaseId, release.id)),
    db.query.releaseImages.findMany({
      where: eq(releaseImages.releaseId, release.id),
      orderBy: [asc(releaseImages.sortOrder)],
      with: { image: true },
    }),
    release.primaryContactId
      ? db.query.contact.findFirst({ where: eq(contact.id, release.primaryContactId) })
      : Promise.resolve(undefined),
    release.bannerId ? db.query.banners.findFirst({ where: eq(banners.id, release.bannerId) }) : Promise.resolve(undefined),
    db.select().from(releaseNotes).where(eq(releaseNotes.prId, release.id)).orderBy(desc(releaseNotes.createdAt)).limit(5),
    db.query.queue.findFirst({ where: eq(queue.releaseId, release.id) }),
  ])

  return {
    release_uuid: release.uuid,
    brand_uuid: brand.uuid,
    status: release.status,
    title: release.title,
    abstract: release.abstract,
    body: release.body,
    pullquote: release.pullquote,
    location: release.location,
    video_url: release.videoUrl,
    release_at: release.releaseAt,
    timezone: release.timezone,
    categories: cats,
    regions: regs,
    contact: primary ? contactView(primary) : null,
    news_images: imgs.map((r) => newsImageView(r.image)),
    social_image: banner ? socialImageView(banner) : null,
    editorial_queue: q ? { submitted_at: q.submitted, approved_at: q.approved, returned_at: q.returned } : null,
    // Editor feedback, e.g. why a release was returned to draft
    recent_editorial_notes: notes.map((n) => ({ from: n.fromName, note: n.note, at: n.createdAt })),
    readiness: await readiness(userId, release),
  }
}

export const releaseTools = [
  defineTool({
    name: 'list_taxonomy',
    title: 'List categories and regions',
    description: 'Reference lists of category and region ids to use when creating or updating a press release.',
    scope: 'releases:read',
    readOnly: true,
    input: z.object({ kind: z.enum(['categories', 'regions']) }),
    run: async ({ kind }) => {
      if (kind === 'categories') {
        const rows = await db.select().from(category).orderBy(category.name)
        return { categories: rows.map((c) => ({ id: c.id, name: c.name, parent: c.parentCategory })) }
      }
      const rows = await db.select().from(region).orderBy(region.name)
      return { regions: rows.map((r) => ({ id: r.id, name: r.name, state: r.state })) }
    },
  }),

  defineTool({
    name: 'create_press_release',
    title: 'Create press release draft',
    description:
      'Create a press release draft for a brand. The brand must be fully set up (see get_brand readiness) and the brand or account must hold at least one press release credit. The credit is only consumed when the draft is submitted. After creating: attach news images (attach_release_image), set the required social image (set_release_social_image), then submit_press_release.',
    scope: 'releases:write',
    input: z.object({
      brand_uuid: brandUuid,
      title: releaseFields.title,
      abstract: releaseFields.abstract,
      body: releaseFields.body,
      location: releaseFields.location,
      pullquote: releaseFields.pullquote.optional(),
      contact_uuid: releaseFields.contact_uuid.optional(),
      category_ids: releaseFields.category_ids.optional(),
      region_ids: releaseFields.region_ids.optional(),
      video_url: releaseFields.video_url.optional(),
      release_at: releaseFields.release_at.optional(),
      timezone: releaseFields.timezone.optional(),
    }),
    run: async (args, ctx) => {
      const brand = await requireBrand(ctx, args.brand_uuid, 'brand_admin')

      const setup = await brandReadiness(brand)
      if (!setup.ready_for_press_releases) {
        throw new McpToolError(
          `This brand isn't set up for press releases yet. Missing: ${setup.missing.map((m) => `${m.requirement} (${m.fix})`).join('; ')}`,
          'brand_not_ready',
        )
      }

      // Credits are charged at submit, but there is no point drafting a
      // release the account can't afford to submit.
      if (!(await hasSubmitCredit(ctx.userId, { id: -1, companyId: brand.id }, { allowFreeFirstPr: false }))) {
        throw new McpToolError(
          'No press release credits are available for this brand or account. Add credits in the Newsworthy dashboard (Billing > Manage Credits) before creating a press release.',
          'insufficient_credits',
        )
      }

      await validateTaxonomy(args.category_ids, args.region_ids)
      const releaseAt = parseReleaseAt(args.release_at)
      const primaryContactId = await resolveContactId(brand, args.contact_uuid)
      const body = cleanReleaseHtml(args.body)
      if (!htmlToText(body)) throw new McpToolError('body is empty after cleaning; provide real HTML content')

      const [created] = await db
        .insert(releases)
        .values({
          uuid: uuidv4().replace(/-/g, ''),
          userId: ctx.userId,
          companyId: brand.id,
          primaryContactId,
          title: args.title.trim(),
          slug: slugFor(args.title),
          abstract: args.abstract.trim(),
          body,
          pullquote: args.pullquote?.trim() || null,
          location: args.location.trim(),
          videoUrl: args.video_url?.trim() || null,
          releaseAt: releaseAt ?? null,
          timezone: args.timezone?.trim() || null,
          status: 'draftnxt',
          createdAt: new Date(),
          editorialHold: false,
        })
        .returning()

      await replaceTaxonomy(created.id, args.category_ids, args.region_ids)

      getPostHog().capture({
        distinctId: String(ctx.userId),
        event: 'press_release_created',
        properties: { release_uuid: created.uuid, release_id: created.id, company_id: brand.id, via: 'mcp' },
      })

      return releaseView(ctx.userId, created, brand)
    },
  }),

  defineTool({
    name: 'update_press_release',
    title: 'Update press release draft',
    description:
      'Edit a draft press release (including one returned by editorial). Only fields you pass change; pass "" to clear pullquote, video_url, release_at or timezone. category_ids / region_ids replace the existing lists. Releases already in the editorial queue or published cannot be edited.',
    scope: 'releases:write',
    input: z.object({ release_uuid: releaseUuid }).extend(
      z
        .object({
          title: releaseFields.title,
          abstract: releaseFields.abstract,
          body: releaseFields.body,
          location: releaseFields.location,
          pullquote: releaseFields.pullquote,
          contact_uuid: releaseFields.contact_uuid,
          category_ids: releaseFields.category_ids,
          region_ids: releaseFields.region_ids,
          video_url: releaseFields.video_url,
          release_at: releaseFields.release_at,
          timezone: releaseFields.timezone,
        })
        .partial().shape,
    ),
    run: async (args, ctx) => {
      const { release, brand } = await requireRelease(ctx, args.release_uuid, 'brand_admin')
      assertEditable(release)
      await validateTaxonomy(args.category_ids, args.region_ids)

      const set: Partial<typeof releases.$inferInsert> = {}
      if (args.title !== undefined) {
        set.title = args.title.trim()
        set.slug = slugFor(args.title)
      }
      if (args.abstract !== undefined) set.abstract = args.abstract.trim()
      if (args.body !== undefined) {
        const cleaned = cleanReleaseHtml(args.body)
        if (!htmlToText(cleaned)) throw new McpToolError('body is empty after cleaning; provide real HTML content')
        set.body = cleaned
      }
      if (args.location !== undefined) set.location = args.location.trim()
      if (args.pullquote !== undefined) set.pullquote = args.pullquote.trim() || null
      if (args.video_url !== undefined) set.videoUrl = args.video_url.trim() || null
      if (args.timezone !== undefined) set.timezone = args.timezone.trim() || null
      if (args.release_at !== undefined) set.releaseAt = parseReleaseAt(args.release_at) ?? null
      if (args.contact_uuid !== undefined) set.primaryContactId = await resolveContactId(brand, args.contact_uuid)

      const touchesTaxonomy = args.category_ids !== undefined || args.region_ids !== undefined
      if (Object.keys(set).length === 0 && !touchesTaxonomy) throw new McpToolError('No fields to update were provided')

      let updated = release
      if (Object.keys(set).length > 0) {
        ;[updated] = await db.update(releases).set(set).where(eq(releases.id, release.id)).returning()
      }
      await replaceTaxonomy(release.id, args.category_ids, args.region_ids)
      return releaseView(ctx.userId, updated, brand)
    },
  }),

  defineTool({
    name: 'get_press_release',
    title: 'Get press release',
    description:
      'A press release with its content, images, editorial status, any recent editor notes, and a readiness checklist (what is still missing before it can be submitted).',
    scope: 'releases:read',
    readOnly: true,
    input: z.object({ release_uuid: releaseUuid }),
    run: async ({ release_uuid }, ctx) => {
      const { release, brand } = await requireRelease(ctx, release_uuid, 'collaborator')
      return releaseView(ctx.userId, release, brand)
    },
  }),

  defineTool({
    name: 'list_press_releases',
    title: 'List press releases',
    description: 'Press releases across the brands this key can reach, newest first (20 per page). Optionally filter by brand and/or status (e.g. draftnxt, draft, review, hold, approved, sent).',
    scope: 'releases:read',
    readOnly: true,
    input: z.object({
      brand_uuid: brandUuid.optional(),
      status: z.string().max(10).optional(),
      page: z.number().int().min(1).max(10000).optional(),
    }),
    run: async (args, ctx) => {
      let brands: BrandRow[]
      if (args.brand_uuid) brands = [await requireBrand(ctx, args.brand_uuid, 'collaborator')]
      else brands = await listReachableBrands(ctx)
      if (brands.length === 0) return { total: 0, page: 1, releases: [] }

      const page = args.page ?? 1
      const perPage = 20
      const where = and(
        inArray(releases.companyId, brands.map((b) => b.id)),
        sql`${releases.isDeleted} IS NOT TRUE`,
        args.status ? eq(releases.status, args.status) : undefined,
      )
      const rows = await db
        .select({
          uuid: releases.uuid,
          status: releases.status,
          title: releases.title,
          createdAt: releases.createdAt,
          releaseAt: releases.releaseAt,
          companyId: releases.companyId,
        })
        .from(releases)
        .where(where)
        .orderBy(desc(releases.createdAt))
        .limit(perPage)
        .offset((page - 1) * perPage)
      const [{ count }] = await db.select({ count: sql<number>`count(*)` }).from(releases).where(where)
      const brandById = new Map(brands.map((b) => [b.id, b]))

      return {
        total: Number(count),
        page,
        per_page: perPage,
        releases: rows.map((r) => ({
          release_uuid: r.uuid,
          brand_uuid: brandById.get(r.companyId)?.uuid,
          brand: brandById.get(r.companyId)?.companyName,
          status: r.status,
          title: r.title,
          created_at: r.createdAt,
          release_at: r.releaseAt,
        })),
      }
    },
  }),

  defineTool({
    name: 'attach_release_image',
    title: 'Attach news image to press release',
    description:
      'Add a news image to a draft release, either an existing library image (image_uuid from list_brand_images) or a new upload (image_base64 / image_url with alt_text). Images appear in the order attached; the first is the lead image (resized to fit 1200x1200).',
    scope: 'releases:write',
    input: z.object({
      release_uuid: releaseUuid,
      image_uuid: z.string().min(8).max(36).optional().describe('Existing library image to attach'),
      alt_text: z.string().min(1).max(255).optional().describe('Required when uploading a new image'),
      credit: z.string().max(128).optional(),
      ...imageSource,
    }),
    run: async (args, ctx) => {
      const { release } = await requireRelease(ctx, args.release_uuid, 'brand_admin')
      assertEditable(release)

      const uploading = !!(args.image_base64?.trim() || args.image_url?.trim())
      if (!!args.image_uuid === uploading) throw new McpToolError('Provide either image_uuid, or an image_base64 / image_url to upload')

      const existingCount = await db.$count(releaseImages, eq(releaseImages.releaseId, release.id))
      if (existingCount >= MAX_RELEASE_IMAGES) throw new McpToolError(`A press release can have at most ${MAX_RELEASE_IMAGES} images`)

      let image: typeof images.$inferSelect | undefined
      if (args.image_uuid) {
        image = await db.query.images.findFirst({
          where: and(eq(images.uuid, args.image_uuid), eq(images.companyId, release.companyId), sql`${images.isDeleted} IS NOT TRUE`),
        })
        if (!image) throw new McpToolError('Image not found in this brand\'s library', 'not_found')
      } else {
        if (!args.alt_text?.trim()) throw new McpToolError('alt_text is required when uploading an image')
        const { buffer } = await loadImageInput(args)
        const { url, width, height, filesize } = await uploadPRImage(buffer, release.id, 'primary')
        ;[image] = await db
          .insert(images)
          .values({
            uuid: randomUUID(),
            userId: ctx.userId,
            companyId: release.companyId,
            url,
            title: args.alt_text.trim(),
            caption: args.alt_text.trim(),
            imgCredits: args.credit?.trim() || null,
            width,
            height,
            filesize,
            source: 'upload',
          })
          .returning()
      }

      const already = await db.query.releaseImages.findFirst({
        where: and(eq(releaseImages.releaseId, release.id), eq(releaseImages.imageId, image.id)),
      })
      if (!already) {
        const [{ maxSort }] = await db.select({ maxSort: max(releaseImages.sortOrder) }).from(releaseImages).where(eq(releaseImages.releaseId, release.id))
        await db.insert(releaseImages).values({ releaseId: release.id, imageId: image.id, sortOrder: (maxSort ?? -1) + 1 })
        await syncPrimaryImage(release.id)
      }
      return newsImageView(image)
    },
  }),

  defineTool({
    name: 'remove_release_image',
    title: 'Remove news image from press release',
    description: "Detach a news image from a draft release. The image stays in the brand's library.",
    scope: 'releases:write',
    input: z.object({ release_uuid: releaseUuid, image_uuid: z.string().min(8).max(36) }),
    run: async (args, ctx) => {
      const { release } = await requireRelease(ctx, args.release_uuid, 'brand_admin')
      assertEditable(release)
      const image = await db.query.images.findFirst({
        where: and(eq(images.uuid, args.image_uuid), eq(images.companyId, release.companyId)),
        columns: { id: true },
      })
      if (!image) throw new McpToolError('Image not found', 'not_found')
      await db.delete(releaseImages).where(and(eq(releaseImages.releaseId, release.id), eq(releaseImages.imageId, image.id)))
      await syncPrimaryImage(release.id)
      return { removed: true }
    },
  }),

  defineTool({
    name: 'set_release_social_image',
    title: 'Set press release social image',
    description:
      'Set the social/share image of a draft release (required before submission), using an existing library image (image_uuid from list_brand_images kind="social") or a new upload. Output is exactly 1200x630; other aspect ratios are placed on a blurred copy of the image instead of being cropped.',
    scope: 'releases:write',
    input: z.object({
      release_uuid: releaseUuid,
      image_uuid: z.string().min(8).max(36).optional().describe('Existing social image from the brand library'),
      alt_text: z.string().min(1).max(255).optional().describe('Required when uploading a new image'),
      credit: z.string().max(128).optional(),
      ...imageSource,
    }),
    run: async (args, ctx) => {
      const { release } = await requireRelease(ctx, args.release_uuid, 'brand_admin')
      assertEditable(release)

      const uploading = !!(args.image_base64?.trim() || args.image_url?.trim())
      if (!!args.image_uuid === uploading) throw new McpToolError('Provide either image_uuid, or an image_base64 / image_url to upload')

      let banner: typeof banners.$inferSelect | undefined
      if (args.image_uuid) {
        banner = await db.query.banners.findFirst({
          where: and(eq(banners.uuid, args.image_uuid), eq(banners.companyId, release.companyId), sql`${banners.isDeleted} IS NOT TRUE`),
        })
        if (!banner) throw new McpToolError('Social image not found in this brand\'s library', 'not_found')
      } else {
        if (!args.alt_text?.trim()) throw new McpToolError('alt_text is required when uploading an image')
        const { buffer } = await loadImageInput(args)
        const { url, width, height, filesize } = await uploadPodcastBanner(buffer, release.id)
        ;[banner] = await db
          .insert(banners)
          .values({
            uuid: randomUUID(),
            userId: ctx.userId,
            companyId: release.companyId,
            title: args.alt_text.trim(),
            caption: args.alt_text.trim(),
            imgCredits: args.credit?.trim() || null,
            url,
            frontPageUrl: url,
            cdnUrl: url,
            width,
            height,
            filesize,
            source: 'upload',
          })
          .returning()
      }

      // The previous banner stays in the library (it may be shared); only the link changes.
      await db.update(releases).set({ bannerId: banner.id }).where(eq(releases.id, release.id))
      return socialImageView(banner)
    },
  }),

  defineTool({
    name: 'submit_press_release',
    title: 'Submit press release to the editorial queue',
    description:
      'Submit a draft press release to the Newsworthy editorial queue. This sends it straight to editors: it does NOT go through stakeholder approval. One press release credit is consumed (brand credits first, then account credits); submission is refused if none is available. Requires title, abstract, body, location, a PR contact, a social image and a brand logo (see readiness in get_press_release). Cannot be undone from here.',
    scope: 'releases:submit',
    input: z.object({
      release_uuid: releaseUuid,
      release_at: releaseFields.release_at.optional(),
      timezone: releaseFields.timezone.optional(),
    }),
    run: async (args, ctx) => {
      const { release, brand } = await requireRelease(ctx, args.release_uuid, 'brand_admin')

      if (release.source !== 'manual') {
        throw new McpToolError('Only standard press releases can be submitted through MCP', 'not_supported')
      }
      if (isAlreadySubmitted(release.status)) {
        throw new McpToolError(`This press release is already "${release.status}" and cannot be submitted again`, 'already_submitted')
      }
      assertEditable(release)
      if (release.pendingUpgrades) {
        throw new McpToolError('This release has unpaid upgrades selected in the dashboard. Complete or remove them there first.', 'payment_required')
      }

      const missing = await getMissingSubmitFields(release)
      if (missing.length > 0) {
        throw new McpToolError(
          `Not ready to submit. Missing: ${missing.map((m) => `${m} (${MISSING_FIX[m] ?? m})`).join('; ')}`,
          'missing_fields',
        )
      }

      const releaseAt = parseReleaseAt(args.release_at)

      try {
        const { isResubmission } = await submitReleaseToQueue(release, ctx.userId, {
          releaseAt: releaseAt ?? undefined,
          timezone: args.timezone?.trim() || undefined,
          allowFreeFirstPr: false, // MCP always spends real credits
        })

        // Leave a trail for editors: this release skipped stakeholder approval.
        await db.insert(releaseNotes).values({
          prId: release.id,
          fromId: ctx.userId,
          fromName: `${ctx.userName} (MCP)`.slice(0, 32),
          note: `Submitted via MCP API; stakeholder approval was not requested.${isResubmission ? ' (resubmission)' : ''}`,
          createdAt: new Date(),
        })

        sendSmsNotification(`PR submitted for review (via MCP): "${release.title}"`)
        getPostHog().capture({
          distinctId: String(ctx.userId),
          event: 'press_release_submitted',
          properties: { release_uuid: release.uuid, release_id: release.id, company_id: release.companyId, is_resubmission: isResubmission, via: 'mcp' },
        })

        return {
          release_uuid: release.uuid,
          status: 'review',
          editorial_queue: 'submitted',
          stakeholder_approval: 'bypassed',
          credits: await creditSummary(ctx.userId, brand.id),
        }
      } catch (err) {
        if (err instanceof InsufficientCreditsError || isInsufficientCreditsDbError(err)) {
          throw new McpToolError(
            'No press release credits are available for this brand or account, so the release was not submitted. Add credits in the Newsworthy dashboard (Billing > Manage Credits).',
            'insufficient_credits',
          )
        }
        throw err
      }
    },
  }),
]
