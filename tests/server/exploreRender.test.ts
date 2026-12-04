// The browse pages as the built server renders them (2026-12-03: one frame for everyone,
// a person's sidebar or a guest's): the HTML a guest or a crawler is sent, the HTML a
// signed-in person is sent, and the headers each leaves with. No browser: the HTML is read.
// Since 2026-12-04 every page but the board editor is in that frame: the start page, sign-in,
// setup, pairing and the error page are checked here the same way.
//
// This needs the app built (`pnpm build`): it starts `.output/server/index.mjs` on a free
// port with a data folder seeded here, and signs in by sealing a session cookie the way
// nuxt-auth-utils does (Nuxt's `useSession`: an iron seal of `{ nuxt: 1, id, data }` under a
// key derived from `NUXT_APP_SECRET`). Without a build, or with one older than the sources,
// it is skipped and says so. CI builds before it runs the tests (.github/workflows/ci.yml).
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { BoardFile } from '../../core/schema'
import { openDb } from '../../server/db'
import { boards, revisions, users } from '../../server/db/schema'
import { signIn } from '../../server/utils/accounts'
import * as api from '../../server/utils/api'
import { getBoardRow } from '../../server/utils/boards'
import { writeTags } from '../../server/utils/tags'

const ROOT = path.resolve(__dirname, '../..')
const SERVER = path.join(ROOT, '.output/server/index.mjs')
const BUILT = path.join(ROOT, '.output/nitro.json')

/** The newest change under a folder of sources. */
function newest(dir: string): number {
  return readdirSync(dir, { withFileTypes: true }).reduce((at, f) => {
    const file = path.join(dir, f.name)
    return Math.max(at, f.isDirectory() ? newest(file) : statSync(file).mtimeMs)
  }, 0)
}
const sourcesAt = Math.max(...['app', 'server', 'shared', 'core'].map(d => newest(path.join(ROOT, d))), statSync(path.join(ROOT, 'nuxt.config.ts')).mtimeMs)
const why = !existsSync(SERVER) || !existsSync(BUILT)
  ? 'no build (run `pnpm build` first)'
  : statSync(BUILT).mtimeMs < sourcesAt ? 'the build is older than the sources (run `pnpm build` again)' : null

const SECRET = 'a-test-secret-of-at-least-32-characters-0123456789'
const DAY = 24 * 60 * 60_000
const fixture = JSON.parse(readFileSync(path.join(ROOT, 'tests/fixtures/channel-board-2.json'), 'utf8')) as BoardFile

/** A session cookie for `data`, sealed as the server unseals it. */
async function sessionCookie(data: object): Promise<string> {
  const nuxt = path.dirname(createRequire(path.join(ROOT, 'package.json')).resolve('nuxt/package.json'))
  const { seal } = await import(pathToFileURL(path.join(nuxt, 'dist/server/iron.js')).href) as { seal: (o: object, password: string, opts: { ttl: number }) => Promise<string> }
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', enc.encode(SECRET), 'HKDF', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode('nuxt'), info: enc.encode('nuxt-session:nuxt-auth-session') }, key, 256)
  const password = [...new Uint8Array(bits)].map(b => b.toString(16).padStart(2, '0')).join('')
  return `nuxt-auth-session=${await seal({ nuxt: 1, id: crypto.randomUUID(), data }, password, { ttl: 30 * DAY })}`
}

const freePort = () => new Promise<number>((resolve, reject) => {
  const s = createServer()
  s.once('error', reject)
  s.listen(0, () => {
    const { port } = s.address() as { port: number }
    s.close(() => resolve(port))
  })
})

interface Running { base: string, child: ChildProcess, log: () => string }

/** The built server on a free port with `env`; resolves once it answers. */
async function start(dir: string, env: Record<string, string>): Promise<Running> {
  const port = await freePort()
  const base = `http://localhost:${port}`
  let out = ''
  const child = spawn(process.execPath, [SERVER], {
    env: { PATH: process.env.PATH ?? '', PORT: String(port), WIREBENDER_DATA: dir, WIREBENDER_URL: base, NUXT_APP_SECRET: SECRET, NUXT_OAUTH_GITHUB_CLIENT_ID: 'x', NUXT_OAUTH_GITHUB_CLIENT_SECRET: 'x', ...env },
    stdio: ['ignore', 'pipe', 'pipe']
  })
  child.stdout!.on('data', (d: Buffer) => (out += d.toString()))
  child.stderr!.on('data', (d: Buffer) => (out += d.toString()))
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) break
    try {
      if ((await fetch(`${base}/api/health`)).ok) return { base, child, log: () => out }
    } catch {
      // Not listening yet.
    }
    await new Promise(r => setTimeout(r, 100))
  }
  child.kill()
  throw new Error(`the server did not start:\n${out}`)
}

