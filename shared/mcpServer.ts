// The MCP server's tools, once: the stdio command (cli/mcp.ts) and the app server's /mcp
// route (server/routes/mcp.ts) both build it, each with its own way to call the API.
// Every tool is one ordinary API call, so it is live, recorded and checked like any other.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { ADVISORY } from '~core/advisory'
import { PRESET_IDS, UNVERIFIED_PRESETS_HINT } from '~core/boardPresets'
import { CATEGORIES } from '~core/catalogue'
import { MAX_TAGS, TAG_RULE } from '~core/tags'

/** A board id or share link id: nothing that could leave `/api/boards/`. */
export const BOARD_KEY = /^[A-Za-z0-9_-]+$/

/**
 * One API call: what `apiCall` does, with the server and token already bound. A picture (the
 * preview) comes back as `bytes` with its type and its response headers (lower case), `json` null.
 */
export type Call = (method: string, path: string, body?: unknown) => Promise<{ status: number, json: unknown, bytes?: Uint8Array, contentType?: string, headers?: Record<string, string> }>

type Content = { type: 'text', text: string } | { type: 'image', data: string, mimeType: string }
type ToolResult = { content: Content[], isError?: boolean }

/** How a board is changed safely. Said once to the client (the instructions) and on replace_board. */
const RULES = 'Edit a board by reading it with get_board first, then calling replace_board with baseRevision set to that read\'s head. '
  + 'A 409 means someone else changed the board in between: read it again with get_board, redo your change on the new board, and send it with the new head; never resend the old data. '
  + 'Check results are advisory: never claim a board is safe to power.'

/**
 * The whole workflow, in order: the server's `instructions`, sent once in the initialize answer
 * of both transports (stdio and /mcp build this one server). The order of work lives here and
 * not at the start of each tool's description: a client lists tools by name with the first
 * words of each description, where "Step 5. ..." before "Step 3. ..." reads as a muddle. Not
 * every client shows the instructions to its model, so create_board and replace_board each keep
 * one short pointer (`FIRST`).
 */
const INSTRUCTIONS = 'WireBender plans hand-soldered perfboard, stripboard and breadboard builds: where each part, wire, strip cut and solder joint goes. To draft or change a board: '
  + '1. list_parts: find each part\'s footprint id, its exact pin names, and where its pins land for a rotation. Never guess an id or a pin name. '
  + '2. get_format: the board file format with a small complete example (once per conversation). '
  + '3. get_board to read a board and its head revision, or create_board for a new one. '
  + '4. replace_board with the whole changed board and baseRevision. A refused write lists what is wrong and what is allowed: correct it and send again. '
  + '5. check_board: fix every error and warning, and read the cautions. '
  + '6. get_board_picture to look at the result, and get_bench_sheet to read the build steps and meter tests as the person will. '
  + RULES

/**
 * What each tool does to a board, for clients that ask before a change (and Claude's
 * connector directory, which requires it). Nothing reaches beyond this server (`openWorldHint`).
 */
/** The pointer for a client whose model never sees the instructions. */
const FIRST = 'Call list_parts and get_format first.'

const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const
/** Makes a new board; nothing existing changes. */
const ADDS = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const
/** Changes a board's current state. History keeps the earlier one, but the person should be asked. */
const CHANGES = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false } as const

/** Changes what a board is listed under, not the board: nothing is lost, and sending the same list again changes nothing. */
const LABELS = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const

const tagsArg = z.array(z.string().max(60)).max(MAX_TAGS + 4)
  .describe(`Up to ${MAX_TAGS} tags; ${TAG_RULE} (spaces and capitals are tidied). Examples: fuzz, audio, arduino, power-supply`)

const boardArg = z.string().regex(BOARD_KEY, 'A board key is letters, digits, - and _ only').describe('A board id (owner only) or a share link id')
const revisionArg = z.number().int().positive().describe('A revision number')
const dataArg = z.record(z.string(), z.unknown()).describe('A whole board file (a JSON object, format wirebender/1), as get_board returns it in `board` and as get_format describes it')

const text = (s: string, isError = false): ToolResult => isError ? { content: [{ type: 'text', text: s }], isError } : { content: [{ type: 'text', text: s }] }
const json = (v: unknown): ToolResult => text(JSON.stringify(v, null, 2))

