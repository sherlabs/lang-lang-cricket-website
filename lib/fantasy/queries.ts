import 'server-only'
import { cache } from 'react'
import { cookies, headers } from 'next/headers'
import type { Payload, Where } from 'payload'
import { CLUB_LOCALE, CLUB_TIMEZONE } from '@/config/site'
import { SESSION_COOKIE_PREFIX } from '@/lib/admin/cookie-prefix'
import { publicRead } from '@/lib/cache/public'
import { dbTags } from '@/lib/cache/tags'
import { getPayloadClient } from '@/lib/payload/client'
import { getSeasonFacts, NO_YEAR_SEASON } from '@/lib/match-store/stats-queries'
import { mergeFactSets } from '@/lib/stats/match/facts'
import { ALL_STATS_TAGS } from '@/lib/stats/tags'
import { isStaffUser } from '@/payload/access'
import { fantasyCookieName } from './link'
import { rememberedEntry } from './join'
import { buildLeaderboard, squadFor, type LbRound, type LbRow } from './leaderboard'
import { buildRounds, currentRound, type RoundView } from './rounds'
import { roundPoints } from './score'
import { squadsAround } from './squads'
import { outOfGame } from './squad'
import {
  FANTASY_TAG, getPlayableCompetition, listEntries, loadPool, loadRoundInputs, lockedSquads, squadsOfEntry,
  type EntryPublic, type FantasySeason, type FantasySettings, type PoolPlayer, type RoundInputs,
} from './store'
import { weekendKey } from '../selection/weekend'
import type { FantasyRules, ScoringTable } from './rules'

/**
 * The data layer the public fantasy pages use (wave F spec 4.6). Every query states its own filter and checks the visibility
 * rules itself: the competition must be on with an open season; a squad is read only for a round that has locked; PIN data and the
 * join token are never read here. Points are computed from the cached public facts layer, so hidden players are already gone, and
 * juniors are dropped by the `isJunior` flag.
 */
const fantasyCached = <T>(keyParts: string[], sources: string[], loader: () => Promise<T>): Promise<T> =>
  publicRead(keyParts, [FANTASY_TAG, ...dbTags(...sources)], loader)

type Live = { settings: FantasySettings; season: FantasySeason }

/** The playable competition as the public pages see it, from the cache. The committee's blocked-name list is left out. */
export const getLiveCompetition = (): Promise<Live | null> =>
  fantasyCached(['fantasy-live'], ['site-settings', 'fantasy-seasons'], async () => {
    const live = await getPlayableCompetition(await getPayloadClient())
    return live ? { settings: live.settings, season: { ...live.season, blockedWords: [] } } : null
  })

type SeasonRoundData = { inputs: RoundInputs; points: Record<string, [number, number][]> }

async function loadSeasonRoundData(seasonId: number, seasonStartYear: number, scoring: ScoringTable): Promise<SeasonRoundData> {
  const payload = await getPayloadClient()
  const inputs = await loadRoundInputs(payload, { id: seasonId, seasonStartYear })
  // Stored games whose season name has no year sit in a separate blob; they score when their date falls in a round of this season.
  const set = mergeFactSets([await getSeasonFacts(seasonStartYear), await getSeasonFacts(NO_YEAR_SEASON)])
  const juniors = await payload.find({ collection: 'players', where: { isJunior: { equals: true } }, limit: 5000, pagination: false, depth: 0, joins: false, overrideAccess: true, select: { slug: true } })
  const junior = new Set(juniors.docs.map((p) => p.id))
  // Players the committee took out of the game (this season's price rows) score nothing in any round, past ones included.
  const out = await payload.find({ collection: 'fantasy-prices', where: { and: [{ season: { equals: seasonId } }, { available: { equals: false } }] } as Where, limit: 5000, pagination: false, depth: 0, overrideAccess: true, select: { player: true } })
  const takenOut = new Set(out.docs.map((d) => (typeof d.player === 'object' && d.player ? (d.player as { id: number }).id : d.player) as number))
  const eligible = new Set(set.appearances.map((a) => a.player).filter((p) => !junior.has(p) && !takenOut.has(p)))
  const keys = new Set(inputs.fixtures.filter((f) => f.status !== 'removed').map((f) => weekendKey(f.localDate)))
  const points: Record<string, [number, number][]> = {}
  for (const key of keys) points[key] = [...roundPoints(set, key, scoring, eligible)].map(([p, v]) => [p, v.points])
  return { inputs, points }
}

