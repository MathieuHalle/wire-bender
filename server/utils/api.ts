import { createHash } from 'node:crypto'
import { runCheck } from '~core/check'
import { parseBoard, type BoardFile } from '~core/schema'
import { holeExists } from '~core/boardShape'
import { blankBoard, BOARD_PRESETS, PRESET_IDS, presetBoard, rowStrips, unverifiedNote, type BoardSides } from '~core/boardPresets'
import { isPaper, setPaper } from '~core/paper'
import { parseFlip } from '~core/sideView'
import { judgeWrite } from '~core/writeRules'
import { benchModel } from '~core/bench/sheet'
import { benchText } from '~core/bench/text'
import { partsAnswer } from '~core/partsGuide'
import { formatAnswer } from '~core/formatGuide'
import { z } from 'zod'
import { boardFileSchema } from '~core/schema'
import { statsLine, ADVISORY } from '../../cli/format'
import { tickKey } from '../../export/benchHtml'
import type { Db } from '../db'
import { benchResponse, fileStem } from './bench'
import { access, allows, recordVisit, type Access, type Role } from './boardAccess'
import { boardOverviewSvg } from '../../export/svg'
import { MAX_BOARD_BYTES, MAX_BODY_BYTES, boardBytes, createBoard, getBoard, getBoardRow, getRevision, listBoards, listRevisions, newBoardVisibility, sharedVisits, type SharedInfo } from './boards'
import { openRoom, type Room } from './rooms'
import { TAGS_RELOAD, baseTags, judgeTags, tagsNeedBase, tagsOf, writeTags } from './tags'
import { authorIdOf, type Who } from './who'
import { authorsShown, ownerShown, viewerOf } from './whoSees'

/** The largest request body, in bytes, that the API accepts (also the live board's cap). */

/** The author of a create or import when a caller passes none (tests); routes pass the request's. */
const AUTHOR = 'Local'
const HOW = 'api'

export interface ApiResult {
  status: number
  body: unknown
  /** Response headers to set; `body` is then sent as is (a string). */
  headers?: Record<string, string>
}

const ok = (body: unknown, headers?: Record<string, string>): ApiResult => ({ status: 200, body, headers })
export const notFound = (): ApiResult => ({ status: 404, body: { error: 'not found' } })
export const invalid = (...errors: string[]): ApiResult => ({ status: 422, body: { errors } })

/** A body over `max` bytes (MAX_BODY_BYTES unless a route caps it otherwise). */
export const tooLarge = (max = MAX_BODY_BYTES): ApiResult => ({ status: 413, body: { error: `body is larger than ${max} bytes` } })

type Parsed = { ok: true, json: Record<string, unknown> } | { ok: false, result: ApiResult }

/** A request body as a JSON object, or the 413 / 422 to answer with. The size is checked before parsing. */
export function parseBody(text: string): Parsed {
  if (Buffer.byteLength(text) > MAX_BODY_BYTES) return { ok: false, result: tooLarge() }
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch (e) {
    return { ok: false, result: invalid(`not valid JSON: ${(e as Error).message}`) }
  }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return { ok: false, result: invalid('the body must be a JSON object') }
  return { ok: true, json: json as Record<string, unknown> }
}

/** The 413 for a board over MAX_BOARD_BYTES as stored, or null. */
function boardTooLarge(board: BoardFile): ApiResult | null {
  return boardBytes(board) > MAX_BOARD_BYTES ? { status: 413, body: { error: `the board is larger than ${MAX_BOARD_BYTES} bytes` } } : null
}

/**
 * An empty `wirebender/1` board from `{ name, cols, rows, type, shape?, copper? }`; parseBoard rejects bad
 * values. `copper: "strips"` makes a stripboard (a strip along every row).
 */
