// The tool state machine of useTools, against a fake board store (apply/undo/redo/notify).
import { beforeEach, describe, expect, test } from 'vitest'
import { shallowRef } from 'vue'
import { parseHole } from '~core/holes'
import type { BoardFile } from '~core/schema'
import { stable } from '#shared/yboard'
import { createTools, isTyping } from '../../app/composables/useTools'
import { axial, breadboard400, mk, trail } from '../core/helpers'

const h = parseHole

function fakeBoard(start: BoardFile) {
  const board = shallowRef<BoardFile | null>(start)
  const undoStack: BoardFile[] = []
  const redoStack: BoardFile[] = []
  const applied: BoardFile[] = []
  const notes: string[] = []
  const deps = {
    board,
    apply(next: BoardFile) {
      undoStack.push(board.value!)
      redoStack.length = 0
      applied.push(next)
      board.value = next
    },
    undo() {
      const p = undoStack.pop()
      if (!p) return
      redoStack.push(board.value!)
      board.value = p
    },
    redo() {
      const n = redoStack.pop()
      if (!n) return
      undoStack.push(board.value!)
      board.value = n
    },
    notify(reason: string) {
      notes.push(reason)
    }
  }
  return { deps, board, applied, notes }
}

const key = (k: string, extra: Partial<KeyboardEvent> & { target?: unknown } = {}) =>
  ({ key: k, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, target: null, preventDefault() {}, ...extra }) as unknown as KeyboardEvent

/** A key event that records whether preventDefault was called. */
function spyKey(k: string) {
  const ev = {
    prevented: false,
    ...key(k),
    preventDefault() {
      ev.prevented = true
    }
  }
  return ev as typeof ev & KeyboardEvent
}

const laid = (id: string, points: string[], side: 'top' | 'bottom' = 'bottom') =>
  ({ id, kind: 'laid' as const, side, points, bareSegments: [] as number[], joints: [] as string[] })
const flying = (id: string, points: string[], side: 'top' | 'bottom' = 'bottom') =>
  ({ ...laid(id, points, side), kind: 'flying' as const })

let f: ReturnType<typeof fakeBoard>
let t: ReturnType<typeof createTools>
beforeEach(() => {
  f = fakeBoard(mk())
  t = createTools(f.deps)
})

const trails = () => f.board.value!.trails

