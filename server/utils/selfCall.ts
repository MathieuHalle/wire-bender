// An API call from inside the server, for the MCP tools on /mcp: the request goes through
// the server's own handler (the access middleware, then the route), in process, exactly as
// if the caller had sent it. It carries the caller's own `Authorization` and cookie, and is
// seen as coming from the caller's own address, so nothing is trusted that the original
// request was not. No socket is opened.
import { Readable, Writable } from 'node:stream'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { H3Event } from 'h3'
import type { Call } from '../../shared/mcpServer'
import { PEER_HEADER } from './peerAddress'

/** What is carried over from the original request: who it is, and where it came from. */
const CARRIED = ['host', 'authorization', 'cookie', 'x-forwarded-for', 'x-forwarded-proto', PEER_HEADER]

type HeaderValue = number | string | string[]

/** The part of a Node response h3 writes to, kept in memory. */
export class CapturedResponse extends Writable {
  statusCode = 200
  statusMessage = ''
  headersSent = false
  private readonly headers = new Map<string, HeaderValue>()
  private readonly chunks: Buffer[] = []

  setHeader(name: string, value: HeaderValue): this {
    this.headers.set(name.toLowerCase(), value)
    return this
  }

  appendHeader(name: string, value: string | string[]): this {
    const had = this.headers.get(name.toLowerCase())
    const list = [...(had === undefined ? [] : Array.isArray(had) ? had : [String(had)]), ...(Array.isArray(value) ? value : [value])]
    return this.setHeader(name, list.length === 1 ? list[0]! : list)
  }

  getHeader(name: string): HeaderValue | undefined {
    return this.headers.get(name.toLowerCase())
  }

  getHeaders(): Record<string, HeaderValue> {
    return Object.fromEntries(this.headers)
  }

  getHeaderNames(): string[] {
    return [...this.headers.keys()]
  }

  hasHeader(name: string): boolean {
    return this.headers.has(name.toLowerCase())
  }

  removeHeader(name: string): void {
    this.headers.delete(name.toLowerCase())
  }

  writeHead(status: number, a?: string | Record<string, HeaderValue>, b?: Record<string, HeaderValue>): this {
    this.statusCode = status
    if (typeof a === 'string') this.statusMessage = a
    for (const [k, v] of Object.entries((typeof a === 'object' ? a : b) ?? {})) this.setHeader(k, v)
    this.headersSent = true
    return this
  }

  flushHeaders(): void {}

  override _write(chunk: Buffer | string, encoding: BufferEncoding, done: (error?: Error | null) => void): void {
    this.headersSent = true
    this.chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, encoding) : chunk)
    done()
  }

  bytes(): Buffer {
    return Buffer.concat(this.chunks)
  }

  text(): string {
    return this.bytes().toString('utf8')
  }
}

/** The request as the handler reads it: a readable body with a Node request's fields. */
export function selfRequest(from: IncomingMessage, method: string, path: string, body: string | undefined): IncomingMessage {
  const headers: Record<string, string | string[]> = { accept: 'application/json' }
  for (const name of CARRIED) {
    const v = from.headers[name]
    if (v !== undefined) headers[name] = v
  }
  if (body !== undefined) {
    headers['content-type'] = 'application/json'
    headers['content-length'] = String(Buffer.byteLength(body))
  }
  const s = from.socket as { remoteAddress?: string, remotePort?: number, localAddress?: string, localPort?: number, encrypted?: boolean } | null
  // A copy of what is read from the socket, never the socket: nothing here can close the caller's connection.
  const socket = { remoteAddress: s?.remoteAddress, remotePort: s?.remotePort, localAddress: s?.localAddress, localPort: s?.localPort, encrypted: s?.encrypted === true }
  return Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(body)]), {
    method, url: path, headers, socket, connection: socket, httpVersion: '1.1', httpVersionMajor: 1, httpVersionMinor: 1
  }) as unknown as IncomingMessage
}

/** `Call` for the request `event`: each call is one request to this server, as the same caller. */
export function selfCall(event: H3Event): Call {
  const listener = toNodeListener(useNitroApp().h3App)
  return async (method, path, body) => {
    const res = new CapturedResponse()
    await listener(selfRequest(event.node.req, method, path, body === undefined ? undefined : JSON.stringify(body)), res as unknown as ServerResponse)
    const contentType = String(res.getHeader('content-type') ?? '')
    // A picture (the preview) is handed over as bytes.
    if (res.statusCode >= 200 && res.statusCode < 300 && contentType.startsWith('image/'))
      return { status: res.statusCode, json: null, bytes: new Uint8Array(res.bytes()), contentType, headers: Object.fromEntries(Object.entries(res.getHeaders()).map(([k, v]) => [k, String(v)])) }
    const text = res.text()
    let json: unknown = null
    if (text !== '') {
      try {
        json = JSON.parse(text)
      } catch {
        json = { error: text }
      }
    }
    return { status: res.statusCode, json }
  }
}