function emptyBoard(json: Record<string, unknown>): unknown {
  // Unchecked here on purpose: parseBoard names what is wrong with cols, rows or type.
  const b = blankBoard(json.name as string, { cols: json.cols as number, rows: json.rows as number, pitchMm: 2.54, type: json.type as BoardSides })
  // A shape is passed through as sent: parseBoard says what is wrong with it.
  const shaped = 'shape' in json ? { ...b, board: { ...b.board, shape: json.shape } } : b
  const wantsStrips = json.copper === 'strips' && Number.isSafeInteger(json.cols) && Number.isSafeInteger(json.rows) && (json.cols as number) > 0 && (json.rows as number) > 0
  if (!wantsStrips) return shaped
  // On a round or cut board, each row's strip runs between its own first and last hole. A shape
  // the format refuses is left for parseBoard to name.
  const settings = shaped.board as BoardFile['board']
  let strips: BoardFile['board']['strips']
  try {
    strips = rowStrips(json.cols as number, json.rows as number, h => holeExists(settings, h))
  } catch {
    strips = rowStrips(json.cols as number, json.rows as number)
  }
  return { ...shaped, board: { ...shaped.board, strips } }
}

const COPPER_ERROR = 'copper: must be pads or strips'
const PAPER_ERROR = 'paper: must be letter or a4'

const PRESET_ERROR = `preset: must be one of ${PRESET_IDS.join(', ')}`

/**
 * `POST /api/boards`, owned by `ownerId`: `{ board }` imports; `{ name, cols, rows, type }` creates an
 * empty board; `{ name, preset }` one from a preset (`custom` is the size fields again).
 * `fits` is asked with the new board's stored size before it is made (403 when it would not fit).
 *
 * An imported board must also pass the write rules (core/writeRules.ts: every pin named, by a
 * name its footprint has, on the board; classes that exist), unless the body says
 * `"lenient": true`: the app's Import button and `wirebender import` do, so a file a person
 * kept from before the rules imports as it did. Answers `{ id, head }`.
 *
 * `tags` (optional) are the new board's tags, held to the rules of `PUT .../tags` for `who`
 * (utils/tags.ts); a refused list makes no board.
 *
 * The board starts private in a premium account, viewable by link in any other
 * (`newBoardVisibility`); in public mode the answer says which, as `visibility`.
 */
export function createOrImport(
  db: Db, text: string, author = AUTHOR, ownerId = 'local', tokenId: string | null = null, fits: (bytes: number) => ApiResult | null = () => null,
  who: Who = { kind: 'anonymous' }
): ApiResult {
  const p = parseBody(text)
  if (!p.ok) return p.result
  const { json } = p
  const importing = 'board' in json
  if (!importing && (typeof json.name !== 'string' || json.name.trim() === '')) return invalid('name: must be a non-empty string')
  const fromPreset = !importing && 'preset' in json && json.preset !== 'custom'
  // The bench sheet's paper for a new board (the app sends the browser's; left out: letter). An
  // imported board says its own in `bench.paper`.
  if (!importing && 'paper' in json && !isPaper(json.paper)) return invalid(PAPER_ERROR)
  let source: unknown
  if (importing) source = json.board
  else if (fromPreset) {
    source = typeof json.preset === 'string' ? presetBoard(json.preset, json.name as string) : null
    if (!source) return invalid(PRESET_ERROR)
  } else {
    if ('copper' in json && json.copper !== 'pads' && json.copper !== 'strips') return invalid(COPPER_ERROR)
    source = emptyBoard(json)
  }
  const parsed = parseBoard(source)
  if (!parsed.ok) return invalid(...parsed.errors)
  if (!importing && isPaper(json.paper)) parsed.board = setPaper(parsed.board, json.paper)
  if (importing && json.lenient !== true) {
    const { refused } = judgeWrite(parsed.board)
    if (refused.length) return invalid(...refused)
  }
  const big = boardTooLarge(parsed.board)
  if (big) return big
  const tags = 'tags' in json ? judgeTags(who, json.tags, []) : null
  if (tags && !tags.ok) return { status: tags.status, body: tags.body }
  // Stored twice: the board and its first revision (the account's storage ceiling, utils/limits.ts).
  const full = fits(2 * boardBytes(parsed.board))
  if (full) return full
  // The tags go in with the board, in one transaction: never a board without the tags it was made with.
  const visibility = newBoardVisibility(who)
  const made = createBoard(db, parsed.board, importing ? 'import' : 'create', author, ownerId, ownerId, undefined, tokenId, tags?.ok ? tags.tags : [], visibility)
  // From a preset not yet checked against a real board: the answer says so, for a script or an assistant to pass on.
  const preset = fromPreset ? BOARD_PRESETS.find(x => x.id === json.preset) : undefined
  const note = preset ? unverifiedNote(preset) : null
  // Local mode has no sharing to describe.
  return ok({ id: made.id, head: made.head, ...(who.kind === 'user' ? { visibility } : {}), ...(note ? { note } : {}) })
}

