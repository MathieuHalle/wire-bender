// A resistor's colour bands from its value: "4k7", "4.7k", "10k", "220", "220R", "1M", "4R7",
// "0R", "10 kΩ". Four bands (two digits, multiplier, gold tolerance); a zero-ohm link is one
// black band. A value that doesn't read as ohms gives null: the body is drawn plain.

export const BAND_COLORS = {
  black: '#1d1f21',
  brown: '#7a4a24',
  red: '#d02a2a',
  orange: '#ef7d22',
  yellow: '#f2cf1d',
  green: '#2e9a48',
  blue: '#2a5fc8',
  violet: '#8a45b8',
  grey: '#8d9296',
  white: '#f2f2f2',
  gold: '#c9a646',
  silver: '#c4c8cc'
} as const
export type BandColor = keyof typeof BAND_COLORS

const DIGITS: BandColor[] = ['black', 'brown', 'red', 'orange', 'yellow', 'green', 'blue', 'violet', 'grey', 'white']
const SCALE: Record<string, number> = { r: 1, k: 1e3, m: 1e6 }

/** Ohms from a value, or null when it isn't one. `k` and `M` (or a letter in place of the point: 4k7, 4R7); `m` means mega too (nobody fits milliohm resistors here). */
export function ohms(value: string | undefined): number | null {
  if (!value) return null
  const v = value.trim().replace(/\s+/g, '').replace(/(ohms?|Ω)$/i, '')
  // 4k7, 4R7, 1M5: the letter is the decimal point.
  let m = /^(\d+)([rkm])(\d+)$/i.exec(v)
  if (m) return Number(`${m[1]}.${m[3]}`) * SCALE[m[2]!.toLowerCase()]!
  m = /^(\d+(?:\.\d+)?)([rkm])?$/i.exec(v)
  if (m) return Number(m[1]) * SCALE[(m[2] ?? 'r').toLowerCase()]!
  return null
}

/** The bands, first digit first; null for a value that isn't ohms or can't be coded in 4 bands. */
export function resistorBands(value: string | undefined): BandColor[] | null {
  const r = ohms(value)
  if (r === null || !Number.isFinite(r)) return null
  if (r === 0) return ['black']
  // Two significant digits and a power of ten from 0.01 (silver) to 1e9 (white).
  let exp = Math.floor(Math.log10(r)) - 1
  let sig = Math.round(r / 10 ** exp)
  if (sig >= 100) {
    sig = Math.round(sig / 10)
    exp += 1
  }
  if (exp < -2 || exp > 9) return null
  const mult: BandColor = exp === -1 ? 'gold' : exp === -2 ? 'silver' : DIGITS[exp]!
  return [DIGITS[Math.floor(sig / 10)]!, DIGITS[sig % 10]!, mult, 'gold']
}
