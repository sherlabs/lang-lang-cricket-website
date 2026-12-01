import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { decodeCached, encodeCached } from '@/lib/cache/codec'
import { rawPlayerWriteTags } from '@/lib/cache/raw-writes'
import { PRIVATE_SOURCES,PUBLIC_SOURCES, dbTag, tagsForWrite } from '@/lib/cache/tags'
import { EXPECTED_RAW_WRITE_TAGS } from './helpers/raw-write-tags'
import { createPayloadFake, type PayloadFake } from './helpers/payload-fake'

/**
 * Public traffic must not reach the database: a repeat read is served from the data cache, a write
 * expires the entries that read it, and an outage is never cached.
 */
const root = path.resolve(__dirname, '..')
const read = (file: string) => readFileSync(path.join(root, file), 'utf8')

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(path.join(root, dir))) {
    const p = `${dir}/${name}`
    if (statSync(path.join(root, p)).isDirectory()) walk(p, out)
    else if (/\.tsx?$/.test(name)) out.push(p)
  }
  return out
}

describe('write invalidation is complete', () => {
  const slugsIn = (dir: string) => walk(dir).flatMap((f) => [...read(f).matchAll(/^ {2}slug: '([a-z0-9-]+)'/gm)].map((m) => m[1]))

  it('every collection and global is listed as public or private, never both', () => {
    const slugs = ['media', ...slugsIn('payload/collections'), ...slugsIn('payload/globals')]
    expect(slugs.length).toBeGreaterThan(50)
    const listed = new Set([...Object.keys(PUBLIC_SOURCES), ...PRIVATE_SOURCES])
    expect(slugs.filter((s) => !listed.has(s))).toEqual([])
    expect(PRIVATE_SOURCES.filter((s) => s in PUBLIC_SOURCES)).toEqual([])
  })

  it('every tag a cached read declares belongs to a public source, so some write expires it', () => {
    const used = walk('lib').flatMap((f) => [...read(f).matchAll(/dbTags\(([^()]*)\)/g)].flatMap((m) => [...m[1].matchAll(/'([a-z0-9-]+)'/g)].map((s) => s[1])))
    expect(used.length).toBeGreaterThan(20)
    expect([...new Set(used)].filter((s) => !(s in PUBLIC_SOURCES))).toEqual([])
  })

  it('a write expires its own tag and the shared domain tags; a private source expires nothing', () => {
    expect(tagsForWrite('news')).toEqual([dbTag('news')])
    expect(tagsForWrite('players')).toEqual(expect.arrayContaining(['db:players', 'player-stats', 'match-store', 'teams']))
    expect(tagsForWrite('users')).toEqual([])
  })

  it('a raw player write expires what the skipped hooks would have', () => {
    expect([...rawPlayerWriteTags()].sort()).toEqual(EXPECTED_RAW_WRITE_TAGS)
  })

  it('the Payload config wires the hooks to every collection and global', () => {
    const config = read('payload.config.ts')
    expect(config).toMatch(/collections: withPublicCacheHooks\(\[/)
    expect(config).toMatch(/globals: withPublicCacheGlobalHooks\(\[/)
  })
})

describe('anonymous public routes never open the database themselves', () => {
  /** Token, sign-in and write paths: they are not crawlable pages and need live rows. */
  const LIVE = /\/(selector|availability|volunteer|unsubscribe|preview)\/|\/actions\.ts$|\/history\/drafts\/|\/events\/rsvp\/|\/fantasy\/play\/|\/statlab\/saved\//

  it('public pages and routes read through the cached query modules only', () => {
    const files = [...walk('app/(frontend)'), 'app/sitemap.ts', 'app/robots.ts'].filter((f) => !LIVE.test(f))
    expect(files.filter((f) => /getPayloadClient|getPayload\(/.test(read(f)))).toEqual([])
  })
})

describe('cache codec', () => {
  it('brings Dates, Maps and Sets back from JSON', () => {
    const value = { at: new Date('2026-01-02T03:04:05.000Z'), map: new Map([[1, { when: new Date(0) }]]), set: new Set(['a']), list: [null, 'x', 2] }
    const back = decodeCached(JSON.parse(JSON.stringify(encodeCached(value)))) as typeof value
    expect(back).toEqual(value)
    expect(back.at).toBeInstanceOf(Date)
    expect(back.map.get(1)!.when).toBeInstanceOf(Date)
  })
})

/** A stand-in for Next's data cache: entries are JSON strings, and expiring a tag drops them. */
function memoryCache() {
  const entries = new Map<string, { json: string; tags: string[] }>()
  return {
    entries,
    unstable_cache: (load: () => Promise<unknown>, key: string[], options: { tags: string[] }) => async () => {
      const id = JSON.stringify(key)
      const hit = entries.get(id)
      if (hit) return JSON.parse(hit.json)
      const json = JSON.stringify(await load()) ?? 'null'
      entries.set(id, { json, tags: options.tags })
      return JSON.parse(json)
    },
    revalidateTag: (tag: string) => {
      for (const [id, e] of entries) if (e.tags.includes(tag)) entries.delete(id)
    },
    revalidatePath: () => {},
  }
}

describe('repeat visits', () => {
  let fake: PayloadFake
  let clients = 0
  let down = false
  let cache: ReturnType<typeof memoryCache>

  beforeEach(() => {
    vi.resetModules()
    clients = 0
    down = false
    cache = memoryCache()
    fake = createPayloadFake({
      news: [{ id: 1, slug: 'one', title: 'One', status: 'published', excerpt: 'e', body: null, publishedAt: '2026-01-01T00:00:00.000Z', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }],
      announcements: [{ id: 1, title: 'Hello', body: 'x', published: true, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }],
      events: [{ id: 3, title: 'E', type: 'one_time', eventDate: '2999-01-01T00:00:00.000Z', eventTime: '18:00', mealOptions: [], createdAt: '2026-01-01T00:00:00.000Z' }],
      'event-rsvps': [{ id: 1, event: 3, occurrenceDate: '2999-01-01T18:00:00.000Z', response: 'yes', name: 'Secret Person', email: 'rsvp-canary@example.com', note: 'canary-note', editToken: 'secret-token' }],
      stories: [{ id: 1, slug: 'tale', title: 'Tale', status: 'published', authorName: 'A', authorEmail: 'author-canary@example.com', editToken: 'canary-edit', viewToken: 'canary-view', publishedAt: '2026-01-01T00:00:00.000Z', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }],
    })
    vi.doMock('next/cache', () => cache)
    vi.doMock('@/lib/payload/client', () => ({
      getPayloadClient: async () => {
        clients += 1
        if (down) throw new Error('HTTP 402: exceeded the quota')
        return fake
      },
    }))
  })
  afterEach(() => {
    vi.doUnmock('next/cache')
    vi.doUnmock('@/lib/payload/client')
  })

  it('the second read opens no database client and keeps its Dates', async () => {
    const news = await import('@/lib/news-queries')
    const events = await import('@/lib/events-queries')
    const announcements = await import('@/lib/announcements-queries')
    const readAll = async () => ({
      news: await news.listPublishedNews(),
      post: await news.getPublishedPost('one'),
      upcoming: await events.listUpcomingItems(),
      going: await events.listGoingCounts(),
      latest: await announcements.getLatestAnnouncement(),
    })
    const first = await readAll()
    const opened = clients
    expect(opened).toBeGreaterThan(0)
    const second = await readAll()
    expect(clients).toBe(opened)
    expect(second).toEqual(first)
    expect(second.latest!.createdAt).toBeInstanceOf(Date)
    expect(second.upcoming[0].occurrenceDate).toBeInstanceOf(Date)
    expect([...second.going.values()]).toEqual([1])
  })

  it('guessed addresses do not query once the lists are cached', async () => {
    const news = await import('@/lib/news-queries')
    await news.getPublishedPost('nope')
    const opened = clients
    for (const slug of ['wp-login', 'admin', 'x'.repeat(200)]) expect(await news.getPublishedPost(slug)).toBeNull()
    expect(clients).toBe(opened)
  })

  it('no name or token of an RSVP is stored in the cache', async () => {
    const events = await import('@/lib/events-queries')
    await events.listGoingCounts()
    const stored = [...cache.entries.values()].map((e) => e.json).join()
    expect(stored).not.toContain('Secret Person')
    expect(stored).not.toContain('secret-token')
  })

  it('no RSVP or story-author contact detail or token is stored in the cache', async () => {
    const events = await import('@/lib/events-queries')
    const stories = await import('@/lib/stories-queries')
    await events.listGoingCounts()
    await stories.listPublishedStories()
    expect(await stories.getPublishedStoryBySlug('tale')).not.toBeNull()
    const stored = [...cache.entries.values()].map((e) => e.json).join()
    expect(stored).toContain('Tale')
    for (const secret of ['rsvp-canary', 'canary-note', 'author-canary', 'canary-edit', 'canary-view']) expect(stored).not.toContain(secret)
  })

  it('a write expires the entry, so the next read shows it', async () => {
    const announcements = await import('@/lib/announcements-queries')
    const { revalidatePaths } = await import('@/payload/hooks/revalidate')
    expect((await announcements.getLatestAnnouncement())!.title).toBe('Hello')
    fake.store.announcements[0] = { ...fake.store.announcements[0], title: 'Changed' }
    expect((await announcements.getLatestAnnouncement())!.title).toBe('Hello')
    await revalidatePaths([], undefined, tagsForWrite('announcements'))
    expect((await announcements.getLatestAnnouncement())!.title).toBe('Changed')
  })

  it('a failed read is not cached, and the sitemap recovers after an outage', async () => {
    down = true
    const { default: sitemap } = await import('@/app/sitemap')
    const during = (await sitemap()).map((e) => e.url)
    expect(during.some((u) => u.endsWith('/news/one'))).toBe(false)
    expect(cache.entries.size).toBe(0)
    down = false
    expect((await sitemap()).map((e) => e.url).some((u) => u.endsWith('/news/one'))).toBe(true)
  }, 30_000) // the first import of the sitemap's module graph is slow on a loaded machine
})