/**
 * `who`'s "Shared with me": the boards they opened by link, most recently opened first, each
 * as the board read would answer them now (`access`, with the link passwords this session has
 * entered). A link that no longer opens for them (private, trashed, its owner gone) is not
 * listed. A link whose password is not entered stays, so the person can find it again and
 * enter the password (a session's unlock ends with the session), but as `locked`: no name,
 * no owner, no role, exactly what `GET /api/boards/<link>` gives away (401). Otherwise the role
 * is the one they have, and the owner's name is the one that role may see (utils/whoSees.ts).
 */
export function listShared(db: Db, who: Who, unlocked: readonly string[] = []): SharedInfo[] {
  if (who.kind === 'anonymous') return []
  const list: SharedInfo[] = []
  for (const v of sharedVisits(db, who.userId)) {
    const a = access(db, who, v.key, unlocked)
    if (!a.ok) {
      if (a.status === 401) list.push({ key: v.key, name: null, owner: null, role: 'locked', lastOpened: v.lastOpened })
      continue
    }
    // A link never gives the owner's role, and the owner's own boards are not in this list.
    if (a.role === 'owner') continue
    const name = getBoardRow(db, a.boardId)?.name ?? null
    list.push({ key: v.key, name, owner: ownerShown(db, viewerOf(who, a.role), a.boardId)?.name ?? null, role: a.role, lastOpened: v.lastOpened })
  }
  return list
}

/** An asker given as an account id (tests, the local user): that account, with no token. */
const askerOf = (asker: Who | string): Who => typeof asker !== 'string'
  ? asker
  : asker === 'local' ? { kind: 'local', userId: 'local', author: AUTHOR } : { kind: 'user', userId: asker, author: '', isAdmin: false, isPremium: false }

/**
 * `GET /api/boards?list=`: the asker's own boards (`mine`, the default), those in their `trash`, or the boards
 * `shared` with them (`listShared`; `unlocked` is the session's entered link passwords).
 */
export function listBoardsResponse(db: Db, asker: Who | string = 'local', list: unknown = 'mine', unlocked: readonly string[] = []): ApiResult {
  const who = askerOf(asker)
  if (who.kind === 'anonymous') return ok([])
  if (list === 'mine' || list === 'trash') return ok(listBoards(db, who.userId, list))
  if (list === 'shared') return ok(listShared(db, who, unlocked))
  return invalid('list: must be mine, shared or trash')
}

/**
 * Which board a route is asked about, and by whom: `key` is the board id or its share link
 * id, `unlocked` the link ids whose password the session has entered.
 */
export interface BoardRequest { key: string, who: Who, unlocked?: readonly string[] }

type Granted = Access & { ok: true }

/**
 * The access step every board route takes: `fn` runs on the board `req` names only if the
 * asker's role allows `need`. Otherwise the same 404 as an unknown board, 401
 * `{ password: true }` for a link whose password the session has not entered, or 403 for a
 * signed-out visitor on an edit link asking to edit.
 */
export function withAccess<R>(db: Db, req: BoardRequest, need: Role, fn: (a: Granted) => R): R | ApiResult {
  const a = access(db, req.who, req.key, req.unlocked ?? [])
  return refusalOf(a, need) ?? fn(a as Granted)
}

/** What to answer for access `a` when `need` is asked for; null when it is allowed. */
function refusalOf(a: Access, need: Role): ApiResult | null {
  if (!a.ok) return a.status === 401 ? { status: 401, body: { password: true } } : notFound()
  if (allows(a.role, need)) return null
  return a.signInToEdit && need === 'edit' ? { status: 403, body: { error: 'Sign in to edit.' } } : notFound()
}

/**
 * An owner-only route's access step: every refusal (unknown, someone else's, a link, a link
 * whose password is or isn't entered) is the plain 404 of an unknown board.
 */
