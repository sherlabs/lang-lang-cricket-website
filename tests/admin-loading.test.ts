import { readdirSync, readFileSync } from 'node:fs'
import { Suspense, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import AdminLayout from '@/app/(payload)/admin/layout'
import { AdminSkeleton } from '@/payload/components/AdminSkeleton'
import { LoginIntro } from '@/payload/components/LoginIntro'

describe('admin first paint', () => {
  it('the loading skeleton renders with no data and carries the marker the streaming check looks for', () => {
    const html = renderToStaticMarkup(AdminSkeleton())
    expect(html).toContain('data-admin-skeleton="shell"')
    expect(html).toContain('role="status"')
    expect(html).not.toMatch(/#[0-9a-f]{3,6}\b/i) // colours come from the --brand-* variables, never a literal
  })

  it('the skeleton is the fallback of an unkeyed boundary in the admin layout, which stays mounted between admin pages', () => {
    const boundary = AdminLayout({ children: 'page' }) as ReactElement<{ fallback: ReactElement; children: string }>
    expect(boundary.type).toBe(Suspense)
    expect(boundary.key).toBeNull()
    expect(boundary.props.fallback.type).toBe(AdminSkeleton)
    expect(boundary.props.children).toBe('page')
  })

  // A segment loading file is keyed by the page's path, so its full-shell skeleton replaced the sidebar on every click.
  it('no admin segment has a loading file', () => {
    const files = readdirSync('app/(payload)', { recursive: true, encoding: 'utf8' })
    expect(files.filter((f) => /(^|\/)loading\.[jt]sx?$/.test(f))).toEqual([])
  })

  it('the sidebar links to admin pages navigate in the browser; only signing out loads a new document', () => {
    const plainAnchors = (file: string) => readFileSync(file, 'utf8').match(/<a\s[^>]*>/g) ?? []
    expect(plainAnchors('payload/components/AdminNav.tsx')).toEqual([])
    expect(plainAnchors('payload/components/AdminNavUser.tsx')).toEqual([expect.stringContaining('club-nav__signout')])
  })

  it('functions run in Sydney, next to the database', () => {
    expect(JSON.parse(readFileSync('vercel.json', 'utf8')).regions).toEqual(['syd1'])
  })

  it('the login intro is static copy: no data, no club name', () => {
    const html = renderToStaticMarkup(LoginIntro())
    expect(html).toContain('Sign in to look after the website')
    expect(html).not.toMatch(/Lang Lang/i)
  })

  it('the password help matches whether the reset link exists: it points at the link only when outbound mail is configured', () => {
    const on = renderToStaticMarkup(LoginIntro({ resetByEmail: true }))
    const off = renderToStaticMarkup(LoginIntro({ resetByEmail: false }))
    expect(on).toContain('data-login-reset="on"')
    expect(on).toContain('Use the link below the form')
    expect(off).toContain('data-login-reset="off"')
    expect(off).toContain('Ask the person who looks after the site')
    expect(off).not.toContain('link below the form')
  })
})
