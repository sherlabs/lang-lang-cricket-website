/**
 * Next's data cache stores JSON, so a cached `Date` would come back as a string and a `Map` or
 * `Set` as `{}`. Cached values are tagged on the way in and rebuilt on the way out, so a cached
 * read returns exactly what the uncached one does. Pure, no imports.
 */
const DATE = '$cache:date'
const MAP = '$cache:map'
const SET = '$cache:set'

export function encodeCached(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value
  if (value instanceof Date) return { [DATE]: Number.isNaN(value.getTime()) ? null : value.toISOString() }
  if (value instanceof Map) return { [MAP]: [...value].map(([k, v]) => [encodeCached(k), encodeCached(v)]) }
  if (value instanceof Set) return { [SET]: [...value].map(encodeCached) }
  if (Array.isArray(value)) return value.map(encodeCached)
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value)) out[k] = encodeCached(v)
  return out
}

export function decodeCached(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(decodeCached)
  const record = value as Record<string, unknown>
  if (DATE in record) return new Date((record[DATE] as string | null) ?? Number.NaN)
  if (MAP in record) return new Map((record[MAP] as [unknown, unknown][]).map(([k, v]) => [decodeCached(k), decodeCached(v)]))
  if (SET in record) return new Set((record[SET] as unknown[]).map(decodeCached))
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(record)) out[k] = decodeCached(v)
  return out
}