const stop = (r: Running | undefined) => new Promise<void>((resolve) => {
  if (!r || r.child.exitCode !== null) return resolve()
  r.child.once('exit', () => resolve())
  r.child.kill()
})

interface Page { status: number, headers: Headers, html: string, hrefs: string[] }
async function get(r: Running, url: string, cookie?: string, base = r.base): Promise<Page> {
  // As a browser asks for a page: an unknown address is then answered with the error page, not JSON.
  const res = await fetch(`${base}${url}`, { redirect: 'manual', headers: { accept: 'text/html,application/xhtml+xml', ...(cookie ? { cookie } : {}) } })
  const html = await res.text()
  return { status: res.status, headers: res.headers, html, hrefs: [...new Set([...html.matchAll(/<a\b[^>]*\bhref="([^"]+)"/g)].map(m => m[1]!))] }
}
/** The `<a>` tag that links to `href`, as written in the HTML. */
const anchor = (p: Page, href: string) => [...p.html.matchAll(/<a\b[^>]*>/g)].map(m => m[0]).find(a => a.includes(`href="${href}"`))

const ACCOUNT_LINKS = ['/boards', '/boards/shared', '/boards/trash', '/settings']
const accountLinks = (p: Page) => p.hrefs.filter(h => /^\/(boards|settings)(\/|\?|$)/.test(h))

/** How many `<h1>` a page has. */
const h1s = (p: Page) => [...p.html.matchAll(/<h1\b/g)].length

// Without a fresh build nothing below can run. Under CI that is an error (the workflow
// builds first: a skip there would pass with nothing checked); elsewhere it is skipped, and says why.
describe.runIf(why !== null)('the browse pages as the server renders them: the build', () => {
  it(`is there and newer than the sources, or the rendered pages are not checked: ${why}`, () => {
    if (process.env.CI) expect.fail(`tests/server/exploreRender.test.ts cannot run: ${why}`)
    // Straight to the terminal: the test runner keeps a passing test's console output to itself.
    writeSync(2, `\n[exploreRender] the rendered pages were NOT checked: ${why}\n`)
  })
})

describe.skipIf(why !== null)(`the browse pages as the server renders them${why ? ` (skipped: ${why})` : ''}`, () => {
  let dir: string
  let on: Running
  const links: Record<string, string> = {}
  const cookies: Record<string, string> = {}
  const ids: Record<string, string> = {}

  beforeAll(async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'wirebender-render-'))
    const db = openDb(dir)
    const user = (name: string, set: Partial<typeof users.$inferInsert> = {}) => {
      const r = signIn(db, 'github', { id: `gh-${name}`, name })
      if (!r.ok) throw new Error('sign-in failed')
      if (Object.keys(set).length > 0) db.update(users).set(set).where(eq(users.id, r.userId)).run()
      return r.userId
    }
    const ada = user('Zebedee-Quux', { avatar: 'https://avatars.githubusercontent.com/u/424242' })
    ids.ada = ada
    const admin = user('Root-Quux', { isAdmin: 1 })
    const suspended = user('Sus-Quux', { suspendedAt: Date.now() })
    const deleted = user('Del-Quux', { deletedAt: Date.now() })
    let at = Date.now() - 3 * DAY
    const board = (name: string, tags: string[], set: Partial<typeof boards.$inferInsert> = {}, old = true) => {
      const r = api.createOrImport(db, JSON.stringify({ board: { ...fixture, name } }), 'Zebedee-Quux', ada)
      if (r.status !== 200) throw new Error(`create failed: ${JSON.stringify(r.body)}`)
      const id = (r.body as { id: string }).id
      if (old) {
        at += 1000
        db.update(revisions).set({ createdAt: at }).where(eq(revisions.boardId, id)).run()
        db.update(boards).set({ changedAt: at }).where(eq(boards.id, id)).run()
      }
      db.update(boards).set({ visibility: 'view', ...set }).where(eq(boards.id, id)).run()
      writeTags(db, id, tags)
      links[name] = `/b/${getBoardRow(db, id)!.linkId}`
    }
    board('Render Fuzz', ['fuzz', 'audio', 'featured'])
    board('Render Mixer', ['audio', 'mixer'])
    board('Render Private', ['fuzz'], { visibility: 'private' })
    board('Render Fresh', ['fuzz'], {}, false)
    // Tags no listed board carries: one on a private board, one on a hidden one, one on a board made today.
    board('Render Secret', ['secret-tag'], { visibility: 'private' })
    board('Render Hidden', ['hidden-tag'], { hiddenAt: Date.now() })
    board('Render Today', ['today-tag0'], {}, false)
    db.$client.close()

    cookies.ada = await sessionCookie({ user: { id: ada } })
    cookies.admin = await sessionCookie({ user: { id: admin } })
    cookies.suspended = await sessionCookie({ user: { id: suspended } })
    cookies.deleted = await sessionCookie({ user: { id: deleted } })
    cookies.pending = await sessionCookie({ user: { id: deleted }, pendingDeletion: true })
    cookies.gone = await sessionCookie({ user: { id: 'no-such-user' } })
    cookies.forged = 'nuxt-auth-session=Fe26.2**not-a-seal'
    on = await start(dir, { WIREBENDER_MODE: 'public', WIREBENDER_EXPLORE: 'on', WIREBENDER_REPORT_EMAIL: 'report@example.org' })
  }, 60_000)

  afterAll(async () => {
    await stop(on)
    if (dir) rmSync(dir, { recursive: true, force: true })
  })

  /** What every render of a listing must hold, whoever asks: nothing here needs client code. */
  function listing(p: Page, url: string, cards: string[]) {
    expect(p.status).toBe(200)
    expect(p.headers.get('content-type')).toContain('text/html')
    expect(p.html).toContain(`<link rel="canonical" href="${on.base}${url}">`)
    expect(p.html).not.toContain('noindex')
    for (const name of cards) {
      expect(p.html, name).toContain(name)
      expect(p.hrefs, name).toContain(links[name])
      expect(p.html, name).toContain(`href="mailto:report@example.org?subject=`)
    }
    for (const name of ['Render Private', 'Render Fresh']) {
      expect(p.html, name).not.toContain(name)
      expect(p.hrefs, name).not.toContain(links[name])
    }
    // Never the owner, in either frame; and no account's name is in the first HTML at all.
    expect(p.html).not.toContain('Quux')
    // The entry for this page is the current one.
    expect(anchor(p, '/explore')).toContain('aria-current="page"')
    // The button that opens the sidebar on a phone (the dashboard's own pattern).
    expect(p.html).toContain('aria-label="Open sidebar"')
  }

  function guestFrame(p: Page, back: string) {
    expect(p.html).toContain('data-viewer="guest"')
    expect(accountLinks(p)).toEqual([])
    for (const text of ['My boards', 'Shared with me', 'Trash', 'Settings', 'Server Admin', 'Search']) expect(p.html, text).not.toContain(`>${text}<`)
    expect(p.hrefs).toContain(`/login?next=${encodeURIComponent(back)}`)
    expect(anchor(p, `/login?next=${encodeURIComponent(back)}`)).toContain('aria-label="Sign in"')
    expect(p.headers.get('cache-control')).toBe('private, no-cache')
    expect(p.headers.get('vary')).toBe('Cookie')
  }

  function accountFrame(p: Page) {
    expect(p.html).toContain('data-viewer="account"')
    expect(accountLinks(p)).toEqual(ACCOUNT_LINKS)
    expect(p.hrefs.filter(h => h.startsWith('/login'))).toEqual([])
    expect(p.headers.get('cache-control')).toBe('private, no-store')
    expect(p.headers.get('vary')).toBe('Cookie')
  }

  it('a guest or a crawler: the whole listing, a guest\'s sidebar, indexable, and no cookie', async () => {
    const p = await get(on, '/explore')
    listing(p, '/explore', ['Render Fuzz', 'Render Mixer'])
    guestFrame(p, '/explore')
    expect(p.html).toContain('<title>Explore boards · WireBender</title>')
    expect(p.html).toContain('>Featured<')
    expect(p.html).toContain('>Recent<')
    expect(p.headers.get('set-cookie')).toBeNull()
    // The link out of the app opens apart, and says so to a screen reader.
    const help = anchor(p, 'https://github.com/WireBenderNetOrg/wire-bender#readme')!
    expect(help).toContain('target="_blank"')
    expect(help).toContain('rel="noopener"')
    expect(p.html).toContain('Help &amp; docs<span class="sr-only"> (opens in a new tab)</span>')
  })

  it('a signed-in person: the same listing in their sidebar, kept by nothing', async () => {
    const p = await get(on, '/explore', cookies.ada)
    listing(p, '/explore', ['Render Fuzz', 'Render Mixer'])
    accountFrame(p)
    for (const text of ['My boards', 'Shared with me', 'Trash', 'Settings', 'Explore']) expect(p.html, text).toContain(text)
    const admin = await get(on, '/explore', cookies.admin)
    listing(admin, '/explore', ['Render Fuzz', 'Render Mixer'])
    accountFrame(admin)
  })

  it('a guest asking right after a signed-in person is sent the guest\'s page again', async () => {
    const before = await get(on, '/explore')
    const signedIn = await get(on, '/explore', cookies.ada)
    const after = await get(on, '/explore')
    accountFrame(signedIn)
    guestFrame(after, '/explore')
    listing(after, '/explore', ['Render Fuzz', 'Render Mixer'])
    expect(after.hrefs).toEqual(before.hrefs)
    expect(after.headers.get('set-cookie')).toBeNull()
  })

  it('a tag\'s page, for both: its own title and canonical, the same frames', async () => {
    const guest = await get(on, '/explore/tag/audio')
    listing(guest, '/explore/tag/audio', ['Render Fuzz', 'Render Mixer'])
    guestFrame(guest, '/explore/tag/audio')
    expect(guest.html).toContain('<title>Boards tagged audio · WireBender</title>')
    const one = await get(on, '/explore/tag/mixer', cookies.ada)
    listing(one, '/explore/tag/mixer', ['Render Mixer'])
    accountFrame(one)
    expect(one.html).not.toContain('Render Fuzz')
    // A filtered page keeps the filter in the way back from the sign-in page.
    const filtered = await get(on, '/explore?type=stripboard')
    expect(filtered.status).toBe(200)
    guestFrame(filtered, '/explore?type=stripboard')
  })

  it('a session that is no valid sign-in gets the guest\'s page, never the app\'s sidebar', async () => {
    for (const who of ['suspended', 'deleted', 'gone', 'forged'] as const) {
      const p = await get(on, '/explore', cookies[who])
      expect(p.status, who).toBe(200)
      expect(p.html, who).toContain('data-viewer="guest"')
      expect(accountLinks(p), who).toEqual([])
      expect(p.headers.get('cache-control'), who).toBe('private, no-cache')
      expect(p.html, who).toContain('Render Fuzz')
    }
    // An account waiting for its deletion is sent to its own page, as from every page.
    const pending = await get(on, '/explore', cookies.pending)
    expect(pending.status).toBe(302)
    expect(pending.headers.get('location')).toBe('/account/deleted')
  })

  it('an address that is no page: 404, not indexable, in the frame of who asks', async () => {
    const guest = await get(on, '/explore/tag/featured')
    expect(guest.status).toBe(404)
    expect(guest.html).toContain('noindex')
    expect(guest.html).toContain('data-viewer="guest"')
    expect(accountLinks(guest)).toEqual([])
    const account = await get(on, '/explore?page=9', cookies.ada)
    expect(account.status).toBe(404)
    expect(account.html).toContain('data-viewer="account"')
    expect(account.headers.get('cache-control')).toBe('private, no-store')
  })

  // Browser test of 4 December 2026: a new board's public page links each of its tags to the
  // tag's page, which was 404 until a listed board had the tag: for a day, every link was dead.
  it('a tag no listed board carries: an empty page, not indexable, the same whether or not a board that is not listed has the tag', async () => {
    const unused = await get(on, '/explore/tag/unused-tag')
    expect(unused.status).toBe(200)
    expect(unused.html).toContain('No boards tagged unused-tag yet. A board appears here a day after its last change')
    expect(unused.html).toContain('noindex')
    expect(unused.html).not.toContain('rel="canonical"')
    expect(unused.html).toContain('data-viewer="guest"')
    expect(anchor(unused, '/explore')).toBeDefined()
    expect(h1s(unused)).toBe(1)
    // The same bytes, but for the tag asked (the four tags are as long as each other).
    for (const tag of ['secret-tag', 'hidden-tag', 'today-tag0']) {
      const p = await get(on, `/explore/tag/${tag}`)
      expect(p.status, tag).toBe(200)
      expect(p.html.replaceAll(tag, 'unused-tag'), tag).toBe(unused.html)
      expect(p.headers.get('cache-control'), tag).toBe(unused.headers.get('cache-control'))
      for (const name of ['Render Secret', 'Render Hidden', 'Render Today']) expect(p.html, tag).not.toContain(name)
    }
    // The data route says the same.
    const data = async (tag: string) => (await fetch(`${on.base}/api/explore?tag=${tag}`)).text()
    expect((await data('secret-tag')).replaceAll('secret-tag', 'unused-tag')).toBe(await data('unused-tag'))
    expect(JSON.parse(await data('unused-tag'))).toMatchObject({ kind: 'page', tag: 'unused-tag', boards: [] })
    // Never in the sitemap; a tag with a listed board is, and its page is indexable.
    const xml = await (await fetch(`${on.base}/sitemap.xml`)).text()
    for (const tag of ['unused-tag', 'secret-tag', 'hidden-tag', 'today-tag0']) expect(xml, tag).not.toContain(tag)
    expect(xml).toContain(`${on.base}/explore/tag/audio`)
    expect((await get(on, '/explore/tag/audio')).html).not.toContain('noindex')
    // What cannot be a tag, and a reserved tag, are still no page.
    for (const url of ['/explore/tag/x', '/explore/tag/featured', '/explore/tag/unused-tag?page=2']) expect((await get(on, url)).status, url).toBe(404)
  })

  it('the dashboard\'s own pages are still the server\'s to refuse a guest', async () => {
    for (const url of ACCOUNT_LINKS) {
      const p = await get(on, url)
      expect(p.status, url).toBe(302)
      expect(p.headers.get('location'), url).toBe(`/login?next=${encodeURIComponent(url)}`)
    }
    const mine = await get(on, '/boards', cookies.ada)
    expect(mine.status).toBe(200)
    expect(mine.html).toContain('data-viewer="account"')
    expect(mine.hrefs).toContain('/explore')
    expect(anchor(mine, '/explore')).not.toContain('aria-current')
  })

  it('one <h1> a page, the listing\'s own; the navbar\'s name is not a heading', async () => {
    for (const [url, heading] of [['/explore', 'Explore boards'], ['/explore/tag/audio', 'Boards tagged audio'], ['/explore/tag/nobody-uses-this', 'Boards tagged nobody-uses-this'], ['/explore/tag/featured', 'Page not found']] as const) {
      for (const cookie of [undefined, cookies.ada]) {
        const p = await get(on, url, cookie)
        expect(h1s(p), url).toBe(1)
        expect(p.html.match(/<h1\b[^>]*>([^<]*)</)![1]!.trim(), url).toBe(heading)
        expect(p.html, url).toContain('>Explore</span>')
      }
    }
  })

  it('a guest who wrote the address another way still comes back to the page after signing in', async () => {
    const slash = await get(on, '/explore/')
    expect(slash.status).toBe(200)
    expect(slash.hrefs).toContain('/login?next=%2Fexplore')
    // A spelling the server's own check does not read as the page is sent to the page's one
    // address, for everyone alike: never drawn (in a frame that differs by viewer) undecided.
    for (const [url, to] of [['/Explore', '/explore'], ['/EXPLORE?type=stripboard', '/explore?type=stripboard'], ['/Explore/Tag/audio', '/explore/tag/audio']] as const) {
      for (const cookie of [undefined, cookies.ada]) {
        const p = await get(on, url, cookie)
        expect(p.status, url).toBe(301)
        expect(p.headers.get('location'), url).toBe(to)
      }
    }
  })

  // Browser tests of 3 and 4 December 2026: `/pair` showed `{"error":"not found"}` as text in a
  // browser, and `/setup` offered its form on a server that had an admin.
  it('/pair is an unknown page like any other here; /api/me says setup is closed, and not who the admin is', async () => {
    const asBrowser = (url: string, cookie?: string) => fetch(`${on.base}${url}`, { redirect: 'manual', headers: { accept: 'text/html,application/xhtml+xml', ...(cookie ? { cookie } : {}) } })
    const unknown = await asBrowser('/no-such-page')
    for (const cookie of [undefined, cookies.ada]) {
      const pair = await asBrowser('/pair', cookie)
      expect(pair.status).toBe(404)
      expect(pair.headers.get('content-type')).toContain('text/html')
      const html = await pair.text()
      expect(html).toContain('Page not found')
      expect(html).not.toContain('{"error":"not found"}')
      expect(html).not.toContain('Pair this device')
      expect(unknown.headers.get('content-type')).toBe(pair.headers.get('content-type'))
    }
    // A caller that does not ask for a page keeps the API's own 404, as before this branch.
    for (const accept of ['application/json', '*/*']) {
      const plain = await fetch(`${on.base}/pair`, { headers: { accept } })
      expect([plain.status, await plain.json()], accept).toEqual([404, { error: 'not found' }])
    }
    const api = await fetch(`${on.base}/api/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    expect([api.status, await api.json()]).toEqual([404, { error: 'not found' }])
    // This server has an admin (Root-Quux): setup is closed for a guest and for an account alike.
    for (const cookie of [undefined, cookies.ada]) {
      const me = await (await fetch(`${on.base}/api/me`, { headers: cookie ? { cookie } : {} })).text()
      expect(JSON.parse(me).setupOpen).toBe(false)
      expect(me).not.toContain('Root-Quux')
    }
    const setup = await asBrowser('/setup', cookies.ada)
    expect(setup.status).toBe(200)
    expect(await setup.text()).not.toContain('becomes the admin')
  })

  // Browser test of 4 December 2026: on a board's public page the logo led a guest to `/boards`, so to sign-in.
  it('a board\'s public page: the logo leads to the start page in the HTML everyone is sent', async () => {
    const p = await get(on, links['Render Fuzz']!)
    expect(p.status).toBe(200)
    const logo = [...p.html.matchAll(/<a\b[^>]*>/g)].map(m => m[0]).find(a => a.includes('title="WireBender home"'))
    expect(logo).toContain('href="/"')
    expect(p.html).not.toContain('title="All boards"')
  })

  // Review of pull request 14: the viewer was stated in every page's payload, so pages that
  // are public and were the same for everyone differed by session, with no cache headers.
  // Since 2026-12-04 only the board's page (the editor) is outside the frame: it is still the
  // same for everyone, and every page in the frame says it differs.
  it('a page outside the frame is byte for byte the same for a guest and a signed-in person; a page that differs says so to caches', async () => {
    const board = links['Render Fuzz']!
    const same = [board, '/Explore']
    const differs = ['/', '/login', '/logout', '/setup', '/oauth/authorize', '/account/goodbye', '/explore/nothing', '/no-such-page', '/pair', '/explore', '/explore/tag/audio', '/explore/tag/nobody-uses-this', '/explore/tag/featured', '/boards', '/boards/trash', '/settings/account']
    const seen: string[] = []
    for (const url of [...same, ...differs]) {
      const guest = await get(on, url)
      // The owner of the board, and someone who is not.
      for (const who of ['ada', 'admin'] as const) {
        const account = await get(on, url, cookies[who])
        if (guest.html === account.html && guest.status === account.status) continue
        seen.push(url)
        for (const p of [guest, account]) {
          expect(p.headers.get('vary') ?? '', `${url} (${who})`).toMatch(/\bcookie\b/i)
          expect(p.headers.get('cache-control') ?? '', `${url} (${who})`).toMatch(/\b(private|no-store)\b/)
        }
      }
      // Nothing but a dashboard-layout page says who it was drawn for, or has the frame's footer.
      if (same.includes(url)) {
        expect(guest.html, url).not.toContain('server-viewer')
        expect(guest.html, url).not.toContain('data-viewer')
        expect(guest.html, url).not.toContain('data-frame-footer')
      }
    }
    expect([...new Set(seen)]).toEqual(differs)
    // The board's page sends no cache header of the frame's.
    const editor = await get(on, board)
    expect(editor.headers.get('vary') ?? '').not.toMatch(/cookie/i)
    // Twice the same guest fetch is the same page: the comparison above compares viewers, not requests.
    expect((await get(on, '/explore')).html).toBe((await get(on, '/explore')).html)
  })

  // 2026-12-04: every page but the editor in the frame. What 0.4.1 and 0.4.2 made true of the
  // browse pages must be true of each public page that joined them.
  it('each public page in the frame: a guest is sent a guest\'s page, the same before and after a signed-in person asked', async () => {
    const PAGES: [url: string, status: number, heading: string][] = [
      ['/', 200, 'Lay out stripboard and perfboard circuits, check them, and share them.'],
      ['/login', 200, 'Sign in'],
      ['/login?next=%2Fboards', 200, 'Sign in'],
      ['/setup', 200, 'Setup'],
      ['/no-such-page', 404, 'Page not found'],
      ['/pair', 404, 'Page not found'],
      ['/explore', 200, 'Explore boards']
    ]
    for (const [url, status, heading] of PAGES) {
      const before = await get(on, url)
      const account = await get(on, url, cookies.ada)
      const after = await get(on, url)
      for (const guest of [before, after]) {
        expect(guest.status, url).toBe(status)
        expect(guest.headers.get('content-type'), url).toContain('text/html')
        expect(guest.html, url).toContain('data-viewer="guest"')
        // No entry that needs an account, no search, and nothing of any account: name, id, avatar.
        expect(accountLinks(guest), url).toEqual([])
        for (const text of ['My boards', 'Shared with me', 'Trash', 'Settings', 'Server Admin', 'Search']) expect(guest.html, `${url}: ${text}`).not.toContain(`>${text}<`)
        expect(guest.html, url).not.toContain('Quux')
        expect(guest.html, url).not.toContain(ids.ada)
        expect(guest.html, url).not.toContain('avatars.githubusercontent.com')
        expect(h1s(guest), url).toBe(1)
        expect(guest.html.match(/<h1\b[^>]*>([^<]*)</)![1]!.trim(), url).toBe(heading)
        expect(guest.headers.get('cache-control'), url).toBe('private, no-cache')
        expect(guest.headers.get('vary') ?? '', url).toMatch(/\bcookie\b/i)
        expect(guest.headers.get('set-cookie'), url).toBeNull()
        // The button that opens the sidebar on a phone, and the place of the site's footer
        // (empty here: this app has none; an app that extends it supplies one).
        expect(guest.html, url).toContain('aria-label="Open sidebar"')
        expect(guest.html, url).toMatch(/<div data-frame-footer[^>]*><!--[^>]*--><\/div>/)
      }
      // Byte for byte: nothing of the signed-in person's page was kept for the next guest.
      expect(after.html, url).toBe(before.html)
      // The sign-in entry: on every page but the sign-in page itself, where it would lead to the page being shown.
      const signIn = [...before.html.matchAll(/<a\b[^>]*>/g)].map(m => m[0]).filter(a => a.includes('aria-label="Sign in"'))
      if (url.startsWith('/login')) expect(signIn, url).toEqual([])
      else expect(signIn.length, url).toBe(1)

      // The signed-in person: their own sidebar, kept by nothing.
      expect(account.status, url).toBe(status)
      expect(account.html, url).toContain('data-viewer="account"')
      expect(accountLinks(account), url).toEqual(ACCOUNT_LINKS)
      expect(account.html, url).not.toContain('aria-label="Sign in"')
      expect(account.headers.get('cache-control'), url).toBe('private, no-store')
      expect(account.headers.get('vary') ?? '', url).toMatch(/\bcookie\b/i)
      expect(account.html, url).not.toBe(before.html)
    }
    // The start page for a signed-in person is only passed through: never the intro.
    const home = await get(on, '/', cookies.ada)
    expect(home.html).toContain('Loading…')
    expect(home.html).not.toContain('Lay out stripboard')
    // The start page's entry to the browse page is in the guest's first HTML, in the page and in the sidebar.
    expect((await get(on, '/')).html).toContain('Explore boards people have shared')
  })

  it('a session that is no valid sign-in gets the guest\'s frame on every public page, the error page included', async () => {
    for (const url of ['/', '/login', '/setup', '/no-such-page']) {
      for (const who of ['suspended', 'deleted', 'gone', 'forged'] as const) {
        const p = await get(on, url, cookies[who])
        expect(p.html, `${url} (${who})`).toContain('data-viewer="guest"')
        expect(accountLinks(p), `${url} (${who})`).toEqual([])
        expect(p.headers.get('cache-control'), `${url} (${who})`).toBe('private, no-cache')
      }
      // A request made with a token is not a browser's session: a guest's page, whatever the token.
      const token = await fetch(`${on.base}${url}`, { headers: { accept: 'text/html', authorization: 'Bearer wb_nonsense', cookie: cookies.ada! } })
      expect(await token.text(), url).not.toContain('data-viewer="account"')
    }
  })

  it('with the browse page off: 404 for both, and no entry in either sidebar', async () => {
    await stop(on)
    const off = await start(dir, { WIREBENDER_MODE: 'public', WIREBENDER_EXPLORE: 'off' })
    try {
      for (const url of ['/explore', '/explore/tag/audio']) {
        const guest = await get(off, url)
        expect(guest.status, url).toBe(404)
        expect(h1s(guest), url).toBe(1)
        expect(guest.html, url).not.toContain('>Explore<')
        expect(guest.html, url).toContain('noindex')
        expect(guest.html, url).not.toContain('Render Fuzz')
        expect(guest.hrefs.filter(h => h.startsWith('/explore')), url).toEqual([])
        expect(accountLinks(guest), url).toEqual([])
        const account = await get(off, url, cookies.ada)
        expect(account.status, url).toBe(404)
        expect(account.hrefs.filter(h => h.startsWith('/explore')), url).toEqual([])
        expect(accountLinks(account), url).toEqual(ACCOUNT_LINKS)
      }
      const mine = await get(off, '/boards', cookies.ada)
      expect(mine.status).toBe(200)
      expect(mine.hrefs.filter(h => h.startsWith('/explore'))).toEqual([])
    } finally {
      await stop(off)
    }
  }, 60_000)

  it('local mode: no browse page and no entry; the sidebar is the local one', async () => {
    await stop(on)
    const localDir = mkdtempSync(path.join(os.tmpdir(), 'wirebender-render-local-'))
    const local = await start(localDir, { WIREBENDER_MODE: 'local', WIREBENDER_EXPLORE: 'on' })
    try {
      const p = await get(local, '/explore')
      expect(p.status).toBe(404)
      expect(p.html).toContain('data-viewer="local"')
      expect(p.hrefs.filter(h => h.startsWith('/explore'))).toEqual([])
      // Nothing in the frame names a page local mode does not have.
      expect(h1s(p)).toBe(1)
      expect(p.html).not.toContain('>Explore<')
      const mine = await get(local, '/boards')
      expect(mine.status).toBe(200)
      expect(accountLinks(mine)).toEqual(['/boards', '/boards/trash', '/settings'])
      expect(mine.hrefs.filter(h => h.startsWith('/explore') || h.startsWith('/login'))).toEqual([])
      // The start page and setup are in the frame too, for this computer with its own sidebar.
      for (const url of ['/', '/setup']) {
        const p = await get(local, url)
        expect(p.status, url).toBe(200)
        expect(p.html, url).toContain('data-viewer="local"')
        expect(p.headers.get('cache-control'), url).toBe('private, no-store')
        expect(p.hrefs.filter(h => h.startsWith('/login')), url).toEqual([])
      }
      // A device that is not paired (asked for here over this machine's own network address,
      // which is not the loopback): every page sends it to pairing, and the pairing page is
      // drawn with a guest's sidebar: none of the owner's sections, no search, no control.
      const lan = Object.values(os.networkInterfaces()).flat().find(i => i && i.family === 'IPv4' && !i.internal)?.address
      if (!lan) writeSync(2, '\n[exploreRender] no network address but the loopback: the unpaired device\'s pairing page was NOT checked\n')
      else {
        const stranger = `http://${lan}:${new URL(local.base).port}`
        for (const url of ['/', '/boards', '/settings/devices', '/setup']) {
          const p = await get(local, url, undefined, stranger)
          expect(p.status, url).toBe(302)
          expect(p.headers.get('location'), url).toBe('/pair')
        }
        const pair = await get(local, '/pair', undefined, stranger)
        expect(pair.status).toBe(200)
        expect(pair.html).toContain('Pair this device')
        expect(h1s(pair)).toBe(1)
        expect(pair.html).toContain('data-viewer="guest"')
        expect(accountLinks(pair)).toEqual([])
        for (const text of ['My boards', 'Trash', 'Settings', 'Search', 'Local']) expect(pair.html, text).not.toContain(`>${text}<`)
        expect(pair.hrefs.filter(h => h.startsWith('/login'))).toEqual([])
        expect(pair.html).not.toContain('aria-label="Sign in"')
        expect(pair.headers.get('cache-control')).toBe('private, no-cache')
        // This computer asking for the same page has its own sidebar: the two are never one page.
        const own = await get(local, '/pair')
        expect(own.html).toContain('data-viewer="local"')
        expect(own.headers.get('cache-control')).toBe('private, no-store')
      }
    } finally {
      await stop(local)
      rmSync(localDir, { recursive: true, force: true })
    }
  }, 60_000)
})
