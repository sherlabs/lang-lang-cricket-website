import type { MetadataRoute } from 'next'
import { getClub } from '@/lib/club'
import { listAllEvents } from '@/lib/events-queries'
import { listPublishedNewsSlugs } from '@/lib/news-queries'
import { listPublishedPageSlugs } from '@/lib/pages-queries'
import { listVisiblePlayerStamps } from '@/lib/players/queries'
import { listPublishedStories } from '@/lib/stories-queries'
import { listPublishedGamesForSitemap } from '@/lib/teams-queries'
import { getCachedLeaderboardIndexable } from '@/lib/votes-queries'
import { listPublishedYearbookSlugs } from '@/lib/yearbooks-queries'

// Dynamic so nothing is queried at build time (revalidate would bake a static-only sitemap). Every read below
// comes from the data cache, so a crawler asking again does not touch the database.
export const dynamic = 'force-dynamic'

type Entry = MetadataRoute.Sitemap[number]

const STATIC: { path: string; changeFrequency: Entry['changeFrequency']; priority: number }[] = [
  { path: '/', changeFrequency: 'weekly', priority: 1 },
  { path: '/fixtures', changeFrequency: 'daily', priority: 0.9 },
  { path: '/events', changeFrequency: 'weekly', priority: 0.8 },
  { path: '/players', changeFrequency: 'weekly', priority: 0.7 },
  { path: '/stats', changeFrequency: 'weekly', priority: 0.7 },
  { path: '/records', changeFrequency: 'weekly', priority: 0.6 },
  { path: '/records/partnerships', changeFrequency: 'weekly', priority: 0.4 },
  { path: '/stats/opposition', changeFrequency: 'weekly', priority: 0.4 },
  { path: '/stats/insights', changeFrequency: 'weekly', priority: 0.4 },
  { path: '/stats/insights/trends', changeFrequency: 'weekly', priority: 0.4 },
  { path: '/stats/insights/wickets', changeFrequency: 'weekly', priority: 0.4 },
  { path: '/honours', changeFrequency: 'monthly', priority: 0.5 },
  { path: '/yearbooks', changeFrequency: 'monthly', priority: 0.5 },
  { path: '/matches', changeFrequency: 'weekly', priority: 0.5 },
  { path: '/statlab', changeFrequency: 'monthly', priority: 0.4 },
  { path: '/history', changeFrequency: 'monthly', priority: 0.6 },
  { path: '/history/submit', changeFrequency: 'yearly', priority: 0.3 },
  { path: '/people', changeFrequency: 'monthly', priority: 0.6 },
  { path: '/announcements', changeFrequency: 'weekly', priority: 0.6 },
  { path: '/teams', changeFrequency: 'daily', priority: 0.5 },
  { path: '/news', changeFrequency: 'weekly', priority: 0.6 },
  { path: '/gallery', changeFrequency: 'monthly', priority: 0.5 },
  { path: '/sponsors', changeFrequency: 'monthly', priority: 0.5 },
  { path: '/documents', changeFrequency: 'yearly', priority: 0.4 },
  { path: '/contact', changeFrequency: 'yearly', priority: 0.6 },
]

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const SITE_URL = (await getClub()).siteUrl
  const entries: MetadataRoute.Sitemap = STATIC.map((s) => ({
    url: `${SITE_URL}${s.path}`,
    changeFrequency: s.changeFrequency,
    priority: s.priority,
  }))

  try {
    // Each list states its own public filter (visible players, published content).
    const [playerRows, storyRows, eventRows, yearbookRows, pageRows, newsRows] = await Promise.all([
      listVisiblePlayerStamps(),
      listPublishedStories(),
      listAllEvents(), // events have no draft flag: every row is public
      listPublishedYearbookSlugs(),
      listPublishedPageSlugs(),
      listPublishedNewsSlugs(),
    ])
    for (const p of playerRows) {
      entries.push({ url: `${SITE_URL}/players/${p.slug}`, lastModified: p.updatedAt, changeFrequency: 'monthly', priority: 0.5 })
    }
    for (const s of [...storyRows].sort((a, b) => a.id - b.id)) {
      entries.push({ url: `${SITE_URL}/history/${s.slug}`, lastModified: s.updatedAt, changeFrequency: 'yearly', priority: 0.5 })
    }
    for (const y of yearbookRows) {
      entries.push({ url: `${SITE_URL}/yearbooks/${y.slug}`, lastModified: y.updatedAt, changeFrequency: 'yearly', priority: 0.5 })
    }
    for (const p of pageRows) {
      entries.push({ url: `${SITE_URL}/info/${p.slug}`, lastModified: p.updatedAt, changeFrequency: 'monthly', priority: 0.6 })
    }
    for (const n of newsRows) {
      entries.push({ url: `${SITE_URL}/news/${n.slug}`, lastModified: n.updatedAt, changeFrequency: 'yearly', priority: 0.5 })
    }
    // Published, non-removed teams of the last 60 days (a draft is never listed).
    for (const g of await listPublishedGamesForSitemap()) {
      entries.push({ url: `${SITE_URL}/teams/${g.gameId}`, lastModified: g.lastModified, changeFrequency: 'daily', priority: 0.4 })
    }
    // The best-player leaderboard exists only while the committee has switched it on.
    if (await getCachedLeaderboardIndexable()) entries.push({ url: `${SITE_URL}/votes`, changeFrequency: 'weekly', priority: 0.4 })
    for (const e of eventRows) {
      entries.push({ url: `${SITE_URL}/events/${e.id}`, lastModified: e.createdAt, changeFrequency: 'weekly', priority: 0.6 })
    }
  } catch (err) {
    console.error('sitemap: dynamic entries failed, returning static only', err)
  }
  return entries
}