describe('useTools', () => {
  test('starts on inspect; hole clicks change nothing', () => {
    expect(t.tool.value).toBe('inspect')
    t.onHoleClick('bottom', h('B2'))
    expect(f.applied).toHaveLength(0)
  })

  test('pencil: one apply per click, an L trail, clicking the last hole again ends it without an undo step', () => {
    t.tool.value = 'pencil'
    t.onHoleClick('bottom', h('B2'))
    expect(t.drawing.value).toEqual({ trailId: 'T1', side: 'bottom' })
    t.onHoleClick('bottom', h('B6'))
    t.onHoleClick('bottom', h('E6'))
    expect(f.applied).toHaveLength(3)
    expect(trails()).toEqual([trail('T1', ['B2', 'B6', 'E6'])])
    // A double click on E6: the first click already added it, this one ends the trail.
    t.onHoleClick('bottom', h('E6'))
    expect(t.drawing.value).toBeNull()
    expect(f.applied).toHaveLength(3)
  })

  test('a double click on a hole with another trace ends the trail and starts nothing', () => {
    let clock = 1000
    f = fakeBoard(mk({ trails: [trail('T1', ['E2', 'E8'])] }))
    t = createTools({ ...f.deps, now: () => clock })
    t.tool.value = 'pencil'
    t.onHoleClick('bottom', h('B5'))
    t.onHoleClick('bottom', h('E5')) // over T1: joint, drawing ends
    expect(t.drawing.value).toBeNull()
    clock += 150
    t.onHoleClick('bottom', h('E5'))
    expect(t.drawing.value).toBeNull()
    expect(trails()).toHaveLength(2)
    // Later, a click there starts a trail as usual.
    clock += 1000
    t.onHoleClick('bottom', h('E5'))
    expect(t.drawing.value).toEqual({ trailId: 'T3', side: 'bottom' })
  })

  test('the clicked panel is the side drawn on', () => {
    f = fakeBoard(mk({ board: { type: 'two-sided' } }))
    t = createTools(f.deps)
    t.tool.value = 'pencil'
    t.onHoleClick('top', h('B2'))
    t.onHoleClick('top', h('B4'))
    expect(trails()[0]!.side).toBe('top')
    // A click on the other side ends that drawing and starts one there.
    t.onHoleClick('bottom', h('D2'))
    expect(t.drawing.value).toEqual({ trailId: 'T2', side: 'bottom' })
    expect(trails().map(x => [x.id, x.side, x.points])).toEqual([['T1', 'top', ['B2', 'B4']], ['T2', 'bottom', ['D2']]])
  })

  test('a rejected click (diagonal) notifies the reason and applies nothing', () => {
    t.tool.value = 'pencil'
    t.onHoleClick('bottom', h('B2'))
    const before = f.board.value
    t.onHoleClick('bottom', h('C3'))
    expect(f.notes).toEqual(['Trails run along a row or a column: click a hole in the same row or column.'])
    expect(t.message.value).toBe(f.notes[0])
    expect(f.board.value).toBe(before)
    expect(f.applied).toHaveLength(1)
    expect(t.drawing.value).not.toBeNull()
  })

  test('Esc ends the drawing; a one-point trail is removed', () => {
    t.tool.value = 'pencil'
    t.onHoleClick('bottom', h('B2'))
    t.onKeydown(key('Escape'))
    expect(t.drawing.value).toBeNull()
    expect(trails()).toEqual([])
  })

  test('Esc keeps a trail of two or more points', () => {
    t.tool.value = 'pencil'
    t.onHoleClick('bottom', h('B2'))
    t.onHoleClick('bottom', h('B5'))
    t.onKeydown(key('Escape'))
    expect(t.drawing.value).toBeNull()
    expect(trails()).toEqual([trail('T1', ['B2', 'B5'])])
  })

  test('switching tool ends the drawing', () => {
    t.tool.value = 'pencil'
    t.onHoleClick('bottom', h('B2'))
    t.tool.value = 'erase'
    expect(t.drawing.value).toBeNull()
    expect(trails()).toEqual([])
  })

  test('undo that removes the drawn trail ends the drawing', () => {
    t.tool.value = 'pencil'
    t.onHoleClick('bottom', h('B2'))
    t.onKeydown(key('z', { metaKey: true }))
    expect(trails()).toEqual([])
    expect(t.drawing.value).toBeNull()
  })

  test('erase splits a trail on a segment click; hole clicks are ignored', () => {
    f = fakeBoard(mk({ trails: [trail('T1', ['B2', 'B6'])] }))
    t = createTools(f.deps)
    t.tool.value = 'erase'
    t.onHoleClick('bottom', h('B3'))
    expect(f.applied).toHaveLength(0)
    t.onSegmentClick('bottom', h('B3'), h('B4'))
    expect(trails()).toEqual([trail('T1', ['B2', 'B3']), trail('T2', ['B4', 'B6'])])
    t.onSegmentClick('top', h('B4'), h('B5'))
    expect(f.notes).toHaveLength(1)
    expect(f.applied).toHaveLength(1)
  })

  test('joint toggles a joint, and a miss is a rejection', () => {
    f = fakeBoard(mk({ trails: [trail('T1', ['B2', 'B6'])] }))
    t = createTools(f.deps)
    t.onKeydown(key('j'))
    expect(t.tool.value).toBe('joint')
    t.onHoleClick('bottom', h('B4'))
    expect(trails()[0]!.joints).toEqual(['B4'])
    t.onHoleClick('bottom', h('B4'))
    expect(trails()[0]!.joints).toEqual([])
    t.onHoleClick('bottom', h('H8'))
    expect(f.notes).toEqual(['No trail on this side at H8.'])
    expect(f.applied).toHaveLength(2)
  })

  test('addJoint works whatever the tool', () => {
    f = fakeBoard(mk({ trails: [trail('T1', ['B2', 'B6'])] }))
    t = createTools(f.deps)
    t.addJoint('bottom', h('B3'))
    expect(trails()[0]!.joints).toEqual(['B3'])
  })

  test('keys: H I P E J pick tools, Ctrl/Cmd+Z undo, Shift+Ctrl/Cmd+Z redo', () => {
    for (const [k, tool] of [['h', 'navigate'], ['p', 'pencil'], ['E', 'erase'], ['j', 'joint'], ['H', 'navigate'], ['i', 'inspect']] as const) {
      t.onKeydown(key(k))
      expect(t.tool.value).toBe(tool)
    }
    t.addJoint('bottom', h('B2')) // rejected: no trail, nothing to undo
    t.tool.value = 'pencil'
    t.onHoleClick('bottom', h('B2'))
    t.onHoleClick('bottom', h('B4'))
    t.onKeydown(key('z', { ctrlKey: true }))
    expect(trails()[0]!.points).toEqual(['B2'])
    t.onKeydown(key('Z', { metaKey: true, shiftKey: true }))
    expect(trails()[0]!.points).toEqual(['B2', 'B4'])
    // Cmd+P is the browser's, not ours.
    t.tool.value = 'erase'
    t.onKeydown(key('p', { metaKey: true }))
    expect(t.tool.value).toBe('erase')
  })

  test('keys are ignored while typing in an input', () => {
    const input = { tagName: 'INPUT', isContentEditable: false }
    t.onKeydown(key('p', { target: input }))
    expect(t.tool.value).toBe('inspect')
    t.tool.value = 'pencil'
    t.onHoleClick('bottom', h('B2'))
    t.onKeydown(key('Escape', { target: input }))
    expect(t.drawing.value).not.toBeNull()
    t.onKeydown(key('z', { ctrlKey: true, target: { tagName: 'DIV', isContentEditable: true } }))
    expect(trails()).toHaveLength(1)
  })

  // Browser tests of 3 and 4 December 2026: after Enter in the tag field the next letters
  // picked tools. The guard held; the field had been disabled for the save and lost the focus,
  // so the keys came from the page (utils/tagEditor.ts `tagFieldEnabled` keeps it enabled).
  test('isTyping: any field is typing, the page and the canvas are not', () => {
    for (const tagName of ['INPUT', 'TEXTAREA', 'SELECT']) expect(isTyping({ tagName, isContentEditable: false } as unknown as EventTarget)).toBe(true)
    expect(isTyping({ tagName: 'DIV', isContentEditable: true } as unknown as EventTarget)).toBe(true)
    for (const tagName of ['BODY', 'CANVAS', 'BUTTON']) expect(isTyping({ tagName, isContentEditable: false } as unknown as EventTarget)).toBe(false)
    expect(isTyping(null)).toBe(false)
  })

  test('a key typed in the tag field picks no tool; the same key from the page does', () => {
    t.onKeydown(key('e', { target: { tagName: 'INPUT', id: 'board-info-tag', isContentEditable: false } }))
    expect(t.tool.value).toBe('inspect')
    t.onKeydown(key('e', { target: { tagName: 'BODY', isContentEditable: false } }))
    expect(t.tool.value).toBe('erase')
  })

  test('locked (the 3D view): no tool keys, no undo, no edits', () => {
    let locked = false
    f = fakeBoard(mk({ trails: [trail('T1', ['B2', 'B6'])] }))
    t = createTools({ ...f.deps, locked: () => locked })
    t.tool.value = 'joint'
    locked = true
    t.onKeydown(key('p'))
    expect(t.tool.value).toBe('joint')
    t.onHoleClick('bottom', h('B4'))
    t.addJoint('bottom', h('B4'))
    expect(f.applied).toHaveLength(0)
    locked = false
    t.addJoint('bottom', h('B4'))
    expect(f.applied).toHaveLength(1)
    locked = true
    t.onKeydown(key('z', { ctrlKey: true }))
    expect(trails()[0]!.joints).toEqual(['B4'])
  })

  test('navigate edits nothing; H picks it in 3D too, but not with a modifier', () => {
    f = fakeBoard(mk({ trails: [trail('T1', ['B2', 'B6'])] }))
    let locked = false
    t = createTools({ ...f.deps, locked: () => locked })
    t.onKeydown(key('h'))
    expect(t.tool.value).toBe('navigate')
    t.onHoleClick('bottom', h('B4'))
    t.onSegmentClick('bottom', h('B2'), h('B3'))
    expect(f.applied).toHaveLength(0)
    expect(t.drawing.value).toBeNull()
    t.tool.value = 'joint'
    locked = true
    t.onKeydown(key('h', { metaKey: true }))
    expect(t.tool.value).toBe('joint')
    t.onKeydown(key('H'))
    expect(t.tool.value).toBe('navigate')
    t.onKeydown(key('h', { target: { tagName: 'INPUT', isContentEditable: false } }))
    expect(t.tool.value).toBe('navigate')
  })
})

