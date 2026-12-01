/**
 * The player sync, the player merge and its undo, and the history import write straight to the database
 * (drizzle), so no collection hook runs. They call this instead: it expires what the hooks would have for
 * every public collection those writers touch. A new raw write to another public collection belongs here.
 */
import { revalidatePaths } from '../../payload/hooks/revalidate'
import { tagsForWrite } from './tags'

export const RAW_PLAYER_WRITE_SOURCES = [
  'players', 'player-seasons', 'player-sync-runs', 'people', 'player-sponsors', 'best-player-ballots',
  'matches', 'match-innings', 'match-appearances', 'match-batting', 'match-bowling', 'match-fielding',
] as const

export const rawPlayerWriteTags = (): string[] => [...new Set(RAW_PLAYER_WRITE_SOURCES.flatMap((slug) => tagsForWrite(slug)))]

/** Revalidates `paths` and expires the tags. Errors outside a Next request are swallowed. */
export async function expireRawPlayerWrites(paths: readonly string[] = []): Promise<void> {
  await revalidatePaths(paths, undefined, rawPlayerWriteTags())
}
