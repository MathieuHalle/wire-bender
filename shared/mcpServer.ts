// The MCP server's tools, once: the stdio command (cli/mcp.ts) and the app server's /mcp
// route (server/routes/mcp.post.ts) both build it, each with its own way to call the API.
// Every tool is one ordinary API call, so it is live, recorded and checked like any other.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { ADVISORY } from '~core/advisory'
import { PRESET_IDS } from '~core/boardPresets'

/** A board id or share link id: nothing that could leave `/api/boards/`. */
export const BOARD_KEY = /^[A-Za-z0-9_-]+$/

/** One API call: what `apiCall` does, with the server and token already bound. */
export type Call = (method: string, path: string, body?: unknown) => Promise<{ status: number, json: unknown }>

type ToolResult = { content: { type: 'text', text: string }[], isError?: boolean }

const RULES = 'Edit a board by reading it with get_board first, then calling replace_board with baseRevision set to that read\'s head. '
  + 'A 409 means someone else changed the board in between: read it again with get_board, redo your change on the new board, and send it with the new head; never resend the old data. '
  + 'Check results are advisory: never claim a board is safe to power.'

/**
 * What each tool does to a board, for clients that ask before a change (and Claude's
 * connector directory, which requires it). Nothing reaches beyond this server (`openWorldHint`).
 */
const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const
/** Makes a new board; nothing existing changes. */
const ADDS = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const
/** Changes a board's current state. History keeps the earlier one, but the person should be asked. */
const CHANGES = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false } as const

const boardArg = z.string().regex(BOARD_KEY, 'A board key is letters, digits, - and _ only').describe('A board id (owner only) or a share link id')
const revisionArg = z.number().int().positive().describe('A revision number')
const dataArg = z.record(z.string(), z.unknown()).describe('A whole board file (JSON), as get_board returns it in `board`')

const text = (s: string, isError = false): ToolResult => isError ? { content: [{ type: 'text', text: s }], isError } : { content: [{ type: 'text', text: s }] }
const json = (v: unknown): ToolResult => text(JSON.stringify(v, null, 2))

/** The server's refusal, verbatim: `{ errors: [...] }`, `{ error }`, `{ reason }` or a message. */
function errorText(status: number, body: unknown): string {
  const j = (body ?? {}) as Record<string, unknown>
  if (Array.isArray(j.errors)) return j.errors.map(String).join('\n')
  for (const v of [j.error, j.reason, j.message, j.statusMessage]) if (typeof v === 'string' && v !== '') return v
  return `HTTP ${status}`
}

const board = (key: string) => `/api/boards/${encodeURIComponent(key)}`

