import { z } from 'zod'
import { db } from '@/db'
import { category, releaseCategories, releaseImages, releases } from '@/db/schema'
import { and, desc, eq, gte, inArray, lt, lte, sql } from 'drizzle-orm'
import { getAppBaseUrl } from '@/lib/email'
import { getReportData, type ReportData } from '@/services/report'
import { boostifyItems, circuitItems, dailyActivity, podcastItems, translationItems } from '@/lib/clip-report-view'
import { McpToolError, requireBrand, requireRelease, type BrandRow, type ReleaseRow } from '../access'
import { defineTool } from './define'
import { htmlToText } from '../html'

// Performance statistics for distributed press releases: the same numbers the
// clipping report (pr/clips/[uuid]) shows. Statistics only: output carries the
// totals and counts, never how they are measured, weighted or derived.

export const MAX_STATS_RELEASES = 12
/** No statistics until the press release date is at least this old. */
export const STATS_MIN_AGE_MS = 48 * 60 * 60 * 1000
const MAX_LINKS = 100
const CONCURRENCY = 4

const releaseUuid = z.string().min(8).max(36).describe('uuid of the press release')

function reportUrl(uuid: string) {
  return `${getAppBaseUrl()}/pr/clips/${uuid}`
}

async function loadReport(uuid: string): Promise<ReportData | null> {
  try {
    return await getReportData(uuid)
  } catch (err) {
    console.error('[mcp] getReportData failed', uuid, err)
    throw new McpToolError('Statistics are temporarily unavailable. Try again in a few minutes.', 'unavailable')
  }
}

function pickups(data: ReportData) {
  const nwr = data.nwrampReport
  const online = data.clips.gomedia.length
  const portals = data.clips.synacor.length
  const markets = data.clips.fcmarkets.length + data.clips.marketminute.length
  const enhanced = data.enhancedPublications.length
  const circuits = circuitItems(data).length
  const social = boostifyItems(nwr).length
  return {
    total: online + portals + markets + enhanced + circuits + social,
    online_news: online,
    isp_portals: portals,
    financial_markets: markets,
    enhanced_distribution: enhanced,
    industry_circuits: circuits,
    newsramp_and_social: social,
    podcasts: podcastItems(nwr).length,
    translations: translationItems(nwr).length,
  }
}

function aiVisibility(data: ReportData) {
  const c = data.crawlerStats
  const g = data.aiGrounding
  return {
    ai_training_fetches: c?.aiTraining.total ?? 0,
    ai_answer_engine_fetches: c?.aiGrounding.total ?? 0,
    search_engine_fetches: c?.seo.total ?? 0,
    ai_citations: g?.citations.length ?? 0,
    cited_by: g?.citations.length ? [...new Set(g.citations.map((x) => x.sourceLabel))] : [],
  }
}

function summary(data: ReportData) {
  return {
    totals: {
      views: data.totalPv,
      shares: data.totalSh,
      engagements: data.totalPv + data.totalSh,
      pdf_downloads: data.pdfDownloadCount,
      cost_per_engagement_usd: Number(data.ecpc),
    },
    pickups: pickups(data),
    ai_visibility: aiVisibility(data),
  }
}

function header(release: Pick<ReleaseRow, 'uuid' | 'title' | 'status' | 'releasedAt'>, brand: Pick<BrandRow, 'uuid' | 'companyName'>) {
  return {
    release_uuid: release.uuid,
    brand_uuid: brand.uuid,
    brand: brand.companyName,
    title: release.title,
    status: release.status,
    released_at: release.releasedAt,
  }
}

/** Why there are no stats yet, or null when they can be returned. */
export function notAvailable(release: Pick<ReleaseRow, 'status' | 'releasedAt'>, now = Date.now()): string | null {
  if (release.status !== 'sent') return `No statistics yet: this press release is "${release.status}" and has not been distributed.`
  if (!release.releasedAt) return 'No statistics yet: this press release has no release date.'
  const availableAt = release.releasedAt.getTime() + STATS_MIN_AGE_MS
  if (now < availableAt) {
    return `No statistics yet: statistics are available 48 hours after the press release date, from ${new Date(availableAt).toISOString()}.`
  }
  return null
}

function placementLinks(data: ReportData) {
  const links: { channel: string; name: string; link: string }[] = []
  const add = (channel: string, name: string | null, link: string | null) => {
    if (link && links.length < MAX_LINKS) links.push({ channel, name: name || '', link })
  }
  for (const c of data.clips.gomedia) add('online_news', c.name, c.link)
  for (const c of data.clips.synacor) add('isp_portals', c.name, c.link)
  for (const c of [...data.clips.fcmarkets, ...data.clips.marketminute]) add('financial_markets', c.name, c.link)
  for (const p of data.enhancedPublications) add('enhanced_distribution', p.name, p.link)
  for (const c of circuitItems(data)) add('industry_circuits', c.name, c.link)
  for (const s of boostifyItems(data.nwrampReport)) add('newsramp_and_social', s.name, s.link)
  for (const p of podcastItems(data.nwrampReport)) add('podcasts', p.title, p.link)
  for (const t of translationItems(data.nwrampReport)) add('translations', t.language, t.link)
  return links
}

