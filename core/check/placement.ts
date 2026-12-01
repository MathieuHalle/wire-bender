// Rule logic ported from perfwire solver.py erc_audit/topology_audit, Apache-2.0
//
// Placement rules: twoInOneHole, bodyCollision, underBody, overOpening, overEdge, leadSpan,
// unknownPin, touchesTab, blockedHole.
import { FOOTPRINT_PITCH_MM, LEG_DIAMETER_MM, TAB_CLEARANCE_MM, isStanding, tabPlateMm, type Rect } from '../footprints'
import { boardOutline, boardRectMm } from '../boardShape'
import { holeKey, holeMm, parseHole, type Hole } from '../holes'
import type { BoardFile, Cutout, HoleName, MountingHole } from '../schema'
import { blockedReasons, cutoutShape, mountingShapes, signedDistance, type FeatureShape } from '../features'
import { joinAnd, names, type CheckContext, type Finding, type Run } from './context'

/** Bodies may touch: only an overlap beyond this in both axes is a collision. */
export const OVERLAP_TOLERANCE_MM = 0.2

/**
 * How far a body may reach past the board's edge before `overEdge` says so, mm. The model's edge
 * is half a pitch past the outer holes and real boards have a little more; a 5 mm LED or a screw
 * terminal's wire side in the edge row is normal.
 */
export const EDGE_OVERHANG_TOLERANCE_MM = 2

/** What occupies each hole, as readable labels, from the given sources. */
class Occupancy {
  private items = new Map<string, { hole: Hole, labels: string[] }>()
  add(h: Hole, label: string) {
    const k = holeKey(h)
    const e = this.items.get(k) ?? { hole: h, labels: [] }
    if (!e.labels.includes(label)) e.labels.push(label)
    this.items.set(k, e)
  }

  at(h: Hole): string[] {
    return this.items.get(holeKey(h))?.labels ?? []
  }

  entries() {
    return [...this.items.values()]
  }
}

/** Holes a run lies over, without its wire ends (those are named as ends). */
const alongOnly = (r: Run) => r.holes.filter(h => !r.ends.some(e => holeKey(e) === holeKey(h)))

/** The distance from a hole centre to a rect, both on the footprint grid, mm. */
function holeToRectMm(h: Hole, r: Rect): number {
  const m = holeMm(h, FOOTPRINT_PITCH_MM)
  const dx = Math.max(r.x - m.x, 0, m.x - (r.x + r.w))
  const dy = Math.max(r.y - m.y, 0, m.y - (r.y + r.h))
  return Math.hypot(dx, dy)
}

/** The first of `holes` closest to the rect, when it is nearer than `reach`. */
function closestWithin(holes: { hole: Hole, end: boolean }[], r: Rect, reach: number) {
  let best: { hole: Hole, end: boolean, d: number } | null = null
  for (const h of holes) {
    const d = holeToRectMm(h.hole, r)
    if (d < reach && (!best || d < best.d)) best = { ...h, d }
  }
  return best
}

