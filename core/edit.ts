import type { BoardFile, Side, Trail, Wire } from './schema'
import { holeKey, holeName, parseHole, straightRun, walkHoles, type Hole } from './holes'
import { placePart } from './footprints'
import { buildConnectivity } from './connectivity'
import { holeExists } from './boardShape'
import { stripIndex } from './strips'
import { blockedReasons } from './features'
import { underFlatBody, wireEndRefusal } from './wireEnds'

/**
 * What the pencil is drawing: a trail, or a wire (`jumper`: `trailId` is then the wire's id): a
 * breadboard's jumper, or a wire link on the parts side of a one-sided board. A wire needs two
 * points to exist, so until the second click its first hole is kept here as `start` and the
 * board is unchanged.
 */
export interface Drawing { trailId: string, side: Side, jumper?: true, start?: string }
export type EditResult = { ok: true, board: BoardFile, drawing: Drawing | null } | { ok: false, reason: string }

const fail = (reason: string): EditResult => ({ ok: false, reason })

/** First unused trail id: "T1", "T2", ... */
export function nextTrailId(board: BoardFile): string {
  const used = new Set(board.trails.map(t => t.id))
  let n = 1
  while (used.has(`T${n}`)) n++
  return `T${n}`
}

/** Every hole a trail passes over, in order, corners not repeated. */
const expand = (points: string[]): Hole[] => walkHoles(points.map(parseHole))

const trailPasses = (t: Trail, h: Hole) => expand(t.points).some(x => holeKey(x) === holeKey(h))

function withTrails(board: BoardFile, trails: Trail[]): BoardFile {
  return { ...board, trails }
}

function hasLead(board: BoardFile, h: Hole): boolean {
  const k = holeKey(h)
  return board.parts.some(p => placePart(p).pins.some(pin => holeKey(pin.hole) === k))
}

/** Another trail on this side passes the hole, or a wire (either side: the end goes through the hole) ends there. */
function hasOtherTrace(board: BoardFile, side: Side, h: Hole, exceptTrailId: string | null): boolean {
  if (board.trails.some(t => t.side === side && t.id !== exceptTrailId && trailPasses(t, h))) return true
  const name = holeName(h)
  return board.wires.some(w => (w.points[0] === name || w.points[w.points.length - 1] === name))
}

/** The hole the drawing goes on from (its last point), or null when it is gone. */
export function drawingEnd(board: BoardFile, d: Drawing): string | null {
  if (d.jumper) {
    if (d.start) return d.start
    const w = board.wires.find(x => x.id === d.trailId)
    return w ? w.points[w.points.length - 1]! : null
  }
  const t = board.trails.find(x => x.id === d.trailId)
  return t && t.points.length ? t.points[t.points.length - 1]! : null
}

const NO_SOLDER = 'A breadboard has no solder: the pencil draws jumpers.'

/**
 * A bare trail on a side with no pads can never be soldered. The pencil draws a wire link there
 * instead (`pencilClick`), so this is only said to a trail already being drawn on that side.
 */
export const NO_TOP_TRAIL = 'This board has no pads on the top side, so no trail can be soldered there. A link on the parts side is a wire: click a top-side hole with the Pencil to start one.'

/** True where the pencil draws a wire link, not a trail: the parts side of a one-sided board (a stripboard is one). */
export const drawsLink = (board: BoardFile, side: Side): boolean => board.board.type === 'one-sided' && side === 'top'

function rejection(board: BoardFile, side: Side, h: Hole): string | null {
  const name = holeName(h)
  // Outside the grid, or a hole the board's shape removed. (A straight run between two holes the
  // board has never crosses a missing one, so the clicked points are all there is to check.)
  if (!holeExists(board.board, h)) return `Hole ${name} is off the board.`
  const k = holeKey(h)
  const why = blockedReasons(board.board, x => holeExists(board.board, x)).get(k)
  if (why !== undefined) return `Hole ${name} is blocked: ${why}`
  if (side === 'top') {
    if (board.board.type === 'one-sided') return NO_TOP_TRAIL
    for (const p of board.parts) {
      if (placePart(p).bodyHoles.some(x => holeKey(x) === k)) return `Hole ${name} is under ${p.ref}`
    }
  }
  return null
}

