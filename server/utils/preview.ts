// `GET /api/boards/:key/preview.png`: the picture a link preview shows (specs 2026-11-29 public
// board pages, 2026-12-01 preview picture). The board as a layout drawing (`export/previewSvg`),
// turned into a 1200 × 630 PNG by resvg. Its text is drawn with the one font in
// `server/assets/fonts/`, never a system font (the Docker image has none), so the picture is the
// same on every machine.
//
// Rendered PNGs are kept in memory by a hash of the board; a restart drops them.
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { renderAsync } from '@resvg/resvg-js'
import type { BoardFile } from '~core/schema'
import { PREVIEW_HEIGHT, PREVIEW_WIDTH } from '#shared/boardPage'
import { boardPreviewSvg, FONT_FAMILY, PREVIEW_BACKGROUND, previewDrawable } from '../../export/previewSvg'
import type { Db } from '../db'
import { notFound, type ApiResult, type BoardRequest } from './api'
import { access } from './boardAccess'
import { getBoard, getBoardRow } from './boards'
import { previewMarkFor } from './previewMark'

/** Part of every cache key and ETag: change it when the drawing changes. */
const LOOK = 'v4'
const BACKGROUND = PREVIEW_BACKGROUND
/** A board with more holes gets the plain picture: the route is open to anyone with the link. */
export const MAX_PREVIEW_HOLES = 20_000
/** Rendered pictures kept in memory, newest first out last. */
export const PREVIEW_CACHE = 64

/** The font file, under `server/assets/` (Nitro bundles that folder into the built server). */
export const PREVIEW_FONT = 'fonts/IBMPlexSansCondensed-SemiBold.ttf'
/** The storage that folder is bundled as: the `baseName` of `nitro.serverAssets` in nuxt.config.ts. */
export const PREVIEW_ASSETS = 'assets:wirebender'

/** Outside Nitro (tests, scripts run from the repository): the file itself. */
let loadFont: () => Promise<Uint8Array> | Uint8Array = () => readFileSync(path.resolve('server/assets', PREVIEW_FONT))

/** The font's bytes and the copy of them resvg opens (it takes a path, never bytes). */
interface FontCopy { bytes: Buffer, dir: string, file: string }
let font: Promise<FontCopy> | null = null
/** Every folder made here, removed when the process ends or the font is put away. */
const made = new Set<string>()
const removeMade = () => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
  made.clear()
}
process.once('exit', removeMade)

/** Forget the font and remove its copy: the next picture loads it again. Tests call it when done. */
export function closePreviewFont(): void {
  font = null
  removeMade()
}

/** Where the font's bytes come from; the server's plugin reads them from its bundled assets. */
export function usePreviewFont(load: () => Promise<Uint8Array> | Uint8Array): void {
  loadFont = load
  closePreviewFont()
}

/** The copy as it is on disk now (`inode:size`), or null when it is not there or not whole. */
function copyState(f: FontCopy): string | null {
  try {
    const st = statSync(f.file)
    return st.isFile() && st.size === f.bytes.length ? `${st.ino}:${st.size}` : null
  } catch {
    return null
  }
}

/** Writes the copy again if it is gone or damaged (someone cleaned the temporary folder); its state after. */
function restoreCopy(f: FontCopy): string {
  const state = copyState(f)
  if (state) return state
  mkdirSync(f.dir, { recursive: true })
  made.add(f.dir)
  writeFileSync(f.file, f.bytes)
  const now = copyState(f)
  if (!now) throw new Error('the preview font cannot be written')
  return now
}

type Options = NonNullable<Parameters<typeof renderAsync>[1]>

/**
 * Renders with the font's copy, and only gives a picture the font was there for: the copy is
 * checked (and written again if missing) before the render, and must be the same file after it.
 * If it changed meanwhile the render is thrown away and done once more.
 */
async function renderWith(f: FontCopy, svg: string, options: Options = {}): Promise<Buffer> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const before = restoreCopy(f)
    const image = await renderAsync(svg, { ...options, font: { loadSystemFonts: false, fontFiles: [f.file], defaultFontFamily: FONT_FAMILY, sansSerifFamily: FONT_FAMILY } })
    if (copyState(f) === before) return image.asPng()
  }
  throw new Error('the preview font went missing while the picture was drawn')
}

