// An assistant connecting by URL (spec 2026-11-29), end to end: the MCP SDK's own client,
// with its OAuth support, against the access middleware and the real route handlers, driven
// with h3-shaped events as in tokenAuth.test.ts. Only the browser (the consent page) and
// the server's in-process API call (selfCall, replaced by the same dispatch) are stand-ins.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { UnauthorizedError, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { OAuthClientInformationMixed, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js'
import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ADVISORY } from '../../core/advisory'
import type { BoardFile } from '../../core/schema'
import { closeDb, useDb } from '../../server/db'
import { boards as boardsTable, oauthGrants, revisions, users } from '../../server/db/schema'
import { signIn } from '../../server/utils/accounts'
import { createBoard } from '../../server/utils/boards'
import { REGISTER_MAX, resetClientDocuments, resetRegistrations } from '../../server/utils/oauthServer'
import type { NodeReqLike } from '../../server/utils/peerAddress'
import { mintToken } from '../../server/utils/tokens'
import type { SessionData } from '../../server/utils/who'

interface FakeEvent {
  node: { req: NodeReqLike }
  method: string
  path: string
  context: Record<string, unknown>
  status?: number
  responseHeaders: Record<string, string>
}

interface CallOptions { headers?: Record<string, string>, body?: unknown, address?: string }
interface Answer { status: number, headers: Record<string, string>, body: unknown }

/** `dispatch`, reachable from the hoisted mock below. */
const hub = vi.hoisted(() => ({ dispatch: null as null | ((method: string, url: string, o?: { headers?: Record<string, string>, body?: unknown, address?: string }) => Promise<{ status: number, body: unknown, headers?: Record<string, string> }>) }))

// The server's own in-process call: here, the same middleware and routes, as the same caller.
vi.mock('../../server/utils/selfCall', () => ({
  selfCall: (event: { node: { req: NodeReqLike } }) => async (method: string, url: string, body?: unknown) => {
    const from = event.node.req
    const headers: Record<string, string> = {}
    for (const name of ['host', 'authorization', 'cookie']) if (typeof from.headers[name] === 'string') headers[name] = from.headers[name]
    const r = await hub.dispatch!(method, url, { headers, body, address: from.socket?.remoteAddress })
    // As the real call: a picture is handed over as bytes.
    if (Buffer.isBuffer(r.body)) return { status: r.status, json: null, bytes: new Uint8Array(r.body), contentType: 'image/png', headers: r.headers }
    return { status: r.status, json: r.body ?? null }
  }
}))

let session: SessionData = {}

vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
vi.stubGlobal('defineWebSocketHandler', (hooks: unknown) => hooks)
vi.stubGlobal('setResponseStatus', (event: FakeEvent, status: number) => {
  event.status = status
})
vi.stubGlobal('setResponseHeader', (event: FakeEvent, name: string, value: string) => {
  event.responseHeaders[name.toLowerCase()] = value
})
vi.stubGlobal('setResponseHeaders', (event: FakeEvent, headers: Record<string, string>) => {
  for (const [k, v] of Object.entries(headers)) event.responseHeaders[k.toLowerCase()] = v
})
vi.stubGlobal('appendResponseHeader', () => {})
vi.stubGlobal('sendRedirect', (_event: FakeEvent, location: string, status: number) => ({ redirect: location, status }))
vi.stubGlobal('sendWebResponse', (_event: FakeEvent, response: Response) => response)
vi.stubGlobal('getUserSession', async () => session)
vi.stubGlobal('replaceUserSession', async (_event: unknown, data: SessionData) => {
  session = data
})
vi.stubGlobal('clearUserSession', async () => {
  session = {}
})
vi.stubGlobal('useRuntimeConfig', () => ({ session: { name: 'nuxt-auth-session' } }))
vi.stubGlobal('getRouterParam', (event: FakeEvent, name: string) => (event.context.params as Record<string, string> | undefined)?.[name])
vi.stubGlobal('getRequestHeader', (event: FakeEvent, name: string) => event.node.req.headers[name])
vi.stubGlobal('getQuery', (event: FakeEvent) => Object.fromEntries(new URLSearchParams(event.path.split('?')[1] ?? '')))
vi.stubGlobal('verifyPassword', async (hash: string, plain: string) => hash === `h:${plain}`)
vi.stubGlobal('hashPassword', async (plain: string) => `h:${plain}`)
vi.stubGlobal('createError', (e: { statusCode: number, statusMessage: string }) => Object.assign(new Error(e.statusMessage), e))

