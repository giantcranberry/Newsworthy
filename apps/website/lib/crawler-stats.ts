import { unstable_cache } from 'next/cache'
import { db, pageHits, and, gte, inArray, count } from '@/lib/db'

export type CrawlerStats24h = {
  aiHits: number
  seoHits: number
}

const ZERO: CrawlerStats24h = { aiHits: 0, seoHits: 0 }

async function fetchNewsworthyStats(): Promise<CrawlerStats24h> {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000)
  try {
    const rows = await db
      .select({
        visitor: pageHits.visitor,
        hitCount: count(),
      })
      .from(pageHits)
      .where(
        and(
          gte(pageHits.createdAt, since),
          inArray(pageHits.visitor, ['ai', 'seo']),
        ),
      )
      .groupBy(pageHits.visitor)

    let aiHits = 0
    let seoHits = 0
    for (const row of rows) {
      if (row.visitor === 'ai') aiHits = Number(row.hitCount)
      if (row.visitor === 'seo') seoHits = Number(row.hitCount)
    }
    return { aiHits, seoHits }
  } catch (err) {
    console.error('[crawler-stats] failed to load 24h counts', err)
    return ZERO
  }
}

/**
 * 24h AI / SEO crawler hits on newsdesk sites, from newsdesk's
 * /api/external/crawler-stats, authorized with CRAWLER_STATS_API_KEY (same value as newsdesk's).
 * NEWSDESK_CRAWLER_STATS_URL overrides the endpoint, e.g. for local testing.
 * Zero when the key is unset or newsdesk is unreachable, so the bar still shows newsworthy's own counts.
 */
const NEWSDESK_CRAWLER_STATS_URL = 'https://newsdeskstudio.com/api/external/crawler-stats'

async function fetchNewsdeskStats(): Promise<CrawlerStats24h> {
  const url = process.env.NEWSDESK_CRAWLER_STATS_URL || NEWSDESK_CRAWLER_STATS_URL
  const key = process.env.CRAWLER_STATS_API_KEY
  if (!key) return ZERO
  try {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${key}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    })
    if (!res.ok) {
      console.error('[crawler-stats] newsdesk stats request failed', res.status)
      return ZERO
    }
    const body = (await res.json()) as { totals?: { ai?: number; seo?: number } }
    return {
      aiHits: Number(body.totals?.ai) || 0,
      seoHits: Number(body.totals?.seo) || 0,
    }
  } catch (err) {
    console.error('[crawler-stats] failed to load newsdesk stats', err)
    return ZERO
  }
}

/** Newsworthy's own page_hits plus the newsdesk sites' crawler hits. */
async function fetchCrawlerStatsLast24h(): Promise<CrawlerStats24h> {
  const [own, newsdesk] = await Promise.all([fetchNewsworthyStats(), fetchNewsdeskStats()])
  return {
    aiHits: own.aiHits + newsdesk.aiHits,
    seoHits: own.seoHits + newsdesk.seoHits,
  }
}

export const getCrawlerStatsLast24h = unstable_cache(
  fetchCrawlerStatsLast24h,
  ['crawler-stats-last-24h'],
  { revalidate: 600 },
)
