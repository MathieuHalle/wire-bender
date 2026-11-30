// `wirebender mcp`: an MCP server on stdio, so an AI client (Claude Code) can read and edit
// boards through the API with a token. stdout carries only the protocol; logs go to stderr
// and never hold the token.
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { createMcpServer } from '../shared/mcpServer'
import { apiCall, configFrom } from './client'

export { createMcpServer, type Call } from '../shared/mcpServer'

/** Run the server on stdio until stdin closes. */
export async function runMcp(args: string[], env: Record<string, string | undefined> = process.env): Promise<number> {
  const cfg = configFrom(args, env)
  const server = createMcpServer((method, path, body) => apiCall(cfg, method, path, body))
  const transport = new StdioServerTransport()
  const closed = new Promise<void>(resolve => process.stdin.once('end', resolve))
  await server.connect(transport)
  console.error(`wirebender mcp: serving ${cfg.url} on stdio${cfg.token ? ' with a token' : ''}`)
  await closed
  await server.close()
  return 0
}
