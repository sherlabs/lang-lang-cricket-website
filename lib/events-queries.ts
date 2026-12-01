import 'server-only'
import { publicRead } from '@/lib/cache/public'
import { dbTags } from '@/lib/cache/tags'
import type { Event, EventPhoto, EventRsvp } from '@/lib/domain'
import { getPayloadClient } from '@/lib/payload/client'
import { toEvent, toEventRsvp } from '@/lib/payload/mappers'
import { isTokenShaped } from '@/lib/story-tokens'
import { getOccurrences, getOneTimeEventDateTime, nowAsEventClock } from './event-occurrences'
import { rsvpKey, type RsvpMemory } from './rsvp-cookie'
import { isRsvpResponse, type RsvpResponse, type RsvpTally } from './rsvp-response'

/**
 * Public event reads (spec §14). The Local API runs with overrideAccess, so:
 * - every `events` read passes `joins: false` (the `rsvps`/`photos` joins would load tokens,
 *   emails and pending photos);
 * - photo reads filter `status: approved` themselves;
 * - RSVPs are only ever counted (event, date and answer are all that is cached), or looked up live by a
 *   token-shaped edit token.
 * Every comparison against "now" uses `nowAsEventClock()` (wall-clock-as-UTC) and happens after the cache.
 */

export type UpcomingItem = { event: Event; occurrenceDate: Date }

const UPCOMING_WEEKS_AHEAD = 6

/** Every event, in id order. */
export async function listAllEvents(): Promise<Event[]> {
  return publicRead(['events'], dbTags('events', 'media'), async () => {
    const payload = await getPayloadClient()
    const { docs } = await payload.find({ collection: 'events', sort: 'id', pagination: false, depth: 1, joins: false })
    return docs.map(toEvent)
  })
}

export async function listUpcomingItems(): Promise<UpcomingItem[]> {
  const all = await listAllEvents()
  const now = nowAsEventClock()
  const items: UpcomingItem[] = []

  for (const event of all) {
    if (event.type === 'one_time') {
      if (!event.eventDate) continue
      const dt = getOneTimeEventDateTime({ eventDate: event.eventDate, eventTime: event.eventTime })
      if (dt >= now) items.push({ event, occurrenceDate: dt })
    } else if (event.type === 'recurring') {
      if (event.dayOfWeek == null || !event.startDate || !event.endDate) continue
      const occurrences = getOccurrences(
        { dayOfWeek: event.dayOfWeek, eventTime: event.eventTime, startDate: event.startDate, endDate: event.endDate },
        { from: now, to: new Date(now.getTime() + UPCOMING_WEEKS_AHEAD * 7 * 24 * 60 * 60 * 1000) }
      ).filter((occurrenceDate) => occurrenceDate >= now)
      // Only the single next occurrence is shown in "Upcoming" — a weekly
      // series would otherwise produce a card per week within the window.
      const next = occurrences[0]
      if (next) items.push({ event, occurrenceDate: next })
    }
  }

  return items.sort((a, b) => a.occurrenceDate.getTime() - b.occurrenceDate.getTime())
}

export async function listPastOneTimeEvents(): Promise<Event[]> {
  const all = await listAllEvents()
  const now = nowAsEventClock()
  return all
    .filter((e) => e.type === 'one_time' && e.eventDate && getOneTimeEventDateTime({ eventDate: e.eventDate, eventTime: e.eventTime }) < now)
    .sort((a, b) => (b.eventDate?.getTime() ?? 0) - (a.eventDate?.getTime() ?? 0))
}

export async function getEventById(id: number): Promise<Event | null> {
  if (!Number.isInteger(id) || id <= 0) return null
  return (await listAllEvents()).find((e) => e.id === id) ?? null
}