function parseDate(value: string | undefined, field: string): Date | null {
  if (!value) return null
  const d = new Date(value)
  if (isNaN(d.getTime())) throw new McpToolError(`${field} must be an ISO 8601 date`)
  return d
}

// ── comparison factors ──

export const COMPARE_FACTORS = [
  'day_of_week',
  'time_of_day',
  'hour_of_day',
  'month',
  'headline_length',
  'body_length',
  'headline_style',
  'images',
  'video',
  'primary_category',
] as const
type CompareFactor = (typeof COMPARE_FACTORS)[number]

const DEFAULT_TIMEZONE = 'America/New_York'
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

function validTimezone(tz: string | undefined): string {
  const zone = tz || DEFAULT_TIMEZONE
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone })
    return zone
  } catch {
    throw new McpToolError('timezone must be an IANA timezone, e.g. America/Chicago')
  }
}

function localParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'long',
    month: 'long',
    hour: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(date)
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return { weekday: get('weekday'), month: get('month'), hour: Number(get('hour')) % 24 }
}

function partOfDay(hour: number) {
  if (hour < 6) return 'overnight (12am-6am)'
  if (hour < 9) return 'early morning (6am-9am)'
  if (hour < 12) return 'morning (9am-12pm)'
  if (hour < 17) return 'afternoon (12pm-5pm)'
  return 'evening (5pm-12am)'
}

function headlineBucket(chars: number) {
  if (chars < 60) return 'short (under 60 characters)'
  if (chars < 90) return 'medium (60-89 characters)'
  if (chars < 120) return 'long (90-119 characters)'
  return 'very long (120+ characters)'
}

function bodyBucket(words: number) {
  if (words < 300) return 'short (under 300 words)'
  if (words < 500) return 'medium (300-499 words)'
  if (words < 800) return 'long (500-799 words)'
  return 'very long (800+ words)'
}

const words = (text: string) => (text.trim() ? text.trim().split(/\s+/).length : 0)

function headlineStyle(title: string) {
  if (/\?\s*$/.test(title)) return 'question'
  if (/\d/.test(title)) return 'contains a number'
  if (/[:–—-]\s/.test(title)) return 'two-part (colon or dash)'
  return 'statement'
}

/** Content and timing attributes of each release, for comparing performance across them. */
async function releaseFactors(rows: ReleaseRow[], timeZone: string) {
  const ids = rows.map((r) => r.id)
  const [imageCounts, cats] = ids.length
    ? await Promise.all([
        db
          .select({ releaseId: releaseImages.releaseId, n: sql<number>`count(*)` })
          .from(releaseImages)
          .where(inArray(releaseImages.releaseId, ids))
          .groupBy(releaseImages.releaseId),
        db
          .select({ releaseId: releaseCategories.releaseId, name: category.name })
          .from(releaseCategories)
          .innerJoin(category, eq(category.id, releaseCategories.categoryId))
          .where(inArray(releaseCategories.releaseId, ids))
          .orderBy(sql`release_categories.ctid`), // insertion order: the first is the primary category
      ])
    : [[], []]
  const imagesById = new Map(imageCounts.map((r) => [r.releaseId, Number(r.n)]))
  const categoryById = new Map<number, string>()
  for (const c of cats) if (!categoryById.has(c.releaseId)) categoryById.set(c.releaseId, c.name)

  return new Map(
    rows.map((r) => {
      const title = (r.title || '').trim()
      const bodyWords = words(htmlToText(r.body || ''))
      const when = r.releasedAt ? localParts(r.releasedAt, timeZone) : null
      const imageCount = imagesById.get(r.id) ?? 0
      return [
        r.id,
        {
          headline: title,
          summary: (r.abstract || '').slice(0, 600),
          day_of_week: when?.weekday ?? null,
          time_of_day: when ? partOfDay(when.hour) : null,
          hour_of_day: when ? when.hour : null,
          month: when?.month ?? null,
          headline_characters: title.length,
          headline_words: words(title),
          headline_length: headlineBucket(title.length),
          headline_style: headlineStyle(title),
          body_words: bodyWords,
          body_length: bodyBucket(bodyWords),
          image_count: imageCount,
          images: imageCount === 0 ? 'no images' : imageCount === 1 ? '1 image' : '2+ images',
          video: r.videoUrl ? 'has video' : 'no video',
          has_pullquote: !!r.pullquote?.trim(),
          primary_category: categoryById.get(r.id) ?? 'uncategorized',
        },
      ] as const
    }),
  )
}