export type RoundSummary = { key: string; label: string; status: RoundView['status']; provisional: boolean; closedByCommittee: boolean; locksAt: string }

const labelFormat = new Intl.DateTimeFormat(CLUB_LOCALE, { timeZone: CLUB_TIMEZONE, day: 'numeric', month: 'short' })
export const roundLabel = (key: string): string => `Weekend of ${labelFormat.format(new Date(`${key}T12:00:00Z`))}`

const summarise = (r: RoundView): RoundSummary => ({ key: r.key, label: roundLabel(r.key), status: r.status, provisional: r.provisional, closedByCommittee: r.closedByCommittee, locksAt: r.locksAt.toISOString() })

/** Live round inputs, read once per request (the page, its metadata and the team view all ask). */
const freshRoundInputs = cache(async (id: number, seasonStartYear: number): Promise<RoundInputs> => loadRoundInputs(await getPayloadClient(), { id, seasonStartYear }))

type SeasonRounds = { rounds: RoundView[]; summaries: RoundSummary[]; points: Map<string, Map<number, number>>; reasons: Map<string, string> }

const ROUND_SOURCES = ['selection-fixtures', 'fantasy-round-state', 'matches']

async function seasonRounds(season: FantasySeason, inputs: RoundInputs, now: Date): Promise<SeasonRounds> {
  const data = await publicRead(
    ['fantasy-round-data', 'v2', String(season.id), JSON.stringify(season.rules.scoring)],
    [FANTASY_TAG, ...ALL_STATS_TAGS, ...dbTags(...ROUND_SOURCES, 'players', 'fantasy-prices')],
    () => loadSeasonRoundData(season.id, season.seasonStartYear, season.rules.scoring),
  )
  // The clock is applied here, after the caches: a round locks on time without any write.
  const rounds = buildRounds(inputs.fixtures, inputs.states, new Set(inputs.storedGameIds), now)
  const points = new Map(Object.entries(data.points).map(([k, v]) => [k, new Map(v)]))
  const reasons = new Map(inputs.states.filter((s) => s.scoredManually && s.scoredReason).map((s) => [s.weekendKey, s.scoredReason as string]))
  return { rounds, summaries: rounds.map(summarise), points, reasons }
}

/** For signed-in managers and the committee: round state is read fresh; only the points come from the cache. */
export async function getSeasonRounds(_payload: Payload, season: FantasySeason, now: Date = new Date()): Promise<SeasonRounds> {
  return seasonRounds(season, await freshRoundInputs(season.id, season.seasonStartYear), now)
}

/** For the public pages: everything from the cache, which every write to its sources expires. */
async function publicSeasonRounds(season: FantasySeason, now: Date): Promise<SeasonRounds> {
  const inputs = await fantasyCached(['fantasy-round-inputs', String(season.id), String(season.seasonStartYear)], ROUND_SOURCES, async () =>
    loadRoundInputs(await getPayloadClient(), { id: season.id, seasonStartYear: season.seasonStartYear }),
  )
  return seasonRounds(season, inputs, now)
}

// ---- Who is looking ----

export type Viewer = { entry: EntryPublic | null; staff: boolean }

export async function getViewer(season: FantasySeason, linkVersion: number): Promise<Viewer> {
  const jar = await cookies()
  const raw = jar.get(fantasyCookieName())?.value
  // No remembered device and no admin session: nobody to look up, so the database is not touched.
  if (!raw && !jar.get(`${SESSION_COOKIE_PREFIX}-token`)?.value) return { entry: null, staff: false }
  const payload = await getPayloadClient()
  const remembered = raw ? await rememberedEntry(payload, raw, season, linkVersion) : null
  const { user } = await payload.auth({ headers: await headers() })
  return { entry: remembered?.entry ?? null, staff: isStaffUser(user) }
}

export const canSeeLeaderboard = (settings: Pick<FantasySettings, 'publicLeaderboard'>, v: Viewer): boolean => settings.publicLeaderboard || v.entry !== null || v.staff

// ---- Overview ----

export type Overview = { competitionName: string; season: { name: string; rules: FantasyRules }; round: RoundSummary | null; leaderboardOpen: boolean; managers: number }