/** Every approved photo with its event, in admin sort order. A pending or rejected photo never enters the cache. */
const approvedPhotos = (): Promise<{ eventId: number; url: string }[]> =>
  publicRead(['event-photos-approved'], dbTags('event-photos'), async () => {
    const payload = await getPayloadClient()
    const { docs } = await payload.find({
      collection: 'event-photos',
      where: { status: { equals: 'approved' } },
      sort: ['sortOrder', 'id'],
      pagination: false,
      depth: 0,
      select: { event: true, url: true },
    })
    return docs.flatMap((d) => {
      const eventId = typeof d.event === 'number' ? d.event : d.event?.id
      return eventId && d.url ? [{ eventId, url: d.url }] : []
    })
  })

/**
 * Recap photos for a past event, in admin sort order. Public: only ever
 * returns approved photos — a publicly submitted photo that hasn't been
 * approved by an admin must never appear here.
 */
export async function getEventPhotosPublic(eventId: number): Promise<EventPhoto[]> {
  return (await approvedPhotos()).filter((p) => p.eventId === eventId).map((p) => ({ url: p.url }))
}

type CountRow = { eventId: number; at: string; response: string }

/** What the public counts need and nothing more: no name, email, note or token. */
const rsvpCountRows = (): Promise<CountRow[]> =>
  publicRead(['rsvp-counts'], dbTags('event-rsvps'), async () => {
    const payload = await getPayloadClient()
    const { docs } = await payload.find({
      collection: 'event-rsvps',
      select: { event: true, occurrenceDate: true, response: true },
      pagination: false,
      depth: 0,
    })
    return docs.flatMap((d) => {
      const eventId = typeof d.event === 'number' ? d.event : d.event?.id
      return eventId && d.occurrenceDate ? [{ eventId, at: new Date(d.occurrenceDate).toISOString(), response: String(d.response ?? '') }] : []
    })
  })

/** Public tally for one occurrence — counts only, never names/emails/notes. */
export async function getRsvpTally(eventId: number, occurrenceDate: Date): Promise<RsvpTally> {
  const at = occurrenceDate.toISOString()
  const rows = (await rsvpCountRows()).filter((r) => r.eventId === eventId && r.at === at)
  const count = (response: RsvpResponse) => rows.filter((r) => r.response === response).length
  return { yes: count('yes'), no: count('no') }
}

/**
 * "Going" counts for every future occurrence, keyed by `rsvpKey(eventId, occurrenceDate)` —
 * for the small pill on the upcoming cards.
 */
export async function listGoingCounts(): Promise<Map<string, number>> {
  const rows = await rsvpCountRows()
  const now = nowAsEventClock().toISOString()
  const counts = new Map<string, number>()
  for (const r of rows) {
    if (r.response !== 'yes' || r.at < now) continue
    const key = rsvpKey(r.eventId, new Date(r.at))
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return counts
}

/**
 * The RSVP behind an edit link. Server-only (no longer a callable server action). A token
 * that is not UUID-shaped never reaches the database. Never cached.
 */
export async function getRsvpByToken(token: string): Promise<EventRsvp | null> {
  if (!isTokenShaped(token)) return null
  const payload = await getPayloadClient()
  const { docs } = await payload.find({
    collection: 'event-rsvps',
    where: { editToken: { equals: token } },
    limit: 1,
    depth: 0,
  })
  return docs[0] ? toEventRsvp(docs[0]) : null
}

/** What this device already answered for an occurrence — server-side only; the token never reaches the client. */
export type DeviceRsvp = {
  token: string
  response: RsvpResponse
  name: string
  email: string
  meal: string
  note: string
}

/**
 * Looks up the RSVP the device cookie remembers for `eventId` + `occurrenceDate`.
 * Null when the cookie has nothing for it, or the row is gone (admin deleted it) or
 * belongs to another event — either way the device is treated as "not responded".
 */
export async function getDeviceRsvp(memory: RsvpMemory, eventId: number, occurrenceDate: Date): Promise<DeviceRsvp | null> {
  const token = memory.rsvps[rsvpKey(eventId, occurrenceDate)]
  if (!token) return null
  const row = await getRsvpByToken(token)
  if (!row || row.eventId !== eventId) return null
  return {
    token,
    response: isRsvpResponse(row.response) ? row.response : 'yes',
    name: row.name,
    email: row.email,
    meal: row.meal,
    note: row.note,
  }
}