type Factors = Awaited<ReturnType<typeof releaseFactors>> extends Map<number, infer F> ? F : never

function breakdown(
  items: { factors: Factors; metrics: ReturnType<typeof summary> }[],
  factor: CompareFactor,
) {
  const groups = new Map<string, typeof items>()
  for (const item of items) {
    const raw = item.factors[factor]
    if (raw === null || raw === undefined) continue
    const key = factor === 'hour_of_day' ? `${String(raw).padStart(2, '0')}:00` : String(raw)
    groups.set(key, [...(groups.get(key) ?? []), item])
  }
  const avg = (list: typeof items, f: (m: ReturnType<typeof summary>) => number) =>
    Math.round(list.reduce((n, i) => n + f(i.metrics), 0) / list.length)
  return [...groups.entries()]
    .map(([value, list]) => ({
      value,
      releases: list.length,
      avg_views: avg(list, (m) => m.totals.views),
      avg_shares: avg(list, (m) => m.totals.shares),
      avg_engagements: avg(list, (m) => m.totals.engagements),
      avg_pickups: avg(list, (m) => m.pickups.total),
      avg_ai_fetches: avg(list, (m) => m.ai_visibility.ai_training_fetches + m.ai_visibility.ai_answer_engine_fetches),
      avg_search_engine_fetches: avg(list, (m) => m.ai_visibility.search_engine_fetches),
    }))
    .sort((a, b) => b.avg_engagements - a.avg_engagements)
}

async function mapLimited<T, R>(items: T[], fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i])
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker))
  return out
}

