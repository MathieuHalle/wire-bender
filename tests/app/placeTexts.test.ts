// Browser test, 2 December 2026: the Place card said "Click a hole on the top side, then click it
// again to place" for every part; an LED takes a click per lead, and the first one, left alone,
// was dropped without a word when the tool changed.
import { describe, expect, it } from 'vitest'
import { shallowRef } from 'vue'
import { parseHole } from '~core/holes'
import type { BoardFile } from '~core/schema'
import { createTools } from '../../app/composables/useTools'
import { abandonedNote, placeHelp, placeHint, placePreview, PLACING_START } from '../../app/utils/place'
import { mk } from '../core/helpers'

const h = parseHole
const key = (k: string) =>
  ({ key: k, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, target: null, preventDefault() {} }) as unknown as KeyboardEvent

function tools() {
  const board = shallowRef<BoardFile | null>(mk({}))
  const notes: string[] = []
  const t = createTools({
    board,
    apply: (next: BoardFile) => void (board.value = next),
    undo() {},
    redo() {},
    notify: (m: string) => void notes.push(m)
  })
  t.onKeydown(key('a'))
  return { t, board, notes }
}
/** A resistor with lead a set at B2 and lead b not yet. */
function halfPlaced() {
  const x = tools()
  x.t.placeChoice.value = { entry: 'resistor', footprint: 'axial' }
  x.t.onPlaceHover('top', h('B2'))
  x.t.onPlaceClick('top', { col: 2, row: 2 })
  expect(x.t.placing.value.leadA).toEqual(h('B2'))
  expect(x.board.value!.parts).toHaveLength(0)
  expect(x.notes).toEqual([])
  return x
}

describe('placeHelp: the card says what placing this part takes', () => {
  it('a part with a fixed shape: one click with a mouse', () => {
    expect(placeHelp(false)).toBe('Move the pointer over the top side and click a hole to place it. R turns it, X flips it.')
    expect(placeHelp(false)).not.toMatch(/again|lead/)
  })
  it('a two-lead part: a click per lead, and nothing placed before the second', () => {
    expect(placeHelp(true)).toBe('Two clicks on the top side: the hole for lead a, then the hole for lead b. Nothing is placed until the second click; Esc goes back to lead a.')
  })
  it('a touch screen: a tap to aim and a tap to set down, for each', () => {
    expect(placeHelp(false, true)).toMatch(/^Tap a hole on the top side to put the copy there, then tap it again/)
    expect(placeHelp(true, true)).toMatch(/lead a, then tap it again.*then the same for lead b\. Nothing is placed until lead b is set\.$/)
  })
})

describe('placeHint: the line under the canvas', () => {
  const board = mk({})
  it('counts a two-lead part\'s clicks', () => {
    const choice = { entry: 'resistor', footprint: 'axial' }
    const aim = { ...PLACING_START, target: h('B2') }
    expect(placeHint(choice, aim, placePreview(board, choice, aim), true))
      .toBe('Placing R1 (Axial (resistor, diode)): click the hole for lead a (click 1 of 2, lead b comes next), R to turn')
    const set = { ...aim, leadA: h('B2'), target: h('B6') }
    expect(placeHint(choice, set, placePreview(board, choice, set), true))
      .toBe('Placing R1 (Axial (resistor, diode)): lead a is at B2, click the hole for lead b to place (click 2 of 2), Esc to go back to lead a')
  })
  it('a one-click part keeps its line', () => {
    const choice = { entry: 'dip', footprint: 'dip8' }
    const aim = { ...PLACING_START, target: h('B2') }
    expect(placeHint(choice, aim, placePreview(board, choice, aim), false)).toMatch(/: click to place, R to rotate, X to flip$/)
    expect(placeHint(null, PLACING_START, null, false)).toBe('Place: pick a part in the Edit tab')
  })
})

describe('a half-placed two-lead part given up is said, not dropped silently', () => {
  it('by switching tool', () => {
    const { t, notes } = halfPlaced()
    t.onKeydown(key('i'))
    expect(t.tool.value).toBe('inspect')
    expect(notes).toEqual(['R1 was not placed: lead a was set at B2, lead b never was. A two-lead part takes two clicks.'])
    expect(t.placing.value.leadA).toBeNull()
  })
  it('by Esc, which goes back to lead a', () => {
    const { t, notes } = halfPlaced()
    t.onKeydown(key('Escape'))
    expect(t.tool.value).toBe('place')
    expect(notes).toEqual(['R1 was not placed: lead a was set at B2, lead b never was. Click the hole for lead a to start again.'])
    // A second Esc has nothing to give up.
    t.onKeydown(key('Escape'))
    expect(notes).toHaveLength(1)
  })
  it('by picking another part', () => {
    const { t, notes } = halfPlaced()
    t.placeChoice.value = { entry: 'dip', footprint: 'dip8' }
    expect(notes).toEqual([abandonedNote('R1', h('B2'), 'choice')])
  })
  it('says nothing when the part was placed, or when no lead was set', () => {
    const { t, board, notes } = halfPlaced()
    t.onPlaceHover('top', h('B6'))
    t.onPlaceClick('top', { col: 6, row: 2 })
    expect(board.value!.parts).toHaveLength(1)
    t.onKeydown(key('i'))
    expect(notes).toEqual([])
    const fresh = tools()
    fresh.t.placeChoice.value = { entry: 'resistor', footprint: 'axial' }
    fresh.t.onPlaceHover('top', h('B2'))
    fresh.t.onKeydown(key('m'))
    expect(fresh.notes).toEqual([])
  })
})

describe('the copy of the next part does not linger when the pointer leaves the top side', () => {
  it('is put away, and comes back with the pointer', () => {
    const { t, board } = tools()
    t.placeChoice.value = { entry: 'dip', footprint: 'dip8' }
    t.onPlaceHover('top', h('B2'))
    t.onPlaceClick('top', { col: 2, row: 2 })
    expect(board.value!.parts).toHaveLength(1)
    // The next copy sits on the part just placed: "U2 would share hole B2 with U1".
    expect(t.placeView.value?.result.reason).toMatch(/U2/)
    t.onPlaceHover('top', null)
    expect(t.placeView.value).toBeNull()
    expect(placeHint(t.placeChoice.value, t.placing.value, t.placeView.value, false)).toMatch(/^Place .*: pick a hole on the top side$/)
    t.onPlaceHover('top', h('F6'))
    expect(t.placeView.value?.part).toMatchObject({ ref: 'U2', at: 'F6' })
  })
  it('a two-lead part with lead a set keeps its copy: it shows where lead a is', () => {
    const { t } = halfPlaced()
    t.onPlaceHover('top', null)
    expect(t.placing.value.leadA).toEqual(h('B2'))
    expect(t.placeView.value).not.toBeNull()
  })
})