describe('the Move tool', () => {
  const at = (s: string) => ({ col: h(s).col, row: h(s).row })
  beforeEach(() => {
    f = fakeBoard(mk({ parts: [axial('R1', 'B2', 'B5', null)], wires: [laid('W1', ['B2', 'B6']), flying('W2', ['H2', 'H9'])] }))
    t = createTools(f.deps)
  })

  test('M picks the Move tool; a click picks up, a second click on the same hole places', () => {
    t.onKeydown(key('M'))
    expect(t.tool.value).toBe('move')
    t.onMoveClick('top', { col: 3, row: 2 })
    expect(t.held.value).toMatchObject({ pick: { kind: 'part', ref: 'R1', at: h('B3') }, side: 'top', target: h('B3'), turns: 0, bend: 'row-first' })
    expect(t.held.value!.snapshot).toBe(stable(f.board.value!.parts[0]))
    // Touch: the first tap on another hole previews there, the second places.
    t.onMoveClick('top', { col: 3.2, row: 4.9 })
    expect(t.held.value!.target).toEqual(h('E3'))
    expect(t.preview.value!.reason).toBeNull()
    expect(t.preview.value!.board.parts[0]).toMatchObject({ at: 'E2', to: 'E5' })
    expect(f.applied).toHaveLength(0)
    t.onMoveClick('top', at('E3'))
    expect(f.applied).toHaveLength(1)
    expect(f.board.value!.parts[0]).toMatchObject({ at: 'E2', to: 'E5' })
    expect(t.held.value).toBeNull()
    expect(t.preview.value).toBeNull()
    expect(f.notes).toEqual([])
  })

  test('a click on empty board picks up nothing', () => {
    t.tool.value = 'move'
    t.onMoveClick('top', at('J9'))
    expect(t.held.value).toBeNull()
    // Not in the Move tool: no pick-up.
    t.tool.value = 'inspect'
    t.onMoveClick('top', at('B3'))
    expect(t.held.value).toBeNull()
  })

  test('hover moves the target; the click there places in one apply', () => {
    t.tool.value = 'move'
    t.onMoveClick('bottom', at('B6'))
    expect(t.held.value!.pick).toEqual({ kind: 'wire-end', id: 'W1', end: 'last', at: h('B6') })
    t.onMoveHover('top', h('C8')) // the other side: ignored
    t.onMoveHover('bottom', null) // off the board: the target stays
    expect(t.held.value!.target).toEqual(h('B6'))
    t.onMoveHover('bottom', h('B8'))
    expect(t.held.value!.target).toEqual(h('B8'))
    t.onMoveClick('top', at('B8')) // the other side: nothing
    expect(f.applied).toHaveLength(0)
    t.onMoveClick('bottom', { col: 7.8, row: 2.1 })
    expect(f.applied).toHaveLength(1)
    expect(f.board.value!.wires[0]!.points).toEqual(['B2', 'B8'])
    expect(t.held.value).toBeNull()
  })

  test('holding, a click on a hole the board\'s shape removed is ignored', () => {
    f = fakeBoard(mk({ board: { cols: 10, rows: 10, shape: { kind: 'round' } } as never, parts: [axial('R1', 'E4', 'E7', null)] }))
    t = createTools(f.deps)
    t.tool.value = 'move'
    t.onMoveClick('top', at('E4'))
    t.onMoveHover('top', h('E5'))
    t.onMoveClick('top', at('A1')) // outside the circle
    expect(t.held.value!.target).toEqual(h('E5'))
    expect(f.applied).toHaveLength(0)
  })

  test('holding, a click that rounds to a hole off the board is ignored: the copy stays where it is', () => {
    t.tool.value = 'move'
    t.onMoveClick('bottom', at('B6'))
    t.onMoveHover('bottom', h('B8'))
    const { cols, rows } = f.board.value!.board
    for (const p of [{ col: 0.4, row: 2 }, { col: 4, row: 0.3 }, { col: cols + 0.6, row: 2 }, { col: 4, row: rows + 0.6 }]) {
      t.onMoveClick('bottom', p)
      expect(t.held.value!.target).toEqual(h('B8'))
    }
    expect(f.applied).toHaveLength(0)
    expect(f.notes).toEqual([])
  })

  test('R and → turn clockwise, ← counter-clockwise; ignored for a wire end', () => {
    t.tool.value = 'move'
    t.onMoveClick('top', at('B2'))
    t.onKeydown(key('r'))
    expect(t.held.value!.turns).toBe(1)
    t.onKeydown(key('ArrowRight'))
    expect(t.held.value!.turns).toBe(2)
    t.onKeydown(key('ArrowLeft'))
    t.onKeydown(key('ArrowLeft'))
    t.onKeydown(key('ArrowLeft'))
    expect(t.held.value!.turns).toBe(3)
    t.rotate(1)
    expect(t.held.value!.turns).toBe(0)
    t.onKeydown(key('R'))
    expect(t.preview.value!.board.parts[0]).toMatchObject({ at: 'B2', to: 'E2' })
    t.place()
    expect(f.board.value!.parts[0]).toMatchObject({ at: 'B2', to: 'E2' })
    // A whole wire turns too.
    t.onMoveClick('bottom', at('B4'))
    expect(t.held.value!.pick.kind).toBe('wire')
    t.onKeydown(key('r'))
    expect(t.held.value!.turns).toBe(1)
    t.cancel()
    // A wire end does not.
    t.onMoveClick('bottom', at('B2'))
    expect(t.held.value!.pick.kind).toBe('wire-end')
    t.onKeydown(key('r'))
    t.onKeydown(key('ArrowLeft'))
    t.rotate(1)
    expect(t.held.value!.turns).toBe(0)
  })

  test('Tab flips the bend only for a held laid-wire end, and only then prevents default', () => {
    t.tool.value = 'move'
    let ev = spyKey('Tab')
    t.onKeydown(ev)
    expect(ev.prevented).toBe(false)
    // A whole wire: no bend.
    t.onMoveClick('bottom', at('B4'))
    ev = spyKey('Tab')
    t.onKeydown(ev)
    expect(ev.prevented).toBe(false)
    expect(t.held.value!.bend).toBe('row-first')
    t.cancel()
    // A flying wire end: no bend.
    t.onMoveClick('bottom', at('H9'))
    expect(t.held.value!.pick).toMatchObject({ kind: 'wire-end', id: 'W2' })
    ev = spyKey('Tab')
    t.onKeydown(ev)
    expect(ev.prevented).toBe(false)
    expect(t.held.value!.bend).toBe('row-first')
    t.cancel()
    // A laid wire end: Tab switches, and so does switchBend.
    t.onMoveClick('bottom', at('B6'))
    t.onMoveHover('bottom', h('D8'))
    expect(t.preview.value!.board.wires[0]!.points).toEqual(['B2', 'B8', 'D8'])
    ev = spyKey('Tab')
    t.onKeydown(ev)
    expect(ev.prevented).toBe(true)
    expect(t.held.value!.bend).toBe('col-first')
    expect(t.preview.value!.board.wires[0]!.points).toEqual(['B2', 'D2', 'D8'])
    t.switchBend()
    expect(t.held.value!.bend).toBe('row-first')
  })

  test('a refused spot notifies the reason and keeps holding; nothing is applied', () => {
    t.tool.value = 'move'
    t.onMoveClick('top', at('B2'))
    t.onMoveHover('top', h('B8')) // the far lead lands on column 11
    const reason = t.preview.value!.reason
    expect(reason).toEqual(expect.any(String))
    t.onMoveClick('top', at('B8'))
    expect(f.notes).toEqual([reason])
    expect(f.applied).toHaveLength(0)
    expect(t.held.value).not.toBeNull()
    t.place()
    expect(f.notes).toEqual([reason, reason])
    expect(f.applied).toHaveLength(0)
  })

  test('Esc puts it back: no apply, held is null', () => {
    t.tool.value = 'move'
    t.onMoveClick('top', at('B3'))
    t.onMoveHover('top', h('E3'))
    t.onKeydown(key('Escape'))
    expect(t.held.value).toBeNull()
    expect(f.applied).toHaveLength(0)
    expect(t.tool.value).toBe('move')
  })

  test('a remote change to the held item drops it with "<ref> was changed on another device; pick it up again."', () => {
    t.tool.value = 'move'
    t.onMoveClick('top', at('B3'))
    // A change elsewhere keeps the hold.
    f.board.value = { ...f.board.value!, trails: [trail('T1', ['J2', 'J5'])] }
    expect(t.held.value).not.toBeNull()
    f.board.value = { ...f.board.value!, parts: [{ ...f.board.value!.parts[0]!, at: 'C2', to: 'C5' }] }
    expect(t.held.value).toBeNull()
    expect(f.notes).toEqual(['R1 was changed on another device; pick it up again.'])
    // A wire, by its end.
    t.onMoveClick('bottom', at('B6'))
    f.board.value = { ...f.board.value!, wires: [laid('W1', ['B2', 'B7']), flying('W2', ['H2', 'H9'])] }
    expect(t.held.value).toBeNull()
    expect(f.notes[1]).toBe('Wire W1 was changed on another device; pick it up again.')
    expect(f.applied).toHaveLength(0)
  })

  test('a remote deletion of the held item drops it too', () => {
    t.tool.value = 'move'
    t.onMoveClick('bottom', at('B4'))
    expect(t.held.value!.pick).toMatchObject({ kind: 'wire', id: 'W1' })
    f.board.value = { ...f.board.value!, wires: [flying('W2', ['H2', 'H9'])] }
    expect(t.held.value).toBeNull()
    expect(f.notes).toEqual(['Wire W1 was changed on another device; pick it up again.'])
  })

  test('Ctrl/Cmd+Z while holding drops the pick, then undoes', () => {
    t.tool.value = 'move'
    const start = f.board.value
    t.onMoveClick('top', at('B3'))
    t.onMoveClick('top', at('E3'))
    t.onMoveClick('top', at('E3'))
    const moved = f.board.value
    t.onMoveClick('top', at('E3'))
    expect(t.held.value).not.toBeNull()
    t.onKeydown(key('z', { ctrlKey: true }))
    expect(t.held.value).toBeNull()
    expect(f.board.value).toBe(start)
    t.onMoveClick('top', at('B3'))
    t.onKeydown(key('Z', { metaKey: true, shiftKey: true }))
    expect(t.held.value).toBeNull()
    expect(f.board.value).toBe(moved)
    expect(f.notes).toEqual([])
  })

  test('switching tool drops the pick without applying', () => {
    t.tool.value = 'move'
    t.onMoveClick('top', at('B3'))
    t.onMoveHover('top', h('E3'))
    t.onKeydown(key('p'))
    expect(t.tool.value).toBe('pencil')
    expect(t.held.value).toBeNull()
    expect(f.applied).toHaveLength(0)
    expect(f.notes).toEqual([])
  })

  test('locked: no pick-up, and M does not select Move', () => {
    let locked = true
    t = createTools({ ...f.deps, locked: () => locked })
    t.onKeydown(key('m'))
    expect(t.tool.value).toBe('inspect')
    t.tool.value = 'move'
    t.onMoveClick('top', at('B3'))
    expect(t.held.value).toBeNull()
    // Held, then locked: placing applies nothing.
    locked = false
    t.onMoveClick('top', at('B3'))
    t.onMoveHover('top', h('E3'))
    locked = true
    t.place()
    t.onMoveClick('top', at('E3'))
    expect(f.applied).toHaveLength(0)
  })
  test('a remote copy of the held item with its keys reordered keeps the hold', () => {
    t.tool.value = 'move'
    t.onMoveClick('top', at('B3'))
    const p = f.board.value!.parts[0]!
    const reordered = Object.fromEntries(Object.entries(p).reverse()) as typeof p
    expect(JSON.stringify(reordered)).not.toBe(JSON.stringify(p))
    f.board.value = { ...f.board.value!, parts: [reordered], trails: [trail('T1', ['J2', 'J5'])] }
    expect(t.held.value).not.toBeNull()
    expect(f.notes).toEqual([])
  })

  test('a placement the live board refuses keeps holding and says why', () => {
    t = createTools({ ...f.deps, apply: () => false })
    t.tool.value = 'move'
    t.onMoveClick('top', at('B3'))
    t.onMoveHover('top', h('E3'))
    t.place()
    expect(t.held.value).toMatchObject({ pick: { kind: 'part', ref: 'R1' }, target: h('E3') })
    expect(f.notes).toEqual(['Could not place R1: the board is read-only right now.'])
    t.onMoveClick('bottom', at('B4')) // the other side: still holding R1
    t.cancel()
    t.onMoveClick('bottom', at('B4'))
    t.onMoveHover('bottom', h('C4'))
    t.place()
    expect(f.notes[1]).toBe('Could not place wire W1: the board is read-only right now.')
    expect(t.held.value).not.toBeNull()
  })

  test('locked while holding: the next action or key drops the pick quietly', () => {
    let locked = false
    t = createTools({ ...f.deps, locked: () => locked })
    t.tool.value = 'move'
    const hold = () => {
      locked = false
      t.onMoveClick('top', at('B3'))
      expect(t.held.value).not.toBeNull()
      locked = true
    }
    hold()
    t.onKeydown(key('r'))
    expect(t.held.value).toBeNull()
    hold()
    t.onMoveHover('top', h('E3'))
    expect(t.held.value).toBeNull()
    hold()
    t.onMoveClick('top', at('E3'))
    expect(t.held.value).toBeNull()
    hold()
    t.place()
    expect(t.held.value).toBeNull()
    expect(f.notes).toEqual([])
    expect(f.applied).toHaveLength(0)
  })

  test('paused (reconnecting) while holding: the hold stays, moves are ignored, place refuses; resumed, place works', () => {
    let paused = false
    t = createTools({ ...f.deps, locked: () => paused, paused: () => paused })
    t.tool.value = 'move'
    t.onMoveClick('top', at('B3'))
    t.onMoveHover('top', h('E3'))
    paused = true
    // Clicks, hovers, keys and Rotate change nothing, and say nothing (Esc is tested below).
    t.onMoveHover('top', h('G3'))
    t.onMoveClick('top', at('G3'))
    t.onKeydown(key('r'))
    t.rotate(1) // the touch bar's Rotate
    expect(t.held.value).toMatchObject({ pick: { kind: 'part', ref: 'R1' }, target: h('E3'), turns: 0 })
    expect(t.preview.value!.reason).toBeNull()
    expect(f.notes).toEqual([])
    // Placing refuses and keeps holding.
    t.place()
    expect(t.held.value).toMatchObject({ target: h('E3') })
    expect(f.notes).toEqual(['Could not place R1: the board is read-only right now.'])
    expect(f.applied).toHaveLength(0)
    // Back live: the same hold places.
    paused = false
    t.onMoveClick('top', at('E3'))
    expect(f.applied).toHaveLength(1)
    expect(f.board.value!.parts[0]).toMatchObject({ at: 'E2', to: 'E5' })
    expect(t.held.value).toBeNull()
  })

  test('locked but not paused (3D, view only, a revision): still drops the hold quietly', () => {
    let locked = false
    t = createTools({ ...f.deps, locked: () => locked, paused: () => false })
    t.tool.value = 'move'
    t.onMoveClick('top', at('B3'))
    locked = true
    t.place()
    expect(t.held.value).toBeNull()
    expect(f.notes).toEqual([])
  })

  test('on a mirrored side, rotating turns the other way in board terms (clockwise on screen)', () => {
    let mirror = true
    t = createTools({ ...f.deps, mirrored: side => side === 'bottom' && mirror })
    t.tool.value = 'move'
    t.onMoveClick('bottom', at('B4')) // W1, by its line
    expect(t.held.value!.pick).toMatchObject({ kind: 'wire', id: 'W1' })
    t.onKeydown(key('r'))
    expect(t.held.value!.turns).toBe(3)
    t.onKeydown(key('ArrowLeft'))
    expect(t.held.value!.turns).toBe(0)
    t.rotate(1) // the touch bar's Rotate
    expect(t.held.value!.turns).toBe(3)
    // Not mirrored: as before.
    mirror = false
    t.rotate(1)
    expect(t.held.value!.turns).toBe(0)
    t.onKeydown(key('r'))
    expect(t.held.value!.turns).toBe(1)
    // The top side is never mirrored.
    mirror = true
    t.cancel()
    t.onMoveClick('top', at('B3'))
    t.onKeydown(key('r'))
    expect(t.held.value!.turns).toBe(1)
  })

  test('picks only from what is drawn: a hidden wire over a part is never picked', () => {
    t = createTools({ ...f.deps, pickable: b => ({ ...b, wires: [] }) })
    t.tool.value = 'move'
    t.onMoveClick('bottom', at('B2')) // W1's end, and R1's pin
    expect(t.held.value?.pick.kind ?? null).not.toBe('wire-end')
    expect(t.held.value?.pick.kind ?? null).not.toBe('wire')
    t.cancel()
    t.onMoveClick('bottom', at('B4')) // only W1's line
    expect(t.held.value).toBeNull()
    // Placing still works on the whole board.
    t.onMoveClick('top', at('B3'))
    t.onMoveClick('top', at('E3'))
    t.onMoveClick('top', at('E3'))
    expect(f.board.value!.parts[0]).toMatchObject({ at: 'E2', to: 'E5' })
    expect(f.board.value!.wires).toHaveLength(2)
  })

  test('Esc puts back even while paused or locked (it changes nothing)', () => {
    let paused = false
    t = createTools({ ...f.deps, locked: () => paused, paused: () => paused })
    t.tool.value = 'move'
    t.onMoveClick('top', at('B3'))
    paused = true
    t.onKeydown(key('Escape'))
    expect(t.held.value).toBeNull()
    expect(f.applied).toHaveLength(0)
    expect(f.notes).toEqual([])
  })

  test('← → prevent default (no page scroll) while turning; R does not need to', () => {
    t.tool.value = 'move'
    t.onMoveClick('top', at('B3'))
    for (const k of ['ArrowLeft', 'ArrowRight']) {
      const ev = spyKey(k)
      t.onKeydown(ev)
      expect(ev.prevented, k).toBe(true)
    }
    const r = spyKey('r')
    t.onKeydown(r)
    expect(r.prevented).toBe(false)
    // Not holding: the arrows are left alone.
    t.cancel()
    const ev = spyKey('ArrowLeft')
    t.onKeydown(ev)
    expect(ev.prevented).toBe(false)
  })
})

