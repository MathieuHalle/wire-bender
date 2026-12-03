// The line of keys under the canvas and the key handler share one table (app/utils/keys.ts):
// the browser test of 2 December 2026 found C (Cut) missing from the line (B too).
import { describe, expect, it } from 'vitest'
import { shallowRef } from 'vue'
import type { BoardFile } from '~core/schema'
import { createTools } from '../../app/composables/useTools'
import { keysLine, TOOL_KEYS, toolLetters, toolOnBoard } from '../../app/utils/keys'
import { breadboard400, mk } from '../core/helpers'

const press = (k: string) =>
  ({ key: k, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, target: null, preventDefault() {} }) as unknown as KeyboardEvent
const toolsOn = (b: BoardFile) => createTools({ board: shallowRef<BoardFile | null>(b), apply() {}, undo() {}, redo() {}, notify() {} })
/** The letters the line lists as tools. */
const listed = (line: string) => /· ([A-Z ]+): tools ·/.exec(line)![1]!.split(' ')

const boards = {
  perfboard: mk(),
  stripboard: mk({ board: { strips: [{ from: 'B1', to: 'B10' }] } }),
  breadboard: mk({ board: breadboard400() })
}
const kindOf = (b: BoardFile) => ({ breadboard: b.board.type === 'breadboard', stripboard: b.board.type !== 'breadboard' && !!b.board.strips?.length })

describe('the keys line and the key handler agree', () => {
  it.each(Object.entries(boards))('on a %s: every listed key picks its tool, and every tool key that works is listed', (_name, b) => {
    const line = keysLine(kindOf(b))
    const letters = listed(line)
    expect(letters).toEqual(toolLetters(kindOf(b)))
    expect(line.startsWith('H: navigate')).toBe(true)
    for (const [k, tool] of Object.entries(TOOL_KEYS)) {
      const t = toolsOn(b)
      // Start from another tool, so a key that does nothing shows.
      t.tool.value = tool === 'inspect' ? 'navigate' : 'inspect'
      t.onKeydown(press(k))
      const works = t.tool.value === tool
      expect(works).toBe(toolOnBoard(tool, kindOf(b)))
      if (tool !== 'navigate') expect(letters.includes(k.toUpperCase())).toBe(works)
    }
  })
  it('names C on a stripboard only, J not on a breadboard, B everywhere', () => {
    expect(listed(keysLine({ stripboard: true }))).toEqual(['I', 'P', 'E', 'J', 'M', 'A', 'C', 'B'])
    expect(listed(keysLine({}))).toEqual(['I', 'P', 'E', 'J', 'M', 'A', 'B'])
    expect(listed(keysLine({ breadboard: true }))).toEqual(['I', 'P', 'E', 'M', 'A', 'B'])
  })
})

describe('the keys line of someone who may only view', () => {
  it('has only what a viewer can do: pan, zoom, the framings, 3D, the side panel', () => {
    expect(keysLine({ viewOnly: true, stripboard: true })).toBe('scroll: zoom · drag, right-drag or Space+drag: pan · F: frame top/bottom · 0: fit both · + −: zoom · 3: 3D view · [: side panel')
    for (const kind of [{}, { stripboard: true }, { breadboard: true }])
      expect(keysLine({ viewOnly: true, ...kind })).not.toMatch(/tools|undo|place|pick up|trail|flip|rotate/)
  })
  it('a breadboard, drawn from the top only, has no bottom to frame', () => {
    expect(keysLine({ viewOnly: true, breadboard: true })).not.toMatch(/bottom|both/)
    expect(keysLine({ breadboard: true })).toMatch(/0: fit the board/)
  })
})
