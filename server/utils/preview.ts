// `GET /api/boards/:key/preview.png`: the picture a link preview shows (spec 2026-11-29 public
// board pages). The board's top side, drawn by the bench sheet's SVG export and turned into a
// 1200 × 630 PNG by resvg. It holds no text: the server may have no font (the Docker image has
// none), and the picture then looks the same on every machine.
//
// Rendered PNGs are kept in memory by a hash of the board; a restart drops them.
import { createHash } from 'node:crypto'
import { renderAsync } from '@resvg/resvg-js'
import type { BoardFile } from '~core/schema'
import { PREVIEW_HEIGHT, PREVIEW_WIDTH } from '#shared/boardPage'
import { boardOverviewSvg } from '../../export/svg'
import type { Db } from '../db'
import { notFound, type ApiResult, type BoardRequest } from './api'
import { access } from './boardAccess'
import { getBoard, getBoardRow } from './boards'

/** Part of every cache key and ETag: change it when the drawing changes. */
const LOOK = 'v1'
const BACKGROUND = '#dfe7e2'
/** Free space around the board, px. */
const MARGIN = 36
/** The largest scale, px per mm, so a 2 × 2 board is not drawn as four giant holes. */
const MAX_PX_PER_MM = 24
/** A board with more holes gets the plain picture: the route is open to anyone with the link. */
export const MAX_PREVIEW_HOLES = 20_000
/** Rendered pictures kept in memory, newest first out last. */
export const PREVIEW_CACHE = 64