type Handler = (event: FakeEvent) => unknown

const BASE = 'https://wire.example.org'
const CLAUDE = 'https://claude.ai/api/mcp/auth_callback'
const SESSION_COOKIE = 'nuxt-auth-session=Fe26.2**sealed'
const fixture = JSON.parse(readFileSync(path.resolve(__dirname, '../fixtures/channel-board-2.json'), 'utf8')) as BoardFile

let middleware: Handler
/** Method, path pattern (`:name` is a parameter) and handler. */
const routes: { method: string, re: RegExp, names: string[], handler: Handler }[] = []
let dir: string

beforeAll(async () => {
  middleware = (await import('../../server/middleware/access')).default as unknown as Handler
  const table: [string, string, Promise<{ default: unknown }>][] = [
    ['GET', '/.well-known/oauth-protected-resource', import('../../server/routes/.well-known/oauth-protected-resource.get')],
    ['GET', '/.well-known/oauth-protected-resource/mcp', import('../../server/routes/.well-known/oauth-protected-resource/mcp.get')],
    ['GET', '/.well-known/oauth-authorization-server', import('../../server/routes/.well-known/oauth-authorization-server.get')],
    ['POST', '/oauth/register', import('../../server/routes/oauth/register.post')],
    ['POST', '/oauth/token', import('../../server/routes/oauth/token.post')],
    ['POST', '/oauth/revoke', import('../../server/routes/oauth/revoke.post')],
    ['GET', '/api/oauth/request', import('../../server/api/oauth/request.get')],
    ['POST', '/api/oauth/consent', import('../../server/api/oauth/consent.post')],
    ['GET', '/api/connections', import('../../server/api/connections/index.get')],
    ['DELETE', '/api/connections/:id', import('../../server/api/connections/[id].delete')],
    ['*', '/mcp', import('../../server/routes/mcp')],
    ['GET', '/api/boards', import('../../server/api/boards/index.get')],
    ['POST', '/api/boards', import('../../server/api/boards/index.post')],
    ['GET', '/api/boards/:id', import('../../server/api/boards/[id].get')],
    ['PUT', '/api/boards/:id', import('../../server/api/boards/[id].put')],
    ['GET', '/api/boards/:id/check', import('../../server/api/boards/[id]/check.get')],
    ['GET', '/api/boards/:id/bench', import('../../server/api/boards/[id]/bench.get')],
    ['*', '/api/boards/:id/preview.png', import('../../server/api/boards/[id]/preview.png')],
    ['GET', '/api/parts', import('../../server/api/parts.get')],
    ['GET', '/api/format', import('../../server/api/format.get')],
    ['GET', '/api/boards/:id/revisions', import('../../server/api/boards/[id]/revisions/index.get')],
    ['POST', '/api/boards/:id/undo', import('../../server/api/boards/[id]/undo.post')]
  ]
  for (const [method, pattern, mod] of table) {
    const names = [...pattern.matchAll(/:(\w+)/g)].map(m => m[1]!)
    const re = new RegExp(`^${pattern.replace(/[.]/g, '\\.').replace(/:\w+/g, '([^/]+)')}$`)
    routes.push({ method, re, names, handler: (await mod).default as Handler })
  }
  hub.dispatch = dispatch
})
afterAll(() => {
  vi.unstubAllGlobals()
})