export function withOwner<R>(db: Db, req: BoardRequest, fn: (a: Granted) => R): R | ApiResult {
  const a = access(db, req.who, req.key, req.unlocked ?? [])
  return a.ok && a.role === 'owner' ? fn(a) : notFound()
}

/** The owner-only access step alone, before a body is read: the plain 404, or null. */
export const ownerRefusal = (db: Db, req: BoardRequest): ApiResult | null => withOwner(db, req, () => null)

/** The access step alone, for a route that must refuse before it reads a body. */
export const accessRefusal = (db: Db, req: BoardRequest, need: Role): ApiResult | null =>
  refusalOf(access(db, req.who, req.key, req.unlocked ?? []), need)

/** Before a PUT's body is read: its refusal, or null. `putBoard` checks again. */
export const putRefusal = (db: Db, req: BoardRequest): ApiResult | null => accessRefusal(db, req, 'edit')
/** Before a PATCH's body is read: its refusal, or null. `renameBoard` checks again. */
export const renameRefusal = ownerRefusal

/** Who a board change is by. Only the owner or a signed-in editor gets this far. */
const authorOf = (who: Who): string => who.kind === 'anonymous' ? AUTHOR : who.author

/** The token a board change by `who` was made with, if any. */
const tokenIdOf = (who: Who): string | null => who.kind === 'anonymous' ? null : who.token?.id ?? null

/**
 * A board change by `who` went through: if it was made with a token, the token shows in the
 * board's presence for a while (spec §6). Nothing when the write closed the room (no peers).
 */
function written(room: Room, who: Who, revision: number): number {
  if (who.kind !== 'anonymous' && who.token) room.tokenActive(who.token)
  return revision
}

/**
 * `GET /api/boards/:key`: to anyone but the owner by board id, `id` is the key they used.
 * `owner` is the owner's name as the asker may see it (utils/whoSees.ts), or null: a visitor
 * who may only view gets the display name, never the account name. `visibility` is the owner's.
 */
export function getBoardResponse(db: Db, req: BoardRequest): ApiResult {
  return withAccess(db, req, 'view', (a) => {
    const stored = getBoard(db, a.boardId)
    if (!stored) return notFound()
    recordVisit(db, req.who, a, req.key)
    return ok({
      ...stored,
      id: a.viaLink ? req.key : a.boardId,
      role: a.role,
      signInToEdit: a.signInToEdit,
      owner: ownerShown(db, viewerOf(req.who, a.role), a.boardId),
      ...(a.role === 'owner' ? { visibility: getBoardRow(db, a.boardId)?.visibility } : {}),
      tags: tagsOf(db, a.boardId),
      forkedFrom: a.role === 'owner' ? forkedFrom(db, req, a.boardId) : null
    })
  })
}

/**
 * Where the owner's board was forked from, as they may reach it now: their own board by its
 * id, someone else's by the link the fork was made through, and only while that is still
 * the source's link (R12: a regenerate kills the old link for forkers too, and the new one
 * is never handed out); null if it is gone, trashed, or no longer viewable by them
 * (private, its owner deleted, a password they haven't entered).
 */
function forkedFrom(db: Db, req: BoardRequest, boardId: string): { key: string, name: string } | null {
  const fork = getBoardRow(db, boardId)
  const source = fork?.forkedFrom ? getBoardRow(db, fork.forkedFrom) : undefined
  if (!fork || !source || source.trashedAt !== null) return null
  const own = access(db, req.who, source.id, [])
  if (own.ok) return { key: source.id, name: source.name }
  const link = fork.forkedFromLink
  if (link === null || link !== source.linkId) return null
  return access(db, req.who, link, req.unlocked ?? []).ok ? { key: link, name: source.name } : null
}

function foundOr404(body: unknown): ApiResult {
  return body === null ? notFound() : ok(body)
}

/** Run `fn` on the board's live room; 404 when there is no such board. Never keeps the room. */
function withRoom(db: Db, id: string, fn: (room: Room) => ApiResult): ApiResult {
  const room = openRoom(db, id)
  return room ? fn(room) : notFound()
}

