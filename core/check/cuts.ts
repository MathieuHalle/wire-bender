// Stripboard rules: where to cut a strip that joins two nets (cutProposal), a lead or wire end
// in a cut hole (onCut), and a cut that separates nothing (idleCut). And one for every board with
// strips, a breadboard too: a strip that joins two pins of one part (pinsJoined), which needs no
// nets, so a part placed by hand is checked as well.
import { holeKey, holeName, parseHole, type Hole } from '../holes'
import { joinedInside, type Footprint } from '../footprints'
import { stripLabel } from '../holeLabel'
import { stripDrilled, stripSegments } from '../strips'
import { joinAnd, joinOr, names, type CheckContext, type Finding, type Lead } from './context'

/** Holes something is soldered at, other than a part's lead: a cut there would undo it. */
function solderedHoles(ctx: CheckContext): Set<string> {
  const { board } = ctx
  const busy = new Set<string>(ctx.wireEndsAt.keys())
  for (const t of board.trails) {
    if (t.side !== 'bottom' || !t.points.length) continue
    for (const n of [t.points[0]!, t.points[t.points.length - 1]!, ...t.joints]) busy.add(holeKey(parseHole(n)))
  }
  for (const w of board.wires) if (w.side === 'bottom') for (const n of w.joints) busy.add(holeKey(parseHole(n)))
  for (const f of board.legFolds) busy.add(holeKey(parseHole(f.to)))
  return busy
}

/**
 * pinsJoined: one uncut piece of strip under two pins of the same part, where at least one of the
 * two has no net. The net rules cannot see it (a pin without a net is in no net), and it is what a
 * chip set across a stripboard's strips by hand looks like before its cuts. Pairs are the part's
 * pins next to each other along the piece. Left to the other rules: both pins on one net (meant),
 * and both on different nets (`short`, and on a stripboard `cutProposal`, already say so).
 * Nor two pins the footprint joins inside the part (`joinedInside`: a tact switch's pairs, a
 * module's grounds): the strip joins nothing that was apart, and that is how the part is placed.
 * A two-lead part with both leads on one piece is shorted out: said as that. A stripboard gets
 * the free holes between the two to cut, as `cutProposal` gives them; a breadboard has no cuts,
 * so the part is to be moved (as `short` says there): across the channel when it has two rows of
 * pins far enough apart to straddle it, else turned so each pin has its own strip.
 */
export function joinedPinRules(ctx: CheckContext): Finding[] {
  const { board } = ctx
  const bb = board.board
  if (!bb.strips?.length) return []
  const breadboard = bb.type === 'breadboard'
  const busy = breadboard ? new Set<string>() : solderedHoles(ctx)
  const fpOf = new Map(ctx.placed.map(pp => [pp.part.ref, pp.fp]))
  const out: Finding[] = []
  for (const seg of stripSegments(bb, board.cuts ?? [])) {
    // Each part's pins on this piece, in order along it.
    const byPart = new Map<string, { i: number, lead: Lead }[]>()
    seg.holes.forEach((h, i) => {
      for (const id of ctx.leadsAt.get(holeKey(h)) ?? []) {
        const lead = ctx.leadById.get(id)!
        byPart.set(lead.ref, [...(byPart.get(lead.ref) ?? []), { i, lead }])
      }
    })
    for (const [ref, pins] of byPart)
      for (let k = 1; k < pins.length; k++) {
        const a = pins[k - 1]!
        const b = pins[k]!
        // Two pins in one hole is twoInOneHole's; both with a net is the net rules'.
        if (a.i === b.i || (a.lead.net !== null && b.lead.net !== null)) continue
        const fp = fpOf.get(ref)
        if (fp && joinedInside(fp, a.lead.pin, b.lead.pin)) continue
        const strip = stripLabel(bb, seg.id)
        const twoLead = !!fp?.twoLead
        const what = twoLead
          ? `Shorted out: ${strip} joins both leads of ${ref} (${ctx.label(a.lead.hole)} and ${ctx.label(b.lead.hole)}), so the current goes past the part`
          : `Pins joined: ${strip} joins ${a.lead.id} (at ${ctx.label(a.lead.hole)}) and ${b.lead.id} (at ${ctx.label(b.lead.hole)}), two pins of ${ref} ${
            a.lead.net === null && b.lead.net === null ? 'with no net' : `(${a.lead.net === null ? a.lead.id : b.lead.id} has no net)`}`
        const unless = twoLead ? '' : ', unless they are meant to be joined'
        const pinHoles = names(ctx, [a.lead.hole, b.lead.hole])
        if (breadboard) {
          out.push({
            rule: 'pinsJoined', severity: 'warning', holes: pinHoles,
            message: twoLead
              ? `${what}. Move one lead to another strip.`
              : fp && straddles(fp)
                ? `${what}. Move the part to other strips${unless} (a chip goes across the channel).`
                : `${what}. Turn or move the part so each pin is on its own strip${unless}.`
          })
          continue
        }
        const free = seg.holes.slice(a.i + 1, b.i).filter(h => !ctx.leadsAt.has(holeKey(h)) && !busy.has(holeKey(h)))
        out.push(free.length
          ? {
              rule: 'pinsJoined', severity: 'warning', holes: names(ctx, free),
              message: `${what}. Cut at ${free.length === 1 ? ctx.label(free[0]!) : `one of ${joinOr(free.map(ctx.label))}`}${unless}.`
            }
          : {
              rule: 'pinsJoined', severity: 'warning', holes: pinHoles,
              message: `${what}, with no free hole between them to cut. Move or turn the part${unless}.`
            })
      }
  }
  return out
}

/** A breadboard's channel is two rows wide: rows of pins at least this far apart reach across it. */
const CHANNEL_SPAN = 3

