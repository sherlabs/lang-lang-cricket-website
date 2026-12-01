import 'server-only'
import { cache } from 'react'
import { getClub } from '@/lib/club'
import { buildNavigation, type Navigation } from '@/lib/navigation'
import { hasPublishedNews } from '@/lib/news-queries'
import { listNavPages } from '@/lib/pages-queries'

export type { Navigation } from '@/lib/navigation'

let warned = false

/**
 * The menus: `club-defaults.navigation` plus published pages and (once a post exists) a News link. Cached per
 * request over the cached public reads, so the shell does not touch the database; whether a scheduled post is
 * visible is decided on every call. `FrontendShell` is also the static not-found shell and must render without
 * a database, so any read failure falls back to the plain defaults.
 */
export const getNavigation = cache(async (): Promise<Navigation> => {
  const club = await getClub()
  try {
    const [pages, hasNews] = await Promise.all([listNavPages(), hasPublishedNews()])
    return buildNavigation({ base: club.navigation, pages, hasNews })
  } catch (err) {
    if (!warned) {
      warned = true
      console.warn('[navigation] could not read pages, using the default menu:', (err as Error).message)
    }
    return buildNavigation({ base: club.navigation, pages: [], hasNews: false })
  }
})