const addJoint = (t: Trail, name: string): Trail =>
  t.joints.includes(name) ? t : { ...t, joints: [...t.joints, name] }

const isEnd = (t: Trail, name: string) => t.points[0] === name || t.points[t.points.length - 1] === name

/** The pencil landed on other trails at `name`: they get the joint too (spec §9b, the tool adds it). */
function jointOthers(trails: Trail[], side: Side, h: Hole, exceptId: string): Trail[] {
  const name = holeName(h)
  return trails.map(t => (t.side === side && t.id !== exceptId && !isEnd(t, name) && trailPasses(t, h) ? addJoint(t, name) : t))
}

/**
 * Joints for the leads a new straight run passes over (ends excluded): a lead of the
 * trail's net, or the first lead with a net when the trail has none yet. A lead of
 * another net gets none (the check reports the short); NC leads never get one.
 */
function leadJoints(board: BoardFile, t: Trail, from: Hole, to: Hole): Trail {
  const nets = buildConnectivity(board).groups.find(g => g.conductors.some(c => c.kind === 'trail' && c.id === t.id))?.nets ?? []
  if (nets.length > 1) return t // already shorted: don't add more
  let net: string | null = nets[0] ?? null
  const netsAt = new Map<string, string[]>()
  for (const p of board.parts)
    for (const pin of placePart(p).pins)
      if (pin.net !== null) netsAt.set(holeKey(pin.hole), [...(netsAt.get(holeKey(pin.hole)) ?? []), pin.net])
  let out = t
  for (const h of straightRun(from, to).slice(1, -1)) {
    const here = netsAt.get(holeKey(h))
    if (!here) continue
    if (net === null) net = here[0]!
    if (here.includes(net)) out = addJoint(out, holeName(h))
  }
  return out
}

/**
 * The pencil on a soldered board. On a side with pads it draws a bare trail. On the parts side of
 * a one-sided board (a stripboard, a one-sided perfboard) there are no pads, and what is built
 * there is a wire link: `linkClick`.
 */
export function pencilClick(board: BoardFile, side: Side, hole: Hole, drawing: Drawing | null): EditResult {
  if (board.board.type === 'breadboard') return fail(NO_SOLDER)
  if (drawsLink(board, side) && (!drawing || drawing.jumper)) return linkClick(board, hole, drawing)
  const reason = rejection(board, side, hole)
  if (reason) return fail(reason)
  const name = holeName(hole)

  if (!drawing) {
    const id = nextTrailId(board)
    const t: Trail = { id, side, points: [name], joints: [] }
    const traced = hasOtherTrace(board, side, hole, id)
    const joint = hasLead(board, hole) || traced
    const others = traced ? jointOthers(board.trails, side, hole, id) : board.trails
    return { ok: true, board: withTrails(board, [...others, joint ? addJoint(t, name) : t]), drawing: { trailId: id, side } }
  }

  const cur = board.trails.find(t => t.id === drawing.trailId)
  if (!cur) return fail(`Trail ${drawing.trailId} no longer exists.`)
  const last = cur.points[cur.points.length - 1]!
  if (last === name) {
    const trails = cur.points.length < 2
      ? board.trails.filter(t => t.id !== cur.id)
      : board.trails
    return { ok: true, board: withTrails(board, trails), drawing: null }
  }
  const lh = parseHole(last)
  if (lh.col !== hole.col && lh.row !== hole.row) {
    return fail('Trails run along a row or a column: click a hole in the same row or column.')
  }
  const traced = hasOtherTrace(board, side, hole, cur.id)
  let next: Trail = leadJoints(board, { ...cur, points: [...cur.points, name] }, lh, hole)
  if (traced || hasLead(board, hole)) next = addJoint(next, name)
  const others = traced ? jointOthers(board.trails, side, hole, cur.id) : board.trails
  return {
    ok: true,
    board: withTrails(board, others.map(t => (t.id === cur.id ? next : t))),
    drawing: traced ? null : drawing
  }
}