const PROBE = (text: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="24">${text}</svg>`

/**
 * The font, once it is proven that the renderer draws text with it: a small probe rendered with
 * and without its text must differ. No picture is rendered, kept or served without that proof;
 * a failure is tried again at the next picture, not remembered.
 */
function previewFont(): Promise<FontCopy> {
  if (!font) {
    const job = (async () => {
      const loaded = await loadFont()
      if (!loaded || loaded.byteLength === 0) throw new Error('the preview font is missing')
      const dir = mkdtempSync(path.join(os.tmpdir(), 'wirebender-font-'))
      made.add(dir)
      const f: FontCopy = { bytes: Buffer.from(loaded), dir, file: path.join(dir, path.basename(PREVIEW_FONT)) }
      try {
        const drawn = await renderWith(f, PROBE('<text x="2" y="18" font-size="16">R1</text>'))
        if (drawn.equals(await renderWith(f, PROBE('')))) throw new Error('the preview font draws no text')
      } catch (e) {
        rmSync(dir, { recursive: true, force: true })
        made.delete(dir)
        throw e
      }
      return f
    })()
    font = job
    job.catch(() => {
      if (font === job) font = null
    })
  }
  return font
}

const frame = (inner: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${PREVIEW_WIDTH}" height="${PREVIEW_HEIGHT}" viewBox="0 0 ${PREVIEW_WIDTH} ${PREVIEW_HEIGHT}">`
  + `<rect width="${PREVIEW_WIDTH}" height="${PREVIEW_HEIGHT}" fill="${BACKGROUND}"/>${inner}</svg>`

/**
 * False for a board too large to draw here: the picture is built on the server's one thread, for
 * anyone with the link, so its cost has a ceiling whatever the board holds (the limits are in
 * `export/previewSvg.ts`; the drawing itself reads at most `TEXT_MAX` of any text).
 */
export const drawable = (board: BoardFile): boolean =>
  board.board.cols * board.board.rows <= MAX_PREVIEW_HOLES && previewDrawable(board)

/**
 * The board as a layout drawing: copper, parts by kind, labels, its name, and `mark` in the
 * caption when there is one; the plain picture when it is too large (it has no caption, so no mark).
 */
export function previewSvg(board: BoardFile, mark: string | null = null): string {
  if (!drawable(board)) return PLAIN_SVG
  return boardPreviewSvg(board, { width: PREVIEW_WIDTH, height: PREVIEW_HEIGHT }, { mark })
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

/**
 * Elements no drawing made here holds; resvg would load a local file named by an `<image>`. Text
 * from a board cannot spell one: every `<` in it is escaped.
 */
const FORBIDDEN = /<\s*(image|feImage|use|foreignObject|script|style)\b/i

/**
 * An SVG as PNG bytes, its text in the bundled font; no system font is read. Refuses an SVG that
 * could make the renderer read anything else (an image, a reference, a stylesheet).
 */
export async function renderPng(svg: string): Promise<Buffer> {
  if (FORBIDDEN.test(svg)) throw new Error('the preview drawing holds an element it must not')
  return await renderWith(await previewFont(), svg, { fitTo: { mode: 'width', value: PREVIEW_WIDTH } })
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
 *
 * The caption carries the server's mark when the board's owner is not premium (`previewMarkFor`).
 * The mark's text is part of the cache key and of the ETag, so the picture with it and the one
 * without are two pictures: an owner who becomes premium, or stops being, gets the other one at
 * the next request, and a `304` is never answered across that change. The padlock and the plain
 * picture show nothing of a board and carry no mark.
 */
export async function previewBoard(db: Db, req: BoardRequest, ifNoneMatch?: string, env: Record<string, string | undefined> = process.env): Promise<ApiResult> {
  const a = access(db, req.who, req.key, req.unlocked ?? [])
  if (!a.ok) return a.status === 401 ? await answer('locked', `locked:${req.key}`, () => LOCKED_SVG, PRIVATE, ifNoneMatch) : notFound()
  const stored = getBoard(db, a.boardId)
  const row = getBoardRow(db, a.boardId)
  if (!stored || !row) return notFound()
  const cache = a.viaLink && row.passwordHash === null ? PUBLIC : PRIVATE
  if (!drawable(stored.board)) return await answer('plain', `plain:${req.key}`, () => PLAIN_SVG, cache, ifNoneMatch)
  const hash = sha(JSON.stringify(stored.board))
  const mark = previewMarkFor(db, row.ownerId, env)
  // No mark: the key and the tag are as they were. A mark cannot be taken for part of a hash (hex, no colon after it).
  const marked = mark === null ? '' : `:mark:${mark}`
  return await answer(`${LOOK}:${hash}${marked}`, `${req.key}:${hash}${marked}`, () => previewSvg(stored.board, mark), cache, ifNoneMatch)
}
