'use client'

import { useNav, useRouteTransition } from '@payloadcms/ui'
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'

let sidebarScroll = 0

/**
 * Payload draws the sidebar inside each page, so every page brings a new one scrolled to the top. This puts it back where the last
 * one was before the browser paints.
 */
function useKeptScroll(inside: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const scroller = inside.current?.closest<HTMLElement>('.nav__scroll')
    if (!scroller) return
    scroller.scrollTop = sidebarScroll
    const keep = () => {
      sidebarScroll = scroller.scrollTop
    }
    scroller.addEventListener('scroll', keep, { passive: true })
    return () => scroller.removeEventListener('scroll', keep)
  }, [inside])
}

/**
 * While the next admin page is on its way the current one stays on screen, so this marks <html> and the stylesheet dims the content
 * area (after a short delay, so a quick page does not flicker); Payload's own bar runs across the top. It knows about navigations
 * made with Payload's `Link` and route transition, which is what the sidebar uses. The sentence is for screen readers.
 */
export function NavPending() {
  const { isTransitioning } = useRouteTransition()
  const ref = useRef<HTMLSpanElement>(null)
  useKeptScroll(ref)
  useEffect(() => {
    if (!isTransitioning) return
    const root = document.documentElement
    root.setAttribute('data-admin-pending', '')
    return () => root.removeAttribute('data-admin-pending')
  }, [isTransitioning])
  return (
    <span ref={ref} className="club-nav__pending" role="status">
      {isTransitioning ? 'Loading the page' : ''}
    </span>
  )
}

/** First focusable thing in the page: jumps to the page content (our views mark it `#admin-main`; Payload's own pages use the template wrap). */
export function SkipLink() {
  return (
    <a
      className="ui-skip"
      href="#admin-main"
      onClick={(event) => {
        const target = document.getElementById('admin-main') ?? document.querySelector<HTMLElement>('.template-default__wrap')
        if (!target) return
        event.preventDefault()
        if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1')
        target.focus()
      }}
    >
      Skip to main content
    </a>
  )
}

const NARROW = '(max-width: 1024px)'
const FOCUSABLE = 'a[href], button:not([disabled]), summary, input, select, textarea, [tabindex]:not([tabindex="-1"])'

/**
 * Behaviour for the phone menu, which Payload opens as a slide-over: Escape closes it and returns focus to the menu button, and Tab
 * stays inside it while it is open (the page behind is not reachable). Renders nothing; does nothing on a wide screen, where the
 * sidebar is part of the page.
 */
export function NavSlideOver() {
  const { navOpen, setNavOpen } = useNav()
  useLandmarkLabels()
  useEffect(() => {
    if (!navOpen || !window.matchMedia(NARROW).matches) return
    const menu = document.querySelector<HTMLElement>('aside.nav')
    if (!menu) return
    const toggler = document.querySelector<HTMLElement>('.app-header__mobile-nav-toggler, .template-default__nav-toggler')
    const first = menu.querySelector<HTMLElement>('.club-nav a[href]') ?? menu.querySelector<HTMLElement>(FOCUSABLE) // the first menu link, not the skip link
    first?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setNavOpen(false)
        toggler?.focus()
        return
      }
      if (event.key !== 'Tab') return
      const items = Array.from(menu.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null)
      if (items.length === 0) return
      const head = items[0]
      const tail = items[items.length - 1]
      if (event.shiftKey && document.activeElement === head) {
        event.preventDefault()
        tail.focus()
      } else if (!event.shiftKey && document.activeElement === tail) {
        event.preventDefault()
        head.focus()
      } else if (!menu.contains(document.activeElement)) {
        event.preventDefault()
        head.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [navOpen, setNavOpen])
  return null
}

/**
 * Payload renders its sidebar and breadcrumb as bare `<nav>` elements. Two unlabelled navigation landmarks are hard to tell apart with a
 * screen reader, so name them ("Main", "Breadcrumb"). Re-applied when the page content changes, because the breadcrumb is re-rendered on
 * every client navigation.
 */
const LANDMARKS: Array<[selector: string, label: string]> = [
  ['nav.nav__wrap', 'Main'],
  ['nav.step-nav', 'Breadcrumb'],
]
function useLandmarkLabels() {
  useEffect(() => {
    const apply = () => {
      // Payload's own list and edit pages have no `main`; give the content wrapper that role so every page has one.
      if (!document.querySelector('main, [role="main"]')) document.querySelector('.template-default__wrap')?.setAttribute('role', 'main')
      for (const [selector, label] of LANDMARKS) {
        // Only the first match: Payload's not-found page renders the sidebar twice, and two identical landmark names confuse a screen reader.
        const el = document.querySelector(selector)
        if (el && !el.hasAttribute('aria-label')) el.setAttribute('aria-label', label)
      }
    }
    apply()
    const observer = new MutationObserver(apply)
    observer.observe(document.body, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [])
}