/** First unused wire id: "W1", "W2", ... (trail and wire ids are unique together). */
export function nextWireId(board: BoardFile): string {
  const used = new Set([...board.wires.map(w => w.id), ...board.trails.map(t => t.id)])
  let n = 1
  while (used.has(`W${n}`)) n++
  return `W${n}`
}

/**
 * How a drawn wire is named and held. `link`: a soldered board's wire link, whose end is held to
 * `wireEndRefusal` (when the wire starts, and when it ends: a hole clicked on the way may be a
 * corner, which is not in the hole at all) and whose path may not pass a hole twice. A
 * breadboard's jumper has neither rule (as before).
 */
interface WireRules { noun: string, straight: string, link: boolean }

/**
 * A laid insulated wire on the top, drawn click by click: the first click picks the start
 * (nothing changes yet), each further click adds a corner along a row or a column, and clicking
 * the last hole again ends it.
 */
function wireClick(board: BoardFile, hole: Hole, drawing: Drawing | null, rules: WireRules): EditResult {
  const name = holeName(hole)
  if (!holeExists(board.board, hole)) return fail(`Hole ${name} is off the board.`)
  const why = blockedReasons(board.board, x => holeExists(board.board, x)).get(holeKey(hole))
  if (why !== undefined) return fail(`Hole ${name} is blocked: ${why}`)
  if (!drawing) {
    const no = rules.link ? underFlatBody(board, hole) ?? wireEndRefusal(board, hole, null) : null
    if (no) return fail(no)
    return { ok: true, board, drawing: { trailId: nextWireId(board), side: 'top', jumper: true, start: name } }
  }
  const last = drawingEnd(board, drawing)
  if (last === null) return fail(`${rules.noun} ${drawing.trailId} no longer exists.`)
  if (last === name) {
    // The last hole again: done. A link that exists must be able to end here.
    const no = rules.link && !drawing.start ? wireEndRefusal(board, hole, drawing.trailId) : null
    if (no) return fail(`${no} Click on to that hole, or press Esc to end the wire at its last good hole.`)
    return { ok: true, board, drawing: null }
  }
  const lh = parseHole(last)
  if (lh.col !== hole.col && lh.row !== hole.row) return fail(rules.straight)
  if (rules.link) {
    // Nowhere under a part that sits flat on the board: not this hole, nor on the way to it.
    for (const h of straightRun(lh, hole).slice(1)) {
      const flat = underFlatBody(board, h)
      if (flat) return fail(flat)
    }
    // Its two ends are two holes, and it never lies over a hole of its own twice.
    const path = drawing.start ? [parseHole(drawing.start)] : expand(board.wires.find(w => w.id === drawing.trailId)!.points)
    const had = new Set(path.map(holeKey))
    const again = straightRun(lh, hole).slice(1).find(h => had.has(holeKey(h)))
    if (again) {
      return fail(holeKey(again) === holeKey(path[0]!)
        ? `A wire link can't come back to ${holeName(again)}, where it starts: its two ends are two different holes.`
        : `A wire link can't pass ${holeName(again)} twice: end it, or take another way.`)
    }
  }
  if (drawing.start) {
    // The id is taken now, on the board as it is: another edit since the first click may have used it.
    const w: Wire = { id: nextWireId(board), kind: 'laid', side: 'top', points: [drawing.start, name], bareSegments: [], joints: [] }
    return { ok: true, board: { ...board, wires: [...board.wires, w] }, drawing: { trailId: w.id, side: 'top', jumper: true } }
  }
  const wires = board.wires.map(w => (w.id === drawing.trailId ? { ...w, points: [...w.points, name] } : w))
  return { ok: true, board: { ...board, wires }, drawing }
}

const JUMPER: WireRules = {
  noun: 'Jumper',
  straight: 'Jumpers run along a row or a column here: click a hole in the same row or column.',
  link: false
}

const LINK: WireRules = {
  noun: 'Wire',
  straight: 'A wire link runs along a row or a column: click a hole in the same row or column.',
  link: true
}