describe('on a breadboard', () => {
  const bb = () => mk({ board: breadboard400() })
  test('the pencil draws a jumper: one undo step per wire change, none for the start', () => {
    const { deps, board, applied } = fakeBoard(bb())
    const t = createTools(deps)
    t.tool.value = 'pencil'
    t.onHoleClick('top', h('D3'))
    expect(applied).toHaveLength(0)
    expect(t.drawing.value?.start).toBe('D3')
    t.onHoleClick('top', h('D9'))
    t.onHoleClick('top', h('D9'))
    expect(applied).toHaveLength(1)
    expect(board.value!.wires.map(w => w.points)).toEqual([['D3', 'D9']])
    expect(t.drawing.value).toBeNull()
  })
  test('Esc before the second click leaves nothing', () => {
    const { deps, board } = fakeBoard(bb())
    const t = createTools(deps)
    t.tool.value = 'pencil'
    t.onHoleClick('top', h('D3'))
    t.onKeydown(key('Escape'))
    expect(t.drawing.value).toBeNull()
    expect(board.value!.wires).toEqual([])
  })
  test('the J key does nothing', () => {
    const { deps } = fakeBoard(bb())
    const t = createTools(deps)
    t.onKeydown(key('j'))
    expect(t.tool.value).toBe('inspect')
  })
})

