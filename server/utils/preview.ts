// `GET /api/boards/:key/preview.png`: the picture a link preview shows (specs 2026-11-29 public
// board pages, 2026-12-01 preview picture). The board as a layout drawing (`export/previewSvg`),
// turned into a 1200 × 630 PNG by resvg. Its text is drawn with the one font in
// `server/assets/fonts/`, never a system font (the Docker image has none), so the picture is the
// same on every machine.
//
// Rendered PNGs are kept in memory by a hash of the board; a restart drops them.
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { renderAsync } from '@resvg/resvg-js'
import type { BoardFile } from '~core/schema'
import { PREVIEW_HEIGHT, PREVIEW_WIDTH } from '#shared/boardPage'
import { boardPreviewSvg, FONT_FAMILY, PREVIEW_BACKGROUND } from '../../export/previewSvg'
import type { Db } from '../db'
import { notFound, type ApiResult, type BoardRequest } from './api'
import { access } from './boardAccess'
import { getBoard, getBoardRow } from './boards'

/** Part of every cache key and ETag: change it when the drawing changes. */
const LOOK = 'v3'
const BACKGROUND = PREVIEW_BACKGROUND
/** A board with more holes gets the plain picture: the route is open to anyone with the link. */
export const MAX_PREVIEW_HOLES = 20_000
/** Rendered pictures kept in memory, newest first out last. */
export const PREVIEW_CACHE = 64

/** The font file, under `server/assets/` (Nitro bundles that folder into the built server). */
export const PREVIEW_FONT = 'fonts/IBMPlexSansCondensed-SemiBold.ttf'

/** Outside Nitro (tests, scripts run from the repository): the file itself. */
let loadFont: () => Promise<Uint8Array> | Uint8Array = () => readFileSync(path.resolve('server/assets', PREVIEW_FONT))
let fontFile: Promise<string> | null = null

/** Where the font's bytes come from; the server's plugin reads them from its bundled assets. */
export function usePreviewFont(load: () => Promise<Uint8Array> | Uint8Array): void {
  loadFont = load
  fontFile = null
}

/**
 * The font as a file resvg can open: its bytes written once to the system's temporary folder
 * (a built server holds the font inside its bundle, not as a file).
 */
function previewFontFile(): Promise<string> {
  if (!fontFile) {
    const job = (async () => {
      const bytes = await loadFont()
      if (!bytes || bytes.byteLength === 0) throw new Error('the preview font is missing')
      const file = path.join(mkdtempSync(path.join(os.tmpdir(), 'wirebender-font-')), path.basename(PREVIEW_FONT))
      writeFileSync(file, bytes)
      return file
    })()
    fontFile = job
    // A failure is tried again at the next picture, not kept.
    job.catch(() => {
      if (fontFile === job) fontFile = null
    })
  }
  return fontFile
}

const frame = (inner: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${PREVIEW_WIDTH}" height="${PREVIEW_HEIGHT}" viewBox="0 0 ${PREVIEW_WIDTH} ${PREVIEW_HEIGHT}">`
  + `<rect width="${PREVIEW_WIDTH}" height="${PREVIEW_HEIGHT}" fill="${BACKGROUND}"/>${inner}</svg>`

/** The board as a layout drawing: copper, parts by kind, labels, its name. */
export function previewSvg(board: BoardFile): string {
  return boardPreviewSvg(board, { width: PREVIEW_WIDTH, height: PREVIEW_HEIGHT })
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

/** An SVG as PNG bytes, its text in the bundled font; no system font is read. */
export async function renderPng(svg: string): Promise<Buffer> {
  const image = await renderAsync(svg, {
    font: { loadSystemFonts: false, fontFiles: [await previewFontFile()], defaultFontFamily: FONT_FAMILY, sansSerifFamily: FONT_FAMILY },
    fitTo: { mode: 'width', value: PREVIEW_WIDTH }
  })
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
