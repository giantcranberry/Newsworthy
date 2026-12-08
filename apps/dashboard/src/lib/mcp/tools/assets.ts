import { z } from 'zod'
import { randomUUID } from 'crypto'
import { db } from '@/db'
import { banners, company, images, releaseImages, releases } from '@/db/schema'
import { and, desc, eq, sql } from 'drizzle-orm'
import { deleteLogo, deletePRImage, uploadCompanyImage, uploadLogo, uploadPodcastBanner } from '@/services/s3'
import { McpToolError, requireBrand } from '../access'
import { loadImageInput } from '../images'
import { defineTool } from './define'
import { newsImageView, socialImageView } from './serialize'

const brandUuid = z.string().min(8).max(36).describe('uuid of the brand (from list_brands)')

/** Image source fields shared by every upload tool. */
export const imageSource = {
  image_base64: z
    .string()
    .optional()
    .describe('Image bytes, base64-encoded (raw or a data: URI). Keep under ~3 MB; use image_url for larger files.'),
  image_url: z.string().max(2048).optional().describe('Public https URL the server will download the image from.'),
}

const altText = z
  .string()
  .min(1)
  .max(255)
  .describe('Alt text / description of the image. Required for accessibility and SEO.')
const credit = z.string().max(128).optional().describe('Photo credit, e.g. "Photo: Jane Doe"')

