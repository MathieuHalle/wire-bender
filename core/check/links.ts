// Wire rules: a wire that does nothing, or whose end holds nothing. A wire link drawn by hand (or
// written by an assistant) on a stripboard or perfboard is the usual case, but the rules read
// any insulated wire of a soldered board. A breadboard's jumpers are left alone.
//
// - idleLink (caution, as idleCut "Cut not needed"): the two ends are joined without the wire
//   (both on one piece of strip, or through the rest of the wiring), or the wire runs back over
//   its own path and is longer than the link it makes.
// - looseEnd (warning, as onCut "nothing to solder it to"): an end in a hole where nothing else
//   is: no strip, lead, trail or bridge. Without it the wire joins nothing at that end.
//
// "Without the wire" is the board's connectivity with that one wire taken out, built once per
// wire that needs it. Only a wire that is all insulation, with no joint of its own, is read: a
// bare stretch or a joint is a connection of its own.
import { buildConnectivity } from '../connectivity'
import { holeKey, parseHole, walkHoles, type Hole } from '../holes'
import { stripLabel } from '../holeLabel'
import { stripSegments } from '../strips'
import { names, type CheckContext, type Finding } from './context'

/** The first step (two neighbouring holes) a laid wire passes more than once; null when none. */
function doubledStep(points: Hole[]): [Hole, Hole] | null {
  const holes = walkHoles(points)
  const seen = new Set<string>()
  for (let i = 0; i + 1 < holes.length; i++) {
    const k = [holeKey(holes[i]!), holeKey(holes[i + 1]!)].sort().join('~')
    if (seen.has(k)) return [holes[i]!, holes[i + 1]!]
    seen.add(k)
  }
  return null
}

export function linkRules(ctx: CheckContext): Finding[] {
  const { board } = ctx
  if (board.board.type === 'breadboard' || !board.wires.length) return []
  const out: Finding[] = []
  const pieceAt = new Map<string, string>()
  for (const seg of stripSegments(board.board, board.cuts)) for (const h of seg.holes) pieceAt.set(holeKey(h), seg.id)
  const cut = new Set((board.cuts ?? []).map(n => holeKey(parseHole(n))))

  for (const w of board.wires) {
    if (w.bareSegments.length || w.joints.length) continue
    const pts = w.points.map(parseHole)
    const a = pts[0]!
    const b = pts[pts.length - 1]!
    // Both ends in one hole is twoInOneHole's; an end off the board is blockedHole's.
    if (holeKey(a) === holeKey(b) || !ctx.onBoard(a) || !ctx.onBoard(b)) continue
    const ends = `${ctx.label(a)} and ${ctx.label(b)}`

    const pa = pieceAt.get(holeKey(a))
    if (pa !== undefined && pa === pieceAt.get(holeKey(b))) {
      out.push({
        rule: 'idleLink', severity: 'caution', holes: names(ctx, [a, b]),
        message: `Link not needed: both ends of wire ${w.id} (${ends}) are on ${stripLabel(board.board, pa)}`
      })
      continue
    }

    // The board as it is without this wire: what each end's hole holds, and whether they meet.
    const without = buildConnectivity({ ...board, wires: board.wires.filter(x => x !== w) })
    const ga = without.groupAtHole(a, 'bottom')
    const gb = without.groupAtHole(b, 'bottom')
    if (ga !== null && ga === gb) {
      out.push({
        rule: 'idleLink', severity: 'caution', holes: names(ctx, [a, b]),
        message: `Link not needed: the ends of wire ${w.id} (${ends}) are already joined without it`
      })
      continue
    }
    // An end in a cut hole is onCut's ("nothing to solder it to").
    const loose = [[a, ga], [b, gb]].filter(([h, g]) => g === null && !cut.has(holeKey(h as Hole))).map(([h]) => h as Hole)
    if (loose.length === 2) {
      out.push({
        rule: 'looseEnd', severity: 'warning', holes: names(ctx, [a, b]),
        message: `Loose ends: wire ${w.id} joins nothing: neither ${ctx.label(a)} nor ${ctx.label(b)} has a strip, a lead, a trail or a bridge to solder it to`
      })
    } else if (loose.length === 1) {
      const h = loose[0]!
      out.push({
        rule: 'looseEnd', severity: 'warning', holes: names(ctx, [h]),
        message: `Loose end: wire ${w.id} ends at ${ctx.label(h)}, where there is no strip, lead, trail or bridge to solder it to`
      })
    }
    if (w.kind !== 'laid') continue
    const twice = doubledStep(pts)
    if (twice) {
      out.push({
        rule: 'idleLink', severity: 'caution', holes: names(ctx, twice),
        message: `Link longer than needed: wire ${w.id} runs back over itself between ${ctx.label(twice[0])} and ${ctx.label(twice[1])}; a shorter wire from ${ctx.label(a)} to ${ctx.label(b)} joins the same holes`
      })
    }
  }
  return out
}