describe('the Cut tool', () => {
  test('C picks it on a stripboard, and a click cuts (one undo step)', () => {
    const { deps, board, applied } = fakeBoard(mk({ board: { strips: [{ from: 'B1', to: 'B10' }] } }))
    const t = createTools(deps)
    t.onKeydown(key('c'))
    expect(t.tool.value).toBe('cut')
    t.onHoleClick('bottom', h('B5'))
    expect(applied).toHaveLength(1)
    expect(board.value!.cuts).toEqual(['B5'])
  })
  test('C does nothing on a board without strips', () => {
    const { deps } = fakeBoard(mk())
    const t = createTools(deps)
    t.onKeydown(key('c'))
    expect(t.tool.value).toBe('inspect')
  })
})

describe('the Block tool', () => {
  test('B picks it; two clicks make a zone, a click on it takes it away', () => {
    const { deps, board, applied, notes } = fakeBoard(mk())
    const t = createTools(deps)
    t.onKeydown(key('b'))
    expect(t.tool.value).toBe('block')
    t.onBlockPoint({ col: 2, row: 2 })
    expect(t.blockStart.value).toEqual({ col: 2, row: 2 })
    t.onBlockPoint({ col: 3.1, row: 2.9 })
    expect(board.value!.board.blocked).toEqual([{ holes: ['B2', 'B3', 'C2', 'C3'], reason: 'keep clear' }])
    t.onBlockPoint({ col: 2, row: 3 })
    expect(board.value!.board.blocked).toEqual([])
    expect(notes).toEqual(['Removed the no-go zone (keep clear).'])
    expect(applied).toHaveLength(2)
  })
  test('a mounting hole goes where clicked; Esc forgets a first corner', () => {
    const { deps, board } = fakeBoard(mk())
    const t = createTools(deps)
    t.tool.value = 'block'
    t.blockKind.value = 'mount'
    t.onBlockPoint({ col: 5.5, row: 5.5 })
    expect(board.value!.board.mountingHoles).toHaveLength(1)
    t.blockKind.value = 'zone'
    t.onBlockPoint({ col: 1, row: 1 })
    t.onKeydown(key('Escape'))
    expect(t.blockStart.value).toBeNull()
  })
})

