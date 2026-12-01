// The bench sheet as plain text (`GET /api/boards/:id/bench?format=text`, the `get_bench_sheet`
// tool): the same model as the HTML sheet, without its drawings, for a reader that has no
// browser. Pure: no Node or DOM.
import { ADVISORY } from '../advisory'
import type { WireCard } from './cards'
import type { BenchModel, MeterRow } from './sheet'

const mm = (v: number): string => `${Math.round(v * 10) / 10} mm`
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`

const KIND = { trail: 'bare trail', laid: 'laid wire', flying: 'flying wire' } as const

function cardLine(c: WireCard): string[] {
  const net = c.net === null ? 'no single net' : `net ${c.net === '' ? '(unnamed net)' : c.net}`
  const head = `${c.id}: ${KIND[c.kind]}, ${c.side}, ${net}${c.kind !== 'trail' && c.color ? `, ${c.color}` : ''}`
  if (c.note) return [`${head}: ${c.note}`]
  const path = c.kind === 'flying' ? `${c.start} to ${c.end} (through the air)` : [c.segments[0]!.from, ...c.segments.map(s => s.to)].join(' > ')
  const b = c.breakdown
  const sum = [`path ${mm(b.pathMm)}`, ...(b.bendsMm > 0 ? [`${plural(c.bends.length, 'bend')} ${mm(b.bendsMm)}`] : []),
    `leads ${mm(b.leadsMm)}`, `spare ${mm(b.spareMm)}`, ...(b.slackMm > 0 ? [`slack ${mm(b.slackMm)}`] : [])].join(' + ')
  const bare = c.segments.filter(s => s.bare)
  const stripped = c.kind === 'laid' && bare.length ? `; bare from ${bare.map(s => `${s.from} to ${s.to}`).join(', ')}` : ''
  return [`${head}: ${path}. Cut ${mm(c.cutMm)} (${sum})${stripped}`]
}

function meterLines(title: string, rows: MeterRow[]): string[] {
  if (!rows.length) return [`${title}: nothing to test.`]
  const out = [`${title}:`]
  let group = ''
  for (const r of rows) {
    if (r.group !== group) {
      group = r.group
      out.push(`  [${group}]`)
    }
    out.push(`  ${r.a} to ${r.b}: ${r.expect} (${r.why})`)
  }
  return out
}

/** The sheet, section by section in building order; its last line is the advisory. */
export function benchText(m: BenchModel, breadboard = false): string {
  const s = m.check.stats
  const lines: string[] = [
    `Bench sheet: ${m.name} (revision ${m.revision})`,
    `Check: ${plural(s.errors, 'error')}, ${plural(s.warnings, 'warning')}, ${plural(s.cautions, 'caution')}`
  ]
  if (m.unverified) lines.push(m.unverified)
  if (m.check.errors.length) {
    lines.push('', `THIS BOARD HAS ${plural(m.check.errors.length, 'ERROR').toUpperCase()}: fix them before building`)
    for (const f of m.check.errors) lines.push(`  ${f.message}`)
  }
  if (m.prepare.length) {
    lines.push('', 'PREPARE THE BOARD (first: drill and cut out, measured from the centre of hole A1 on the top side)')
    for (const p of m.prepare) lines.push(`  ${p.what}: ${p.where}`)
  }
  if (m.cuts.length) {
    lines.push('', `CUT THE STRIPS (${m.cuts.length}; before placing anything, on the copper side; check each with the meter: no beep across it)`)
    for (const c of m.cuts) lines.push(`  ${c.hole}${c.strip ? ` (strip ${c.strip})` : ''}`)
  }
  lines.push('', `PARTS PLACEMENT (lowest parts first; holes are pin:hole${breadboard ? '; nothing is soldered' : ''})`)
  if (!m.placement.length) lines.push('  No parts.')
  for (const p of m.placement)
    lines.push(`  ${p.step}. ${p.ref}: ${p.name}${p.value ? `, ${p.value}` : ''}. Holes ${p.holes}. Orientation: ${p.orientation}. ${p.mounting}, ${mm(p.heightMm)} high`)
  lines.push('', `WIRES AND TRAILS (${m.cards.length})`)
  if (!m.cards.length) lines.push('  None.')
  for (const c of m.cards) for (const l of cardLine(c)) lines.push(`  ${l}`)
  if (m.legFolds.length) {
    lines.push('', 'LEG FOLDS')
    for (const f of m.legFolds) lines.push(`  ${f.note}`)
  }
  lines.push('', `METER TESTS (continuity mode, board ${breadboard ? 'not connected' : 'unpowered'})`)
  lines.push(...meterLines('Must beep', m.mustBeep))
  if (m.shortedNets) lines.push(`  ${m.shortedNets === 1 ? '1 net is' : `${m.shortedNets} nets are`} left out of this list: shorted (see the errors above).`)
  lines.push(...meterLines('Must not beep', m.mustNotBeep))
  lines.push('', ADVISORY)
  return `${lines.join('\n')}\n`
}