/**
 * `PUT /api/boards/:key`: `{ board, baseRevision? }`. A non-owner's board keeps its current name.
 *
 * The board must pass the write rules (core/writeRules.ts), except for a problem the stored
 * board already has: that one is let through and named in the answer's `warnings`, so a board
 * made before the rules can still be changed, and no write adds a new mistake to it.
 */
export function putBoard(db: Db, req: BoardRequest, text: string): ApiResult {
  return withAccess(db, req, 'edit', (a) => {
    const p = parseBody(text)
    if (!p.ok) return p.result
    const { board, baseRevision } = p.json
    if (baseRevision !== undefined && !Number.isInteger(baseRevision)) return invalid('baseRevision must be an integer')
    const parsed = parseBoard(board)
    if (!parsed.ok) return invalid(...parsed.errors)
    const big = boardTooLarge(parsed.board)
    if (big) return big
    return withRoom(db, a.boardId, (room) => {
      // Commit live edits still grouping first: they are part of the board the base is checked against.
      const head = room.flush()
      if (baseRevision !== undefined && baseRevision !== head) {
        room.dropIfEmpty()
        return { status: 409, body: { current: head } }
      }
      // Only the owner renames (spec §5): anyone else's board keeps the name it has now.
      const current = getBoard(db, a.boardId)!.board
      const { refused, kept } = judgeWrite(parsed.board, current)
      if (refused.length) {
        room.dropIfEmpty()
        return invalid(...refused)
      }
      const next = a.role === 'owner' ? parsed.board : { ...parsed.board, name: current.name }
      const revision = written(room, req.who, room.serverWrite(next, { author: authorOf(req.who), how: HOW, authorId: authorIdOf(req.who), tokenId: tokenIdOf(req.who) }))
      return ok(kept.length ? { revision, warnings: kept } : { revision })
    })
  })
}

/** `PATCH /api/boards/:id`: `{ name }`, a board change like any other; the owner's only. */
export function renameBoard(db: Db, req: BoardRequest, text: string): ApiResult {
  return withOwner(db, req, (a) => {
    const p = parseBody(text)
    if (!p.ok) return p.result
    const name = typeof p.json.name === 'string' ? p.json.name.trim() : ''
    if (name === '') return invalid('name: must be a non-empty string')
    return withRoom(db, a.boardId, (room) => {
      const current = getBoard(db, a.boardId)!.board
      return ok({ revision: written(room, req.who, room.serverWrite({ ...current, name }, { author: authorOf(req.who), how: HOW, authorId: authorIdOf(req.who), tokenId: tokenIdOf(req.who) })) })
    })
  })
}

/** Before a tags write's body is read: its refusal, or null. `setBoardTags` checks again. */
export const tagsRefusal = ownerRefusal

/**
 * `PUT /api/boards/:id/tags` `{ tags }`: the board's whole tag list, replaced; the owner's
 * only, by board id, like renaming. It makes no revision and is not a change of the board.
 * Reserved tags are the admin's (utils/tags.ts `judgeTags`). Answers `{ tags }`: the list now
 * on the board.
 *
 * `base` (optional) is the list the sender made its own from: the board's tags as it last read
 * them. When the board's tags are no longer that list, nothing is written and the answer is
 * `409` with `tags`, the list as it is, like a board write whose `baseRevision` is not the
 * head. The app's editor always sends it, so an editor that knows less than the server (it
 * never read the tags, or another tab or an assistant changed them) cannot replace tags it
 * never showed. Without `base` the list replaces whatever is there, for a token, an assistant
 * connection and a local script: they send a whole list and mean it. A browser's write
 * without `base` (`fromPage`: the request has an `Origin`; utils/tags.ts `tagsNeedBase`) is a
 * tab still running the editor of before 0.4.3: `428` with a message to reload the page,
 * and nothing written. The read, the comparison and the write are one synchronous step, so
 * nothing comes between them.
 */
