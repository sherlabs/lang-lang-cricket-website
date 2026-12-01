import { unstable_cache } from 'next/cache'
import { decodeCached, encodeCached } from './codec'

/**
 * The one way a public read goes through Next's data cache, so anonymous traffic does not touch
 * the database (a serverless Postgres only sleeps when nothing queries it).
 *
 * Rules for every loader:
 * - it THROWS on failure. Fallbacks (`try`/`catch` returning defaults) belong to the caller, so an
 *   outage is never cached;
 * - it returns public fields only (never tokens, emails of submitters or other secrets);
 * - it never compares with "now": filter by time in the caller;
 * - every argument it closes over is in `key`, and any user-supplied one has been checked against a
 *   known list first, so a bot cannot create entries (or queries) at will;
 * - it calls `getPayloadClient()` inside, never outside: starting Payload opens a connection.
 *
 * Freshness comes from tags (`lib/cache/tags.ts`), expired by the Payload hooks on every write.
 * The time limit is only a backstop, and each expiry costs one database wake, so it is long.
 */
export const PUBLIC_REVALIDATE_SECONDS = 86_400

export async function publicRead<T>(key: readonly string[], tags: readonly string[], load: () => Promise<T>): Promise<T> {
  // A deployment may change the shape of a cached value (and ships after scripts wrote to the database
  // from outside Next), so each deployment starts with its own entries.
  const keyParts = ['public', process.env.VERCEL_DEPLOYMENT_ID ?? '', ...key]
  try {
    const read = unstable_cache(async () => encodeCached(await load()), keyParts, { tags: [...tags], revalidate: PUBLIC_REVALIDATE_SECONDS })
    return decodeCached(await read()) as T
  } catch (err) {
    // `unstable_cache` needs a Next incremental cache; outside Next (vitest, `payload run` scripts) the loader simply runs.
    if (err instanceof Error && /incrementalCache missing/.test(err.message)) return load()
    throw err
  }
}
