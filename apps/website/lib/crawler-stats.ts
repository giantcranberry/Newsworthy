import { unstable_cache } from 'next/cache'
import { db, pageHits, and, gte, inArray, count } from '@/lib/db'

export type CrawlerStats24h = {
  aiHits: number
  seoHits: number
  /** False when part of the network could not be counted and no earlier count was available. */
  complete?: boolean
}

type Counts = { aiHits: number; seoHits: number }

const CACHE_SECONDS = 600
const NEWSDESK_TIMEOUT_MS = 20_000

/** 24h AI / SEO crawler hits on newsworthy.ai, from its own page_hits. Throws on failure. */
async function fetchNewsworthyStats(): Promise<Counts> {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000)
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
}

/**
 * 24h AI / SEO crawler hits on newsdesk sites (the Newsramp network), from newsdesk's
 * /api/external/crawler-stats, authorized with CRAWLER_STATS_API_KEY (same value as newsdesk's).
 * NEWSDESK_CRAWLER_STATS_URL overrides the endpoint, e.g. for local testing. Throws on failure.
 */
const NEWSDESK_CRAWLER_STATS_URL = 'https://newsdeskstudio.com/api/external/crawler-stats'

async function fetchNewsdeskStats(): Promise<Counts> {
  const url = process.env.NEWSDESK_CRAWLER_STATS_URL || NEWSDESK_CRAWLER_STATS_URL
  const key = process.env.CRAWLER_STATS_API_KEY
  if (!key) throw new Error('CRAWLER_STATS_API_KEY is not set')
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${key}` },
    cache: 'no-store',
    signal: AbortSignal.timeout(NEWSDESK_TIMEOUT_MS),
  })
  if (!res.ok) throw new Error(`newsdesk stats request failed: ${res.status}`)
  const body = (await res.json()) as { totals?: { ai?: unknown; seo?: unknown } }
  const ai = Number(body.totals?.ai)
  const seo = Number(body.totals?.seo)
  if (!Number.isFinite(ai) || !Number.isFinite(seo)) throw new Error('newsdesk stats response has no totals')
  return { aiHits: ai, seoHits: seo }
}

// Each source is cached on its own, for the same time, and a failed fetch throws so it is
// never cached: the shared cache keeps serving the last good count instead of a zero.
const cachedNewsworthy = unstable_cache(fetchNewsworthyStats, ['crawler-stats-newsworthy-24h'], {
  revalidate: CACHE_SECONDS,
})
const cachedNewsdesk = unstable_cache(fetchNewsdeskStats, ['crawler-stats-newsdesk-24h'], {
  revalidate: CACHE_SECONDS,
})

// Last good count per source on this server instance, for when the shared cache is empty
// (e.g. right after a deploy) and the source is failing.
const lastGood: { newsworthy?: Counts; newsdesk?: Counts } = {}

async function part(name: 'newsworthy' | 'newsdesk', load: () => Promise<Counts>): Promise<Counts | null> {
  try {
    const counts = await load()
    lastGood[name] = counts
    return counts
  } catch (err) {
    console.error(`[crawler-stats] ${name} counts unavailable`, err)
    return lastGood[name] ?? null
  }
}

/** The whole network's 24h crawler hits: newsworthy.ai plus every newsdesk site. */
export async function getCrawlerStatsLast24h(): Promise<CrawlerStats24h> {
  const [own, newsdesk] = await Promise.all([part('newsworthy', cachedNewsworthy), part('newsdesk', cachedNewsdesk)])
  return {
    aiHits: (own?.aiHits ?? 0) + (newsdesk?.aiHits ?? 0),
    seoHits: (own?.seoHits ?? 0) + (newsdesk?.seoHits ?? 0),
    complete: own !== null && newsdesk !== null,
  }
}