/** What `/fantasy` shows. Null (a plain 404) while the competition is off or no season is open. */
type OverviewResult = { overview: Overview; settings: FantasySettings; season: FantasySeason } | null
const overviewOnce = cache((): Promise<OverviewResult> => loadOverview(new Date()))
/** Without an explicit clock the result is shared within one request (`generateMetadata` and the page both call it). */
export const getOverview = (now?: Date): Promise<OverviewResult> => (now ? loadOverview(now) : overviewOnce())

async function loadOverview(now: Date): Promise<OverviewResult> {
  const live = await getLiveCompetition()
  if (!live) return null
  const { rounds } = await publicSeasonRounds(live.season, now)
  const open = currentRound(rounds, now)
  const managers = await fantasyCached(['fantasy-managers', String(live.season.id)], ['fantasy-entries'], async () => {
    const payload = await getPayloadClient()
    return (await payload.count({ collection: 'fantasy-entries', where: { and: [{ season: { equals: live.season.id } }, { disabled: { not_equals: true } }] }, overrideAccess: true })).totalDocs
  })
  return {
    overview: { competitionName: live.settings.competitionName, season: { name: live.season.name, rules: live.season.rules }, round: open ? summarise(open) : null, leaderboardOpen: live.settings.publicLeaderboard, managers },
    settings: live.settings,
    season: live.season,
  }
}

// ---- Leaderboard ----

export type LeaderboardView = {
  competitionName: string
  seasonName: string
  scoringRules: FantasyRules['scoring']
  captainMultiplier: number
  rounds: RoundSummary[]
  selected: RoundSummary | null
  rows: LbRow[]
  mine: number | null
  reasons: Record<string, string>
}

type Board = { rows: LbRow[]; rounds: RoundSummary[]; selected: RoundSummary | null; reasons: Map<string, string> }
type BoardEntry = { id: number; teamName: string; joinedAt: EntryPublic['joinedAt'] }
type BoardSources = {
  rounds: () => Promise<SeasonRounds>
  entries: () => Promise<BoardEntry[]>
  squads: (entryIds: number[], lastLocked: string | null) => ReturnType<typeof lockedSquads>
}

const boardEntry = ({ id, teamName, joinedAt }: EntryPublic): BoardEntry => ({ id, teamName, joinedAt })

/** Only rounds that have locked count. */
async function board(season: FantasySeason, from: BoardSources, round: string | null): Promise<Board> {
  const { rounds, points, reasons } = await from.rounds()
  const locked = rounds.filter((r) => r.status !== 'upcoming')
  const selected = round ? (locked.find((r) => r.key === round) ?? null) : null
  const use = selected ? [selected] : locked
  const entries = await from.entries()
  const lastLocked = locked.length ? locked[locked.length - 1].key : null
  const squads = await from.squads(entries.map((e) => e.id), lastLocked)
  const lbRounds: LbRound[] = use.map((r) => ({ key: r.key, points: points.get(r.key) ?? new Map(), provisional: r.provisional }))
  const rows = buildLeaderboard({ entries, squads, rounds: lbRounds, captainMultiplier: season.rules.captainMultiplier })
  return { rows, rounds: locked.map(summarise), selected: selected ? summarise(selected) : null, reasons }
}

/** The fresh leaderboard (a manager's own rank and the admin export). */
export async function computeLeaderboard(payload: Payload, season: FantasySeason, o: { round?: string | null; includeDisabled?: boolean; now?: Date } = {}): Promise<Board> {
  const now = o.now ?? new Date()
  return board(season, {
    rounds: () => getSeasonRounds(payload, season, now),
    entries: async () => (await listEntries(payload, season.id, { includeDisabled: o.includeDisabled })).map(boardEntry),
    squads: (ids, lastLocked) => lockedSquads(payload, ids, lastLocked),
  }, o.round ?? null)
}

/** The public leaderboard page, from the cache. A squad is cached only once its round has locked. */
export async function getLeaderboardView(settings: FantasySettings, season: FantasySeason, viewer: Viewer, round: string | null, now: Date = new Date()): Promise<LeaderboardView> {
  const r = await board(season, {
    rounds: () => publicSeasonRounds(season, now),
    entries: () => fantasyCached(['fantasy-board-entries', String(season.id)], ['fantasy-entries'], async () =>
      (await listEntries(await getPayloadClient(), season.id)).map(boardEntry)),
    squads: (ids, lastLocked) => fantasyCached(['fantasy-board-squads', String(season.id), String(lastLocked)], ['fantasy-entries', 'fantasy-squads'], async () =>
      lockedSquads(await getPayloadClient(), ids, lastLocked)),
  }, round)
  return {
    competitionName: settings.competitionName, seasonName: season.name, scoringRules: season.rules.scoring, captainMultiplier: season.rules.captainMultiplier,
    rounds: r.rounds, selected: r.selected, rows: r.rows, mine: viewer.entry ? viewer.entry.id : null, reasons: Object.fromEntries(r.reasons),
  }
}

