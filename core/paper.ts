// The bench sheet's paper (`bench.paper`): the two sizes, the edit that sets one, and which a
// region prints on. The file's default stays `letter` (`BENCH_DEFAULTS`): a board file that
// leaves `bench` out reads as it always did. Pure.
import type { BoardFile } from './schema'

export type Paper = BoardFile['bench']['paper']

export const PAPERS: readonly Paper[] = ['letter', 'a4']

export const PAPER_NAMES: Record<Paper, string> = { letter: 'Letter (8.5 × 11 in)', a4: 'A4 (210 × 297 mm)' }

export const isPaper = (v: unknown): v is Paper => v === 'letter' || v === 'a4'

/** The board with its bench sheet on `paper`; the same board when it already is. One board change, like any edit. */
export function setPaper(board: BoardFile, paper: Paper): BoardFile {
  return board.bench.paper === paper ? board : { ...board, bench: { ...board.bench, paper } }
}

/**
 * The regions that print on US Letter (Unicode CLDR's `paperSize` list): the United States,
 * Canada, Mexico, the Philippines and ten countries of Central and South America and the
 * Caribbean. Everywhere else prints on A4.
 */
export const LETTER_REGIONS: ReadonlySet<string> = new Set(['US', 'CA', 'MX', 'PH', 'BZ', 'CL', 'CO', 'CR', 'GT', 'NI', 'PA', 'PR', 'SV', 'VE'])

/** The paper of a region (ISO 3166 two letters, any case); A4 for one not in `LETTER_REGIONS`. Letter when unknown (the file's default). */
export function paperOfRegion(region: string | null | undefined): Paper {
  if (!region) return 'letter'
  return LETTER_REGIONS.has(region.toUpperCase()) ? 'letter' : 'a4'
}
