import 'server-only'
import { publicRead } from '@/lib/cache/public'
import { dbTags } from '@/lib/cache/tags'
import { getPayloadClient } from '@/lib/payload/client'
import { clubDefaults } from '@/payload/seed/club-defaults'
import { DEFAULT_SPONSOR_CAROUSEL_TIERS, DEFAULT_STATS_SETTINGS, normaliseTiers, resolveStatsSettings, withClubHonourKeywords, withRenamedGradeRules, type StatsSettings } from './site-settings-core'

export { DEFAULT_SPONSOR_CAROUSEL_TIERS, DEFAULT_STATS_SETTINGS, normaliseTiers, resolveStatsSettings, selectCarouselSponsors } from './site-settings-core'
export type { StatsSettings } from './site-settings-core'

let warnedMissingSetting = false

/**
 * Tiers whose logos scroll across the home page (spec §4.2). Defaults to Platinum + Gold
 * until the `site-settings` global has been saved; a saved `[]` hides the carousel.
 */
export async function getSponsorCarouselTiers(): Promise<string[]> {
  try {
    // Only the two public values are cached; the rest of the global stays in the database.
    const settings = await publicRead(['site-settings-carousel'], dbTags('site-settings'), async () => {
      const payload = await getPayloadClient()
      const doc = await payload.findGlobal({ slug: 'site-settings', depth: 0 })
      return { updatedAt: doc?.updatedAt ?? null, sponsorCarouselTiers: doc?.sponsorCarouselTiers ?? null }
    })
    // A never-saved global has no timestamps; its empty hasMany must not read as "show nothing".
    if (!settings.updatedAt) return [...DEFAULT_SPONSOR_CAROUSEL_TIERS]
    return normaliseTiers(settings.sponsorCarouselTiers) ?? [...DEFAULT_SPONSOR_CAROUSEL_TIERS]
  } catch (err) {
    // The home page should still render without the setting; say so once.
    if (!warnedMissingSetting) {
      warnedMissingSetting = true
      console.warn('[site-settings] could not read sponsorCarouselTiers, using default:', (err as Error).message)
    }
    return [...DEFAULT_SPONSOR_CAROUSEL_TIERS]
  }
}

/**
 * Stats configuration (categories, grade rules, qualification, milestones, honour categories).
 * Defaults until the global has been saved; any read failure also falls back to the defaults.
 */
export async function getStatsSettings(): Promise<StatsSettings> {
  try {
    const [settings, saved] = await Promise.all([
      publicRead(['site-settings-stats'], dbTags('site-settings'), async () => {
        const payload = await getPayloadClient()
        const doc = await payload.findGlobal({ slug: 'site-settings', depth: 0 })
        return { updatedAt: doc?.updatedAt ?? null, stats: (doc as unknown as { stats?: unknown } | null)?.stats ?? null }
      }),
      publicRead(['club-honour-keywords'], dbTags('club'), async () => {
        const payload = await getPayloadClient()
        const club = await payload.findGlobal({ slug: 'club', depth: 0 })
        return (club as unknown as { honourKeywords?: unknown }).honourKeywords ?? null
      }).catch(() => null),
    ])
    // The saved keywords plus the active preset's: a club row saved before the keywords existed still classifies association honours.
    const keywords = [...clubDefaults.honourKeywords, ...(Array.isArray(saved) ? saved : [])]
    if (!settings.updatedAt) return withClubHonourKeywords(DEFAULT_STATS_SETTINGS, keywords)
    return withClubHonourKeywords(withRenamedGradeRules(resolveStatsSettings(settings.stats ?? undefined)), keywords)
  } catch (err) {
    console.warn('[site-settings] could not read stats settings, using defaults:', (err as Error).message)
    return DEFAULT_STATS_SETTINGS
  }
}