export function placementRules(ctx: CheckContext): Finding[] {
  const out: Finding[] = []
  const { board } = ctx

  // ---- twoInOneHole ---------------------------------------------------------------
  const keys = new Set([...ctx.leadsAt.keys(), ...ctx.wireEndsAt.keys()])
  for (const k of keys) {
    const leads = ctx.leadsAt.get(k) ?? []
    const wires = ctx.wireEndsAt.get(k) ?? []
    if (leads.length >= 2 || (leads.length >= 1 && wires.length >= 1)) {
      const h = ctx.leadById.get(leads[0]!)!.hole
      const what = [...leads, ...wires.map(w => `wire ${w} end`)]
      out.push({
        rule: 'twoInOneHole', severity: 'error', holes: names(ctx, [h]),
        message: `Two in one hole: ${joinAnd(what)} share ${ctx.label(h)}`
      })
    }
  }

  // ---- bodyCollision --------------------------------------------------------------
  const pitch = board.board.pitchMm
  for (let i = 0; i < ctx.placed.length; i++)
    for (let j = i + 1; j < ctx.placed.length; j++) {
      const a = ctx.placed[i]!.bodyRectMm
      const b = ctx.placed[j]!.bodyRectMm
      const x0 = Math.max(a.x, b.x)
      const x1 = Math.min(a.x + a.w, b.x + b.w)
      const y0 = Math.max(a.y, b.y)
      const y1 = Math.min(a.y + a.h, b.y + b.h)
      if (x1 - x0 <= OVERLAP_TOLERANCE_MM || y1 - y0 <= OVERLAP_TOLERANCE_MM) continue
      const under: Hole[] = []
      for (let row = 1; row <= board.board.rows; row++)
        for (let col = 1; col <= board.board.cols; col++) {
          const m = holeMm({ col, row }, pitch)
          if (m.x >= x0 && m.x <= x1 && m.y >= y0 && m.y <= y1) under.push({ col, row })
        }
      const ra = ctx.placed[i]!.part.ref
      const rb = ctx.placed[j]!.part.ref
      out.push({
        rule: 'bodyCollision', severity: 'error',
        holes: names(ctx, under.length ? under : [parseHole(ctx.placed[i]!.part.at), parseHole(ctx.placed[j]!.part.at)]),
        message: `Body collision: ${ra} and ${rb} overlap by ${(x1 - x0).toFixed(1)} x ${(y1 - y0).toFixed(1)} mm`
      })
    }

  // ---- underBody ------------------------------------------------------------------
  // Bodies sit on top: other parts' leads, wire ends, and anything on the top side.
  const covered = new Occupancy()
  for (const l of ctx.leads) covered.add(l.hole, l.id)
  for (const r of ctx.runs) {
    for (const h of r.ends) covered.add(h, `wire ${r.id} end`)
    if (r.side !== 'top') continue
    for (const h of alongOnly(r)) covered.add(h, `${r.kind} ${r.id}`)
    for (const h of r.joints) covered.add(h, `${r.kind} ${r.id} joint`)
  }
  for (const pp of ctx.placed) {
    const own = new Set(pp.pins.map(p => `${pp.part.ref}.${p.name}`))
    for (const h of pp.bodyHoles) {
      const what = covered.at(h).filter(x => !own.has(x))
      if (!what.length) continue
      out.push({
        rule: 'underBody', severity: 'error', holes: names(ctx, [h]),
        message: `Under a body: ${joinAnd(what)} at ${ctx.label(h)} ${what.length > 1 ? 'are' : 'is'} under the body of ${pp.part.ref}`
      })
    }
  }

  // ---- overOpening ----------------------------------------------------------------
  // A body over a cutout or a mounting hole's clearance: nothing under it to sit on, or a screw
  // head in the way. Bodies are laid out on the footprint grid: scaled to the board's pitch.
  const k = board.board.pitchMm / FOOTPRINT_PITCH_MM
  const features: { what: string, shape: FeatureShape }[] = [
    ...(board.board.cutouts ?? []).map(c => ({ what: cutoutName(c), shape: cutoutShape(board.board, c) })),
    ...(board.board.mountingHoles ?? []).map(m => ({ what: `the mounting hole near ${ctx.label(nearestHole(board.board, m))}`, shape: mountingShapes(m).clearance }))
  ]
  if (features.length)
    for (const pp of ctx.placed) {
      const r = pp.bodyRectMm
      const body: FeatureShape = { kind: 'rect', x0: r.x * k, y0: r.y * k, x1: (r.x + r.w) * k, y1: (r.y + r.h) * k }
      for (const f of features) {
        if (!overlaps(body, f.shape)) continue
        out.push({
          rule: 'overOpening', severity: 'warning', holes: names(ctx, pp.pins.map(p => p.hole)),
          message: `Over an opening: the body of ${pp.part.ref} reaches over ${f.what}`
        })
      }
    }

  // ---- overEdge -------------------------------------------------------------------
  // A body past the board's edge: its rectangle against the board's (a round board: its circle;
  // cut corners are not followed). Small overhangs pass (EDGE_OVERHANG_TOLERANCE_MM).
  {
    const edge = boardRectMm(board.board)
    const outline = boardOutline(board.board)
    const mm = (v: number) => (Math.round(v * 10) / 10).toFixed(1)
    for (const pp of ctx.placed) {
      const r = pp.bodyRectMm
      const body = { x0: r.x * k, y0: r.y * k, x1: (r.x + r.w) * k, y1: (r.y + r.h) * k }
      let past: { by: number, where: string } | null = null
      if (outline.kind === 'circle') {
        const far = Math.max(...[[body.x0, body.y0], [body.x1, body.y0], [body.x1, body.y1], [body.x0, body.y1]]
          .map(([x, y]) => Math.hypot(x! - outline.cx, y! - outline.cy)))
        if (far - outline.r > EDGE_OVERHANG_TOLERANCE_MM) past = { by: far - outline.r, where: 'the edge' }
      } else {
        const sides: [number, string][] = [
          [edge.x0 - body.x0, 'the left edge'], [body.x1 - edge.x1, 'the right edge'],
          [edge.y0 - body.y0, 'the top edge'], [body.y1 - edge.y1, 'the bottom edge']
        ]
        const worst = sides.reduce((a, c) => (c[0] > a[0] ? c : a))
        if (worst[0] > EDGE_OVERHANG_TOLERANCE_MM) past = { by: worst[0], where: worst[1] }
      }
      if (!past) continue
      out.push({
        rule: 'overEdge', severity: 'warning', holes: names(ctx, pp.pins.map(p => p.hole)),
        message: `Over the edge: the body of ${pp.part.ref} reaches ${mm(past.by)} mm past ${past.where} of the board`
      })
    }
  }

  // ---- leadSpan -------------------------------------------------------------------
  // A lying two-lead part whose leads are not on one row or column, or closer or further apart
  // than its body allows. A standing part is on end over lead a: any span.
  for (const pp of ctx.placed) {
    const two = pp.fp.twoLead
    if (!two || isStanding(pp.part, pp.fp)) continue
    const [a, b] = pp.pins.map(p => p.hole) as [Hole, Hole]
    const range = two.minSpan === two.maxSpan ? `${two.minSpan}` : `${two.minSpan} to ${two.maxSpan}`
    const holes = names(ctx, [a, b])
    if (a.col !== b.col && a.row !== b.row)
      out.push({ rule: 'leadSpan', severity: 'caution', holes, message: `Span: the leads of ${pp.part.ref} (${ctx.label(a)}, ${ctx.label(b)}) are not on one row or one column` })
    else {
      const span = Math.abs(a.col - b.col) + Math.abs(a.row - b.row)
      if (span >= two.minSpan && span <= two.maxSpan) continue
      const stand = pp.fp.body.round ? '' : ' (or set "standing")'
      out.push({
        rule: 'leadSpan', severity: 'caution', holes,
        message: `Span: the leads of ${pp.part.ref} are ${span} ${span === 1 ? 'hole' : 'holes'} apart; ${pp.fp.name} needs ${range}${stand}`
      })
    }
  }

  // ---- unknownPin -----------------------------------------------------------------
  // A pin name the footprint does not have: its net reaches nothing. The API refuses to write
  // one (core/writeRules.ts); a board stored before that, or edited live, may still hold it.
  for (const pp of ctx.placed) {
    const have = new Set(pp.fp.pins.map(p => p.name))
    const unknown = Object.keys(pp.part.pins).filter(n => !have.has(n))
    if (!unknown.length) continue
    out.push({
      rule: 'unknownPin', severity: 'warning', holes: names(ctx, pp.pins.map(p => p.hole)),
      message: `Unknown pin: ${pp.part.ref} names ${unknown.length === 1 ? 'pin' : 'pins'} ${joinAnd(unknown.map(n => `"${n}"`))}, which ${pp.fp.name} does not have (its pins are ${pp.fp.pins.map(p => p.name).join(', ')}); ${unknown.length === 1 ? 'it connects' : 'they connect'} to nothing`
    })
  }

  // ---- touchesTab -----------------------------------------------------------------
  // A metal tab stands above the board and carries its pin's net (TO-220: the drain). Bare
  // metal on the top whose hole centre is within a leg radius plus clearance of the plate
  // touches it: other parts' leads, wire ends (they stick up through the hole from either
  // side), top-side trails and the bare stretches of top-side laid wires. Not when one of
  // the conductor's nets is the tab's. One finding per conductor and tab, at its closest
  // hole. Compared on the footprint grid, where placePart lays bodies out.
  const reach = LEG_DIAMETER_MM / 2 + TAB_CLEARANCE_MM
  const groupNets = (kind: 'trail' | 'wire', id: string) =>
    ctx.conn.groups.find(g => g.conductors.some(c => c.kind === kind && c.id === id))?.nets ?? []
  for (const pp of ctx.placed) {
    const plate = tabPlateMm(pp)
    if (!plate) continue
    const tabPin = pp.pins.find(p => p.name === pp.fp.tabPin)
    const net = tabPin?.net ?? null
    const via = [net, tabPin ? `pin ${tabPin.name}` : null].filter(Boolean).join(', ')
    const touch = (what: string, h: Hole) => out.push({
      rule: 'touchesTab', severity: 'error', holes: names(ctx, [h]),
      message: `${what} at ${ctx.label(h)} touches the metal tab of ${pp.part.ref} (connected to ${via})`
    })
    for (const l of ctx.leads) {
      if (l.ref === pp.part.ref || (net !== null && l.net === net)) continue
      if (holeToRectMm(l.hole, plate) < reach) touch(l.id, l.hole)
    }
    for (const r of ctx.runs) {
      const holes = [
        ...r.ends.map(hole => ({ hole, end: true })),
        ...(r.side === 'top' ? r.bare.map(hole => ({ hole, end: false })) : [])
      ]
      const hit = closestWithin(holes, plate, reach)
      if (!hit || (net !== null && groupNets(r.kind, r.id).includes(net))) continue
      touch(`${r.kind} ${r.id}${hit.end ? ' end' : ''}`, hit.hole)
    }
  }

  // ---- blockedHole ----------------------------------------------------------------
  for (const pp of ctx.placed)
    for (const p of pp.pins)
      if (!ctx.onBoard(p.hole))
        out.push({
          rule: 'blockedHole', severity: 'error', holes: [pp.part.at],
          message: `Off the board: pin ${pp.part.ref}.${p.name} of ${pp.part.ref} (placed at ${pp.part.at}) lands off the board`
        })
  // Past the edge is a format error for these, so only a hole the board's shape removed lands
  // here. (A straight run between two holes the board has never crosses a missing one: the
  // points are enough.)
  // The finding lights the item's holes the board has, so the item can be found on the canvas.
  const offShape = (what: string, name: HoleName, item: Hole[]) => {
    if (!ctx.onBoard(parseHole(name)))
      out.push({ rule: 'blockedHole', severity: 'error', holes: names(ctx, item), message: `Off the board: ${what} ${name} is outside the board` })
  }
  for (const t of board.trails) {
    const item = t.points.map(parseHole)
    for (const n of t.points) offShape(`trail ${t.id} point`, n, item)
  }
  for (const w of board.wires) {
    const item = w.points.map(parseHole)
    for (const n of w.points) offShape(`wire ${w.id} point`, n, item)
  }
  for (const f of board.legFolds) {
    const lead = ctx.leadById.get(f.lead)
    offShape(`leg fold of ${f.lead} at`, f.to, lead ? [lead.hole] : [])
  }

  // Blocked as written, and around each mounting hole (its clearance).
  const reason = blockedReasons(board.board, ctx.onBoard)
  if (reason.size) {
    const used = new Occupancy()
    for (const l of ctx.leads) used.add(l.hole, l.id)
    for (const r of ctx.runs) {
      for (const h of r.ends) used.add(h, `wire ${r.id} end`)
      for (const h of alongOnly(r)) used.add(h, `${r.kind} ${r.id}`)
      for (const h of r.joints) used.add(h, `${r.kind} ${r.id} joint`)
    }
    for (const { hole, labels } of used.entries()) {
      const why = reason.get(holeKey(hole))
      if (why === undefined) continue
      out.push({
        rule: 'blockedHole', severity: 'error', holes: names(ctx, [hole]),
        message: `Blocked hole: ${joinAnd(labels)} at ${ctx.label(hole)}, which is blocked (${why})`
      })
    }
  }
  return out
}

/** "the cutout C3–D5 (slot)", "the round cutout (pot shaft)". */
function cutoutName(c: Cutout): string {
  const why = c.reason ? ` (${c.reason})` : ''
  return c.kind === 'grid' ? `the cutout ${c.from}–${c.to}${why}` : `the ${c.kind === 'round' ? 'round ' : ''}cutout${why}`
}

/** The board hole nearest a mounting hole's centre (to name it by), clamped to the grid. */
function nearestHole(b: BoardFile['board'], m: MountingHole): Hole {
  const clamp = (v: number, hi: number) => Math.min(Math.max(v, 1), hi)
  return { col: clamp(Math.round(m.x / b.pitchMm) + 1, b.cols), row: clamp(Math.round(m.y / b.pitchMm) + 1, b.rows) }
}

/** True when two shapes overlap (touching doesn't count). */
function overlaps(a: FeatureShape, c: FeatureShape): boolean {
  if (c.kind === 'circle') return signedDistance(a, c.cx, c.cy) < c.r - 1e-9
  if (a.kind === 'circle') return signedDistance(c, a.cx, a.cy) < a.r - 1e-9
  return a.x0 < c.x1 && c.x0 < a.x1 && a.y0 < c.y1 && c.y0 < a.y1
}