describe('the Block tool, changing kind', () => {
  test('forgets a first corner', () => {
    const { deps, board } = fakeBoard(mk())
    const t = createTools(deps)
    t.tool.value = 'block'
    t.onBlockPoint({ col: 3, row: 3 })
    t.blockKind.value = 'mount'
    expect(t.blockStart.value).toBeNull()
    t.onBlockPoint({ col: 6.5, row: 6.5 })
    expect(board.value!.board.mountingHoles).toHaveLength(1)
    expect(board.value!.board.blocked).toEqual([])
  })
})

describe('the Place tool', () => {
  const placeTools = (start: BoardFile = mk({})) => {
    const f = fakeBoard(start)
    const t = createTools(f.deps)
    t.onKeydown(key('a'))
    return { ...f, t }
  }

  test('A picks it; a click moves the copy, a second on the same hole places, with the next free ref', () => {
    const { t, board, applied } = placeTools()
    expect(t.tool.value).toBe('place')
    t.onPlaceClick('top', { col: 2, row: 2 })
    expect(applied).toHaveLength(0)
    t.placeChoice.value = { entry: 'dip', footprint: 'dip8' }
    t.onPlaceClick('top', { col: 2.2, row: 1.9 })
    expect(t.placeView.value?.ref).toBe('U1')
    expect(applied).toHaveLength(0)
    t.onPlaceClick('top', { col: 2, row: 2 })
    expect(applied).toHaveLength(1)
    expect(board.value!.parts[0]).toMatchObject({ ref: 'U1', footprint: 'dip8', at: 'B2', rotation: 0 })
    expect(t.lastPlaced.value).toEqual({ entry: 'dip', footprint: 'dip8' })
    // The tool stays on the same part: the copy is now U2.
    expect(t.placeView.value?.ref).toBe('U2')
  })

  test('parts go on the top only', () => {
    const { t, applied, notes } = placeTools()
    t.placeChoice.value = { entry: 'dip', footprint: 'dip8' }
    t.onPlaceClick('bottom', { col: 2, row: 2 })
    expect(applied).toHaveLength(0)
    expect(notes.at(-1)).toMatch(/top/)
  })

  test('R turns and X flips the copy; a refused spot says why and places nothing', () => {
    const { t, applied, notes } = placeTools()
    t.placeChoice.value = { entry: 'dip', footprint: 'dip8' }
    t.onPlaceHover('top', h('B2'))
    t.onKeydown(key('r'))
    t.onKeydown(key('x'))
    expect(t.placeView.value?.part).toMatchObject({ rotation: 90, flip: true })
    // Turned a quarter, the chip reaches left of column 1.
    expect(t.placeView.value?.result.reason).toMatch(/off the board/)
    t.onPlaceClick('top', { col: 2, row: 2 })
    expect(applied).toHaveLength(0)
    expect(notes.at(-1)).toMatch(/off the board/)
  })

  test('a two-lead part: lead a, then lead b along the row; Esc goes back to lead a', () => {
    const { t, board, applied } = placeTools()
    t.placeChoice.value = { entry: 'diode', footprint: 'axial' }
    t.onPlaceHover('top', h('B2'))
    expect(t.placeView.value?.part).toMatchObject({ at: 'B2', to: 'B5' })
    t.onPlaceClick('top', { col: 2, row: 2 })
    expect(t.placing.value.leadA).toEqual(h('B2'))
    t.onPlaceHover('top', h('B9'))
    expect(t.placeView.value?.part).toMatchObject({ at: 'B2', to: 'B8' })
    t.onKeydown(key('Escape'))
    expect(t.placing.value.leadA).toBeNull()
    t.onPlaceHover('top', h('B2'))
    t.onPlaceClick('top', { col: 2, row: 2 })
    t.onPlaceHover('top', h('F2'))
    t.onPlaceClick('top', { col: 2, row: 6 })
    expect(applied).toHaveLength(1)
    expect(board.value!.parts[0]).toMatchObject({ ref: 'D1', value: '1N4148', at: 'B2', to: 'F2', pins: { a: null, b: null } })
    expect(t.placing.value.leadA).toBeNull()
  })

  test('nothing places while locked, and leaving the tool forgets lead a', () => {
    let locked = false
    const f = fakeBoard(mk({}))
    const t = createTools({ ...f.deps, locked: () => locked })
    t.tool.value = 'place'
    t.placeChoice.value = { entry: 'resistor', footprint: 'axial' }
    t.onPlaceClick('top', { col: 2, row: 2 })
    t.onPlaceClick('top', { col: 2, row: 2 })
    expect(t.placing.value.leadA).toEqual(h('B2'))
    locked = true
    t.onPlaceHover('top', h('B6'))
    t.onPlaceClick('top', { col: 2, row: 2 })
    expect(f.applied).toHaveLength(0)
    locked = false
    t.tool.value = 'move'
    expect(t.placing.value).toMatchObject({ leadA: null, target: null })
  })
})