function env(mode: 'public' | 'local') {
  vi.stubEnv('WIREBENDER_MODE', mode)
  if (mode === 'public') vi.stubEnv('WIREBENDER_URL', BASE)
  else vi.stubEnv('WIREBENDER_URL', '')
}

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'wirebender-remote-mcp-'))
  vi.stubEnv('WIREBENDER_DATA', dir)
  vi.stubEnv('NUXT_OAUTH_GITHUB_CLIENT_ID', 'id')
  vi.stubEnv('NUXT_OAUTH_GITHUB_CLIENT_SECRET', 'secret')
  env('public')
  session = {}
  resetRegistrations()
  resetClientDocuments()
})
afterEach(() => {
  closeDb()
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

/** One request: the middleware, then (if it lets the request through) its route. */
async function dispatch(method: string, url: string, o: CallOptions = {}): Promise<Answer> {
  const text = o.body === undefined ? '' : typeof o.body === 'string' ? o.body : JSON.stringify(o.body)
  const local = process.env.WIREBENDER_MODE === 'local'
  const headers: Record<string, string> = { 'host': local ? 'localhost:3002' : 'wire.example.org', 'content-length': String(Buffer.byteLength(text)), ...o.headers }
  const req = Object.assign(
    { method, url, socket: { remoteAddress: o.address ?? '203.0.113.9', localPort: 3002 }, headers } as NodeReqLike,
    { async* [Symbol.asyncIterator]() {
      yield Buffer.from(text)
    } }
  )
  const event: FakeEvent = { node: { req }, method, path: url, context: { params: {} }, responseHeaders: {} }
  let body = await middleware(event)
  if (body === undefined) {
    const pathname = url.split('?')[0]!
    const route = routes.find(r => (r.method === '*' || r.method === method) && r.re.test(pathname))
    if (!route) return { status: 404, headers: {}, body: { error: 'no such route in this test' } }
    const m = route.re.exec(pathname)!
    event.context.params = Object.fromEntries(route.names.map((n, i) => [n, m[i + 1]!]))
    body = await route.handler(event)
  }
  if (body instanceof Response) return { status: body.status, headers: Object.fromEntries(body.headers), body: await body.json().catch(() => null) }
  return { status: event.status ?? 200, headers: event.responseHeaders, body }
}

/** `fetch` for the MCP SDK's client: every request goes to `dispatch`. */
const fetchLike = (async (input: string | URL | Request, init?: RequestInit) => {
  const request = new Request(input, init)
  const url = new URL(request.url)
  const text = await request.text()
  const r = await dispatch(request.method, `${url.pathname}${url.search}`, { headers: Object.fromEntries(request.headers), body: text === '' ? undefined : text })
  const empty = r.status === 204 || r.body === undefined || r.body === null
  return new Response(empty ? null : JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json', ...r.headers } })
}) as typeof fetch

function newUser(name: string): string {
  const r = signIn(useDb(), 'github', { id: `gh-${name}`, name })
  if (!r.ok) throw new Error('sign-in failed')
  return r.userId
}

/** What an MCP client keeps between the steps of signing in. */
class Assistant implements OAuthClientProvider {
  info?: OAuthClientInformationMixed
  kept?: OAuthTokens
  verifier = ''
  /** Where the client sent the person: the consent page's URL. */
  sentTo?: URL
  readonly redirectUrl = CLAUDE
  readonly clientMetadata = { client_name: 'Claude', redirect_uris: [CLAUDE], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }
  clientInformation = () => this.info
  saveClientInformation = (info: OAuthClientInformationMixed) => {
    this.info = info
  }

  tokens = () => this.kept
  saveTokens = (tokens: OAuthTokens) => {
    this.kept = tokens
  }

  redirectToAuthorization = (url: URL) => {
    this.sentTo = url
  }

  saveCodeVerifier = (verifier: string) => {
    this.verifier = verifier
  }

  codeVerifier = () => this.verifier
}

const transportFor = (assistant: Assistant) => new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { authProvider: assistant, fetch: fetchLike })

/** The person at the consent page, signed in as `userId`: what it shows, then Connect (or Cancel). Returns the redirect. */
async function consent(userId: string, sentTo: URL, approve = true): Promise<{ shown: unknown, redirect: URL }> {
  expect(`${sentTo.origin}${sentTo.pathname}`).toBe(`${BASE}/oauth/authorize`)
  session = { user: { id: userId } }
  const cookie = { cookie: SESSION_COOKIE }
  const shown = await dispatch('GET', `/api/oauth/request${sentTo.search}`, { headers: cookie })
  expect(shown.status).toBe(200)
  const answer = await dispatch('POST', '/api/oauth/consent', { headers: { ...cookie, origin: BASE }, body: { query: Object.fromEntries(sentTo.searchParams), approve } })
  expect(answer.status).toBe(200)
  return { shown: shown.body, redirect: new URL((answer.body as { redirect: string }).redirect) }
}

/** An assistant connected as `userId`, from nothing but the URL. */
async function connected(userId: string): Promise<{ assistant: Assistant, client: Client }> {
  const assistant = new Assistant()
  const first = new Client({ name: 'claude-test', version: '0' })
  const transport = transportFor(assistant)
  await expect(first.connect(transport)).rejects.toBeInstanceOf(UnauthorizedError)
  const { redirect } = await consent(userId, assistant.sentTo!)
  await transport.finishAuth(redirect.searchParams.get('code')!)
  const client = new Client({ name: 'claude-test', version: '0' })
  await client.connect(transportFor(assistant))
  return { assistant, client }
}

const textOf = (r: unknown): string => ((r as { content: { type: string, text: string }[] }).content).map(c => c.text).join('\n')
const bearer = (token: string): Record<string, string> => ({ authorization: `Bearer ${token}` })
const mcpBody = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }
const mcpHeaders = { 'content-type': 'application/json', 'accept': 'application/json, text/event-stream' }

describe('an assistant connects by URL', () => {
  it('finds the sign-in from the URL alone, the person approves, and it gets a checked board', async () => {
    const ann = newUser('Ann')
    const assistant = new Assistant()
    const transport = transportFor(assistant)
    // No token yet: the client is told where to sign in, registers itself, and sends the person to the consent page.
    await expect(new Client({ name: 'claude-test', version: '0' }).connect(transport)).rejects.toBeInstanceOf(UnauthorizedError)
    expect(assistant.info?.client_id).toMatch(/^[0-9a-f-]{36}$/)
    const asked = Object.fromEntries(assistant.sentTo!.searchParams)
    expect(asked).toMatchObject({ response_type: 'code', client_id: assistant.info!.client_id, code_challenge_method: 'S256', redirect_uri: CLAUDE })

    // The consent page names the assistant and where the person goes back to.
    const { shown, redirect } = await consent(ann, assistant.sentTo!)
    expect(shown).toEqual({ client: { name: 'Claude', from: null }, redirectHost: 'claude.ai' })
    expect(`${redirect.origin}${redirect.pathname}`).toBe(CLAUDE)
    expect(redirect.searchParams.get('iss')).toBe(BASE)
    if (asked.state) expect(redirect.searchParams.get('state')).toBe(asked.state)

    await transport.finishAuth(redirect.searchParams.get('code')!)
    expect(assistant.kept?.access_token).toMatch(/^wbo_/)

    const client = new Client({ name: 'claude-test', version: '0' })
    await client.connect(transportFor(assistant))
    // The order of work comes with the connection (the initialize answer), as on stdio.
    expect(client.getInstructions()).toMatch(/1\. list_parts.*4\. replace_board/s)
    const { tools } = await client.listTools()
    expect(tools).toHaveLength(17)
    for (const t of tools) {
      expect(t.title, t.name).toBeTruthy()
      expect(t.annotations?.readOnlyHint === true || typeof t.annotations?.destructiveHint === 'boolean', t.name).toBe(true)
    }

    const created = await client.callTool({ name: 'create_board', arguments: { data: fixture } })
    const id = (JSON.parse(textOf(created)) as { id: string }).id
    const got = JSON.parse(textOf(await client.callTool({ name: 'get_board', arguments: { board: id } }))) as { head: number, role: string, board: BoardFile }
    expect(got).toMatchObject({ head: 1, role: 'owner' })
    const replaced = await client.callTool({ name: 'replace_board', arguments: { board: id, baseRevision: got.head, data: { ...got.board, trails: got.board.trails.slice(1) } } })
    expect(JSON.parse(textOf(replaced))).toEqual({ revision: 2 })
    const stale = await client.callTool({ name: 'replace_board', arguments: { board: id, baseRevision: 1, data: got.board } })
    expect(stale.isError).toBe(true)
    expect(textOf(stale)).toBe('The board changed since revision 1; read it again (head is 2) and redo your change.')
    const check = textOf(await client.callTool({ name: 'check_board', arguments: { board: id } }))
    expect(check).toContain('"findings"')
    expect(check.endsWith(ADVISORY)).toBe(true)
    // The tools that answer with a picture and with plain text go through the same in-process call.
    const parts = JSON.parse(textOf(await client.callTool({ name: 'list_parts', arguments: { footprint: 'dip8' } }))) as { parts: { id: string }[] }
    expect(parts.parts.map(p => p.id)).toEqual(['dip8'])
    expect(textOf(await client.callTool({ name: 'get_format', arguments: {} }))).toContain('## Example board')
    const picture = await client.callTool({ name: 'get_board_picture', arguments: { board: id } }) as { content: { type: string, data?: string, mimeType?: string }[] }
    expect(picture.content[0]).toMatchObject({ type: 'image', mimeType: 'image/png' })
    // The route named the picture: the board itself.
    expect((await dispatch('GET', `/api/boards/${id}/preview.png`, { headers: { authorization: `Bearer ${assistant.kept!.access_token}` } })).headers['x-wirebender-preview']).toBe('board')
    expect(Buffer.from(picture.content[0]!.data!, 'base64').subarray(1, 4).toString()).toBe('PNG')
    // The tool shows the route's picture: with a caption mark set (this account is not premium) it is the marked one.
    vi.stubEnv('WIREBENDER_PREVIEW_MARK', 'wire.example.org')
    const marked = await client.callTool({ name: 'get_board_picture', arguments: { board: id } }) as typeof picture
    expect(marked.content[0]).toMatchObject({ type: 'image', mimeType: 'image/png' })
    expect(marked.content[0]!.data).not.toBe(picture.content[0]!.data)
    vi.stubEnv('WIREBENDER_PREVIEW_MARK', '')
    expect((await client.callTool({ name: 'get_board_picture', arguments: { board: id } }) as typeof picture).content[0]!.data).toBe(picture.content[0]!.data)
    const sheet = textOf(await client.callTool({ name: 'get_bench_sheet', arguments: { board: id } }))
    expect(sheet).toMatch(/^Bench sheet: Channel board 2 \(revision 2\)\n/)
    expect(sheet.trimEnd().endsWith(ADVISORY)).toBe(true)
    const wrong = await client.callTool({ name: 'replace_board', arguments: { board: id, baseRevision: 2, data: { ...got.board, parts: [{ ref: 'U9', footprint: 'dip8', at: 'A1', rotation: 0, pins: { VCC: 'V12' } }, ...got.board.parts] } } })
    expect(wrong.isError).toBe(true)
    expect(textOf(wrong).split('\n')[0]).toBe('parts[0].pins: "VCC" is not a pin of U9 (dip8). Its pins are 1, 2, 3, 4, 5, 6, 7, 8.')
    const listed = JSON.parse(textOf(await client.callTool({ name: 'list_boards', arguments: {} }))) as { id: string }[]
    expect(listed.map(b => b.id)).toEqual([id])
    await client.close()

    // The connection's name is in the history, and the revision is tied to the connection.
    const [grant] = useDb().select().from(oauthGrants).all()
    expect(grant).toMatchObject({ userId: ann, name: 'Claude' })
    const revs = useDb().select().from(revisions).where(eq(revisions.boardId, id)).all()
    expect(revs.map(r => [r.n, r.author, r.authorId, r.tokenId])).toEqual([[1, 'Claude · Ann', ann, grant!.id], [2, 'Claude · Ann', ann, grant!.id]])

    // Settings › Connections lists it; Disconnect stops it at once.
    const cookie = { cookie: SESSION_COOKIE }
    const list = await dispatch('GET', '/api/connections', { headers: cookie })
    expect(list.body).toEqual([{ id: grant!.id, name: 'Claude', client: '', createdAt: expect.any(Number), lastUsedAt: expect.any(Number) }])
    expect((await dispatch('DELETE', `/api/connections/${grant!.id}`, { headers: { ...cookie, origin: BASE } })).status).toBe(204)
    const after = await dispatch('POST', '/mcp', { headers: { ...mcpHeaders, ...bearer(assistant.kept!.access_token) }, body: mcpBody })
    expect(after).toMatchObject({ status: 401, body: { error: 'Invalid token.' } })
    expect(after.headers['www-authenticate']).toBe(`Bearer error="invalid_token", resource_metadata="${BASE}/.well-known/oauth-protected-resource/mcp", scope="boards"`)
  })

  it('Cancel sends the assistant access_denied, and nothing is connected', async () => {
    const ann = newUser('Ann')
    const assistant = new Assistant()
    await expect(new Client({ name: 'claude-test', version: '0' }).connect(transportFor(assistant))).rejects.toBeInstanceOf(UnauthorizedError)
    const { redirect } = await consent(ann, assistant.sentTo!, false)
    expect(redirect.searchParams.get('error')).toBe('access_denied')
    expect(redirect.searchParams.get('code')).toBeNull()
    expect(useDb().select().from(oauthGrants).all()).toEqual([])
  })

  it('an expired access token is refreshed by the client without the person', async () => {
    const ann = newUser('Ann')
    const { assistant, client } = await connected(ann)
    await client.close()
    const old = assistant.kept!.access_token
    useDb().$client.prepare('update oauth_tokens set expires_at = 1 where kind = \'access\'').run()
    const again = new Client({ name: 'claude-test', version: '0' })
    await again.connect(transportFor(assistant))
    expect((await again.listTools()).tools).toHaveLength(17)
    expect(assistant.kept!.access_token).not.toBe(old)
    await again.close()
  })
})

describe('an assistant\'s new board', () => {
  it('create_board says the visibility: private in a premium account, view in any other', async () => {
    const ann = newUser('Ann')
    useDb().update(users).set({ isPremium: 1 }).where(eq(users.id, ann)).run()
    const { client } = await connected(ann)
    const described = (await client.listTools()).tools.find(t => t.name === 'create_board')!.description!
    expect(described).toMatch(/`visibility`.*`private` \(only the person\).*`view`.*search engines.*Tell the person/s)

    const made = JSON.parse(textOf(await client.callTool({ name: 'create_board', arguments: { name: 'Draft', cols: 10, rows: 5, type: 'one-sided' } }))) as { id: string, visibility: string }
    expect(made.visibility).toBe('private')
    expect(useDb().select().from(boardsTable).where(eq(boardsTable.id, made.id)).get()!.visibility).toBe('private')

    useDb().update(users).set({ isPremium: 0 }).where(eq(users.id, ann)).run()
    const open = JSON.parse(textOf(await client.callTool({ name: 'create_board', arguments: { data: fixture } }))) as { id: string, visibility: string }
    expect(open.visibility).toBe('view')
    expect(useDb().select().from(boardsTable).where(eq(boardsTable.id, open.id)).get()!.visibility).toBe('view')
    await client.close()
  })
})

describe('what a connection may do', () => {
  it('is refused, like a token, on every route a token may not use, and on the new ones', async () => {
    const ann = newUser('Ann')
    useDb().update(users).set({ isAdmin: 1 }).where(eq(users.id, ann)).run()
    const { assistant, client } = await connected(ann)
    await client.close()
    const id = createBoard(useDb(), fixture, 'import', 'x', ann, ann).id
    const [grant] = useDb().select().from(oauthGrants).all()
    const cases: [string, string][] = [
      ['DELETE', '/api/me'],
      // An assistant cannot change who the person appears as (the account name, the public display name).
      ['PATCH', '/api/me'],
      ['POST', '/api/me/restore'],
      ['DELETE', `/api/boards/${id}`],
      ['GET', `/api/boards/${id}/sharing`],
      ['PATCH', `/api/boards/${id}/sharing`],
      ['POST', `/api/boards/${id}/sharing/regenerate`],
      ['GET', '/api/tokens'],
      ['POST', '/api/tokens'],
      ['DELETE', '/api/tokens/abc'],
      ['GET', '/api/admin/users'],
      ['POST', '/api/setup'],
      ['GET', '/auth/github'],
      ['DELETE', '/api/_auth/session'],
      ['POST', `/api/links/${id}/unlock`],
      // New with this feature: a connection cannot approve, list or end connections.
      ['GET', '/api/connections'],
      ['DELETE', `/api/connections/${grant!.id}`],
      ['GET', '/api/oauth/request?client_id=x'],
      ['POST', '/api/oauth/consent'],
      ['GET', '/oauth/authorize?client_id=x'],
      ['POST', '/oauth/register']
    ]
    for (const [method, url] of cases) {
      const r = await dispatch(method, url, { headers: bearer(assistant.kept!.access_token), body: method === 'GET' ? undefined : {} })
      expect([r.status, r.body], `${method} ${url}`).toEqual([403, { error: 'Not allowed with a token.' }])
    }
    // A personal token is refused on the new routes too.
    const personal = mintToken(useDb(), ann, 'cli')
    if (!personal.ok) throw new Error('mint failed')
    for (const [method, url] of [['GET', '/api/connections'], ['POST', '/api/oauth/consent'], ['DELETE', `/api/connections/${grant!.id}`]] as const) {
      expect((await dispatch(method, url, { headers: bearer(personal.token), body: method === 'GET' ? undefined : {} })).status, `${method} ${url}`).toBe(403)
    }
    expect(useDb().select().from(oauthGrants).all()).toHaveLength(1)
  })

  it('works on the API as its user, and stops when the account is suspended', async () => {
    const ann = newUser('Ann')
    const bob = newUser('Bob')
    const { assistant, client } = await connected(ann)
    await client.close()
    const mine = createBoard(useDb(), fixture, 'import', 'x', ann, ann).id
    const theirs = createBoard(useDb(), fixture, 'import', 'x', bob, bob).id
    const auth = { headers: bearer(assistant.kept!.access_token) }
    expect((await dispatch('GET', `/api/boards/${mine}`, auth)).status).toBe(200)
    expect((await dispatch('GET', `/api/boards/${theirs}`, auth)).status).toBe(404)
    useDb().update(users).set({ suspendedAt: Date.now() }).where(eq(users.id, ann)).run()
    expect(await dispatch('GET', `/api/boards/${mine}`, auth)).toMatchObject({ status: 401, body: { error: 'Invalid token.' } })
  })
})

describe('who may call /mcp', () => {
  it('without a token: 401 naming where to sign in, also for a signed-in browser', async () => {
    const ann = newUser('Ann')
    const challenge = `Bearer resource_metadata="${BASE}/.well-known/oauth-protected-resource/mcp", scope="boards"`
    const anonymous = await dispatch('POST', '/mcp', { headers: mcpHeaders, body: mcpBody })
    expect(anonymous.status).toBe(401)
    expect(anonymous.headers['www-authenticate']).toBe(challenge)
    session = { user: { id: ann } }
    const browser = await dispatch('POST', '/mcp', { headers: { ...mcpHeaders, cookie: SESSION_COOKIE }, body: mcpBody })
    expect(browser.status).toBe(401)
    expect(browser.headers['www-authenticate']).toBe(challenge)
    // A page on another site cannot even try.
    expect((await dispatch('POST', '/mcp', { headers: { ...mcpHeaders, origin: 'https://evil.example' }, body: mcpBody })).status).toBe(403)
  })

  it('a personal token works on /mcp, and its name is the author', async () => {
    const ann = newUser('Ann')
    const personal = mintToken(useDb(), ann, 'Claude Code')
    if (!personal.ok) throw new Error('mint failed')
    const client = new Client({ name: 'cc', version: '0' })
    await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: fetchLike, requestInit: { headers: bearer(personal.token) } }))
    const created = await client.callTool({ name: 'create_board', arguments: { name: 'From Claude Code', preset: 'proto-5x7' } })
    const id = (JSON.parse(textOf(created)) as { id: string }).id
    expect(useDb().select().from(revisions).where(eq(revisions.boardId, id)).get()).toMatchObject({ author: 'Claude Code · Ann', tokenId: personal.row.id })
    await client.close()
  })

  it('GET is 405: no session, no stream', async () => {
    const r = await dispatch('GET', '/mcp')
    expect(r.status).toBe(405)
    expect(r.headers.allow).toBe('POST')
  })

  it('the discovery documents and the token endpoints answer a caller with no session', async () => {
    const prm = await dispatch('GET', '/.well-known/oauth-protected-resource/mcp')
    expect(prm).toMatchObject({ status: 200, body: { resource: `${BASE}/mcp`, authorization_servers: [BASE] } })
    expect((await dispatch('GET', '/.well-known/oauth-protected-resource')).body).toEqual(prm.body)
    expect(await dispatch('GET', '/.well-known/oauth-authorization-server')).toMatchObject({ status: 200, body: { issuer: BASE, token_endpoint: `${BASE}/oauth/token` } })
    const form = { 'content-type': 'application/x-www-form-urlencoded' }
    expect(await dispatch('POST', '/oauth/token', { headers: form, body: 'grant_type=authorization_code&code=x&code_verifier=y&client_id=nobody' })).toMatchObject({ status: 401, body: { error: 'invalid_client' } })
    expect(await dispatch('POST', '/oauth/revoke', { headers: form, body: 'token=wbr_nope' })).toMatchObject({ status: 200, body: {} })
    expect((await dispatch('POST', '/oauth/token', { headers: form, body: 'x'.repeat(40_000) })).status).toBe(413)
  })

  it('the consent calls need the signed-in browser: not a stranger, not another site', async () => {
    const ann = newUser('Ann')
    const registered = await dispatch('POST', '/oauth/register', { body: { client_name: 'Claude', redirect_uris: [CLAUDE] } })
    expect(registered.status).toBe(201)
    const q = `client_id=${(registered.body as { client_id: string }).client_id}`
    expect(await dispatch('GET', `/api/oauth/request?${q}`)).toMatchObject({ status: 401, body: { error: 'Sign in first.' } })
    expect(await dispatch('POST', '/api/oauth/consent', { body: { query: {}, approve: true } })).toMatchObject({ status: 401, body: { error: 'Sign in first.' } })
    session = { user: { id: ann } }
    const crossSite = await dispatch('POST', '/api/oauth/consent', { headers: { cookie: SESSION_COOKIE, origin: 'https://evil.example' }, body: { query: {}, approve: true } })
    expect(crossSite).toMatchObject({ status: 403, body: { error: 'This request names another site.' } })
    // Signed in, a request without PKCE is the client's mistake: it is told at its own address.
    const shown = await dispatch('GET', `/api/oauth/request?${q}&response_type=code&redirect_uri=${encodeURIComponent(CLAUDE)}`, { headers: { cookie: SESSION_COOKIE } })
    expect((shown.body as { redirect: string }).redirect).toMatch(/^https:\/\/claude\.ai\/api\/mcp\/auth_callback\?error=invalid_request/)
  })

  it('registration is limited per address', async () => {
    for (let i = 0; i < REGISTER_MAX; i++) expect((await dispatch('POST', '/oauth/register', { body: { redirect_uris: [CLAUDE] } })).status).toBe(201)
    expect((await dispatch('POST', '/oauth/register', { body: { redirect_uris: [CLAUDE] } })).status).toBe(429)
    expect((await dispatch('POST', '/oauth/register', { body: { redirect_uris: [CLAUDE] }, address: '203.0.113.77' })).status).toBe(201)
  })
})

