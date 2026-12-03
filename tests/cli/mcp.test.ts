import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMcpServer, type Call } from '../../cli/mcp'

const ADVISORY = 'Advisory only. Check the board with a meter before powering it.'
const repo = path.resolve(__dirname, '../..')

type Reply = { status: number, json: unknown, bytes?: Uint8Array, contentType?: string, headers?: Record<string, string> }
type Route = (method: string, path: string, body?: unknown) => Reply

let client: Client | undefined

afterEach(async () => {
  await client?.close()
  client = undefined
})

/** A client connected in memory to a server whose API calls go to `route`. */
async function connect(route: Route): Promise<{ client: Client, call: ReturnType<typeof vi.fn<Call>> }> {
  const call = vi.fn<Call>(async (method, p, body) => route(method, p, body))
  const server = createMcpServer(call)
  const [a, b] = InMemoryTransport.createLinkedPair()
  client = new Client({ name: 'test', version: '0' })
  await Promise.all([server.connect(a), client.connect(b)])
  return { client, call }
}

const textOf = (r: unknown): string => ((r as { content: { type: string, text: string }[] }).content).map(c => c.text).join('\n')
const isError = (r: unknown): boolean => (r as { isError?: boolean }).isError === true

describe('mcp server', () => {
  it('every tool has a title and says whether it only reads or changes a board', async () => {
    const { client } = await connect(() => ({ status: 200, json: {} }))
    const { tools } = await client.listTools()
    const kind = Object.fromEntries(tools.map(t => [t.name, t.annotations?.readOnlyHint ? 'reads' : t.annotations?.destructiveHint ? 'changes' : t.annotations?.idempotentHint ? 'labels' : 'adds']))
    expect(kind).toEqual({
      list_boards: 'reads', get_board: 'reads', check_board: 'reads', list_revisions: 'reads', get_revision: 'reads',
      list_parts: 'reads', get_format: 'reads', get_board_picture: 'reads', get_bench_sheet: 'reads',
      create_board: 'adds',
      set_board_tags: 'labels',
      replace_board: 'changes', undo: 'changes', redo: 'changes', restore_revision: 'changes', rename_board: 'changes', trash_board: 'changes'
    })
    for (const t of tools) {
      expect(t.title, t.name).toMatch(/^[A-Z][a-z]+( [a-z]+)*$/)
      expect(t.annotations?.openWorldHint, t.name).toBe(false)
      // A tool that writes says so both ways: never a missing hint a client would have to guess.
      if (!t.annotations?.readOnlyHint) expect(typeof t.annotations?.destructiveHint, t.name).toBe('boolean')
    }
    expect(new Set(tools.map(t => t.title)).size).toBe(tools.length)
  })

  it('tools are listed with these names', async () => {
    const { client } = await connect(() => ({ status: 200, json: {} }))
    const { tools } = await client.listTools()
    expect(tools.map(t => t.name).sort()).toEqual([
      'check_board', 'create_board', 'get_bench_sheet', 'get_board', 'get_board_picture', 'get_format', 'get_revision',
      'list_boards', 'list_parts', 'list_revisions', 'redo', 'rename_board', 'replace_board', 'restore_revision', 'set_board_tags', 'trash_board', 'undo'
    ])
    const replace = tools.find(t => t.name === 'replace_board')!
    expect(replace.inputSchema.required).toEqual(expect.arrayContaining(['board', 'baseRevision', 'data']))
    expect(replace.description).toMatch(/baseRevision/)
    expect(replace.description).toMatch(/409/)
  })

  it('create_board says what the answer\'s visibility means, so the person can be told', async () => {
    const { client } = await connect(() => ({ status: 200, json: {} }))
    const create = (await client.listTools()).tools.find(t => t.name === 'create_board')!
    expect(create.description).toContain('`visibility`')
    expect(create.description).toContain('`private` (only the person)')
    expect(create.description).toContain('may appear in search engines')
    expect(create.description).toContain('Tell the person which it is')
  })

  it('create_board names the presets not yet checked against a real board, and what to compare', async () => {
    const { client } = await connect(() => ({ status: 200, json: {} }))
    const create = (await client.listTools()).tools.find(t => t.name === 'create_board')!
    expect(create.description).toContain('not yet been checked against a real board')
    for (const id of ['proto-4x6', 'bb-830', 'bb-830-full', 'bb-400', 'bb-170', 'vero-95x127', 'vero-64x95']) expect(create.description, id).toContain(`${id} (compare `)
    expect(create.description).not.toContain('proto-5x7 (compare')
  })

  it.each(['.', '..', 'a b', 'a/b'])('a bad board key %j fails locally and never calls the server', async (key) => {
    const { client, call } = await connect(() => ({ status: 200, json: {} }))
    const r = await client.callTool({ name: 'get_board', arguments: { board: key } })
    expect(isError(r)).toBe(true)
    expect(call).not.toHaveBeenCalled()
  })

  it('list_revisions says newest first', async () => {
    const { client } = await connect(() => ({ status: 200, json: {} }))
    const t = (await client.listTools()).tools.find(x => x.name === 'list_revisions')!
    expect(t.description).toMatch(/newest first/)
  })

  it('replace_board requires baseRevision', async () => {
    const { client, call } = await connect(() => ({ status: 200, json: { revision: 2 } }))
    const r = await client.callTool({ name: 'replace_board', arguments: { board: 'b1', data: { name: 'x' } } })
    expect(isError(r)).toBe(true)
    expect(textOf(r)).toMatch(/baseRevision/)
    expect(call).not.toHaveBeenCalled()
  })

  it('replace_board sends baseRevision with the board', async () => {
    const { client, call } = await connect(() => ({ status: 200, json: { revision: 6 } }))
    const r = await client.callTool({ name: 'replace_board', arguments: { board: 'b-1', baseRevision: 5, data: { name: 'x' } } })
    expect(isError(r)).toBe(false)
    expect(JSON.parse(textOf(r))).toEqual({ revision: 6 })
    expect(call).toHaveBeenCalledWith('PUT', '/api/boards/b-1', { baseRevision: 5, board: { name: 'x' } })
  })

  it('a 409 gives the "read it again" message and changes nothing', async () => {
    const { client, call } = await connect(() => ({ status: 409, json: { current: 7 } }))
    const r = await client.callTool({ name: 'replace_board', arguments: { board: 'b1', baseRevision: 5, data: { name: 'x' } } })
    expect(isError(r)).toBe(true)
    expect(textOf(r)).toBe('The board changed since revision 5; read it again (head is 7) and redo your change.')
    // One PUT, never retried.
    expect(call).toHaveBeenCalledTimes(1)
  })

  it('a 409 without a head reads it from a fresh GET, and writes nothing more', async () => {
    const { client, call } = await connect(m => m === 'GET' ? { status: 200, json: { id: 'b1', head: 9, board: {} } } : { status: 409, json: {} })
    const r = await client.callTool({ name: 'replace_board', arguments: { board: 'b1', baseRevision: 5, data: { name: 'x' } } })
    expect(textOf(r)).toBe('The board changed since revision 5; read it again (head is 9) and redo your change.')
    expect(call.mock.calls.map(c => c[0])).toEqual(['PUT', 'GET'])
  })

  it('get_board returns id, name, head, role and board', async () => {
    const { client, call } = await connect(() => ({ status: 200, json: { id: 'b1', name: 'N', head: 3, role: 'owner', board: { name: 'N' }, owner: { name: 'L' }, forkedFrom: null } }))
    const r = await client.callTool({ name: 'get_board', arguments: { board: 'b1' } })
    expect(JSON.parse(textOf(r))).toEqual({ id: 'b1', name: 'N', head: 3, role: 'owner', board: { name: 'N' } })
    expect(call).toHaveBeenCalledWith('GET', '/api/boards/b1', undefined)
  })

  it('check_board ends with the advisory line', async () => {
    const { client } = await connect(() => ({ status: 200, json: { findings: [], stats: { errors: 0 }, advisory: ADVISORY } }))
    const r = await client.callTool({ name: 'check_board', arguments: { board: 'b1' } })
    expect(isError(r)).toBe(false)
    expect(textOf(r).trimEnd().split('\n').at(-1)).toBe(ADVISORY)
  })

  it('the instructions and the descriptions give the workflow to a client that has read nothing else', async () => {
    const { client } = await connect(() => ({ status: 200, json: {} }))
    const order = ['list_parts', 'get_format', 'get_board', 'replace_board', 'check_board', 'get_board_picture', 'get_bench_sheet']
    const instructions = client.getInstructions() ?? ''
    const at = order.map(n => instructions.indexOf(n))
    expect(at.every(i => i >= 0), instructions).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(instructions).toMatch(/409/)
    expect(instructions).toMatch(/never claim a board is safe to power/)
    const { tools } = await client.listTools()
    const d = (name: string) => tools.find(t => t.name === name)!.description!
    // The order of work is in the instructions alone: a client lists tools by name with the start of
    // each description, so every description starts with what the tool does, in plain words.
    expect(instructions).toMatch(/1\. list_parts.*2\. get_format.*3\. get_board.*create_board.*4\. replace_board.*5\. check_board.*6\. get_board_picture.*get_bench_sheet/s)
    for (const t of tools) {
      expect(t.description, t.name).not.toMatch(/\bStep \d/)
      expect(t.description, t.name).toMatch(/^(Look up|Read|List|Replace|Run|Show|Undo|Redo|Make|Give|Move|Create) /)
    }
    // Not every client shows the instructions to its model: the two tools that write a draft point back.
    expect(tools.filter(t => t.description!.includes('Call list_parts and get_format first.')).map(t => t.name).sort()).toEqual(['create_board', 'replace_board'])
    expect(d('replace_board').indexOf('Call list_parts')).toBeLessThan(d('replace_board').indexOf('baseRevision is required'))
    expect(d('list_parts')).toMatch(/clockwise seen from the top, about the `at` hole/)
    expect(d('replace_board')).toMatch(/every pin of every part named/)
    expect(d('check_board')).toMatch(/advisory only: never claim a board is safe to power/)
    expect(d('create_board')).toMatch(/\{ id, head \}/)
    // The 409 rule is said where it matters, not in every description.
    expect(tools.filter(t => /409/.test(t.description ?? '')).map(t => t.name).sort()).toEqual(['get_board', 'replace_board'])
  })

  it('list_parts and get_format ask the API and keep the answer short', async () => {
    const { partsAnswer } = await import('~core/partsGuide')
    const { formatAnswer } = await import('~core/formatGuide')
    const { client, call } = await connect((m, p) => p.startsWith('/api/parts')
      ? { status: 200, json: partsAnswer({ search: new URLSearchParams(p.split('?')[1]).get('search') ?? undefined, footprint: new URLSearchParams(p.split('?')[1]).get('footprint') ?? undefined }) }
      : { status: 200, json: formatAnswer() })
    const dip = textOf(await client.callTool({ name: 'list_parts', arguments: { search: '8 pin dip' } }))
    expect(call).toHaveBeenLastCalledWith('GET', '/api/parts?search=8+pin+dip', undefined)
    // Small objects stay on one line.
    expect(dip).toContain('"pins": "1:0,0 2:0,1 3:0,2 4:0,3 5:3,3 6:3,2 7:3,1 8:3,0",\n')
    expect(dip).toContain('"room": {"left":0,"right":3,"up":0,"down":3}\n')
    expect(dip.length).toBeLessThan(6500)
    expect(JSON.parse(dip)).toMatchObject({ parts: [{ id: 'dip8' }, { id: 'dip8-socket' }] })
    await client.callTool({ name: 'list_parts', arguments: { footprint: 'led-5mm', category: 'LEDs' } })
    expect(call).toHaveBeenLastCalledWith('GET', '/api/parts?category=LEDs&footprint=led-5mm', undefined)
    await client.callTool({ name: 'list_parts', arguments: {} })
    expect(call).toHaveBeenLastCalledWith('GET', '/api/parts', undefined)
    const format = textOf(await client.callTool({ name: 'get_format', arguments: {} }))
    expect(call).toHaveBeenLastCalledWith('GET', '/api/format', undefined)
    expect(format).toMatch(/^# The wirebender\/1 board file/)
    expect(format).toContain('## Example board')
    expect(format).toContain('"cuts": ["C5"]')
    expect(format).not.toContain('## JSON Schema')
    await client.callTool({ name: 'get_format', arguments: { schema: true } })
    expect(call).toHaveBeenLastCalledWith('GET', '/api/format?schema=1', undefined)
  })

  it('get_board_picture gives the PNG as image content; get_bench_sheet the text', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])
    const { client, call } = await connect((m, p) => p.includes('/gone/')
      ? { status: 404, json: { error: 'not found' } }
      : p.endsWith('/preview.png')
        ? { status: 200, json: null, bytes: png, contentType: 'image/png' }
        : { status: 200, json: { placement: [], text: `Bench sheet: x\n${ADVISORY}\n` } })
    const pic = await client.callTool({ name: 'get_board_picture', arguments: { board: 'b1' } }) as { content: { type: string, data?: string, mimeType?: string, text?: string }[] }
    expect(call).toHaveBeenLastCalledWith('GET', '/api/boards/b1/preview.png')
    expect(pic.content[0]).toEqual({ type: 'image', data: Buffer.from(png).toString('base64'), mimeType: 'image/png' })
    expect(pic.content[1]!.type).toBe('text')
    const sheet = await client.callTool({ name: 'get_bench_sheet', arguments: { board: 'b1' } })
    expect(call).toHaveBeenLastCalledWith('GET', '/api/boards/b1/bench?format=json', undefined)
    expect(textOf(sheet)).toBe(`Bench sheet: x\n${ADVISORY}\n`)
    for (const name of ['get_board_picture', 'get_bench_sheet']) {
      const gone = await client.callTool({ name, arguments: { board: 'gone' } })
      expect(isError(gone), name).toBe(true)
      expect(textOf(gone), name).toBe('not found')
    }
  })

  it('get_board_picture never shows a padlock or a blank board as the board: the route says what the picture is', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47])
    const kinds: Record<string, string | undefined> = { locked: 'locked', huge: 'plain', mine: 'board', older: undefined }
    const { client } = await connect((m, p) => {
      const kind = kinds[p.split('/')[3]!]
      return { status: 200, json: null, bytes: png, contentType: 'image/png', headers: { 'content-type': 'image/png', ...(kind ? { 'x-wirebender-preview': kind } : {}) } }
    })
    const call = async (board: string) => (await client.callTool({ name: 'get_board_picture', arguments: { board } })) as { content: { type: string, text?: string }[], isError?: boolean }
    const locked = await call('locked')
    expect(locked.content).toEqual([{ type: 'text', text: expect.stringMatching(/^This board is behind a password that has not been entered, so it cannot be shown/) }])
    const huge = await call('huge')
    expect(huge.content).toEqual([{ type: 'text', text: expect.stringMatching(/^This board is too large to draw as a picture\./) }])
    // The board itself, and a server from before the header: the picture.
    for (const board of ['mine', 'older']) expect((await call(board)).content.map(c => c.type), board).toEqual(['image', 'text'])
  })

  it('check_board hands on the check\'s note of a board with parts and no nets, the advisory still last', async () => {
    const note = 'No pin on this board has a net, so the check could only look at placement, spacing and strips: it reports no missing connection and no short between nets. The pins need nets for the wiring to be checked'
    const { client } = await connect(() => ({ status: 200, json: { statsLine: '0 nets, 4 groups: 0 errors, 0 warnings, 0 cautions', stats: { errors: 0 }, notes: [note], findings: [], advisory: ADVISORY } }))
    const out = textOf(await client.callTool({ name: 'check_board', arguments: { board: 'b1' } }))
    expect(out.endsWith(`\n${ADVISORY}`)).toBe(true)
    const body = JSON.parse(out.slice(0, out.lastIndexOf('\n'))) as { notes: string[], findings: unknown[] }
    expect(body.notes).toEqual([note])
    expect(Object.keys(body)).toEqual(['statsLine', 'stats', 'notes', 'findings'])
  })

  it('check_board puts the summary first and counts the harmless cautions instead of listing them', async () => {
    const findings = [
      { rule: 'short', severity: 'error', holes: ['A1'], message: 'Short' },
      { rule: 'adjacent', severity: 'caution', level: 'harmless', holes: ['A1', 'B1'], message: 'h1' },
      { rule: 'adjacent', severity: 'caution', level: 'harmless', holes: ['B1', 'C1'], message: 'h2' },
      { rule: 'adjacent', severity: 'caution', level: 'supply', holes: ['C1', 'D1'], message: 's' }
    ]
    const { client } = await connect(() => ({ status: 200, json: { statsLine: '2 nets', stats: { errors: 1 }, notes: ['No adjacency rule'], findings, advisory: ADVISORY } }))
    const short = textOf(await client.callTool({ name: 'check_board', arguments: { board: 'b1' } }))
    expect(short.endsWith(`\n${ADVISORY}`)).toBe(true)
    const body = JSON.parse(short.slice(0, short.lastIndexOf('\n'))) as Record<string, unknown>
    expect(Object.keys(body)).toEqual(['statsLine', 'stats', 'notes', 'notListed', 'findings'])
    expect(body.notListed).toBe('2 harmless adjacency cautions (different nets in neighbouring holes, no rule about them); pass harmless: true to list them')
    expect((body.findings as { message: string }[]).map(f => f.message)).toEqual(['Short', 's'])
    const all = textOf(await client.callTool({ name: 'check_board', arguments: { board: 'b1', harmless: true } }))
    expect(JSON.parse(all.slice(0, all.lastIndexOf('\n'))).findings).toHaveLength(4)
    expect(all).not.toContain('notListed')
  })

  it('rename_board and trash_board call their routes', async () => {
    const { client, call } = await connect(() => ({ status: 200, json: { revision: 2 } }))
    await client.callTool({ name: 'rename_board', arguments: { board: 'b1', name: 'Blinker' } })
    await client.callTool({ name: 'trash_board', arguments: { board: 'b1' } })
    expect(call.mock.calls).toEqual([['PATCH', '/api/boards/b1', { name: 'Blinker' }], ['POST', '/api/boards/b1/trash', undefined]])
  })

  it('set_board_tags replaces the list, create_board passes tags on, get_board shows them, and a refusal is passed on as said', async () => {
    const { client, call } = await connect((method, path) => method === 'GET'
      ? { status: 200, json: { id: 'b1', name: 'Fuzz', head: 3, role: 'owner', tags: ['fuzz'], owner: { name: 'Ada' }, board: {} } }
      : path.endsWith('/tags') ? { status: 200, json: { tags: ['audio', 'fuzz'] } } : { status: 200, json: { id: 'b2', head: 1 } })
    const set = await client.callTool({ name: 'set_board_tags', arguments: { board: 'b1', tags: ['fuzz', 'audio'] } })
    expect(JSON.parse(textOf(set))).toEqual({ tags: ['audio', 'fuzz'] })
    await client.callTool({ name: 'create_board', arguments: { name: 'Blinker', cols: 20, rows: 8, type: 'one-sided', copper: 'strips', tags: ['timer'] } })
    await client.callTool({ name: 'create_board', arguments: { name: 'Plain', preset: 'custom' } })
    const read = JSON.parse(textOf(await client.callTool({ name: 'get_board', arguments: { board: 'b1' } })))
    expect(read).toEqual({ id: 'b1', name: 'Fuzz', head: 3, role: 'owner', tags: ['fuzz'], board: {} })
    expect(call.mock.calls).toEqual([
      ['PUT', '/api/boards/b1/tags', { tags: ['fuzz', 'audio'] }],
      ['POST', '/api/boards', { name: 'Blinker', cols: 20, rows: 8, type: 'one-sided', copper: 'strips', tags: ['timer'] }],
      ['POST', '/api/boards', { name: 'Plain', preset: 'custom' }],
      ['GET', '/api/boards/b1', undefined]
    ])
    const refused = await connect(() => ({ status: 403, json: { error: 'The tag "featured" is set by an admin in the app, never with a token or an assistant connection. Send the list without it.' } }))
    const no = await refused.client.callTool({ name: 'set_board_tags', arguments: { board: 'b1', tags: ['featured'] } })
    expect(no.isError).toBe(true)
    expect(textOf(no)).toContain('never with a token or an assistant connection')
    // The tool says the same before anyone tries.
    const tool = (await client.listTools()).tools.find(t => t.name === 'set_board_tags')!
    expect(tool.title).toBe('Tag a board')
    expect(tool.description).toContain('"featured" is set by the server\'s admin')
    expect(tool.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false })
  })

  it('server error messages pass through verbatim', async () => {
    const replies: Record<string, Reply> = {
      'GET /api/boards/gone': { status: 404, json: { error: 'Board not found.' } },
      'POST /api/boards/b1/undo': { status: 409, json: { reason: 'nothing to undo' } },
      'POST /api/boards/b1/redo': { status: 409, json: { reason: 'nothing to redo' } },
      'POST /api/boards': { status: 422, json: { errors: ['name: bad', 'parts: worse'] } },
      'GET /api/boards?list=mine': { status: 401, json: { error: 'Invalid token.' } },
      'POST /api/boards/b1/revisions/3/restore': { status: 403, json: { error: 'Not allowed with a token.' } }
    }
    const { client } = await connect((m, p) => replies[`${m} ${p}`] ?? { status: 500, json: { error: `unexpected ${m} ${p}` } })
    const cases: [string, Record<string, unknown>, string][] = [
      ['get_board', { board: 'gone' }, 'Board not found.'],
      ['undo', { board: 'b1' }, 'nothing to undo'],
      ['redo', { board: 'b1' }, 'nothing to redo'],
      ['create_board', { data: { name: 'x' } }, 'name: bad\nparts: worse'],
      ['list_boards', {}, 'Invalid token.'],
      ['restore_revision', { board: 'b1', n: 3 }, 'Not allowed with a token.']
    ]
    for (const [name, args, text] of cases) {
      const r = await client.callTool({ name, arguments: args })
      expect(isError(r), name).toBe(true)
      expect(textOf(r), name).toBe(text)
    }
  })

  it('create_board makes a board from a preset or a size and shape, as POST /api/boards does', async () => {
    const { client, call } = await connect(() => ({ status: 200, json: { id: 'n1' } }))
    await client.callTool({ name: 'create_board', arguments: { name: 'Cable', preset: 'chogori-22004515' } })
    await client.callTool({ name: 'create_board', arguments: { name: 'Proto', preset: 'bb-400' } })
    await client.callTool({ name: 'create_board', arguments: { name: 'Strip', cols: 20, rows: 8, type: 'one-sided', copper: 'strips' } })
    const shape = { kind: 'round' }
    await client.callTool({ name: 'create_board', arguments: { name: 'Disc', cols: 9, rows: 9, type: 'one-sided', shape } })
    expect(call.mock.calls).toEqual([
      ['POST', '/api/boards', { name: 'Cable', preset: 'chogori-22004515' }],
      ['POST', '/api/boards', { name: 'Proto', preset: 'bb-400' }],
      ['POST', '/api/boards', { name: 'Strip', cols: 20, rows: 8, type: 'one-sided', copper: 'strips' }],
      ['POST', '/api/boards', { name: 'Disc', cols: 9, rows: 9, type: 'one-sided', shape }]
    ])
  })

  it('create_board refuses data with other fields, or no data and no name, without calling', async () => {
    const { client, call } = await connect(() => ({ status: 200, json: { id: 'n1' } }))
    const both = await client.callTool({ name: 'create_board', arguments: { data: { name: 'x' }, preset: 'proto-5x7' } })
    expect(isError(both)).toBe(true)
    expect(textOf(both)).toBe('Send either data, or name with a preset or the size fields, not both.')
    const neither = await client.callTool({ name: 'create_board', arguments: { preset: 'proto-5x7' } })
    expect(isError(neither)).toBe(true)
    expect(call).not.toHaveBeenCalled()
  })

  it('a network failure says Cannot reach', async () => {
    const { client } = await connect(() => ({ status: 0, json: { error: 'Cannot reach http://nowhere:9: fetch failed' } }))
    const r = await client.callTool({ name: 'list_revisions', arguments: { board: 'b1' } })
    expect(isError(r)).toBe(true)
    expect(textOf(r)).toBe('Cannot reach http://nowhere:9: fetch failed')
  })

  it('every tool calls its route', async () => {
    const { client, call } = await connect(() => ({ status: 200, json: { ok: true } }))
    await client.callTool({ name: 'list_boards', arguments: { list: 'trash' } })
    await client.callTool({ name: 'list_revisions', arguments: { board: 'b1' } })
    await client.callTool({ name: 'get_revision', arguments: { board: 'b1', n: 2 } })
    await client.callTool({ name: 'undo', arguments: { board: 'b1' } })
    await client.callTool({ name: 'redo', arguments: { board: 'b1' } })
    await client.callTool({ name: 'restore_revision', arguments: { board: 'b1', n: 2 } })
    await client.callTool({ name: 'create_board', arguments: { data: { name: 'x' } } })
    await client.callTool({ name: 'check_board', arguments: { board: 'b1' } })
    expect(call.mock.calls).toEqual([
      ['GET', '/api/boards?list=trash', undefined],
      ['GET', '/api/boards/b1/revisions', undefined],
      ['GET', '/api/boards/b1/revisions/2', undefined],
      ['POST', '/api/boards/b1/undo', undefined],
      ['POST', '/api/boards/b1/redo', undefined],
      ['POST', '/api/boards/b1/revisions/2/restore', undefined],
      ['POST', '/api/boards', { board: { name: 'x' } }],
      ['GET', '/api/boards/b1/check', undefined]
    ])
  })

  it('stdout carries only protocol frames', async () => {
    // A token minted here, never a real one: it must not show up on either stream.
    const token = `wb_${randomBytes(32).toString('base64url')}`
    const child = spawn('pnpm', ['--silent', '--dir', repo, 'wirebender', 'mcp'], {
      env: { ...process.env, WIREBENDER_SERVER: 'http://127.0.0.1:9', WIREBENDER_TOKEN: token },
      stdio: ['pipe', 'pipe', 'pipe']
    })
    let stdout = ''
    let stderr = ''
    child.stderr.on('data', (d: Buffer) => void (stderr += d.toString()))
    const listed = new Promise<void>((resolve) => {
      child.stdout.on('data', (d: Buffer) => {
        stdout += d.toString()
        if (stdout.includes('"id":2')) resolve()
      })
    })
    const send = (msg: unknown) => child.stdin.write(`${JSON.stringify(msg)}\n`)
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } } })
    send({ jsonrpc: '2.0', method: 'notifications/initialized' })
    send({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
    await listed
    const exited = new Promise<number | null>(resolve => child.on('exit', resolve))
    child.stdin.end()
    expect(await exited).toBe(0)

    const lines = stdout.split('\n').filter(l => l !== '')
    const frames = lines.map(l => JSON.parse(l) as { jsonrpc: string, id?: number, result?: { serverInfo?: { name: string }, tools?: unknown[] } })
    for (const f of frames) expect(f.jsonrpc).toBe('2.0')
    expect(frames.find(f => f.id === 1)?.result?.serverInfo?.name).toBe('wirebender')
    expect(frames.find(f => f.id === 2)?.result?.tools).toHaveLength(17)
    expect(stdout).not.toContain(token)
    expect(stderr).not.toContain(token)
  }, 30_000)
})