describe('Inspect: the selected part', () => {
  const start = () => mk({ parts: [{ ...axial('R1', 'B2', 'B5', null), value: '10k' }], legFolds: [{ lead: 'R1.a', to: 'C2' }] })

  test('a click on a part selects it; elsewhere clears it', () => {
    const f = fakeBoard(start())
    const t = createTools(f.deps)
    t.onInspectClick('top', { col: 3.5, row: 2 })
    expect(t.selected.value).toBe('R1')
    t.onInspectClick('top', { col: 8, row: 8 })
    expect(t.selected.value).toBeNull()
  })

  test('a rename keeps it selected and moves its leg folds; a refused one says why', () => {
    const f = fakeBoard(start())
    const t = createTools(f.deps)
    t.selected.value = 'R1'
    expect(t.editSelected({ ref: 'R9' })).toBe(true)
    expect(t.selected.value).toBe('R9')
    expect(f.board.value!.legFolds).toEqual([{ lead: 'R9.a', to: 'C2' }])
    expect(f.notes).toEqual([])
    expect(t.editSelected({ ref: 'R 2' })).toBe(false)
    expect(t.selected.value).toBe('R9')
    expect(f.notes.at(-1)).toMatch(/space/)
    // Nothing changed: no undo step.
    expect(t.editSelected({ value: '10k' })).toBe(true)
    expect(f.applied).toHaveLength(1)
  })

  test('Delete removes it, undo brings it back; a part deleted elsewhere closes the card', () => {
    const f = fakeBoard(start())
    const t = createTools(f.deps)
    t.selected.value = 'R1'
    t.onKeydown(key('Delete'))
    expect(f.board.value!.parts).toEqual([])
    expect(f.board.value!.legFolds).toEqual([])
    expect(t.selected.value).toBeNull()
    expect(f.notes.at(-1)).toMatch(/Deleted R1/)
    f.deps.undo()
    expect(f.board.value!.parts).toHaveLength(1)
    t.selected.value = 'R1'
    f.board.value = mk({})
    expect(t.selected.value).toBeNull()
    expect(f.notes.at(-1)).toMatch(/R1 is gone/)
  })

  test('nothing is deleted while locked or typing', () => {
    let locked = true
    const f = fakeBoard(start())
    const t = createTools({ ...f.deps, locked: () => locked })
    t.selected.value = 'R1'
    t.onKeydown(key('Delete'))
    t.deleteSelected()
    expect(f.board.value!.parts).toHaveLength(1)
    locked = false
    t.onKeydown(key('Backspace', { target: { tagName: 'INPUT' } }))
    expect(f.board.value!.parts).toHaveLength(1)
  })
})