/** The MCP server, its tools calling the API through `call`. */
export function createMcpServer(call: Call): McpServer {
  const server = new McpServer({ name: 'wirebender', version: '1.0.0' }, { instructions: RULES })

  /** Call the API; a 2xx answer becomes `ok(json)`, anything else a tool error with the server's text. */
  async function api(method: string, path: string, body?: unknown, ok: (j: unknown) => ToolResult = json): Promise<ToolResult> {
    const r = await call(method, path, body)
    return r.status >= 200 && r.status < 300 ? ok(r.json) : text(errorText(r.status, r.json), true)
  }

  server.registerTool('list_boards', {
    title: 'List boards',
    annotations: READ_ONLY,
    description: `List your boards: mine (default), shared with you, or in the trash. ${RULES}`,
    inputSchema: { list: z.enum(['mine', 'shared', 'trash']).optional() }
  }, ({ list }) => api('GET', `/api/boards?list=${list ?? 'mine'}`))

  server.registerTool('get_board', {
    title: 'Read a board',
    annotations: READ_ONLY,
    description: `Read a board: { id, name, head, role, board }. head is the revision to pass as baseRevision to replace_board. ${RULES}`,
    inputSchema: { board: boardArg }
  }, ({ board: key }) => api('GET', board(key), undefined, (j) => {
    const { id, name, head, role, board: data } = j as Record<string, unknown>
    return json({ id, name, head, role, board: data })
  }))

  server.registerTool('replace_board', {
    title: 'Replace a board',
    annotations: CHANGES,
    description: `Replace a board with new board data, as one revision (needs the edit role). baseRevision is required: the head from your last get_board. On a 409 the board changed since: get_board again, redo your change on the new board, and send it with the new head. ${RULES}`,
    inputSchema: { board: boardArg, baseRevision: z.number().int().positive().describe('The head from the get_board this change is based on'), data: dataArg }
  }, async ({ board: key, baseRevision, data }) => {
    const r = await call('PUT', board(key), { baseRevision, board: data })
    if (r.status !== 409) return r.status >= 200 && r.status < 300 ? json(r.json) : text(errorText(r.status, r.json), true)
    let head = (r.json as { current?: unknown } | null)?.current
    if (typeof head !== 'number') {
      const fresh = await call('GET', board(key))
      head = (fresh.json as { head?: unknown } | null)?.head
    }
    return text(`The board changed since revision ${baseRevision}; read it again (head is ${typeof head === 'number' ? head : 'unknown'}) and redo your change.`, true)
  })

  server.registerTool('check_board', {
    title: 'Check a board',
    annotations: READ_ONLY,
    description: `Run the board checks (findings and stats). The result is advisory only: never claim a board is safe to power. ${RULES}`,
    inputSchema: { board: boardArg }
  }, ({ board: key }) => api('GET', `${board(key)}/check`, undefined, j => text(`${JSON.stringify(j, null, 2)}\n${ADVISORY}`)))

  server.registerTool('list_revisions', {
    title: 'List revisions',
    annotations: READ_ONLY,
    description: `List a board's revisions, newest first. ${RULES}`,
    inputSchema: { board: boardArg }
  }, ({ board: key }) => api('GET', `${board(key)}/revisions`))

  server.registerTool('get_revision', {
    title: 'Read a revision',
    annotations: READ_ONLY,
    description: `Read the board as it was at revision n. ${RULES}`,
    inputSchema: { board: boardArg, n: revisionArg }
  }, ({ board: key, n }) => api('GET', `${board(key)}/revisions/${n}`))

  server.registerTool('undo', {
    title: 'Undo',
    annotations: CHANGES,
    description: `Undo the board's last change, as a new revision (needs the edit role). ${RULES}`,
    inputSchema: { board: boardArg }
  }, ({ board: key }) => api('POST', `${board(key)}/undo`))

  server.registerTool('redo', {
    title: 'Redo',
    annotations: CHANGES,
    description: `Redo the change last undone, as a new revision (needs the edit role). ${RULES}`,
    inputSchema: { board: boardArg }
  }, ({ board: key }) => api('POST', `${board(key)}/redo`))

  server.registerTool('restore_revision', {
    title: 'Restore a revision',
    annotations: CHANGES,
    description: `Make revision n the board's current state, as a new revision (needs the edit role). ${RULES}`,
    inputSchema: { board: boardArg, n: revisionArg }
  }, ({ board: key, n }) => api('POST', `${board(key)}/revisions/${n}/restore`))

  server.registerTool('create_board', {
    title: 'Create a board',
    annotations: ADDS,
    description: 'Create a new board of yours; returns its id. Send one of: `data` (a whole board file); `name` and `preset`; '
      + `or \`name\`, \`cols\`, \`rows\`, \`type\` and optionally \`shape\` (an empty board). ${RULES}`,
    inputSchema: {
      data: dataArg.optional(),
      name: z.string().optional().describe('The new board\'s name (with preset, or with the size fields)'),
      preset: z.string().optional().describe(`A board preset id: ${PRESET_IDS.join(', ')}`),
      cols: z.number().int().optional().describe('Columns, for an empty board'),
      rows: z.number().int().optional().describe('Rows, for an empty board'),
      type: z.enum(['one-sided', 'two-sided']).optional().describe('Copper sides, for an empty board'),
      copper: z.enum(['pads', 'strips']).optional().describe('For an empty board: pads (a perfboard, the default) or strips (a stripboard: a copper strip along every row)'),
      shape: z.record(z.string(), z.unknown()).optional()
        .describe('The board\'s `shape`, for an empty board: { "kind": "round" } or { "kind": "corners", "corners": { ... } } (see the board format)')
    }
  }, ({ data, ...fields }) => {
    const rest = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined))
    if (data && Object.keys(rest).length) return text('Send either data, or name with a preset or the size fields, not both.', true)
    if (!data && rest.name === undefined) return text('Send data (a whole board file), or a name with a preset or the size fields.', true)
    return api('POST', '/api/boards', data ? { board: data } : rest)
  })

  return server
}
