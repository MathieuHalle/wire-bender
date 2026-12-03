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
  /**
   * What the findings cannot say: a part of the check that had nothing to go on (`noNetsNote`).
   * Whoever shows the result shows these with it: the panel, the CLI, the API and the MCP tool.
   */
  notes: string[]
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
 * One wording for everyone who reads a check (`CheckResult.notes`): a person in the editor, who
 * cannot type a net there yet, and an assistant or a script, who can set them in the board data.
 * Change the text when the editor learns to.
 */
export function noNetsNote(board: BoardFile): string | null {
  if (!board.parts.length || board.parts.some(p => Object.values(p.pins).some(n => n !== null))) return null
  return 'No pin on this board has a net, so the check could only look at placement, spacing and strips: '
    + 'it reports no missing connection and no short between nets. '
    + 'The pins need nets for the wiring to be checked: each part\'s `pins` in the board data names them '
    + '(an assistant, the API or an imported file can set them; the editor cannot yet).'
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
  const note = noNetsNote(board)
  return {
    notes: note ? [note] : [],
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
