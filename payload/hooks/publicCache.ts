import type { CollectionAfterChangeHook, CollectionAfterDeleteHook, CollectionConfig, GlobalAfterChangeHook, GlobalConfig, RequestContext } from 'payload'
import { tagsForWrite } from '../../lib/cache/tags'
import { revalidatePaths } from './revalidate'

/**
 * Expires the public cache entries that read a collection or global, on every create, update and delete.
 *
 * Deliberately NOT gated on `context.disableRevalidate`: that flag spares a bulk writer the page
 * revalidation, but several request-time writes set it (RSVP removal, selector actions, fantasy joins),
 * and a missed tag would leave the public site stale for a day. Expiring a tag is cheap, and outside a
 * Next request (`payload run`, ETL, tests) it throws and is swallowed.
 *
 * The one exception is `context.deferPublicCache`: the caller expires the tags itself (a server action
 * that must not re-render the page it is on before the response is sent).
 */
const expire = async (slug: string, context?: RequestContext) => {
  if (context?.deferPublicCache) return
  await revalidatePaths([], undefined, tagsForWrite(slug))
}

export const withPublicCacheHooks = (collections: CollectionConfig[]): CollectionConfig[] =>
  collections.map((collection) => {
    if (!tagsForWrite(collection.slug).length) return collection
    const afterChange: CollectionAfterChangeHook = async ({ doc, req }) => (await expire(collection.slug, req?.context), doc)
    const afterDelete: CollectionAfterDeleteHook = async ({ doc, req }) => (await expire(collection.slug, req?.context), doc)
    return {
      ...collection,
      hooks: {
        ...collection.hooks,
        afterChange: [...(collection.hooks?.afterChange ?? []), afterChange],
        afterDelete: [...(collection.hooks?.afterDelete ?? []), afterDelete],
      },
    }
  })

export const withPublicCacheGlobalHooks = (globals: GlobalConfig[]): GlobalConfig[] =>
  globals.map((global) => {
    if (!tagsForWrite(global.slug).length) return global
    const afterChange: GlobalAfterChangeHook = async ({ doc }) => (await expire(global.slug), doc)
    return { ...global, hooks: { ...global.hooks, afterChange: [...(global.hooks?.afterChange ?? []), afterChange] } }
  })
