import 'server-only'
import { publicRead } from '@/lib/cache/public'
import { dbTags } from '@/lib/cache/tags'
import type { DocumentItem, GalleryPhoto, Sponsor } from '@/lib/domain'
import { getPayloadClient } from '@/lib/payload/client'
import { toDocumentItem, toGalleryPhoto, toSponsor } from '@/lib/payload/mappers'

/**
 * Public reads for the simple content collections (spec §14). Every query states its own
 * filters and ordering: the Local API runs with overrideAccess. Ties fall back to `id`,
 * which is the legacy tables' effective order.
 */

/** All sponsors, in `sortOrder` then id order (pages group them by tier). */
export async function listSponsors(): Promise<Sponsor[]> {
  return publicRead(['sponsors'], dbTags('sponsors', 'media'), async () => {
    const payload = await getPayloadClient()
    const { docs } = await payload.find({ collection: 'sponsors', sort: ['sortOrder', 'id'], pagination: false, depth: 1 })
    return docs.map(toSponsor)
  })
}

const allGalleryPhotos = (): Promise<GalleryPhoto[]> =>
  publicRead(['gallery-photos'], dbTags('gallery-photos'), async () => {
    const payload = await getPayloadClient()
    const { docs } = await payload.find({ collection: 'gallery-photos', sort: ['sortOrder', 'id'], depth: 0, pagination: false })
    return docs.map(toGalleryPhoto)
  })

/** Gallery photos, lowest `sortOrder` first; `limit` for the home page teaser. */
export async function listGalleryPhotos(limit?: number): Promise<GalleryPhoto[]> {
  const photos = await allGalleryPhotos()
  return limit ? photos.slice(0, limit) : photos
}

/** The newest gallery upload (by createdAt, not sortOrder) — the /gallery share image. */
export async function getGalleryOgPhoto(): Promise<GalleryPhoto | null> {
  const newest = [...(await allGalleryPhotos())].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id)
  return newest[0] ?? null
}

/** Documents by title (the page groups them by category). */
export async function listDocuments(): Promise<DocumentItem[]> {
  return publicRead(['documents'], dbTags('documents'), async () => {
    const payload = await getPayloadClient()
    const { docs } = await payload.find({ collection: 'documents', sort: ['title', 'id'], pagination: false, depth: 0 })
    return docs.map(toDocumentItem)
  })
}