export const assetTools = [
  defineTool({
    name: 'upload_brand_logo',
    title: 'Upload brand logo',
    description:
      'Set the brand logo (replaces any existing logo). PNG, JPEG, WebP or SVG. Raster logos are resized to fit 400x400 and saved as PNG.',
    scope: 'assets:write',
    input: z.object({ brand_uuid: brandUuid, ...imageSource }),
    run: async (args, ctx) => {
      const co = await requireBrand(ctx, args.brand_uuid, 'brand_admin')
      const { buffer, mimeType } = await loadImageInput(args, { allowSvg: true })
      const logoUrl = await uploadLogo(buffer, co.id, mimeType)
      if (co.logoUrl) await deleteLogo(co.logoUrl)
      await db.update(company).set({ logoUrl }).where(eq(company.id, co.id))
      return { logo_url: logoUrl }
    },
  }),

  defineTool({
    name: 'upload_brand_image',
    title: 'Upload brand image',
    description:
      'Add an image to the brand\'s asset library. kind="news" is a photo for the body of press releases (resized to fit 1200x800). kind="social" is the share image used on social networks and link previews (output is exactly 1200x630; images with another aspect ratio are placed on a blurred copy of themselves rather than cropped). Attach library images to a release with attach_release_image / set_release_social_image.',
    scope: 'assets:write',
    input: z.object({
      brand_uuid: brandUuid,
      kind: z.enum(['news', 'social']),
      alt_text: altText,
      credit,
      ...imageSource,
    }),
    run: async (args, ctx) => {
      const co = await requireBrand(ctx, args.brand_uuid, 'brand_admin')
      const { buffer } = await loadImageInput(args)
      const title = args.alt_text.trim()

      if (args.kind === 'social') {
        const { url, width, height, filesize } = await uploadPodcastBanner(buffer, co.id)
        const [row] = await db
          .insert(banners)
          .values({
            uuid: randomUUID(),
            userId: ctx.userId,
            companyId: co.id,
            title,
            caption: title,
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
        return socialImageView(row)
      }

      const { url, width, height, filesize } = await uploadCompanyImage(buffer, co.id)
      const [row] = await db
        .insert(images)
        .values({
          uuid: randomUUID(),
          userId: ctx.userId,
          companyId: co.id,
          title,
          caption: title,
          imgCredits: args.credit?.trim() || null,
          url,
          width,
          height,
          filesize,
          source: 'upload',
        })
        .returning()
      return newsImageView(row)
    },
  }),

  defineTool({
    name: 'list_brand_images',
    title: 'List brand images',
    description: "The brand's image library, newest first (24 per page). Includes image_uuid values for attaching to releases.",
    scope: 'brands:read',
    readOnly: true,
    input: z.object({
      brand_uuid: brandUuid,
      kind: z.enum(['news', 'social']),
      page: z.number().int().min(1).max(1000).optional(),
    }),
    run: async (args, ctx) => {
      const co = await requireBrand(ctx, args.brand_uuid, 'collaborator')
      const perPage = 24
      const page = args.page ?? 1

      if (args.kind === 'social') {
        const where = and(eq(banners.companyId, co.id), sql`${banners.isDeleted} IS NOT TRUE`)
        const rows = await db.select().from(banners).where(where).orderBy(desc(banners.id)).limit(perPage).offset((page - 1) * perPage)
        const [{ count }] = await db.select({ count: sql<number>`count(*)` }).from(banners).where(where)
        return { page, per_page: perPage, total: Number(count), images: rows.map(socialImageView) }
      }

      const where = and(eq(images.companyId, co.id), sql`${images.isDeleted} IS NOT TRUE`)
      const rows = await db.select().from(images).where(where).orderBy(desc(images.id)).limit(perPage).offset((page - 1) * perPage)
      const [{ count }] = await db.select({ count: sql<number>`count(*)` }).from(images).where(where)
      return { page, per_page: perPage, total: Number(count), images: rows.map(newsImageView) }
    },
  }),

  defineTool({
    name: 'update_brand_image',
    title: 'Update image alt text / credit',
    description: 'Change the alt text and photo credit of a library image.',
    scope: 'assets:write',
    input: z.object({
      brand_uuid: brandUuid,
      kind: z.enum(['news', 'social']),
      image_uuid: z.string().min(8).max(36),
      alt_text: altText,
      credit,
    }),
    run: async (args, ctx) => {
      const co = await requireBrand(ctx, args.brand_uuid, 'brand_admin')
      const set = { title: args.alt_text.trim(), caption: args.alt_text.trim(), imgCredits: args.credit?.trim() || null }

      if (args.kind === 'social') {
        const [row] = await db
          .update(banners)
          .set(set)
          .where(and(eq(banners.uuid, args.image_uuid), eq(banners.companyId, co.id), sql`${banners.isDeleted} IS NOT TRUE`))
          .returning()
        if (!row) throw new McpToolError('Image not found', 'not_found')
        return socialImageView(row)
      }
      const [row] = await db
        .update(images)
        .set(set)
        .where(and(eq(images.uuid, args.image_uuid), eq(images.companyId, co.id), sql`${images.isDeleted} IS NOT TRUE`))
        .returning()
      if (!row) throw new McpToolError('Image not found', 'not_found')
      return newsImageView(row)
    },
  }),

  defineTool({
    name: 'delete_brand_image',
    title: 'Delete brand image',
    description: 'Delete a library image. Refused while the image is attached to a press release.',
    scope: 'assets:write',
    destructive: true,
    input: z.object({
      brand_uuid: brandUuid,
      kind: z.enum(['news', 'social']),
      image_uuid: z.string().min(8).max(36),
    }),
    run: async (args, ctx) => {
      const co = await requireBrand(ctx, args.brand_uuid, 'brand_admin')

      if (args.kind === 'social') {
        const banner = await db.query.banners.findFirst({
          where: and(eq(banners.uuid, args.image_uuid), eq(banners.companyId, co.id), sql`${banners.isDeleted} IS NOT TRUE`),
        })
        if (!banner) throw new McpToolError('Image not found', 'not_found')
        const attached = await db.query.releases.findFirst({
          where: and(eq(releases.bannerId, banner.id), sql`${releases.isDeleted} IS NOT TRUE`),
          columns: { title: true },
        })
        if (attached) {
          throw new McpToolError(`This image is the social image of a press release ("${attached.title || 'Untitled'}") and cannot be deleted.`, 'conflict')
        }
        if (banner.url) await deletePRImage(banner.url)
        await db.update(banners).set({ isDeleted: true }).where(eq(banners.id, banner.id))
        return { deleted: true }
      }

      const image = await db.query.images.findFirst({
        where: and(eq(images.uuid, args.image_uuid), eq(images.companyId, co.id), sql`${images.isDeleted} IS NOT TRUE`),
      })
      if (!image) throw new McpToolError('Image not found', 'not_found')
      const [attached] = await db
        .select({ title: releases.title })
        .from(releaseImages)
        .innerJoin(releases, eq(releases.id, releaseImages.releaseId))
        .where(and(eq(releaseImages.imageId, image.id), sql`${releases.isDeleted} IS NOT TRUE`))
        .limit(1)
      if (attached) {
        throw new McpToolError(`This image is attached to a press release ("${attached.title || 'Untitled'}") and cannot be deleted.`, 'conflict')
      }
      if (image.url) await deletePRImage(image.url)
      await db.update(images).set({ isDeleted: true }).where(eq(images.id, image.id))
      return { deleted: true }
    },
  }),
]
