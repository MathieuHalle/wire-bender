// MCP over HTTP (spec 2026-11-29): `POST /mcp` answers one MCP message with one JSON answer.
// No session and no stream: a new server per request, built from the same tool definition
// as the stdio command (shared/mcpServer.ts), its API calls made through `call`.
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { createMcpServer, type Call } from '../../shared/mcpServer'
import { MAX_BODY_BYTES } from './boards'
import { checkMode, publicBase, type Mode } from './mode'
import { mcpChallenge } from './oauthServer'
import type { Who } from './who'

/** A replace_board carries a whole board inside a JSON-RPC message: the API's cap, plus the envelope. */
export const MAX_MCP_BYTES = MAX_BODY_BYTES + 64 * 1024

/** One MCP request, answered. */
export async function handleMcp(request: Request, call: Call): Promise<Response> {
  const server = createMcpServer(call)
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true, maxRequestBodySize: MAX_MCP_BYTES })
  await server.connect(transport)
  try {
    return await transport.handleRequest(request)
  } finally {
    void server.close().catch(() => {})
  }
}

/**
 * Who may call /mcp. Public mode: only a request made with a token (a connection's access
 * token or a personal one); a browser session is not enough, so no page elsewhere can use
 * it. Local mode: whoever the server trusts (this computer, a paired device, a token).
 */
export function mcpAllowed(mode: Mode, who: Who): boolean {
  return mode === 'public' ? who.kind === 'user' && who.token !== undefined : who.kind === 'local'
}

/**
 * The `WWW-Authenticate` of a 401 on /mcp in public mode, which tells an MCP client where to
 * sign in; null for any other path, and in local mode (no sign-in there).
 */
export function mcpChallengeFor(path: string, invalidToken = false, env: Record<string, string | undefined> = process.env): string | null {
  if (path.split('?')[0] !== '/mcp' || checkMode(env) !== 'public') return null
  const base = publicBase(env)
  return base === null ? null : mcpChallenge(base, invalidToken)
}
