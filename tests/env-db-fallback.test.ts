import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { applyProductionDbFallback, assertSafeEnv, type Env } from '@/payload/env'

const NEON = { DATABASE_URL: 'postgres://u:p@ep-x-pooler.neon.tech/db', DATABASE_URL_UNPOOLED: 'postgres://u:p@ep-x.neon.tech/db' }
const PRODUCTION: Env = { VERCEL: '1', VERCEL_ENV: 'production', VERCEL_URL: 'site-abc.vercel.app', ...NEON }

const applied = (env: Env): Env => {
  const copy = { ...env }
  applyProductionDbFallback(copy)
  return copy
}

describe('applyProductionDbFallback', () => {
  it('fills both URLs from the Neon integration on a real Vercel production deployment', () => {
    expect(applied(PRODUCTION)).toMatchObject({ DATABASE_URI: NEON.DATABASE_URL, DATABASE_URI_UNPOOLED: NEON.DATABASE_URL_UNPOOLED })
  })

  it('never replaces a URL that is set', () => {
    const env = applied({ ...PRODUCTION, DATABASE_URI: 'postgres://u:p@own.example/db' })
    expect(env.DATABASE_URI).toBe('postgres://u:p@own.example/db')
    expect(env.DATABASE_URI_UNPOOLED).toBe(NEON.DATABASE_URL_UNPOOLED)
  })

  it.each([
    ['a local shell', { ...NEON }],
    ['a local shell claiming production', { VERCEL_ENV: 'production', ...NEON }],
    ['a preview', { ...PRODUCTION, VERCEL_ENV: 'preview' }],
    ['vercel dev', { ...PRODUCTION, VERCEL_ENV: 'development', VERCEL_URL: 'localhost:3000' }],
  ] satisfies [string, Env][])('does nothing in %s', (_name, env) => {
    expect(applied(env).DATABASE_URI).toBeUndefined()
    expect(applied(env).DATABASE_URI_UNPOOLED).toBeUndefined()
  })

  it('a pulled production env file is still refused outright', () => {
    expect(() => applied({ ...PRODUCTION, VERCEL_URL: '' })).toThrow(/pulled Vercel env file/)
  })

  it('does not weaken the local guard: a remote DATABASE_URI is refused off Vercel', () => {
    expect(() => assertSafeEnv({ DATABASE_URI: NEON.DATABASE_URL })).toThrow(/not local/)
  })
})

describe('scripts/vercel-build.mjs', () => {
  // The script stops at its first failed check, before running anything, when the URLs are missing.
  const build = (env: Record<string, string>) =>
    spawnSync(process.execPath, [path.resolve(__dirname, '../scripts/vercel-build.mjs')], {
      env: { PATH: process.env.PATH ?? '', PROD_DATABASE_HOST: 'ep-x.neon.tech', ...env } as unknown as NodeJS.ProcessEnv,
      cwd: path.resolve(__dirname, '..', 'docs'), // no node_modules/.bin here: nothing can actually be run
      encoding: 'utf8',
    })

  it('production without any unpooled URL stops with a clear message', () => {
    const r = build({ VERCEL: '1', VERCEL_ENV: 'production', VERCEL_URL: 'site-abc.vercel.app' })
    expect(r.status).toBe(1)
    expect(r.stderr).toContain('DATABASE_URI_UNPOOLED is not set')
  })

  it('production accepts the integration URL: it gets as far as running the migration', () => {
    const r = build({ VERCEL: '1', VERCEL_ENV: 'production', VERCEL_URL: 'site-abc.vercel.app', ...NEON })
    expect(r.stderr).not.toContain('is not set')
    expect(r.stderr).toContain('ENOENT')
  })

  it('a preview never takes the integration URL', () => {
    const r = build({ VERCEL: '1', VERCEL_ENV: 'preview', VERCEL_URL: 'site-abc.vercel.app', ...NEON })
    expect(r.status).toBe(1)
    expect(r.stderr).toContain('DATABASE_URI is not set')
  })
})