/**
 * Two rows of pins that can sit one on each side of a breadboard's channel: a DIP chip or its
 * socket, a DIP relay, a module on two rows, a tact switch. Not a part with one row (a header, a
 * TO-92, a trimmer), nor one whose rows are too close (a 2 x N header, the 2 x 4 Wi-Fi module).
 */
export function straddles(fp: Footprint): boolean {
  if (fp.pins.length < 4) return false
  const apart = (vs: number[]) => {
    const d = [...new Set(vs)]
    return d.length === 2 && Math.abs(d[0]! - d[1]!) >= CHANNEL_SPAN
  }
  return apart(fp.pins.map(p => p.dx)) || apart(fp.pins.map(p => p.dy))
}

/**
 * The holes a finding proposes to cut, in order along the strip ("Cut at …" cuts the middle one);
 * none when it proposes no cut. The holes come from the finding's data (`holes`); the sentence
 * only tells a proposal from the "no free hole" kind, and may be reworded round `. Cut at `.
 */
export function proposedCuts(f: Finding): string[] {
  return (f.rule === 'cutProposal' || f.rule === 'pinsJoined') && f.message.includes('. Cut at ') ? f.holes : []
}

export function cutRules(ctx: CheckContext): Finding[] {
  const { board } = ctx
  if (board.board.type === 'breadboard' || !board.board.strips?.length) return []
  const out: Finding[] = []
  const cuts = board.cuts ?? []
  const cutSet = new Set(cuts)
  const bb = board.board

  const busy = solderedHoles(ctx)
  // Bottom trail ends and joints, by hole: soldered to the copper there.
  const trailAt = new Map<string, string[]>()
  for (const t of board.trails) {
    if (t.side !== 'bottom' || !t.points.length) continue
    for (const n of new Set([t.points[0]!, t.points[t.points.length - 1]!, ...t.joints])) {
      const k = holeKey(parseHole(n))
      trailAt.set(k, [...(trailAt.get(k) ?? []), `trail ${t.id}`])
    }
  }

  // ---- cutProposal: a strip piece whose leads carry two nets --------------------------------
  for (const seg of stripSegments(bb, cuts)) {
    const along: { i: number, lead: string, net: string, hole: Hole }[] = []
    seg.holes.forEach((h, i) => {
      for (const id of ctx.leadsAt.get(holeKey(h)) ?? []) {
        const net = ctx.leadById.get(id)!.net
        if (net !== null) along.push({ i, lead: id, net, hole: h })
      }
    })
    for (let k = 1; k < along.length; k++) {
      const a = along[k - 1]!
      const b = along[k]!
      if (a.net === b.net || a.i === b.i) continue
      const free = seg.holes.slice(a.i + 1, b.i).filter(h => !ctx.leadsAt.has(holeKey(h)) && !busy.has(holeKey(h)))
      const which = `${stripLabel(bb, seg.id)} joins ${a.net} (${a.lead} at ${ctx.label(a.hole)}) and ${b.net} (${b.lead} at ${ctx.label(b.hole)})`
      out.push(free.length
        ? {
            rule: 'cutProposal', severity: 'warning', holes: names(ctx, free),
            message: `Cut needed: ${which}. Cut at ${free.length === 1 ? ctx.label(free[0]!) : `one of ${joinOr(free.map(ctx.label))}`}.`
          }
        : {
            rule: 'cutProposal', severity: 'warning', holes: names(ctx, [a.hole, b.hole]),
            message: `Cut needed: ${which}, with no free hole between them to cut. Move one of the parts.`
          })
    }
  }

  // ---- onCut: something soldered in a hole with no copper ----------------------------------
  for (const n of cutSet) {
    const h = parseHole(n)
    const what = [
      ...(ctx.leadsAt.get(holeKey(h)) ?? []), ...(ctx.wireEndsAt.get(holeKey(h)) ?? []).map(id => `wire ${id}`),
      ...(trailAt.get(holeKey(h)) ?? [])
    ]
    if (what.length)
      out.push({
        rule: 'onCut', severity: 'warning', holes: names(ctx, [h]),
        message: `In a cut hole: ${joinAnd(what)} at ${ctx.label(h)}, where the copper is cut away: there is nothing to solder ${what.length > 1 ? 'them' : 'it'} to`
      })
  }

  // ---- idleCut: both sides carry the same net, or one side carries nothing -------------------
  // Cuts side by side (a double cut) are judged as one: the nets past the whole run of them.
  const netsBeside = (h: Hole | undefined): string[] | null => {
    if (!h) return null
    const gi = ctx.conn.groupAtHole(h, 'bottom')
    const g = gi === null ? null : ctx.conn.groups[gi]!
    return g && g.leads.length ? g.nets : null
  }
  for (const s of bb.strips ?? []) {
    const hs = stripDrilled(s)
    const isCut = (i: number) => cutSet.has(holeName(hs[i]!))
    hs.forEach((h, i) => {
      if (!isCut(i)) return
      let lo = i - 1
      while (lo >= 0 && isCut(lo)) lo--
      let hi = i + 1
      while (hi < hs.length && isCut(hi)) hi++
      const a = netsBeside(hs[lo])
      const b = netsBeside(hs[hi])
      const same = a && b && a.length === 1 && b.length === 1 && a[0] === b[0]
      if (a && b && !same) return
      out.push({
        rule: 'idleCut', severity: 'caution', holes: names(ctx, [h]),
        message: same
          ? `Cut not needed: the cut at ${ctx.label(h)} has ${a![0]} on both sides`
          : `Cut not needed: the cut at ${ctx.label(h)} has nothing connected on ${!a && !b ? 'either side' : 'one side'}`
      })
    })
  }
  return out
}
