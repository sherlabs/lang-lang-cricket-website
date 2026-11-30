import { after } from 'next/server'
import { revalidatePaths } from '@/payload/hooks/revalidate'

/**
 * Expires cache tags once the response has been sent, so a server action does not re-render the page it
 * is on. Outside a Next request (tests) there is no response to wait for and the tags expire at once.
 */
export async function expireAfterResponse(tags: readonly string[]): Promise<void> {
  const expire = () => revalidatePaths([], undefined, tags)
  try {
    after(expire)
  } catch {
    await expire()
  }
}
