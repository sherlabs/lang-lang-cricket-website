import { expireRawPlayerWrites } from '@/lib/cache/raw-writes'
import { revalidatePaths } from '../../payload/hooks/revalidate'

/**
 * `/players`, every `/players/[slug]` page and the stats pages, after the sync's raw writes (lib/cache/raw-writes.ts). The legacy
 * `/history` call is dropped (nothing there reads players). `revalidatePaths` swallows the
 * errors Next throws outside a request (`payload run`, ETL, tests).
 */
export async function revalidatePlayerPages(): Promise<void> {
  await expireRawPlayerWrites(['/players', '/stats', '/records', '/honours', '/players/compare', '/stats/opposition', '/records/partnerships'])
  try {
    const { revalidatePath } = await import('next/cache')
    revalidatePath('/players/[slug]', 'page')
  } catch {
    // outside a Next request (tests, `payload run`): nothing to revalidate
  }
}

/** `/players` and every `/players/[slug]` page, without the stats pages (a photo or sponsor change does not move stats). */
export async function revalidatePlayerProfiles(): Promise<void> {
  await revalidatePaths(['/players'])
  try {
    const { revalidatePath } = await import('next/cache')
    revalidatePath('/players/[slug]', 'page')
  } catch {
    // outside a Next request (tests, `payload run`): nothing to revalidate
  }
}
