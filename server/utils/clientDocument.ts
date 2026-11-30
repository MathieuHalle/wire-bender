// Fetching a Client ID Metadata Document: an OAuth client may name itself by an https URL
// that serves its own description (name, redirect addresses). The URL comes from a stranger,
// so the fetch is narrow: https only, a host name (never an address), never an address
// inside this server's own network (checked on the address the connection really uses, so a
// name that changes its answer gains nothing), no redirects, a short timeout, a small body.
import { lookup as dnsLookup, type LookupAddress } from 'node:dns'
import { request } from 'node:https'
import { BlockList, isIP } from 'node:net'

export const DOCUMENT_TIMEOUT_MS = 5_000
export const DOCUMENT_MAX_BYTES = 64 * 1024

const inside = new BlockList()
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]
] as const) inside.addSubnet(net, bits, 'ipv4')
for (const [net, bits] of [['::', 127], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const) inside.addSubnet(net, bits, 'ipv6')

/** An address the server must not fetch for a stranger: loopback, private, link-local, shared, multicast, or not an address. */
export function isInsideAddress(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)
  const a = mapped ? mapped[1]! : address
  const family = isIP(a)
  if (family === 0) return true
  return inside.check(a, family === 6 ? 'ipv6' : 'ipv4')
}

/**
 * Whether `value` can be a document client id (the MCP rule): an https URL with a path, a
 * host name, and no fragment, credentials or dot segments.
 */
export function isDocumentUrl(value: string): boolean {
  if (value.length > 2000 || !value.startsWith('https://')) return false
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return false
  }
  const host = url.hostname.replace(/^\[(.*)\]$/, '$1')
  return url.href === value && url.pathname !== '/' && url.hash === '' && url.username === '' && url.password === ''
    && isIP(host) === 0 && host.includes('.') && host !== 'localhost' && !host.endsWith('.localhost')
    && !/\/\.{1,2}(\/|$)/.test(value)
}

type LookupCallback = (err: NodeJS.ErrnoException | null, address?: string | LookupAddress[], family?: number) => void

/** `dns.lookup`, refusing a name any of whose addresses is inside. */
function guardedLookup(hostname: string, options: object, callback: LookupCallback): void {
  dnsLookup(hostname, { ...options, all: true }, (err, list) => {
    if (err) return callback(err)
    if (list.length === 0 || list.some(a => isInsideAddress(a.address))) return callback(Object.assign(new Error('address not allowed'), { code: 'EACCES' }))
    if ((options as { all?: boolean }).all) return callback(null, list)
    callback(null, list[0]!.address, list[0]!.family)
  })
}

/** The JSON at `url`, or null: any failure (refused, slow, large, a redirect, not JSON) is the same "no such client". */
export function fetchClientDocument(url: string): Promise<unknown> {
  if (!isDocumentUrl(url)) return Promise.resolve(null)
  return new Promise((resolve) => {
    let done = false
    const finish = (value: unknown) => {
      if (done) return
      done = true
      resolve(value)
      req.destroy()
    }
    const req = request(url, {
      method: 'GET',
      headers: { 'accept': 'application/json', 'user-agent': 'wirebender-oauth' },
      lookup: guardedLookup as never,
      timeout: DOCUMENT_TIMEOUT_MS
    }, (res) => {
      if (res.statusCode !== 200) return finish(null)
      const chunks: Buffer[] = []
      let size = 0
      res.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > DOCUMENT_MAX_BYTES) return finish(null)
        chunks.push(chunk)
      })
      res.on('end', () => {
        try {
          finish(JSON.parse(Buffer.concat(chunks).toString('utf8')))
        } catch {
          finish(null)
        }
      })
      res.on('error', () => finish(null))
    })
    req.on('timeout', () => finish(null))
    req.on('error', () => finish(null))
    // The whole exchange, not only an idle socket.
    setTimeout(() => finish(null), DOCUMENT_TIMEOUT_MS).unref()
    req.end()
  })
}