export function setBoardTags(db: Db, req: BoardRequest, text: string, fromPage = false): ApiResult {
  return withOwner(db, req, (a) => {
    const p = parseBody(text)
    if (!p.ok) return p.result
    if (!('tags' in p.json)) return invalid('tags: must be a list of tags')
    if (!('base' in p.json) && tagsNeedBase(req.who, fromPage)) return { status: 428, body: { error: TAGS_RELOAD } }
    const current = tagsOf(db, a.boardId)
    if ('base' in p.json) {
      const base = baseTags(p.json.base)
      if (base === null) return invalid('base: must be the board\'s tags as you last read them (a list of tags)')
      if (base.join(' ') !== current.join(' ')) {
        return { status: 409, body: { error: 'The board\'s tags are no longer the list in `base`. `tags` here is the list now: redo your change on it and send it again with that list as `base`.', tags: current } }
      }
    }
    const judged = judgeTags(req.who, p.json.tags, current)
    if (!judged.ok) return { status: judged.status, body: judged.body }
    writeTags(db, a.boardId, judged.tags)
    return ok({ tags: tagsOf(db, a.boardId) })
  })
}

/** `GET /api/boards/:key/tags`: `{ tags }`, the board's tags alone, for anyone who may read the board (they are in its read too). */
export function getBoardTags(db: Db, req: BoardRequest): ApiResult {
  return withAccess(db, req, 'view', a => ok({ tags: tagsOf(db, a.boardId) }))
}

/** What the findings cannot say: a check that is switched off because the board gives it nothing to go on. */
function checkNotes(board: BoardFile, nets: number): string[] {
  if (nets < 2 || board.rules.adjacency.length) return []
  return ['No adjacency rule: different nets in neighbouring holes are all reported as harmless, and the bench sheet has no "must not beep" test. Give the supply and ground nets a class in `nets` and `netClasses`, and add { "classes": [<supply class>, <ground class>], "level": "supply" } to `rules.adjacency`.']
}

export function checkBoard(db: Db, req: BoardRequest): ApiResult {
  return withAccess(db, req, 'view', (a) => {
    const stored = getBoard(db, a.boardId)
    if (!stored) return notFound()
    const result = runCheck(stored.board)
    // The summary first: a reader that stops early has the line that matters.
    const notes = [...result.notes, ...checkNotes(stored.board, result.stats.nets)]
    return ok({ statsLine: statsLine(result.stats), stats: result.stats, ...(notes.length ? { notes } : {}), findings: result.findings, advisory: ADVISORY })
  })
}

/**
 * `GET /api/boards/:key/bench?flip=lr|tb&format=html|text|json`: the bench sheet, its bottom
 * overviews turned over left-right (the default) or top-bottom; any other `flip` is 422.
 * `format=text` is the same sheet as plain text without its drawings, `format=json` its model
 * (with that text as `text`);
 * any other `format` is 422.
 */