describe('the pencil on the parts side of a one-sided board (a wire link)', () => {
  const strips = { cols: 20, strips: 'ABCDEFGHIJ'.split('').map(r => ({ from: `${r}1`, to: `${r}20` })) }
  const start = () => {
    const x = fakeBoard(mk({ board: strips }))
    const tools = createTools(x.deps)
    tools.tool.value = 'pencil'
    return { ...x, tools }
  }
  test('two clicks make the wire in one undo step; the first changes nothing; undo and redo take it and bring it back', () => {
    const { deps, board, applied, notes, tools } = start()
    tools.onHoleClick('top', h('B5'))
    expect(applied).toHaveLength(0)
    expect(notes).toEqual([])
    expect(tools.drawing.value).toEqual({ trailId: 'W1', side: 'top', jumper: true, start: 'B5' })
    tools.onHoleClick('top', h('F5'))
    expect(applied).toHaveLength(1)
    expect(board.value!.wires).toEqual([{ id: 'W1', kind: 'laid', side: 'top', points: ['B5', 'F5'], bareSegments: [], joints: [] }])
    expect(board.value!.trails).toEqual([])
    tools.onHoleClick('top', h('F5'))
    expect(applied).toHaveLength(1)
    expect(tools.drawing.value).toBeNull()
    deps.undo()
    expect(board.value!.wires).toEqual([])
    deps.redo()
    expect(board.value!.wires.map(w => w.points)).toEqual([['B5', 'F5']])
  })
  test('undo while drawing drops the drawing; Esc before the second click leaves nothing', () => {
    const { deps, board, tools } = start()
    tools.onHoleClick('top', h('B5'))
    tools.onHoleClick('top', h('F5'))
    expect(tools.drawing.value?.trailId).toBe('W1')
    deps.undo()
    expect(tools.drawing.value).toBeNull()
    tools.onHoleClick('top', h('C3'))
    tools.onKeydown(key('Escape'))
    expect(tools.drawing.value).toBeNull()
    expect(board.value!.wires).toEqual([])
  })
  test('a click on the bottom while a link is half drawn ends it and starts a trail there', () => {
    const { board, tools } = start()
    tools.onHoleClick('top', h('B5'))
    tools.onHoleClick('bottom', h('C3'))
    expect(tools.drawing.value).toEqual({ trailId: 'T1', side: 'bottom' })
    expect(board.value!.wires).toEqual([])
  })
  test('a refused hole says why and keeps the drawing', () => {
    const x = fakeBoard(mk({ board: strips, parts: [{ ref: 'J1', footprint: 'terminal-2p-508', at: 'C3', rotation: 0, pins: { 1: null, 2: null } }] }))
    const tools = createTools(x.deps)
    tools.tool.value = 'pencil'
    tools.onHoleClick('top', h('A4'))
    tools.onHoleClick('top', h('C4'))
    expect(x.notes).toEqual(['Hole C4 is under J1, which sits flat on the board: a wire has no room there. Go round J1.'])
    expect(x.applied).toHaveLength(0)
    expect(tools.drawing.value?.start).toBe('A4')
  })
  const chip = () => {
    const pins = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [i + 1, null]))
    const x = fakeBoard(mk({ board: strips, parts: [{ ref: 'U1', footprint: 'dip8', at: 'E10', rotation: 0, pins }] }))
    const tools = createTools(x.deps)
    tools.tool.value = 'pencil'
    return { ...x, tools }
  }
  test('a leg\'s hole is taken as a corner; the wire cannot END there, and says so when its last hole is clicked again', () => {
    const { board, notes, tools } = chip()
    for (const n of ['B10', 'E10', 'E10']) tools.onHoleClick('top', h(n))
    expect(notes).toEqual(['Hole E10 holds U1.1: a wire end needs a hole of its own (use another hole on the same strip). Click on to that hole, or press Esc to end the wire at its last good hole.'])
    expect(tools.drawing.value?.trailId).toBe('W1')
    // On to a free hole of the same strip: E10 was only a corner.
    tools.onHoleClick('top', h('E7'))
    tools.onHoleClick('top', h('E7'))
    expect(tools.drawing.value).toBeNull()
    expect(board.value!.wires.map(w => w.points)).toEqual([['B10', 'E10', 'E7']])
  })
  test('Esc (or another tool) on a hole that cannot hold an end cuts the wire back to one that can, and says so', () => {
    const one = chip()
    for (const n of ['B5', 'B10', 'E10']) one.tools.onHoleClick('top', h(n))
    one.tools.onKeydown(key('Escape'))
    expect(one.board.value!.wires.map(w => w.points)).toEqual([['B5', 'B10']])
    expect(one.notes).toEqual(['Wire W1 now ends at B10. Hole E10 holds U1.1: a wire end needs a hole of its own (use another hole on the same strip).'])
    const two = chip()
    for (const n of ['B10', 'E10']) two.tools.onHoleClick('top', h(n))
    two.tools.tool.value = 'inspect'
    expect(two.board.value!.wires).toEqual([])
    expect(two.notes).toEqual(['Wire W1 was not kept. Hole E10 holds U1.1: a wire end needs a hole of its own (use another hole on the same strip).'])
    // A link that ends well is left as it is, without a word.
    const three = chip()
    for (const n of ['B5', 'D5']) three.tools.onHoleClick('top', h(n))
    three.tools.onKeydown(key('Escape'))
    expect(three.board.value!.wires.map(w => w.points)).toEqual([['B5', 'D5']])
    expect(three.notes).toEqual([])
  })
  test('Erase takes the link out, and Move picks it up and sets it down', () => {
    const { board, applied, tools } = start()
    for (const n of ['B5', 'F5', 'F5']) tools.onHoleClick('top', h(n))
    tools.tool.value = 'move'
    tools.onMoveClick('top', { col: 5, row: 4 }) // on the wire's line, at D5
    expect(tools.held.value?.pick).toMatchObject({ kind: 'wire', id: 'W1' })
    tools.onMoveClick('top', { col: 8, row: 4 })
    tools.onMoveClick('top', { col: 8, row: 4 })
    expect(board.value!.wires.map(w => w.points)).toEqual([['B8', 'F8']])
    tools.tool.value = 'erase'
    tools.onSegmentClick('top', h('C8'), h('D8'))
    expect(board.value!.wires).toEqual([])
    expect(applied).toHaveLength(3)
  })
})