/**
 * The pencil on a breadboard: a jumper, a laid insulated wire on the top whose ends plug in.
 * Holes under a part's body are fine: a jumper end goes in beside the legs as on the bench.
 */
export function jumperClick(board: BoardFile, hole: Hole, drawing: Drawing | null): EditResult {
  return wireClick(board, hole, drawing, JUMPER)
}

/**
 * The pencil on the parts side of a one-sided board: a wire link, a laid insulated wire on the
 * top whose ends go down through two holes and are soldered underneath (to the strip there, or
 * to the pad a bottom trail can pick up). Drawn like a jumper.
 *
 * The Pencil refuses only what the check calls an error for the wire, and what is no wire at
 * all. An END (the first hole, and the hole the wire ends on) needs a hole of its own: not one
 * holding a part's leg or another wire's end (`wireEndRefusal`, the check's "two in one hole").
 * A CORNER is not in its hole: it may be anywhere on the board that is not blocked. No part of
 * the wire goes under a part that sits flat on the board (`underFlatBody`, the check's "under a
 * body" error). The path never passes a hole twice, so the two ends are two holes. Everything
 * else is drawn and left to the check to report: an end in a cut hole, a wire under a chip or a
 * part on two leads, a link that joins nothing new, an end soldered to nothing.
 */
export function linkClick(board: BoardFile, hole: Hole, drawing: Drawing | null): EditResult {
  if (board.board.type === 'breadboard') return jumperClick(board, hole, drawing)
  return wireClick(board, hole, drawing, LINK)
}

/**
 * A wire link's drawing is given up without its last hole clicked again (Esc, another tool, a
 * click on the other side): the wire stays as drawn when it can end where it is. If its last
 * hole cannot hold an end (a corner set on a leg's hole, then Esc), the wire is cut back to the
 * last hole that can, or taken away when none is left; `note` says so. A jumper, a trail and a
 * link not begun are left as they are.
 */
export function finishLink(board: BoardFile, drawing: Drawing): { board: BoardFile, note: string | null } {
  const w = drawing.jumper && !drawing.start && board.board.type !== 'breadboard' ? board.wires.find(x => x.id === drawing.trailId) : undefined
  if (!w) return { board, note: null }
  let points = w.points
  let why: string | null = null
  while (points.length >= 2) {
    const no = wireEndRefusal(board, parseHole(points[points.length - 1]!), w.id)
    if (!no) break
    why ??= no
    points = points.slice(0, -1)
  }
  if (why === null) return { board, note: null }
  if (points.length < 2) return { board: { ...board, wires: board.wires.filter(x => x !== w) }, note: `Wire ${w.id} was not kept. ${why}` }
  return {
    board: { ...board, wires: board.wires.map(x => (x === w ? { ...x, points } : x)) },
    note: `Wire ${w.id} now ends at ${points[points.length - 1]}. ${why}`
  }
}

/**
 * The Cut tool on a stripboard: cut the strip at `hole`, or put the cut back if it is cut there.
 * Only a drilled strip hole can be cut; a breadboard's clips can't.
 */
export function toggleCut(board: BoardFile, hole: Hole): EditResult {
  const name = holeName(hole)
  if (board.board.type === 'breadboard') return fail('A breadboard\'s clips can\'t be cut.')
  if (!stripIndex(board.board).has(holeKey(hole))) return fail(`Hole ${name} is not on a strip: there is nothing to cut.`)
  if (!holeExists(board.board, hole)) return fail(`Hole ${name} is off the board.`)
  const cuts = board.cuts ?? []
  const next = cuts.includes(name) ? cuts.filter(c => c !== name) : [...cuts, name]
  const { cuts: _, ...rest } = board
  return { ok: true, board: next.length ? { ...rest, cuts: next } : rest, drawing: null }
}

/**
 * Erasing a segment of a laid wire takes the whole wire out (it isn't cut in two): a breadboard's
 * jumper, or (`link`) a wire link on the parts side of a one-sided board.
 */
