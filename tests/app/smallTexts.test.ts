// Small wording fixes from the screenshots session of 4 December 2026: texts written for a
// program that a person read in the editor, a preset that read as a part, and sentences
// without their full stop.
import { describe, expect, it } from 'vitest'
import { BOARD_PRESETS } from '~core/boardPresets'
import { NO_NETS_NOTE, NO_NETS_NOTE_PLAIN, noNetsNote, notesForPeople, proposedCuts, runCheck } from '~core/check'
import { formatCheck } from '../../cli/format'
import { PRESET_ITEMS } from '../../app/utils/newBoard'
import { tagRefusal } from '../../app/utils/tagEditor'
import { judgeTags } from '../../server/utils/tags'
import type { Who } from '../../server/utils/who'
import { axial, breadboard400, mk } from '../core/helpers'

describe('the no-nets note', () => {
  const bare = mk({ parts: [axial('R1', 'B2', 'B6', null)] })
  it('the check result (API, MCP, CLI) keeps the precise wording, for whoever can set nets in the board data', () => {
    expect(noNetsNote(bare)).toBe(NO_NETS_NOTE)
    expect(runCheck(bare).notes).toEqual([NO_NETS_NOTE])
    expect(NO_NETS_NOTE).toContain('each part\'s `pins` in the board data names them')
    expect(formatCheck(runCheck(bare))).toContain(`NOTE ${NO_NETS_NOTE}`)
  })
  it('the Findings panel says it for a person: no field names, no "board data", and what to do', () => {
    const shown = notesForPeople(runCheck(bare).notes)
    expect(shown).toEqual([NO_NETS_NOTE_PLAIN])
    expect(NO_NETS_NOTE_PLAIN).not.toMatch(/`|board data|\bAPI\b|pins`/)
    expect(NO_NETS_NOTE_PLAIN).toMatch(/cannot tell you about a missing connection or a short/)
    expect(NO_NETS_NOTE_PLAIN).toMatch(/The editor cannot name them yet: an assistant connected to WireBender can do it for you/)
    // Advisory only: it never says the board is fine.
    expect(NO_NETS_NOTE_PLAIN).not.toMatch(/safe|ready|correct/i)
  })
  it('any other note is shown as it is', () => {
    expect(notesForPeople(['Something else.'])).toEqual(['Something else.'])
    expect(notesForPeople([])).toEqual([])
  })
})

describe('a refused reserved tag, in the editor', () => {
  const ada: Who = { kind: 'user', userId: 'u1', author: 'Ada', isAdmin: false, isPremium: false }
  it('the API still tells a program what to send; the editor tells a person what happened', () => {
    const r = judgeTags(ada, ['fuzz', 'featured'], [])
    const api = (r as { body: { error: string } }).body.error
    expect(api).toBe('Only an admin can set the tag "featured". Send the list without it.')
    expect(tagRefusal(api)).toBe('Only an admin can set the tag "featured". The board\'s tags were not changed.')
  })
  it('leaves any other message alone', () => {
    expect(tagRefusal('tags[0]: not a tag')).toBe('tags[0]: not a tag')
    expect(tagRefusal('')).toBe('')
  })
})

describe('the connector board in the "New board" menu', () => {
  it('has a name that says it is a board, and keeps its id', () => {
    const p = BOARD_PRESETS.find(x => x.id === 'chogori-22004515')!
    expect(p.name).toBe('Round 4-hole board for a CHOGORI 22004515 connector')
    expect(p.name).toMatch(/\bboard\b/)
  })
  it('comes last, after the general boards, which keep their order', () => {
    expect(PRESET_ITEMS.map(i => i.value)).toEqual([
      'custom', 'proto-4x6', 'proto-5x7', 'proto-7x9', 'bb-830', 'bb-830-full', 'bb-400', 'bb-170', 'vero-95x127', 'vero-64x95', 'chogori-22004515'
    ])
    expect(PRESET_ITEMS[PRESET_ITEMS.length - 1]!.label).toBe('Round 4-hole board for a CHOGORI 22004515 connector')
  })
})

describe('the strip findings end with a full stop', () => {
  const rows = 'ABCDEFGHIJ'.split('')
  const strips = { cols: 20, strips: rows.map(r => ({ from: `${r}1`, to: `${r}20` })) }
  const dip8 = { ref: 'U1', footprint: 'dip8', at: 'E10', rotation: 0 as const, pins: Object.fromEntries(Array.from({ length: 8 }, (_, i) => [i + 1, null])) }
  const header = (ref: string, at: string, net: string) => ({ ref, footprint: 'header-1x1', at, rotation: 0 as const, pins: { 1: net } })
  const of = (b: ReturnType<typeof mk>, rule: string) => runCheck(b).findings.filter(f => f.rule === rule)

  it('"Pins joined" and "Shorted out", on a stripboard and on a breadboard', () => {
    const boards = [
      mk({ board: strips, parts: [dip8] }),
      mk({ board: strips, parts: [axial('R1', 'B2', 'B6', null)] }),
      mk({ board: strips, parts: [{ ...dip8, rotation: 90 as const }] }),
      mk({ board: breadboard400(), parts: [{ ...dip8, at: 'D5' }] }),
      mk({ board: breadboard400(), parts: [axial('R1', 'D5', 'G5', null)] })
    ]
    let seen = 0
    for (const b of boards)
      for (const f of of(b, 'pinsJoined')) {
        seen++
        expect(f.message).toMatch(/[^.]\.$/)
      }
    expect(seen).toBeGreaterThanOrEqual(5)
  })
  it('"Cut needed" too', () => {
    const f = of(mk({ board: strips, parts: [header('J1', 'B2', 'X'), header('J2', 'B6', 'Y')] }), 'cutProposal')
    expect(f.map(x => x.message)).toEqual(['Cut needed: strip B1–B20 joins X (J1.1 at B2) and Y (J2.1 at B6). Cut at one of B3, B4 or B5.'])
  })
  it('"Cut at …" still takes its holes from the finding\'s data, not from the sentence', () => {
    const [f] = of(mk({ board: strips, parts: [dip8] }), 'pinsJoined')
    expect(f!.message).toBe('Pins joined: strip E1–E20 joins U1.1 (at E10) and U1.8 (at E13), two pins of U1 with no net. Cut at one of E11 or E12, unless they are meant to be joined.')
    expect(proposedCuts(f!)).toEqual(['E11', 'E12'])
    // The same finding with its sentence reworded after ". Cut at " proposes the same holes.
    expect(proposedCuts({ ...f!, message: 'Anything. Cut at somewhere else entirely.' })).toEqual(['E11', 'E12'])
    // A finding with no free hole proposes none.
    const none = of(mk({ board: strips, parts: [{ ...dip8, rotation: 90 as const }] }), 'pinsJoined')
    expect(none.length).toBeGreaterThan(0)
    for (const x of none) expect(proposedCuts(x)).toEqual([])
  })
})
