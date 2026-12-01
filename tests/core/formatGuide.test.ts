import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { benchModel } from '~core/bench/sheet'
import { runCheck } from '~core/check'
import { FORMAT_EXAMPLE, FORMAT_REFERENCE, formatAnswer } from '~core/formatGuide'
import { boardFileSchema, parseBoard } from '~core/schema'
import { writeProblems } from '~core/writeRules'

// The short reference an assistant gets (core/formatGuide.ts) stays in step with the format:
// the schema's keys and values, and the rules of docs/format/wirebender-1.md.
const page = readFileSync(fileURLToPath(new URL('../../docs/format/wirebender-1.md', import.meta.url)), 'utf8')

/** Every property name and every string enum or const value of a JSON Schema. */
function vocabulary(schema: unknown, keys = new Set<string>(), values = new Set<string>()) {
  if (Array.isArray(schema)) for (const s of schema) vocabulary(s, keys, values)
  else if (schema && typeof schema === 'object') {
    const o = schema as Record<string, unknown>
    if (o.properties && typeof o.properties === 'object') for (const k of Object.keys(o.properties)) keys.add(k)
    if (Array.isArray(o.enum)) for (const v of o.enum) if (typeof v === 'string') values.add(v)
    if (typeof o.const === 'string') values.add(o.const)
    for (const v of Object.values(o)) vocabulary(v, keys, values)
  }
  return { keys, values }
}

describe('the short format reference', () => {
  const { keys, values } = vocabulary(z.toJSONSchema(boardFileSchema, { io: 'input' }))

  it('names every key of the schema', () => {
    expect(keys.size).toBeGreaterThan(50)
    expect([...keys].filter(k => !FORMAT_REFERENCE.includes(`\`${k}\``) && !FORMAT_REFERENCE.includes(`"${k}"`))).toEqual([])
  })

  it('names every enum value of the schema', () => {
    expect(values.size).toBeGreaterThan(15)
    expect([...values].filter(v => !FORMAT_REFERENCE.includes(`"${v}"`))).toEqual([])
    for (const r of ['`0`', '`90`', '`180`', '`270`']) expect(FORMAT_REFERENCE).toContain(r)
  })

  it('has every rule title of the format page', () => {
    const rules = page.slice(page.indexOf('## Rules the schema can\'t express'), page.indexOf('## The `revision` field'))
    const titles = [...rules.matchAll(/^- \*\*(.+?)\*\*/gm)].map(m => m[1]!)
    expect(titles.length).toBeGreaterThan(15)
    expect(titles.filter(t => !FORMAT_REFERENCE.includes(`**${t}**`))).toEqual([])
  })

  it('says how rotation turns, as the format page does', () => {
    for (const text of [FORMAT_REFERENCE, page]) expect(text).toMatch(/clockwise seen from the top, about the `at` hole/)
  })

  it('stays short', () => {
    expect(FORMAT_REFERENCE.length).toBeLessThan(11_000)
    expect(JSON.stringify(formatAnswer()).length).toBeLessThan(14_000)
  })

  it('its example is a board the API accepts, with no error or warning, that shows what it says', () => {
    const parsed = parseBoard(JSON.parse(JSON.stringify(FORMAT_EXAMPLE)))
    if (!parsed.ok) throw new Error(parsed.errors.join('\n'))
    expect(writeProblems(parsed.board)).toEqual([])
    const check = runCheck(parsed.board)
    expect(check.findings.filter(f => f.severity !== 'caution').map(f => f.message)).toEqual([])
    // The supply rule is at work: strip A (VCC) beside strip B (GND).
    expect(check.findings.some(f => f.rule === 'adjacent' && f.level === 'supply')).toBe(true)
    const m = benchModel(parsed.board)
    expect(m.placement.map(p => `${p.ref} ${p.holes}`).sort()).toEqual(['D1 a:C9 b:B9', 'J1 1:A1 2:B1', 'R1 a:C3 b:C6'])
    expect(m.cuts).toEqual([{ hole: 'C5', strip: 'C1–C12' }])
    expect(m.mustNotBeep.length).toBeGreaterThan(0)
  })
})