function eraseJumper(board: BoardFile, a: Hole, b: Hole, link = false): EditResult {
  const ka = holeKey(a)
  const kb = holeKey(b)
  const hit = board.wires.find((w) => {
    if (link && (w.side !== 'top' || w.kind !== 'laid')) return false
    const path = expand(w.points)
    return path.some((h, i) => {
      const n = path[i + 1]
      return n !== undefined && ((holeKey(h) === ka && holeKey(n) === kb) || (holeKey(h) === kb && holeKey(n) === ka))
    })
  })
  if (!hit) return fail(`No ${link ? 'wire' : 'jumper'} between ${holeName(a)} and ${holeName(b)}${link ? ' on this side' : ''}.`)
  return { ok: true, board: { ...board, wires: board.wires.filter(w => w !== hit) }, drawing: null }
}

/**
 * Remove the stretch between adjacent holes a and b from the first trail on `side` that runs over
 * it. Where the pencil draws wire links instead of trails (`drawsLink`), the laid wire running
 * over it is taken out whole. Other insulated wires are left alone.
 */
export function eraseSegment(board: BoardFile, side: Side, a: Hole, b: Hole): EditResult {
  if (board.board.type === 'breadboard') return eraseJumper(board, a, b)
  if (drawsLink(board, side)) return eraseJumper(board, a, b, true)
  const none = fail(`No trail segment between ${holeName(a)} and ${holeName(b)} on this side.`)
  if (Math.abs(a.col - b.col) + Math.abs(a.row - b.row) !== 1) return none
  const ka = holeKey(a)
  const kb = holeKey(b)
  for (let ti = 0; ti < board.trails.length; ti++) {
    const t = board.trails[ti]!
    if (t.side !== side) continue
    const path = expand(t.points)
    const k = path.findIndex((h, i) => {
      const n = path[i + 1]
      if (!n) return false
      const x = holeKey(h)
      const y = holeKey(n)
      return (x === ka && y === kb) || (x === kb && y === ka)
    })
    if (k < 0) continue
    const corners = new Set(t.points.map(p => holeKey(parseHole(p))))
    const piece = (hs: Hole[]): string[] | null => {
      if (hs.length < 2) return null
      const pts = hs.filter((h, i) => i === 0 || i === hs.length - 1 || corners.has(holeKey(h))).map(holeName)
      return pts.filter((p, i) => i === 0 || p !== pts[i - 1])
    }
    const pieces = [path.slice(0, k + 1), path.slice(k + 1)]
      .map(hs => ({ pts: piece(hs), names: new Set(hs.map(holeName)) }))
      .filter(p => p.pts)
    const used = new Set(board.trails.map(x => x.id))
    const made: Trail[] = pieces.map((p, i) => {
      let id = t.id
      if (i > 0) {
        let n = 1
        while (used.has(`T${n}`)) n++
        id = `T${n}`
        used.add(id)
      }
      return { id, side, points: p.pts!, joints: t.joints.filter(j => p.names.has(j)) }
    })
    const trails = [...board.trails.slice(0, ti), ...made, ...board.trails.slice(ti + 1)]
    return { ok: true, board: withTrails(board, trails), drawing: null }
  }
  return none
}

/**
 * Add a joint at `hole` on every trail of this side that passes it, or remove it if all
 * have one. A trail ending there is soldered anyway and left alone.
 */
export function toggleJoint(board: BoardFile, side: Side, hole: Hole): EditResult {
  if (board.board.type === 'breadboard') return fail(NO_SOLDER)
  const name = holeName(hole)
  const passing = board.trails.filter(t => t.side === side && trailPasses(t, hole))
  if (passing.length === 0) return fail(`No trail on this side at ${name}.`)
  const over = passing.filter(t => !isEnd(t, name))
  if (over.length === 0) return fail('Trail ends are always soldered.')
  const remove = over.every(t => t.joints.includes(name))
  const trails = board.trails.map((t) => {
    if (!over.includes(t)) return t
    return remove ? { ...t, joints: t.joints.filter(j => j !== name) } : addJoint(t, name)
  })
  return { ok: true, board: withTrails(board, trails), drawing: null }
}
