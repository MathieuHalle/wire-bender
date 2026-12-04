// What the Pencil says it draws, per board type and side: it must match what core/edit.ts does.
import { describe, expect, it } from 'vitest'
import { presetBoard } from '~core/boardPresets'
import { pencilClick } from '~core/edit'
import { drawingLine, pencilBoard, pencilHelp, pencilLine, type PencilBoard } from '../../app/utils/pencilHelp'
import { breadboard400, mk } from '../core/helpers'

describe('pencilBoard', () => {
  it('tells the four kinds apart', () => {
    expect(pencilBoard(mk({ board: breadboard400() }).board)).toBe('breadboard')
    expect(pencilBoard(presetBoard('vero-64x95', 'v')!.board)).toBe('stripboard')
    expect(pencilBoard(mk().board)).toBe('one-sided')
    expect(pencilBoard(mk({ board: { type: 'two-sided' } }).board)).toBe('two-sided')
    expect(pencilBoard(presetBoard('proto-5x7', 'p')!.board)).toBe('two-sided')
  })
})

describe('what the help says is what the Pencil does', () => {
  const boards: Record<PencilBoard, () => ReturnType<typeof mk>> = {
    'breadboard': () => mk({ board: breadboard400() }),
    'stripboard': () => mk({ board: { strips: [{ from: 'B1', to: 'B10' }, { from: 'C1', to: 'C10' }] } }),
    'one-sided': () => mk(),
    'two-sided': () => mk({ board: { type: 'two-sided' } })
  }
  /** What two clicks on that side leave on the board. */
  const made = (kind: PencilBoard, side: 'top' | 'bottom') => {
    const b = boards[kind]()
    const one = pencilClick(b, side, { col: 3, row: 2 }, null)
    if (!one.ok) return 'refused'
    const two = pencilClick(one.board, side, { col: 3, row: 3 }, one.drawing)
    if (!two.ok) return 'refused'
    return two.board.wires.length ? 'wire' : two.board.trails.length ? 'trail' : 'nothing'
  }
  it('a one-sided board and a stripboard: a wire link on top, a trail on the bottom', () => {
    for (const kind of ['stripboard', 'one-sided'] as const) {
      expect(made(kind, 'top'), kind).toBe('wire')
      expect(made(kind, 'bottom'), kind).toBe('trail')
      const text = pencilHelp(kind).lines
      expect(text[0]).toMatch(/^Top \(parts side\): a wire link\./)
      expect(text[1]).toMatch(/^Bottom \(solder side\): a bare trail/)
      expect(pencilLine(kind)).toMatch(/on the top a click starts a wire link .* on the bottom, a bare trail/)
    }
    expect(pencilHelp('stripboard').lines[0]).toContain('soldered to the strips underneath')
  })
  it('a two-sided board: a trail on either side', () => {
    expect(made('two-sided', 'top')).toBe('trail')
    expect(made('two-sided', 'bottom')).toBe('trail')
    expect(pencilHelp('two-sided').lines).toEqual(['Draws a bare trail on the side you click, top or bottom: this board has pads on both.'])
  })
  it('a breadboard: jumpers (the Pencil itself refuses; the Jumper tool draws them)', () => {
    expect(made('breadboard', 'top')).toBe('refused')
    expect(pencilHelp('breadboard').lines[0]).toContain('jumper')
    expect(pencilLine('breadboard')).toBe('Jumper: click a hole to start a jumper')
  })
})

describe('drawingLine', () => {
  it('names what is being drawn and how to end it', () => {
    expect(drawingLine('stripboard', { trailId: 'T2', side: 'bottom' })).toBe('Drawing T2 on bottom: click the last hole again or press Esc to end')
    expect(drawingLine('breadboard', { trailId: 'W1', side: 'top', jumper: true, start: 'D3' })).toBe('Drawing jumper W1: click the last hole again or press Esc to end')
    expect(drawingLine('stripboard', { trailId: 'W1', side: 'top', jumper: true, start: 'B5' }))
      .toBe('Drawing a wire link from B5 on top: click the hole where its other end goes (same row or column)')
    expect(drawingLine('one-sided', { trailId: 'W1', side: 'top', jumper: true }))
      .toBe('Drawing wire link W1 on top: click another hole to add a corner; click the last hole again or press Esc to end')
  })
})
