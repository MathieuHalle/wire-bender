// The server's in-process API call (server/utils/selfCall.ts), against a Node-style listener
// standing in for the server's own handler: what the request carries, and how the answer is read.
import type { IncomingMessage, ServerResponse } from 'node:http'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { readCapped } from '../../server/utils/readCapped'
import { CapturedResponse, selfCall, selfRequest } from '../../server/utils/selfCall'

type Listener = (req: IncomingMessage, res: ServerResponse) => Promise<void>

let listener: Listener = async () => {}
vi.stubGlobal('useNitroApp', () => ({ h3App: 'the app' }))
vi.stubGlobal('toNodeListener', (app: unknown) => {
  expect(app).toBe('the app')
  return (req: IncomingMessage, res: ServerResponse) => listener(req, res)
})
afterAll(() => vi.unstubAllGlobals())

/** The original request an MCP call came in on. */
function original(headers: Record<string, string>): { node: { req: IncomingMessage } } {
  const socket = { remoteAddress: '203.0.113.9', remotePort: 5000, localAddress: '10.0.0.2', localPort: 3000, destroy: vi.fn() }
  return { node: { req: { headers, socket, method: 'POST', url: '/mcp' } as unknown as IncomingMessage } }
}

describe('selfRequest', () => {
  it('carries who the caller is and where they came from, and nothing else', async () => {
    const from = original({
      'host': 'wire.example.org', 'authorization': 'Bearer wbo_x', 'cookie': 'wb_device=abc', 'x-forwarded-for': '198.51.100.7',
      'origin': 'https://evil.example', 'content-type': 'text/plain', 'content-length': '999', 'mcp-session-id': 's'
    })
    const req = selfRequest(from.node.req, 'PUT', '/api/boards/b1', '{"a":"é"}')
    expect(req.method).toBe('PUT')
    expect(req.url).toBe('/api/boards/b1')
    expect(req.headers).toEqual({
      'accept': 'application/json', 'host': 'wire.example.org', 'authorization': 'Bearer wbo_x', 'cookie': 'wb_device=abc', 'x-forwarded-for': '198.51.100.7',
      'content-type': 'application/json', 'content-length': '10'
    })
    expect(req.socket).toMatchObject({ remoteAddress: '203.0.113.9', localPort: 3000, encrypted: false })
    // A copy: nothing done to it reaches the caller's connection.
    expect(req.socket).not.toBe(from.node.req.socket)
    expect(await readCapped(req as unknown as AsyncIterable<Buffer>, 100)).toBe('{"a":"é"}')
  })

  it('a call without a body sends none', async () => {
    const req = selfRequest(original({ host: 'localhost:3000' }).node.req, 'GET', '/api/boards', undefined)
    expect(req.headers).toEqual({ accept: 'application/json', host: 'localhost:3000' })
    expect(await readCapped(req as unknown as AsyncIterable<Buffer>, 100)).toBe('')
  })
})

describe('selfCall', () => {
  it('hands a picture over as bytes, with its type and headers', async () => {
    listener = async (_req, res) => {
      res.statusCode = 200
      res.setHeader('Content-Type', 'image/png')
      res.setHeader('X-Wirebender-Preview', 'locked')
      res.end(Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    }
    const r = await selfCall(original({ host: 'localhost:3000' }) as never)('GET', '/api/boards/b1/preview.png')
    expect(r).toEqual({ status: 200, json: null, bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]), contentType: 'image/png', headers: { 'content-type': 'image/png', 'x-wirebender-preview': 'locked' } })
  })

  it('sends the call through the server\'s own handler and reads the JSON answer', async () => {
    const seen: { method?: string, url?: string, auth?: unknown, body?: string | null } = {}
    listener = async (req, res) => {
      seen.method = req.method
      seen.url = req.url
      seen.auth = req.headers.authorization
      seen.body = await readCapped(req as unknown as AsyncIterable<Buffer>, 1000)
      res.statusCode = 409
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ current: 7 }))
    }
    const call = selfCall(original({ host: 'wire.example.org', authorization: 'Bearer wbo_x' }) as never)
    expect(await call('PUT', '/api/boards/b1', { baseRevision: 5, board: {} })).toEqual({ status: 409, json: { current: 7 } })
    expect(seen).toEqual({ method: 'PUT', url: '/api/boards/b1', auth: 'Bearer wbo_x', body: '{"baseRevision":5,"board":{}}' })
  })

  it('an empty answer is null, and text that is not JSON becomes an error', async () => {
    listener = async (_req, res) => {
      res.statusCode = 204
      res.end()
    }
    const call = selfCall(original({ host: 'x' }) as never)
    expect(await call('POST', '/api/x')).toEqual({ status: 204, json: null })
    listener = async (_req, res) => {
      res.writeHead(502, { 'content-type': 'text/html' })
      res.write('<h1>bad')
      res.end(' gateway</h1>')
    }
    expect(await call('GET', '/api/x')).toEqual({ status: 502, json: { error: '<h1>bad gateway</h1>' } })
  })
})

describe('CapturedResponse', () => {
  it('keeps headers as a Node response does', () => {
    const res = new CapturedResponse()
    res.setHeader('X-One', '1')
    res.appendHeader('Set-Cookie', 'a=1')
    res.appendHeader('set-cookie', 'b=2')
    expect(res.getHeader('x-one')).toBe('1')
    expect(res.getHeader('Set-Cookie')).toEqual(['a=1', 'b=2'])
    expect(res.hasHeader('X-ONE')).toBe(true)
    expect(res.getHeaderNames()).toEqual(['x-one', 'set-cookie'])
    res.removeHeader('x-one')
    expect(res.getHeaders()).toEqual({ 'set-cookie': ['a=1', 'b=2'] })
    expect(res.headersSent).toBe(false)
    res.end('x')
    expect(res.headersSent).toBe(true)
    expect(res.writableEnded).toBe(true)
  })
})
