import type { Payload } from 'payload'
import { cache } from 'react'

export type PendingCounts = { stories: number; photos: number; total: number }

/**
 * Things members sent in that are waiting for a committee decision. Never throws. The sidebar and Home both ask, so the answer is
 * shared within one render (React `cache`); it is never kept for another request.
 */
export const getPendingCounts = cache(async (payload: Payload): Promise<PendingCounts> => {
  const count = async (collection: 'stories' | 'event-photos') => {
    try {
      const { totalDocs } = await payload.count({ collection, where: { status: { equals: 'pending' } }, overrideAccess: true })
      return totalDocs
    } catch {
      return 0
    }
  }
  const [stories, photos] = await Promise.all([count('stories'), count('event-photos')])
  return { stories, photos, total: stories + photos }
})
