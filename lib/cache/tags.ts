/**
 * Which cache tags a write to each collection or global expires. Pure (the Payload config imports it).
 *
 * A cached public read tags itself with `dbTags(...)` of every collection and global it reads,
 * including the ones it only populates (uploads are `media`). `payload/hooks/publicCache.ts` adds the
 * afterChange and afterDelete hooks. `tests/public-cache.test.ts` forces every collection and global
 * to be listed here, in one of the two lists.
 */
import { FANTASY_TAG } from '../fantasy/tags'
import { TEAMS_TAG } from '../selection/tags'
import { ALL_STATS_TAGS } from '../stats/tags'
import { VOTES_TAG } from '../votes/tags'

export const dbTag = (slug: string): string => `db:${slug}`
export const dbTags = (...slugs: string[]): string[] => slugs.map(dbTag)

/** Collections and globals a public page reads, with the shared domain tags a write must expire as well. */
export const PUBLIC_SOURCES: Readonly<Record<string, readonly string[]>> = {
  // uploads (populated into almost every public read)
  media: [],
  documents: [],
  'gallery-photos': [],
  // content
  announcements: [],
  events: [],
  'event-photos': [],
  'event-rsvps': [],
  news: [],
  pages: [],
  people: [],
  sponsors: [],
  stories: [],
  yearbooks: [],
  // players and stats
  players: [...ALL_STATS_TAGS, TEAMS_TAG],
  'player-seasons': ALL_STATS_TAGS,
  'player-sponsors': [],
  'player-sync-runs': [],
  matches: ALL_STATS_TAGS,
  'match-innings': ALL_STATS_TAGS,
  'match-appearances': ALL_STATS_TAGS,
  'match-batting': ALL_STATS_TAGS,
  'match-bowling': ALL_STATS_TAGS,
  'match-fielding': ALL_STATS_TAGS,
  // teams, votes and fantasy
  'selection-fixtures': [TEAMS_TAG, VOTES_TAG, FANTASY_TAG],
  'team-sheets': [TEAMS_TAG, VOTES_TAG],
  'best-player-ballots': [VOTES_TAG],
  'fantasy-seasons': [FANTASY_TAG],
  'fantasy-round-state': [FANTASY_TAG],
  'fantasy-prices': [FANTASY_TAG],
  'fantasy-entries': [FANTASY_TAG],
  'fantasy-squads': [FANTASY_TAG],
  // globals
  club: ALL_STATS_TAGS,
  'club-apparel': [],
  'site-settings': [...ALL_STATS_TAGS, FANTASY_TAG],
  theme: [],
  'selection-settings': [TEAMS_TAG, VOTES_TAG],
}

/** Collections and globals no cached public read touches (staff tools, tokens, personal data, logs). */
export const PRIVATE_SOURCES: readonly string[] = [
  'users', 'auth-broker-jtis', 'throttle-hits', 'ai-draft-counter', 'saved-reports', 'merge-log', 'player-aliases',
  'player-selection-profiles', 'availability', 'squads', 'squad-members', 'net-sessions', 'net-attendance',
  'social-posts', 'social-post-targets', 'social-settings',
  'members', 'membership-tiers', 'memberships', 'fee-seasons', 'fee-charges', 'fee-payments', 'fee-waivers',
  'volunteer-weeks', 'volunteer-shifts', 'volunteer-assignments', 'volunteer-availability', 'volunteer-hours',
  'committee-seats', 'meeting-templates', 'meetings', 'meeting-items', 'meeting-attendance', 'meeting-motions', 'meeting-actions',
  'committee-documents', 'office-files', 'office-audit-log', 'office-settings', 'plan-pillars', 'plan-objectives', 'diary-jobs',
  'email-campaigns', 'email-recipients', 'email-suppressions', 'stock-items', 'stock-issues', 'stock-movements',
]

/** The tags a write to `slug` expires ([] for a private source). */
export function tagsForWrite(slug: string): string[] {
  const extra = PUBLIC_SOURCES[slug]
  return extra ? [dbTag(slug), ...extra] : []
}