export function benchBoard(db: Db, req: BoardRequest, date?: string, flipParam: unknown = 'lr', format: unknown = 'html'): ApiResult {
  return withAccess(db, req, 'view', (a) => {
    const stored = getBoard(db, a.boardId)
    if (!stored) return notFound()
    const flip = parseFlip(flipParam)
    if (!flip) return invalid('flip: must be lr or tb')
    if (format !== 'html' && format !== 'text' && format !== 'json') return invalid('format: must be html, text or json')
    const sheetText = () => benchText(benchModel(stored.board), stored.board.board.type === 'breadboard')
    // The model, and the same text inside it for a caller that only reads JSON (the MCP tool).
    if (format === 'json') return ok({ ...benchModel(stored.board), text: sheetText(), advisory: ADVISORY })
    if (format === 'text')
      return ok(sheetText(), { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
    // Keyed by the key asked with: a link's ticks never tie it to the board id or to another link.
    const hash = tickKey(createHash('sha256').update(`${req.key}:${stored.head}`).digest('hex'))
    const r = benchResponse(stored.board, hash, date, flip)
    return ok(r.body, r.headers)
  })
}

export function downloadBoard(db: Db, req: BoardRequest): ApiResult {
  return withAccess(db, req, 'view', (a) => {
    const stored = getBoard(db, a.boardId)
    if (!stored) return notFound()
    const filename = `${fileStem(stored.name)}.wirebender.json`
    return ok(`${JSON.stringify(stored.board, null, 2)}\n`, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'content-disposition': `attachment; filename="${filename}"`
    })
  })
}

/**
 * `GET /api/boards/:key/thumbnail`: the top side, without labels, for the board lists. Kept
 * a minute by the browser only. The SVG may not run or load anything if opened on its own.
 */
export function thumbnailBoard(db: Db, req: BoardRequest): ApiResult {
  return withAccess(db, req, 'view', (a) => {
    const stored = getBoard(db, a.boardId)
    if (!stored) return notFound()
    // The export leaves out the namespace (it is inlined in HTML, and the bench sheet reads its
    // `<svg width=` prefix); an <img> renders nothing without it.
    const svg = boardOverviewSvg(stored.board, 'top', { title: false, labelSize: 0 }).replace(/^<svg /, '<svg xmlns="http://www.w3.org/2000/svg" ')
    return ok(svg, {
      'content-type': 'image/svg+xml; charset=utf-8',
      'cache-control': 'private, max-age=60',
      'x-content-type-options': 'nosniff',
      'content-security-policy': 'default-src \'none\'; style-src \'unsafe-inline\'; sandbox'
    })
  })
}

function change(db: Db, req: BoardRequest, step: (room: Room, author: string, authorId: string | null, tokenId: string | null) => number | null, reason: string): ApiResult {
  return withAccess(db, req, 'edit', a => withRoom(db, a.boardId, (room) => {
    const revision = step(room, authorOf(req.who), authorIdOf(req.who), tokenIdOf(req.who))
    return revision === null ? { status: 409, body: { reason } } : ok({ revision: written(room, req.who, revision) })
  }))
}

export const undoBoard = (db: Db, req: BoardRequest): ApiResult => change(db, req, (r, author, authorId, tokenId) => r.undo(author, authorId, tokenId), 'nothing to undo')
export const redoBoard = (db: Db, req: BoardRequest): ApiResult => change(db, req, (r, author, authorId, tokenId) => r.redo(author, authorId, tokenId), 'nothing to redo')

export function listRevisionsResponse(db: Db, req: BoardRequest): ApiResult {
  return withAccess(db, req, 'view', a => ok(listRevisions(db, a.boardId, authorsShown(db, viewerOf(req.who, a.role), a.boardId))))
}

/** A revision number from a URL segment, or `null` if it is not a positive integer. */
function revisionNumber(segment: string): number | null {
  return /^[1-9]\d{0,9}$/.test(segment) ? Number(segment) : null
}

export function getRevisionResponse(db: Db, req: BoardRequest, segment: string): ApiResult {
  return withAccess(db, req, 'view', (a) => {
    const n = revisionNumber(segment)
    return foundOr404(n === null ? null : getRevision(db, a.boardId, n)?.board ?? null)
  })
}

export function restoreRevision(db: Db, req: BoardRequest, segment: string): ApiResult {
  return withAccess(db, req, 'edit', (a) => {
    const n = revisionNumber(segment)
    const rev = n === null ? null : getRevision(db, a.boardId, n)
    if (n === null || !rev) return notFound()
    return withRoom(db, a.boardId, room => ok({ revision: written(room, req.who, room.serverWrite(rev.board as BoardFile, { author: authorOf(req.who), how: 'restore', target: n, authorId: authorIdOf(req.who), tokenId: tokenIdOf(req.who) })) }))
  })
}

/**
 * `GET /api/parts?search=&category=&footprint=`: the parts library (core/partsGuide.ts). Up to
 * four matching footprints in full, more as families; an unknown `footprint` is 404 with the
 * nearest ids, an unknown `category` 422.
 */
export function partsResponse(query: Record<string, unknown>): ApiResult {
  const str = (v: unknown) => (typeof v === 'string' ? v : undefined)
  const r = partsAnswer({ search: str(query.search), category: str(query.category), footprint: str(query.footprint) })
  if (!r.ok) return r.status === 404 ? { status: 404, body: { error: r.error } } : invalid(r.error)
  const { ok: _ok, ...body } = r
  return ok(body)
}

let jsonSchema: unknown

/** `GET /api/format`: the board format's short reference and an example; `?schema=1` adds the JSON Schema. */
export function formatResponse(withSchema: boolean): ApiResult {
  if (!withSchema) return ok(formatAnswer())
  jsonSchema ??= { title: 'WireBender board, wirebender/1', ...z.toJSONSchema(boardFileSchema, { io: 'input' }) }
  return ok({ ...formatAnswer(), schema: jsonSchema })
}
