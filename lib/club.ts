import 'server-only'
import { cache } from 'react'
import { publicRead } from '@/lib/cache/public'
import { dbTags } from '@/lib/cache/tags'
import { getPayloadClient } from '@/lib/payload/client'
import { resolveClub, type ResolvedClub } from './club-merge'

export type { ResolvedClub as Club } from './club-merge'

let warned = false

const clubDoc = () =>
  publicRead(['club-global'], dbTags('club', 'media'), async () => {
    const payload = await getPayloadClient()
    return (await payload.findGlobal({ slug: 'club', depth: 1 })) as unknown as Record<string, unknown>
  })

const apparelDoc = () =>
  publicRead(['club-apparel-global'], dbTags('club-apparel'), async () => {
    const payload = await getPayloadClient()
    return (await payload.findGlobal({ slug: 'club-apparel', depth: 0 })) as unknown as Record<string, unknown>
  })

/** The saved club identity over the defaults, from the data cache. Throws when the `club` global cannot be read. */
export async function readClub(): Promise<ResolvedClub> {
  const [doc, apparel] = await Promise.all([
    clubDoc(),
    // A bonus: an unreadable apparel link must not take the club details down with it.
    apparelDoc().catch(() => null),
  ])
  return resolveClub(doc, undefined, apparel)
}

/**
 * The club's identity and copy (spec §4.1): the `club` global merged over
 * `payload/seed/club-defaults.ts`. Cached per request, over the data cache. Falls back to the defaults when the
 * database is unreachable (e.g. static generation without a DB), so pages always render; the fallback is never cached.
 */
export const getClub = cache(async (): Promise<ResolvedClub> => {
  try {
    return await readClub()
  } catch (err) {
    if (!warned) {
      warned = true
      console.warn('[club] could not read the club global, using defaults:', (err as Error).message)
    }
    return resolveClub(null)
  }
})
