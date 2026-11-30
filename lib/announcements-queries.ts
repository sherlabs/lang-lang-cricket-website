import 'server-only'
import { publicRead } from '@/lib/cache/public'
import { dbTags } from '@/lib/cache/tags'
import type { Announcement } from '@/lib/domain'
import { getPayloadClient } from '@/lib/payload/client'
import { toAnnouncement } from '@/lib/payload/mappers'

export type { Announcement } from '@/lib/domain'

/** Public filter: the Local API runs with overrideAccess, so the query states it. */
const PUBLISHED = { published: { equals: true } } as const

/** All published announcements, newest first — feeds the /announcements list page. */
export async function listPublishedAnnouncements(): Promise<Announcement[]> {
  return publicRead(['announcements'], dbTags('announcements'), async () => {
    const payload = await getPayloadClient()
    const { docs } = await payload.find({
      collection: 'announcements',
      where: PUBLISHED,
      sort: ['-createdAt', '-id'],
      pagination: false,
      depth: 0,
    })
    return docs.map(toAnnouncement)
  })
}

/** Most recently created published announcement, or null if none — feeds the homepage banner. */
export async function getLatestAnnouncement(): Promise<Announcement | null> {
  return (await listPublishedAnnouncements())[0] ?? null
}