/** JSON with 2-space indent, but an object or array that fits on one line stays on it: short answers stay short. */
export function compactJson(value: unknown, width = 110, indent = ''): string {
  const flat = JSON.stringify(value)
  if (flat === undefined) return 'null'
  if (typeof value !== 'object' || value === null || flat.length <= width - indent.length) return flat
  const inner = `${indent}  `
  if (Array.isArray(value)) return `[\n${value.map(v => `${inner}${compactJson(v, width, inner)}`).join(',\n')}\n${indent}]`
  const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined)
  return `{\n${entries.map(([k, v]) => `${inner}${JSON.stringify(k)}: ${compactJson(v, width, inner)}`).join(',\n')}\n${indent}}`
}

/** The server's refusal, verbatim: `{ errors: [...] }`, `{ error }`, `{ reason }` or a message. */
function errorText(status: number, body: unknown): string {
  const j = (body ?? {}) as Record<string, unknown>
  if (Array.isArray(j.errors)) return j.errors.map(String).join('\n')
  for (const v of [j.error, j.reason, j.message, j.statusMessage]) if (typeof v === 'string' && v !== '') return v
  return `HTTP ${status}`
}

const board = (key: string) => `/api/boards/${encodeURIComponent(key)}`

function base64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

/** The MCP server, its tools calling the API through `call`. */
export function createMcpServer(call: Call): McpServer {
  const server = new McpServer({ name: 'wirebender', version: '1.1.0' }, { instructions: INSTRUCTIONS })

  /** Call the API; a 2xx answer becomes `ok(json)`, anything else a tool error with the server's text. */
  async function api(method: string, path: string, body?: unknown, ok: (j: unknown) => ToolResult = json): Promise<ToolResult> {
    const r = await call(method, path, body)
    return r.status >= 200 && r.status < 300 ? ok(r.json) : text(errorText(r.status, r.json), true)
  }

  server.registerTool('list_parts', {
    title: 'List parts',
    annotations: READ_ONLY,
    description: 'Look up the parts that can be placed on a board: footprint ids, exact pin names in order, and the geometry needed to place one without trial and error. Call it before drafting a board; never guess an id or a pin name. '
      + 'With no arguments: every family (resistor, LED, DIP chip, header, ...) with its footprint ids. '
      + 'With `footprint` (one id, such as dip8, axial, led-5mm, header-1x2): that footprint in full. With `search` (words: "8 pin dip", "resistor", "7805", "screw terminal") or `category`: up to four matches in full, more as families. '
      + 'In full means: `pinNames`; for each rotation the pin offsets `name:dx,dy` in holes from the part\'s `at` hole (dx toward higher columns, dy toward later rows, seen from the top), the holes `under` the body, and the `room` (columns and rows) it needs around `at`; for a two-lead part its `span` and the holes `under` its body; polarity and other `notes`; and an `example` part as it is written in a board, with the holes its pins land in. '
      + 'Rotation is 0, 90, 180 or 270 degrees clockwise seen from the top, about the `at` hole (pin 1); `flip` mirrors left-right first. A two-lead part (resistor, capacitor, LED, diode) is placed by `at` (lead a) and `to` (lead b) and ignores rotation.',
    inputSchema: {
      search: z.string().max(100).optional().describe('Words to find parts by: what it is, a part number, or a footprint id'),
      category: z.enum(CATEGORIES).optional().describe('Only this category'),
      footprint: z.string().max(60).optional().describe('One footprint id, for its full detail')
    }
  }, ({ search, category, footprint }) => {
    const q = new URLSearchParams()
    if (search) q.set('search', search)
    if (category) q.set('category', category)
    if (footprint) q.set('footprint', footprint)
    const qs = q.toString()
    return api('GET', `/api/parts${qs ? `?${qs}` : ''}`, undefined, j => text(compactJson(j)))
  })

  server.registerTool('get_format', {
    title: 'Read the board format',
    annotations: READ_ONLY,
    description: 'Read how a board file is written: the format (wirebender/1) as a short reference, with one small complete example board (a stripboard with a header, a resistor, an LED, a wire and a cut) and what each line of it does. '
      + 'Read it once before the first create_board or replace_board with `data`. It says how holes are named, which keys are required, how stripboard strips, cuts, wires and trails connect things, and how to give supply and ground a class and a rule so that the check can flag a short between them. '
      + '`schema: true` adds the JSON Schema (long; rarely needed).',
    inputSchema: { schema: z.boolean().optional().describe('Also return the JSON Schema') }
  }, ({ schema }) => api('GET', `/api/format${schema ? '?schema=1' : ''}`, undefined, (j) => {
    const f = j as { reference?: string, fields?: string[], example?: unknown, exampleNotes?: string[], schema?: unknown }
    const parts = [
      f.reference ?? '',
      ...(Array.isArray(f.fields) ? [`## Every field (generated from the schema)\n\n${f.fields.join('\n')}`] : []),
      `## Example board\n\n${compactJson(f.example)}\n\n${(f.exampleNotes ?? []).map(n => `- ${n}`).join('\n')}`,
      ...(f.schema ? [`## JSON Schema\n\n${JSON.stringify(f.schema)}`] : [])
    ]
    return text(parts.join('\n\n'))
  }))

  server.registerTool('list_boards', {
    title: 'List boards',
    annotations: READ_ONLY,
    description: 'List the person\'s boards: mine (default), shared with them, or in the trash. Each has the `id` (or `key`) the other tools take as `board`; their own boards also have their `tags`.',
    inputSchema: { list: z.enum(['mine', 'shared', 'trash']).optional() }
  }, ({ list }) => api('GET', `/api/boards?list=${list ?? 'mine'}`))

  server.registerTool('get_board', {
    title: 'Read a board',
    annotations: READ_ONLY,
    description: 'Read a board: { id, name, head, role, tags, board }. `board` is the whole board file; `head` is the revision to pass as baseRevision to replace_board; `tags` is what the board is listed under (set_board_tags changes them; they are not part of the board file). Always read before you replace, and again after a 409.',
    inputSchema: { board: boardArg }
  }, ({ board: key }) => api('GET', board(key), undefined, (j) => {
    const { id, name, head, role, tags, board: data } = j as Record<string, unknown>
    return json({ id, name, head, role, tags, board: data })
  }))

  server.registerTool('replace_board', {
    title: 'Replace a board',
    annotations: CHANGES,
    description: 'Replace a board with new board data, as one revision (needs the edit role). ' + FIRST + ' `data` is the whole board, in the format get_format describes, with footprint ids and pin names from list_parts: every pin of every part named, each with a net name or null. '
      + 'baseRevision is required: the head from your last get_board. On a 409 the board changed since: get_board again, redo your change on the new board, and send it with the new head. '
      + 'A refused write (a wrong pin name, an unknown footprint, a pin or wire off the board, a class that does not exist) changes nothing and lists each problem with what is allowed: correct those and send again with the same baseRevision. '
      + 'Answers { revision }: the new head. Then run check_board. '
      + 'For the check to flag a short between supply and ground, give those nets a class and add an adjacency rule (see get_format). '
      + RULES,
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
    description: 'Run the checks on a board: the summary line first, then the findings (errors, warnings, cautions), each with its holes and a message that says what to change. Errors and warnings are faults to fix (a short, an open net, two leads in one hole, a body off the board, a strip that needs a cut). '
      + 'Cautions about different nets in neighbouring holes with no rule between them ("harmless") are counted but not listed, unless `harmless` is true: on a stripboard every pair of neighbouring strips gives one. '
      + 'Run it after every replace_board. The result is advisory only: never claim a board is safe to power.',
    inputSchema: { board: boardArg, harmless: z.boolean().optional().describe('Also list the harmless adjacency cautions') }
  }, ({ board: key, harmless }) => api('GET', `${board(key)}/check`, undefined, (j) => {
    const r = (j ?? {}) as { findings?: { rule?: string, level?: string }[] } & Record<string, unknown>
    if (!Array.isArray(r.findings)) return text(`${compactJson(j)}\n${ADVISORY}`)
    const shown = harmless ? r.findings : r.findings.filter(f => !(f.rule === 'adjacent' && f.level === 'harmless'))
    const left = r.findings.length - shown.length
    const { findings: _all, advisory: _advisory, ...summary } = r
    const out = {
      ...summary,
      ...(left ? { notListed: `${left} harmless adjacency caution${left === 1 ? '' : 's'} (different nets in neighbouring holes, no rule about them); pass harmless: true to list them` } : {}),
      findings: shown
    }
    return text(`${compactJson(out, 160)}\n${ADVISORY}`)
  }))

  server.registerTool('get_board_picture', {
    title: 'Look at a board',
    annotations: READ_ONLY,
    description: 'Show a board as a picture (PNG, the top side as the app draws it), to see what you drew and catch a layout that passes the check but is crowded or confusing. Look at it after check_board. For exact holes, pin by pin, use get_bench_sheet. A board behind a password that is not entered, or too large to draw, gives a sentence saying so and no picture.',
    inputSchema: { board: boardArg }
  }, async ({ board: key }) => {
    const r = await call('GET', `${board(key)}/preview.png`)
    if (r.status < 200 || r.status >= 300) return text(errorText(r.status, r.json), true)
    if (!r.bytes || !r.contentType?.startsWith('image/')) return text('The server sent no picture.', true)
    // The route says when the picture is not the board (server/utils/previewKind.ts): never shown as if it were.
    const kind = r.headers?.['x-wirebender-preview']
    if (kind === 'locked') return text('This board is behind a password that has not been entered, so it cannot be shown or read through this connection. Ask the person to open it by its board id (their own board), or to share it without a password.')
    if (kind === 'plain') return text('This board is too large to draw as a picture. Use get_bench_sheet and get_board to read it.')
    return {
      content: [
        { type: 'image', data: base64(r.bytes), mimeType: r.contentType.split(';')[0]!.trim() },
        { type: 'text', text: 'The board seen from the top (the parts side): column 1 on the left, row A at the top.' }
      ]
    }
  })

  server.registerTool('get_bench_sheet', {
    title: 'Read the bench sheet',
    annotations: READ_ONLY,
    description: 'Read a board\'s bench sheet as text: what the person follows at the bench. The strip cuts to make first, the parts in placing order with the hole of every pin (pin:hole) and which way round each goes, every wire with its path and cut length, and the meter tests (must beep, must not beep) to do before power. '
      + 'Read it last, to confirm each pin landed where you meant. It ends with the advisory line: never claim a board is safe to power.',
    inputSchema: { board: boardArg }
  }, ({ board: key }) => api('GET', `${board(key)}/bench?format=json`, undefined, (j) => {
    const sheet = (j as { text?: unknown } | null)?.text
    return typeof sheet === 'string' ? text(sheet) : text('The server sent no bench sheet.', true)
  }))

  server.registerTool('list_revisions', {
    title: 'List revisions',
    annotations: READ_ONLY,
    description: 'List a board\'s revisions, newest first: who changed it, how, and a summary of each change.',
    inputSchema: { board: boardArg }
  }, ({ board: key }) => api('GET', `${board(key)}/revisions`))

  server.registerTool('get_revision', {
    title: 'Read a revision',
    annotations: READ_ONLY,
    description: 'Read the board as it was at revision n (a whole board file).',
    inputSchema: { board: boardArg, n: revisionArg }
  }, ({ board: key, n }) => api('GET', `${board(key)}/revisions/${n}`))

  server.registerTool('undo', {
    title: 'Undo',
    annotations: CHANGES,
    description: 'Undo the board\'s last change, as a new revision (needs the edit role). Answers { revision }: the new head.',
    inputSchema: { board: boardArg }
  }, ({ board: key }) => api('POST', `${board(key)}/undo`))

  server.registerTool('redo', {
    title: 'Redo',
    annotations: CHANGES,
    description: 'Redo the change last undone, as a new revision (needs the edit role). Answers { revision }: the new head.',
    inputSchema: { board: boardArg }
  }, ({ board: key }) => api('POST', `${board(key)}/redo`))

  server.registerTool('restore_revision', {
    title: 'Restore a revision',
    annotations: CHANGES,
    description: 'Make revision n the board\'s current state, as a new revision (needs the edit role). Answers { revision }: the new head.',
    inputSchema: { board: boardArg, n: revisionArg }
  }, ({ board: key, n }) => api('POST', `${board(key)}/revisions/${n}/restore`))

  server.registerTool('rename_board', {
    title: 'Rename a board',
    annotations: CHANGES,
    description: 'Give a board another name, as a new revision (the owner\'s boards only). Answers { revision }: the new head.',
    inputSchema: { board: boardArg, name: z.string().min(1).max(200).describe('The new name') }
  }, ({ board: key, name }) => api('PATCH', board(key), { name }))

  server.registerTool('set_board_tags', {
    title: 'Tag a board',
    annotations: LABELS,
    description: `Give a board its tags: the whole list of what it is listed under, replaced (the owner's boards only). Tags classify a board for its owner's list and, on a server with a public browse page, for the people who look for boards like it: say what the circuit is or does (fuzz, audio, timer, power-supply), not how it was made. `
      + `Up to ${MAX_TAGS} tags; ${TAG_RULE}. Tags are not part of the board file: this makes no revision and needs no baseRevision. `
      + 'The tag "featured" is set by the server\'s admin in the app and never through this tool: leave it out; if the board already has it, it stays. '
      + 'Answers { tags }: the list now on the board. An empty list removes the board\'s own tags.',
    inputSchema: { board: boardArg, tags: tagsArg }
  }, ({ board: key, tags }) => api('PUT', `${board(key)}/tags`, { tags }))

  server.registerTool('trash_board', {
    title: 'Trash a board',
    annotations: CHANGES,
    description: 'Move a board to the trash (the owner\'s boards only). The person can bring it back from the Trash in the app; this tool cannot. Use it only when the person asks, or to remove a board you made yourself by mistake in this conversation.',
    inputSchema: { board: boardArg }
  }, ({ board: key }) => api('POST', `${board(key)}/trash`))

  server.registerTool('create_board', {
    title: 'Create a board',
    annotations: ADDS,
    description: 'Create a new board for the person; answers { id, head }: pass `id` as `board` and `head` as baseRevision to replace_board. ' + FIRST + ' Send one of: '
      + '`name`, `cols`, `rows`, `type` and optionally `copper` and `shape` (an empty board of any size: a small stripboard is cols 20, rows 8, type "one-sided", copper "strips"; a perfboard is copper "pads"); '
      + '`name` and `preset` (a ready-made board; the presets are full-size boards, and a breadboard only comes as a preset); '
      + 'or `data` (a whole board file, held to the same rules as replace_board). '
      + `Some presets have not yet been checked against a real board: ${UNVERIFIED_PRESETS_HINT}. For one of these the answer carries a \`note\`: tell the person to compare with their board before placing parts. `
      + 'With any of them, optionally `tags`: what the board is listed under (see set_board_tags). '
      + 'The answer\'s `visibility` says who can open the new board, and it follows the person\'s account, not anything sent here: `private` (only the person) or `view` (anyone who has its link can view it, and it may appear in search engines). Tell the person which it is; with `view`, say that they can change it under Share in the app, which no tool here can do. An answer without `visibility` comes from a local server, where nothing is shared. '
      + 'The usual way: create an empty board, then get_board and replace_board with the parts and wires.',
    inputSchema: {
      data: dataArg.optional(),
      tags: tagsArg.optional(),
      name: z.string().optional().describe('The new board\'s name (with preset, or with the size fields)'),
      preset: z.string().optional().describe(`A board preset id: ${PRESET_IDS.join(', ')}`),
      cols: z.number().int().optional().describe('Columns, for an empty board'),
      rows: z.number().int().optional().describe('Rows, for an empty board'),
      type: z.enum(['one-sided', 'two-sided']).optional().describe('Copper sides, for an empty board'),
      copper: z.enum(['pads', 'strips']).optional().describe('For an empty board: pads (a perfboard, the default) or strips (a stripboard: a copper strip along every row)'),
      shape: z.record(z.string(), z.unknown()).optional()
        .describe('The board\'s `shape`, for an empty board: { "kind": "round" } or { "kind": "corners", "corners": { ... } } (see get_format)')
    }
  }, ({ data, tags, ...fields }) => {
    const rest = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined))
    if (data && Object.keys(rest).length) return text('Send either data, or name with a preset or the size fields, not both.', true)
    if (!data && rest.name === undefined) return text('Send data (a whole board file), or a name with a preset or the size fields.', true)
    return api('POST', '/api/boards', { ...(data ? { board: data } : rest), ...(tags ? { tags } : {}) })
  })

  return server
}
