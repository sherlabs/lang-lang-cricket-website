import 'server-only'
import { publicRead } from '@/lib/cache/public'
import { dbTags } from '@/lib/cache/tags'
import type { NewsSummary, NewsView } from '@/lib/domain'
import type { News as NewsDoc } from '@/payload-types'
import { publishedNow } from '@/lib/news-visibility'
import { getPayloadClient } from '@/lib/payload/client'
import { toNewsSummary, toNewsView } from '@/lib/payload/mappers'
import { excerptFromContent } from '@/payload/hooks/storyLifecycle'

/**
 * Public news reads (WP-P). The Local API runs with overrideAccess, so each query states its own filter:
 * `status = published`; `publishedAt <= now` is applied after the cache on every call (the same rule as
 * `publishedNow`), so a post scheduled for later is invisible until its time and appears without a write.
 */
export const NEWS_PAGE_SIZE = 12

export { publishedNow }

const summarise = (d: NewsDoc) => toNewsSummary(d, d.excerpt?.trim() || excerptFromContent(d.body))

type Post = NewsSummary & { updatedAt: Date }

/** Every post with `status = published`, scheduled ones included, newest first. No "now" in the cached value. */
const publishedPosts = (): Promise<Post[]> =>
  publicRead(['news-published'], dbTags('news', 'media'), async () => {
    const payload = await getPayloadClient()
    const { docs } = await payload.find({
      collection: 'news',
      where: { status: { equals: 'published' } },
      sort: ['-publishedAt', '-id'],
      pagination: false,
      depth: 1,
      select: { slug: true, title: true, excerpt: true, body: true, cover: true, publishedAt: true, createdAt: true, updatedAt: true },
    })
    return docs.filter((d) => d.publishedAt).map((d) => ({ ...summarise(d as NewsDoc), updatedAt: new Date(d.updatedAt) }))
  })

/** The posts the public may see right now. */
async function visiblePosts(now: Date = new Date()): Promise<Post[]> {
  return (await publishedPosts()).filter((p) => p.publishedAt.getTime() <= now.getTime())
}

const card = ({ id, slug, title, excerpt, coverUrl, publishedAt }: Post): NewsSummary => ({ id, slug, title, excerpt, coverUrl, publishedAt })

/** One page of the news feed, newest first. */
export async function listPublishedNews(page = 1, limit = NEWS_PAGE_SIZE): Promise<{ items: NewsSummary[]; totalPages: number; page: number }> {
  const posts = await visiblePosts()
  const at = Math.max(1, Math.floor(page) || 1)
  return { items: posts.slice((at - 1) * limit, at * limit).map(card), totalPages: Math.max(1, Math.ceil(posts.length / limit)), page: at }
}

/** The newest `limit` posts (home strip). */
export async function listLatestNews(limit: number): Promise<NewsSummary[]> {
  return (await visiblePosts()).slice(0, limit).map(card)
}

export async function getPublishedPost(slug: string): Promise<NewsView | null> {
  if (typeof slug !== 'string' || !slug) return null
  // Only a slug the public list knows reaches the database, so guessed addresses cost nothing.
  if (!(await visiblePosts()).some((p) => p.slug === slug)) return null
  return publicRead(['news-post', slug], dbTags('news', 'media'), async () => {
    const payload = await getPayloadClient()
    const { docs } = await payload.find({
      collection: 'news',
      where: { and: [{ slug: { equals: slug } }, { status: { equals: 'published' } }] },
      limit: 1,
      depth: 1,
    })
    return docs[0] ? toNewsView(docs[0], docs[0].excerpt?.trim() || excerptFromContent(docs[0].body)) : null
  })
}

/**
 * The post before (older) and after (newer) `post`, among visible posts. Ordering matches the list view
 * (`-publishedAt`, `-id`), so posts sharing a `publishedAt` are still neighbours of each other.
 */
export async function getAdjacentPosts(post: Pick<NewsView, 'id' | 'publishedAt'>): Promise<{ older: NewsSummary | null; newer: NewsSummary | null }> {
  const at = post.publishedAt.getTime()
  const posts = await visiblePosts()
  // Negative: older than `post`; positive: newer.
  const order = (p: Post) => p.publishedAt.getTime() - at || p.id - post.id
  const neighbour = (p: Post | undefined): NewsSummary | null => (p ? { ...card(p), excerpt: '', coverUrl: '' } : null)
  return { older: neighbour(posts.find((p) => order(p) < 0)), newer: neighbour([...posts].reverse().find((p) => order(p) > 0)) }
}

/** Visible post slugs with modification dates, for the sitemap. */
export async function listPublishedNewsSlugs(): Promise<{ slug: string; updatedAt: Date }[]> {
  return (await visiblePosts())
    .filter((p) => p.slug)
    .sort((a, b) => a.id - b.id)
    .map((p) => ({ slug: p.slug, updatedAt: p.updatedAt }))
}

/** True when at least one post is visible (decides whether the menu links to /news). */
export async function hasPublishedNews(): Promise<boolean> {
  return (await visiblePosts()).length > 0
}
