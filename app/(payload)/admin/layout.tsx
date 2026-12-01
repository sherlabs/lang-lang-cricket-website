import { Suspense, type ReactNode } from 'react'
import { AdminSkeleton } from '@/payload/components/AdminSkeleton'

/**
 * The skeleton for a hard load of the admin. It must be a boundary in a layout, never a `loading.tsx` beside the page: Next keys a
 * segment's loading file by the page's path, and Payload draws the sidebar inside the page, so every sidebar click swapped the whole
 * screen for the skeleton and looked like a full reload. This boundary stays mounted between admin pages. A client navigation is a
 * React transition, so once the boundary has shown a page it keeps that page on screen until the next one is ready (the pending
 * state is drawn by `NavPending`).
 */
export default function AdminLayout({ children }: { children: ReactNode }) {
  return <Suspense fallback={<AdminSkeleton />}>{children}</Suspense>
}