describe('local mode', () => {
  beforeEach(() => env('local'))

  it('has no OAuth: every such route is 404', async () => {
    const here = { address: '127.0.0.1' }
    for (const [method, url] of [['GET', '/.well-known/oauth-protected-resource'], ['GET', '/.well-known/oauth-authorization-server'], ['POST', '/oauth/register'], ['POST', '/oauth/token'], ['POST', '/oauth/revoke'], ['GET', '/api/oauth/request'], ['POST', '/api/oauth/consent']] as const) {
      expect(await dispatch(method, url, { ...here, body: method === 'GET' ? undefined : {} }), `${method} ${url}`).toMatchObject({ status: 404, body: { error: 'not found' } })
    }
    expect(await dispatch('GET', '/api/connections', here)).toMatchObject({ status: 200, body: [] })
  })

  it('/mcp works from this computer without a token, and not from an unpaired device', async () => {
    const client = new Client({ name: 'local', version: '0' })
    const here = (async (input: string | URL | Request, init?: RequestInit) => {
      const request = new Request(input, init)
      const text = await request.text()
      const r = await dispatch(request.method, new URL(request.url).pathname, { headers: Object.fromEntries(request.headers), body: text === '' ? undefined : text, address: '127.0.0.1' })
      return new Response(r.body === undefined || r.body === null ? null : JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json', ...r.headers } })
    }) as typeof fetch
    await client.connect(new StreamableHTTPClientTransport(new URL('http://localhost:3002/mcp'), { fetch: here }))
    const created = await client.callTool({ name: 'create_board', arguments: { name: 'On my desk', preset: 'proto-5x7' } })
    const id = (JSON.parse(textOf(created)) as { id: string }).id
    expect(useDb().select().from(revisions).where(eq(revisions.boardId, id)).get()).toMatchObject({ author: 'Local · This computer', tokenId: null })
    await client.close()

    const stranger = await dispatch('POST', '/mcp', { headers: mcpHeaders, body: mcpBody, address: '192.168.1.50' })
    expect(stranger.status).toBe(401)
    expect(stranger.headers['www-authenticate']).toBeUndefined()
  })
})
