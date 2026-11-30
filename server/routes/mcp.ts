import { checkMode } from '../utils/mode'
import { MAX_MCP_BYTES, handleMcp, mcpAllowed, mcpChallengeFor } from '../utils/mcpHttp'
import { readCapped } from '../utils/readCapped'
import { selfCall } from '../utils/selfCall'
import { whoOf } from '../utils/sendResult'

/** The headers of an MCP request that the transport reads. */
const MCP_HEADERS = ['content-type', 'accept', 'mcp-protocol-version', 'mcp-session-id']

/**
 * `POST /mcp`: the MCP server over HTTP (spec 2026-11-29), for assistants that connect by
 * URL. Each tool call is an ordinary API call by the same caller (server/utils/selfCall.ts).
 * Without a token (public mode) the answer is 401 naming where to sign in.
 */
export default defineEventHandler(async (event) => {
  setResponseHeader(event, 'cache-control', 'no-store')
  if (event.method !== 'POST') {
    setResponseStatus(event, 405)
    setResponseHeader(event, 'allow', 'POST')
    return { error: 'POST only: this server keeps no MCP session and sends no stream.' }
  }
  const mode = checkMode()
  if (!mcpAllowed(mode, whoOf(event))) {
    setResponseStatus(event, 401)
    const challenge = mcpChallengeFor(event.path)
    if (challenge) setResponseHeader(event, 'www-authenticate', challenge)
    return { error: mode === 'public' ? 'Sign in first: connect this server in your assistant, or send a token.' : 'This device is not paired. Open /pair on it and enter a pairing code.' }
  }
  const text = Number(getRequestHeader(event, 'content-length') ?? 0) > MAX_MCP_BYTES ? null : await readCapped(event.node.req, MAX_MCP_BYTES)
  if (text === null) {
    setResponseHeader(event, 'connection', 'close')
    setResponseStatus(event, 413)
    return { error: `body is larger than ${MAX_MCP_BYTES} bytes` }
  }
  const headers = new Headers()
  for (const name of MCP_HEADERS) {
    const v = getRequestHeader(event, name)
    if (v !== undefined) headers.set(name, v)
  }
  // The URL is never read by the transport (no host check here: the access middleware did it).
  const response = await handleMcp(new Request('http://wirebender.invalid/mcp', { method: 'POST', headers, body: text }), selfCall(event))
  return sendWebResponse(event, response)
})
