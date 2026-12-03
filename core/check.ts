// Rule logic ported from perfwire solver.py erc_audit/topology_audit, Apache-2.0
//
// The technical check: turns the board as drawn into findings in severity buckets.
// Rule groups live in core/check/*; this is the entry. It returns data only; whoever
// renders the findings ends the list with the advisory sentence.
import { parseHole } from './holes'
import type { BoardFile } from './schema'
import { buildContext, type Finding, type Severity } from './check/context'
import { netRules } from './check/nets'
import { placementRules } from './check/placement'
import { spacingRules } from './check/spacing'
import { cutRules, joinedPinRules } from './check/cuts'

export { proposedCuts } from './check/cuts'

export type { AdjacencyLevel, Finding, RuleId, Severity } from './check/context'

export interface CheckResult {
  findings: Finding[]
  stats: { nets: number, groups: number, errors: number, warnings: number, cautions: number }
}

const SEVERITY_ORDER: Severity[] = ['error', 'warning', 'caution']

/** Row then column; holes that don't parse sort by name after those that do. */
function compareHoleNames(a: string | undefined, b: string | undefined): number {
  if (a === undefined || b === undefined) return a === b ? 0 : a === undefined ? -1 : 1
  try {
    const x = parseHole(a)
    const y = parseHole(b)
    return x.row - y.row || x.col - y.col
  } catch {
    return a.localeCompare(b)
  }
}

/**
 * What to say beside the findings of a board that has parts but not one pin on a net: the check
 * compares the wiring with the nets, so there it only looked at where things sit. Null otherwise.
 * (The editor has no way to type a net yet: they come with the board, from the API, an assistant
 * or an imported file. The text says so; change it when that changes.)
 */
export function noNetsNote(board: BoardFile): string | null {
  if (!board.parts.length || board.parts.some(p => Object.values(p.pins).some(n => n !== null))) return null
  return 'No pin on this board has a net, so the check could only look at placement, spacing and strips. '
    + 'It cannot tell which pins should be connected, so it reports no missing connection and no short between nets. '
    + 'The editor cannot give a pin a net yet: nets come with a board written by an assistant, through the API or in an imported file.'
}

export function runCheck(board: BoardFile): CheckResult {
  const ctx = buildContext(board)
  const findings = [...netRules(ctx), ...placementRules(ctx), ...spacingRules(ctx), ...cutRules(ctx), ...joinedPinRules(ctx)]
  findings.sort((a, b) =>
    SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity)
    || (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0)
    || compareHoleNames(a.holes[0], b.holes[0]))

  const nets = new Set(ctx.leads.flatMap(l => l.net === null ? [] : [l.net]))
  const count = (s: Severity) => findings.filter(f => f.severity === s).length
  return {
    findings,
    stats: {
      nets: nets.size,
      groups: ctx.conn.groups.filter(g => g.leads.length > 0).length,
      errors: count('error'),
      warnings: count('warning'),
      cautions: count('caution')
    }
  }
}