export const reportTools = [
  defineTool({
    name: 'get_press_release_analytics',
    title: 'Get press release analytics',
    description:
      'Current views and other performance metrics for one distributed press release: views, shares, PDF downloads, pickups by channel, AI and search visibility, the views/shares timeline and (optionally) the placement links. Statistics are available once a release has been distributed (status "sent") and its press release date is at least 48 hours old.',
    scope: 'analytics:read',
    readOnly: true,
    input: z.object({
      release_uuid: releaseUuid,
      include_placements: z.boolean().optional().describe(`Include up to ${MAX_LINKS} placement links (default true)`),
      include_timeline: z.boolean().optional().describe('Include views and shares per hour/day/month (default true)'),
    }),
    run: async ({ release_uuid, include_placements, include_timeline }, ctx) => {
      const { release, brand } = await requireRelease(ctx, release_uuid, 'collaborator')
      const base = header(release, brand)
      const reason = notAvailable(release)
      if (reason) return { ...base, stats_available: false, message: reason }

      const data = await loadReport(release.uuid)
      if (!data) return { ...base, stats_available: false, message: 'No statistics are available for this press release.' }

      const result: Record<string, unknown> = {
        ...base,
        stats_available: true,
        report_url: reportUrl(release.uuid),
        ...summary(data),
        ai_citations: (data.aiGrounding?.citations ?? []).slice(0, 50).map((c) => ({ source: c.sourceLabel, query: c.query, at: c.createdAt })),
        as_of: data.fetchedAt,
      }
      if (include_timeline !== false) {
        const activity = dailyActivity(data)
        const pick = (key: string) => activity.series.find((s) => s.key === key)?.values ?? activity.labels.map(() => 0)
        const views = pick('views')
        const shares = pick('shares')
        result.timeline = activity.labels.map((label, i) => ({ period: label, views: views[i], shares: shares[i] }))
      }
      if (include_placements !== false) result.placements = placementLinks(data)
      return result
    },
  }),

  defineTool({
    name: 'get_brand_analytics',
    title: 'Get brand analytics',
    description: `Aggregate performance metrics across a brand's distributed press releases whose press release date is at least 48 hours old (up to ${MAX_STATS_RELEASES}), with combined totals and a per-release breakdown. Optionally filter by distribution date (released_after / released_before), or pass specific release_uuids. Most recent releases first. Each release also lists comparison factors (day of week, time of day, month, headline and body length, headline style, images, video, category, plus the headline and summary so you can judge tone), and compare_by returns average performance grouped by those factors. For one release in depth (timeline and placement links) use get_press_release_analytics.`,
    scope: 'analytics:read',
    readOnly: true,
    input: z.object({
      brand_uuid: z.string().min(8).max(36).describe('uuid of the brand (from list_brands)'),
      released_after: z.string().max(40).optional().describe('Only releases distributed on or after this date (ISO 8601, e.g. 2026-01-01)'),
      released_before: z.string().max(40).optional().describe('Only releases distributed before this date (ISO 8601)'),
      release_uuids: z
        .array(releaseUuid)
        .min(1)
        .max(MAX_STATS_RELEASES)
        .optional()
        .describe(`Specific releases of this brand, up to ${MAX_STATS_RELEASES}. Overrides the date filters.`),
      limit: z
        .number()
        .int()
        .min(1)
        .max(MAX_STATS_RELEASES)
        .optional()
        .describe(`How many releases to include (default and max ${MAX_STATS_RELEASES})`),
      compare_by: z
        .array(z.enum(COMPARE_FACTORS))
        .max(COMPARE_FACTORS.length)
        .optional()
        .describe('Group the releases by these factors and return average performance per group, best first. Omit for every factor.'),
      timezone: z
        .string()
        .max(64)
        .optional()
        .describe(`IANA timezone for day of week, time of day and month (default ${DEFAULT_TIMEZONE})`),
    }),
    run: async (args, ctx) => {
      const brand = await requireBrand(ctx, args.brand_uuid, 'collaborator')
      let targets: { release: ReleaseRow; brand: BrandRow }[]
      if (args.release_uuids) {
        const uuids = [...new Set(args.release_uuids)]
        targets = []
        for (const uuid of uuids) {
          const t = await requireRelease(ctx, uuid, 'collaborator')
          if (t.release.companyId !== brand.id) throw new McpToolError(`Press release ${uuid} does not belong to this brand`, 'not_found')
          targets.push(t)
        }
      } else {
        const after = parseDate(args.released_after, 'released_after')
        const before = parseDate(args.released_before, 'released_before')
        const rows = await db
          .select()
          .from(releases)
          .where(
            and(
              eq(releases.companyId, brand.id),
              eq(releases.status, 'sent'),
              sql`${releases.isDeleted} IS NOT TRUE`,
              after ? gte(releases.releasedAt, after) : undefined,
              before ? lt(releases.releasedAt, before) : undefined,
              lte(releases.releasedAt, new Date(Date.now() - STATS_MIN_AGE_MS)),
            ),
          )
          .orderBy(desc(releases.releasedAt))
          .limit(args.limit ?? MAX_STATS_RELEASES)
        targets = rows.map((release) => ({ release, brand }))
      }

      const timeZone = validTimezone(args.timezone)
      const factorsById = await releaseFactors(targets.map((t) => t.release), timeZone)

      const items = await mapLimited(targets, async ({ release, brand }) => {
        const base = { ...header(release, brand), factors: factorsById.get(release.id)! }
        const reason = notAvailable(release)
        if (reason) return { ...base, stats_available: false as const, message: reason }
        const data = await loadReport(release.uuid)
        if (!data) return { ...base, stats_available: false as const, message: 'No statistics are available for this press release.' }
        return {
          ...base,
          stats_available: true as const,
            report_url: reportUrl(release.uuid),
          ...summary(data),
        }
      })

      const withStats = items.filter((i) => i.stats_available)
      const sum = (f: (i: (typeof withStats)[number] & ReturnType<typeof summary>) => number) =>
        withStats.reduce((n, i) => n + f(i as (typeof withStats)[number] & ReturnType<typeof summary>), 0)
      const combined = withStats.length
        ? {
            releases_with_stats: withStats.length,
            views: sum((i) => i.totals.views),
            shares: sum((i) => i.totals.shares),
            engagements: sum((i) => i.totals.engagements),
            pdf_downloads: sum((i) => i.totals.pdf_downloads),
            pickups: sum((i) => i.pickups.total),
            ai_training_fetches: sum((i) => i.ai_visibility.ai_training_fetches),
            ai_answer_engine_fetches: sum((i) => i.ai_visibility.ai_answer_engine_fetches),
            search_engine_fetches: sum((i) => i.ai_visibility.search_engine_fetches),
            ai_citations: sum((i) => i.ai_visibility.ai_citations),
          }
        : null

      const scored = withStats.map((i) => ({ factors: i.factors, metrics: i as unknown as ReturnType<typeof summary> }))
      const factors = args.compare_by?.length ? [...new Set(args.compare_by)] : [...COMPARE_FACTORS]
      const comparisons = scored.length
        ? Object.fromEntries(factors.map((f) => [f, breakdown(scored, f)]))
        : null

      return {
        brand_uuid: brand.uuid,
        brand: brand.companyName,
        filters: { released_after: args.released_after ?? null, released_before: args.released_before ?? null },
        count: items.length,
        max_releases: MAX_STATS_RELEASES,
        timezone: timeZone,
        combined,
        comparisons,
        comparison_note:
          scored.length < 6
            ? `Only ${scored.length} release(s) with statistics: treat group differences as anecdotal.`
            : 'Groups with one or two releases are anecdotal; look for consistent patterns.',
        releases: items,
      }
    },
  }),
]