// ---- The manager's own team ----

export type PickerPlayer = { id: number; name: string; priceTenths: number; role: string | null; games: number | null; perGame: number | null; thin: boolean; inGame: boolean }
export type TeamView = {
  competitionName: string
  seasonName: string
  entry: { id: number; teamName: string; mustChangePin: boolean }
  rules: FantasyRules
  round: RoundSummary | null
  pool: PickerPlayer[]
  picks: number[]
  captain: number | null
  /** The squad of the round before the one being picked, the base for the transfer count. */
  previous: number[]
  savedForRound: boolean
  gone: { id: number; name: string }[]
  history: { round: string; label: string; points: number; provisional: boolean }[]
  total: number
  rank: number | null
  managers: number
}

const picker = (p: PoolPlayer): PickerPlayer => ({
  id: p.id, name: p.name, priceTenths: p.priceTenths, role: p.role, games: p.basis ? p.basis.games : null,
  perGame: p.basis && p.basis.games > 0 ? Math.round((p.basis.points / p.basis.games) * 10) / 10 : null, thin: p.basis ? p.basis.thin : true, inGame: p.inGame,
})

export async function getTeamView(settings: FantasySettings, season: FantasySeason, entry: EntryPublic, now: Date = new Date()): Promise<TeamView> {
  const payload = await getPayloadClient()
  const { rounds, points } = await getSeasonRounds(payload, season, now)
  const open = currentRound(rounds, now)
  const pool = await loadPool(payload, season.id)
  const mine = await squadsOfEntry(payload, entry.id)
  const around = open ? squadsAround(mine, open.key) : { saved: null, previous: null, inForce: mine[mine.length - 1] ?? null }
  const inForce = around.inForce
  const squadPool = new Map([...pool].map(([id, p]) => [id, { priceTenths: p.priceTenths, inGame: p.inGame }]))
  const goneIds = inForce ? outOfGame(inForce.picks, squadPool) : []
  const lbSquads = mine.map((s) => ({ entry: s.entry, round: s.round, picks: s.picks, captain: s.captain }))
  const locked = rounds.filter((r) => r.status !== 'upcoming')
  const history = locked.map((r) => {
    const sq = squadFor(lbSquads, r.key)
    const pts = points.get(r.key) ?? new Map<number, number>()
    let total = 0
    if (sq) for (const p of sq.picks) total += (pts.get(p) ?? 0) * (p === sq.captain ? season.rules.captainMultiplier : 1)
    return { round: r.key, label: roundLabel(r.key), points: total, provisional: r.provisional }
  })
  const lb = await computeLeaderboard(payload, season, { now })
  const managers = lb.rows.length
  const rank = lb.rows.find((r) => r.entry === entry.id)?.rank ?? null
  const wanted = new Map<number, PoolPlayer>()
  for (const p of pool.values()) if (p.inGame) wanted.set(p.id, p)
  for (const id of inForce?.picks ?? []) {
    const p = pool.get(id)
    if (p) wanted.set(id, p)
  }
  return {
    competitionName: settings.competitionName, seasonName: season.name,
    entry: { id: entry.id, teamName: entry.teamName, mustChangePin: entry.mustChangePin },
    rules: season.rules, round: open ? summarise(open) : null,
    pool: [...wanted.values()].sort((a, b) => b.priceTenths - a.priceTenths || a.name.localeCompare(b.name)).map(picker),
    picks: inForce?.picks ?? [], captain: inForce?.captain ?? null, previous: around.previous?.picks ?? [], savedForRound: Boolean(around.saved),
    gone: goneIds.map((id) => ({ id, name: pool.get(id)?.name ?? 'A player' })), history,
    total: history.reduce((s, h) => s + h.points, 0), rank, managers,
  }
}

/** Does the Fantasy entry belong in the stats sub-menu? Only while the competition is on with an open season. */
export const getCachedFantasyOn = async (): Promise<boolean> => (await getLiveCompetition()) !== null
