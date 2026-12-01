/**
 * Every tag a raw player write (sync, merge and undo, history import) must expire. Written out on purpose:
 * deriving it from `rawPlayerWriteTags()` would let a dropped source pass the tests.
 */
export const EXPECTED_RAW_WRITE_TAGS = [
  'db:best-player-ballots', 'db:match-appearances', 'db:match-batting', 'db:match-bowling', 'db:match-fielding', 'db:match-innings',
  'db:matches', 'db:people', 'db:player-seasons', 'db:player-sponsors', 'db:player-sync-runs', 'db:players', 'match-store',
  'player-stats', 'teams', 'votes-public',
]
