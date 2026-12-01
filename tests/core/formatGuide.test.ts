import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { benchModel } from '~core/bench/sheet'
import { runCheck } from '~core/check'
import { FORMAT_EXAMPLE, FORMAT_REFERENCE, formatAnswer, formatFields } from '~core/formatGuide'
import { boardFileSchema, parseBoard } from '~core/schema'
import { writeProblems } from '~core/writeRules'

// The short reference an assistant gets (core/formatGuide.ts) stays in step with the format:
// the schema's keys and values, and the rules of docs/format/wirebender-1.md.
const page = readFileSync(fileURLToPath(new URL('../../docs/format/wirebender-1.md', import.meta.url)), 'utf8')

type Json = { [key: string]: unknown }
const schema = z.toJSONSchema(boardFileSchema, { io: 'input' }) as Json

/** Every field of the schema, by its own walk (not the guide's): where it is, its key, whether required, its enum values. */
interface Field { path: string, key: string, required: boolean, values: string[] }
function fieldsOf(node: Json, path: string, out: Field[] = []): Field[] {
  for (const v of ((node.anyOf ?? node.oneOf ?? []) as Json[])) fieldsOf(v, path, out)
  if (node.items) fieldsOf(node.items as Json, `${path}[]`, out)
  if (node.additionalProperties && typeof node.additionalProperties === 'object') fieldsOf(node.additionalProperties as Json, `${path}.*`, out)
  const required = (node.required ?? []) as string[]
  for (const [key, child] of Object.entries((node.properties ?? {}) as Record<string, Json>)) {
    const values = [child, ...((child.anyOf ?? child.oneOf ?? []) as Json[])].flatMap(c => [...((c.enum ?? []) as unknown[]), ...('const' in c ? [c.const] : [])]).map(v => JSON.stringify(v))
    out.push({ path, key, required: required.includes(key), values })
    fieldsOf(child, path ? `${path}.${key}` : key, out)
  }
  return out
}
const all = fieldsOf(schema, '')

/** The rows of a Markdown table under `heading`: its first cell's `key`, and the Required cell. */
function table(heading: string): Map<string, string> {
  const from = FORMAT_REFERENCE.indexOf(`\n## ${heading}\n`)
  expect(from, heading).toBeGreaterThan(-1)
  const rows = FORMAT_REFERENCE.slice(from).split('\n').slice(2)
  const out = new Map<string, string>()
  for (const line of rows.slice(rows.findIndex(l => l.startsWith('|')))) {
    if (!line.startsWith('|')) break
    const cells = line.split('|').map(c => c.trim())
    const key = /^`(\w+)`$/.exec(cells[1] ?? '')?.[1]
    if (key) out.set(key, cells[2]!)
  }
  return out
}

/** The part of the reference that describes the fields under `path`. */
function sectionFor(path: string): string {
  const section = (heading: string) => {
    const from = FORMAT_REFERENCE.indexOf(`\n## ${heading}\n`)
    expect(from, heading).toBeGreaterThan(-1)
    const end = FORMAT_REFERENCE.indexOf('\n## ', from + 1)
    return FORMAT_REFERENCE.slice(from, end < 0 ? undefined : end)
  }
  const top = path.split(/[.[]/)[0]!
  if (top === 'board') return section('`board`')
  if (top === 'parts') return section('`parts`')
  if (top === 'wires' || top === 'trails') return section('`wires` and `trails`')
  if (top === 'rules') return section('`rules`, classes and the supply check')
  // The rest are described in their own row of the top-level table.
  const row = section('Top level').split('\n').find(l => l.startsWith(`| \`${top}\` |`))
  expect(row, `no row for ${top}`).toBeDefined()
  return row!
}

describe('the short format reference', () => {
  it('its field list is the schema\'s, field for field, with what is required', () => {
    expect(all.length).toBeGreaterThan(100)
    const lines = formatFields()
    // One line per field of the schema (and one per map's values), each saying required or optional as the schema does.
    for (const f of all) {
      const tail = `.${f.key}: `
      const mine = lines.filter(l => (f.path === '' ? l.startsWith(`${f.key}: `) : l.replace(/ \(\w+ "[^"]+"\)/g, '').replace(/<name>/g, '*').startsWith(`${f.path}${tail}`)))
      expect(mine.length, `${f.path}.${f.key}`).toBeGreaterThan(0)
      // A key of a union's variants (`kind`) has a line for each: one of them is this one.
      expect(mine.some(l => l.endsWith(f.required ? ', required' : ', optional') && f.values.every(v => l.includes(v))), `${f.path}.${f.key}: ${mine.join(' / ')}`).toBe(true)
    }
    expect(lines.filter(l => /, (required|optional)$/.test(l))).toHaveLength(all.length)
    // What a writer most often gets wrong.
    for (const l of [
      'format: "wirebender/1", required', 'revision: integer, optional', 'bench: object, optional', 'cuts: list, optional',
      'parts[].rotation: 0 | 90 | 180 | 270, required', 'parts[].to: string, optional', 'parts[].pins: map, required', 'parts[].pins.<name>: string | null',
      'wires[].bareSegments: list, required', 'wires[].color: string, optional', 'solderBridges[].a: string, required',
      'board.cutouts[] (kind "rect").widthMm: number, required', 'board.shape (kind "corners").corners.topLeft.cut: "chamfer" | "notch", required'
    ]) expect(lines).toContain(l)
    expect(formatAnswer().fields).toBe(lines)
  })

  it('its hand-written tables have the schema\'s fields, each marked required or not as the schema has it', () => {
    for (const [heading, path] of [['Top level', ''], ['`parts`', 'parts[]']] as const) {
      const rows = table(heading)
      const want = all.filter(f => f.path === path)
      expect([...rows.keys()].sort(), heading).toEqual(want.map(f => f.key).sort())
      for (const f of want) {
        // "two-lead parts" (a part's `to`) is optional in the schema: only some parts have it.
        const said = rows.get(f.key) === 'yes'
        expect(said, `${heading}: ${f.key} is ${f.required ? 'required' : 'optional'} in the schema`).toBe(f.required)
      }
    }
  })

  it('every other field is named where its object is described, with each of its values', () => {
    for (const f of all) {
      const where = sectionFor(f.path || f.key)
      expect(where.includes(`\`${f.key}\``) || where.includes(`"${f.key}"`), `${f.path}.${f.key} is not named in its section`).toBe(true)
      for (const v of f.values) expect(where.includes(v) || where.includes(`\`${v}\``), `${f.path}.${f.key}: ${v} is not in its section`).toBe(true)
    }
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
    expect(formatFields().join('\n').length).toBeLessThan(5_500)
    expect(JSON.stringify(formatAnswer()).length).toBeLessThan(18_000)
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