const frame = (inner: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${PREVIEW_WIDTH}" height="${PREVIEW_HEIGHT}" viewBox="0 0 ${PREVIEW_WIDTH} ${PREVIEW_HEIGHT}">`
  + `<rect width="${PREVIEW_WIDTH}" height="${PREVIEW_HEIGHT}" fill="${BACKGROUND}"/>${inner}</svg>`

/** The board's top side, without any text, centred on the preview's background. */
export function previewSvg(board: BoardFile): string {
  // Text content is escaped by the export, so a `<text>` element never holds a `<`.
  const drawing = boardOverviewSvg(board, 'top', { title: false, labelSize: 0 }).replace(/<text\b[^>]*>[^<]*<\/text>/g, '')
  const m = /^<svg width="[^"]*" height="[^"]*" viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(drawing)
  if (!m) return PLAIN_SVG
  const w = Number(m[1])
  const h = Number(m[2])
  const scale = Math.min((PREVIEW_WIDTH - 2 * MARGIN) / w, (PREVIEW_HEIGHT - 2 * MARGIN) / h, MAX_PX_PER_MM)
  const pw = w * scale
  const ph = h * scale
  const at = `x="${((PREVIEW_WIDTH - pw) / 2).toFixed(1)}" y="${((PREVIEW_HEIGHT - ph) / 2).toFixed(1)}" width="${pw.toFixed(1)}" height="${ph.toFixed(1)}"`
  return frame(drawing.replace(m[0], `<svg ${at} viewBox="0 0 ${m[1]} ${m[2]}"`))
}

const CX = PREVIEW_WIDTH / 2
const CY = PREVIEW_HEIGHT / 2

/** A padlock: the picture of a link whose password has not been entered. */
export const LOCKED_SVG = frame(
  `<path d="M ${CX - 60} ${CY - 20} v -50 a 60 60 0 0 1 120 0 v 50" fill="none" stroke="#5b6a62" stroke-width="26"/>`
  + `<rect x="${CX - 105}" y="${CY - 20}" width="210" height="160" rx="18" fill="#5b6a62"/>`
  + `<circle cx="${CX}" cy="${CY + 50}" r="20" fill="${BACKGROUND}"/><rect x="${CX - 8}" y="${CY + 55}" width="16" height="45" rx="6" fill="${BACKGROUND}"/>`
)

/** A blank board: the picture of a board too large to draw here. */
export const PLAIN_SVG = frame(
  `<rect x="${CX - 300}" y="${CY - 200}" width="600" height="400" rx="14" fill="#f4f8f5" stroke="#9fb5a6" stroke-width="3"/>`
  + Array.from({ length: 5 * 8 }, (_, i) => `<circle cx="${CX - 245 + (i % 8) * 70}" cy="${CY - 140 + Math.floor(i / 8) * 70}" r="9" fill="#ffffff" stroke="#8a968f" stroke-width="3"/>`).join('')
)

/** An SVG as PNG bytes. No font is loaded: the drawings hold no text. */
export async function renderPng(svg: string): Promise<Buffer> {
  const image = await renderAsync(svg, { font: { loadSystemFonts: false }, fitTo: { mode: 'width', value: PREVIEW_WIDTH } })
  return image.asPng()
}

const sha = (s: string): string => createHash('sha256').update(s).digest('hex')

const done = new Map<string, Buffer>()
const running = new Map<string, Promise<Buffer>>()
let renders = 0

/** Tests only: forget the rendered pictures; how many were rendered since the last call. */
export function resetPreviews(): number {
  const n = renders
  renders = 0
  done.clear()
  running.clear()
  return n
}

/** The PNG for `key`, rendered once however many ask at the same time. */
async function pngOf(key: string, svg: () => string): Promise<Buffer> {
  const hit = done.get(key)
  if (hit) {
    // Asked for again: the last to be dropped.
    done.delete(key)
    done.set(key, hit)
    return hit
  }
  let job = running.get(key)
  if (!job) {
    renders++
    job = renderPng(svg()).then((png) => {
      done.set(key, png)
      if (done.size > PREVIEW_CACHE) done.delete(done.keys().next().value!)
      return png
    }).finally(() => running.delete(key))
    running.set(key, job)
  }
  return await job
}

const PUBLIC = 'public, max-age=300'
const PRIVATE = 'private, no-cache'

/** True when an `If-None-Match` header names `etag` (weak or strong) or `*`. */
function sameTag(header: string | undefined, etag: string): boolean {
  if (!header) return false
  return header.split(',').map(t => t.trim().replace(/^W\//, '')).some(t => t === etag || t === '*')
}

async function answer(key: string, tagOf: string, svg: () => string, cache: string, ifNoneMatch: string | undefined): Promise<ApiResult> {
  const etag = `"${sha(`${LOOK}:${tagOf}`).slice(0, 32)}"`
  const headers = { 'cache-control': cache, etag, 'x-content-type-options': 'nosniff' }
  if (sameTag(ifNoneMatch, etag)) return { status: 304, body: '', headers }
  return { status: 200, body: await pngOf(key, svg), headers: { ...headers, 'content-type': 'image/png' } }
}

/**
 * The preview of the board `req` names; needs view, like the thumbnail: an unknown key, a
 * private or trashed link and someone else's board id are the same 404. A link whose password
 * this session has not entered gets the padlock, never the board. `ifNoneMatch` is the
 * request's header: a picture the asker already has is `304`, with nothing rendered.
 *
 * Only a link without a password may be kept by shared caches; the ETag is made from the key
 * asked with, so a link's never matches the board id's.
 */
export async function previewBoard(db: Db, req: BoardRequest, ifNoneMatch?: string): Promise<ApiResult> {
  const a = access(db, req.who, req.key, req.unlocked ?? [])
  if (!a.ok) return a.status === 401 ? await answer('locked', `locked:${req.key}`, () => LOCKED_SVG, PRIVATE, ifNoneMatch) : notFound()
  const stored = getBoard(db, a.boardId)
  const row = getBoardRow(db, a.boardId)
  if (!stored || !row) return notFound()
  const cache = a.viaLink && row.passwordHash === null ? PUBLIC : PRIVATE
  const { cols, rows } = stored.board.board
  if (cols * rows > MAX_PREVIEW_HOLES) return await answer('plain', `plain:${req.key}`, () => PLAIN_SVG, cache, ifNoneMatch)
  const hash = sha(JSON.stringify(stored.board))
  return await answer(`${LOOK}:${hash}`, `${req.key}:${hash}`, () => previewSvg(stored.board), cache, ifNoneMatch)
}
