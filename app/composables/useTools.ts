// The editing tools: pencil (draw trails; wire links on the parts side of a one-sided board; jumpers on a breadboard), erase (cut a segment), joint (toggle a solder
// joint), move (pick up a part, a wire or a wire end and set it down elsewhere), inspect
// (no edits), navigate (no edits; every left-drag pans the canvas), place (add a part from the library). Every successful click is one `apply`, so one undo step; a
// rejected edit changes nothing and shows its reason. All edits go through core/edit.
import { computed, onBeforeUnmount, onMounted, ref, watch, type ComputedRef, type Ref } from 'vue'
import type { BoardFile, Side } from '~core/schema'
import { parseHole, type Hole } from '~core/holes'
import { eraseSegment, finishLink, jumperClick, pencilClick, toggleCut, toggleJoint, type Drawing, type EditResult } from '~core/edit'
import { movePart, moveWire, moveWireEnd, pickAt, type Bend, type MoveResult, type Pick as MovePick, type Turns } from '~core/move'
import { holeExists } from '~core/boardShape'
import { addGridCutout, addMountingHole, addZone, removeFeatureAt, type FeatureEdit, type MountSize } from '~core/editFeatures'
import { isStripboard } from '~core/strips'
import { PLACING_START, abandonedNote, placePreview, type PlaceChoice, type PlacePreview, type Placing } from '../utils/place'
import { FOOTPRINTS } from '~core/footprints'
import { deletePart, editPart, type PartEdit, type PartFields } from '~core/placeParts'
import type { Tool } from '~/utils/boardView'
import { TOOL_KEYS, toolOnBoard } from '../utils/keys'
import { stable } from '#shared/yboard'
import type { LiveBoard } from './useLiveBoard'

export interface ToolDeps {
  board: Readonly<Ref<BoardFile | null>>
  /** Writes an edit; the live board refuses it (false) while read-only. */
  apply(next: BoardFile): unknown
  undo(): unknown
  redo(): unknown
  /** Shows a rejection reason (a toast in the app). */
  notify(reason: string): void
  /** Clock in ms (tests pass a fake). */
  now?: () => number
  /** True while editing is off (the 3D view, or a board not live): no edits, no edit-tool keys, no undo (H for Navigate still works). */
  locked?: () => boolean
  /**
   * True while editing is only paused (the live board reconnecting): a lock that keeps what
   * the Move tool holds. Moves are ignored and placing refuses until it is over.
   */
  paused?: () => boolean
  /** True when a side is drawn mirrored: a turn clockwise on screen is counter-clockwise on the board there. */
  mirrored?: (side: Side) => boolean
  /** What a Move click may pick up: the board as drawn (hidden items and layers left out). Placing uses the whole board. */
  pickable?: (board: BoardFile) => BoardFile
}

/** A second click this soon on the hole where a drawing just ended is the rest of a double click. */
const DOUBLE_CLICK_MS = 500

/** What the Move tool holds: the pick, the side it was picked on, where it would land, how it is turned and bent. */
export interface Held {
  pick: MovePick
  side: Side
  target: Hole
  turns: Turns
  bend: Bend
  /** `stable` JSON (sorted keys) of the held part or wire at pick-up: a remote change to it drops the pick. */
  snapshot: string
}

/** The part or wire a pick names, as it is on `board` now (undefined once deleted). */
function pickedItem(board: BoardFile, pick: MovePick): unknown {
  return pick.kind === 'part' ? board.parts.find(p => p.ref === pick.ref) : board.wires.find(w => w.id === pick.id)
}

/** The board with the held item set down at its target (the reason says why not). */
function moveHeld(board: BoardFile, h: Held): MoveResult {
  const { pick, target, turns } = h
  if (pick.kind === 'part') return movePart(board, pick.ref, { from: pick.at, to: target, turns })
  if (pick.kind === 'wire') return moveWire(board, pick.id, { from: pick.at, to: target, turns })
  return moveWireEnd(board, pick.id, pick.end, target, h.bend)
}

/** What the Block tool makes: a no-go zone, a cutout, or a mounting hole. */
export type BlockKind = 'zone' | 'cutout' | 'mount'

/** Typing in a field must never trigger a shortcut. */
export function isTyping(target: EventTarget | null): boolean {
  const t = target as HTMLElement | null
  if (!t || typeof t !== 'object') return false
  if (t.isContentEditable) return true
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName ?? '')
}

/** Exported for tests; the app uses `useTools()`. */
export function createTools(deps: ToolDeps) {
  const tool = ref<Tool>('inspect')
  const drawing = ref<Drawing | null>(null)
  const message = ref<string | null>(null)
  const now = deps.now ?? (() => Date.now())
  const locked = deps.locked ?? (() => false)
  const paused = deps.paused ?? (() => false)
  const mirrored = deps.mirrored ?? (() => false)
  const pickable = deps.pickable ?? ((b: BoardFile) => b)
  /** Where and when a pencil click last ended a drawing. */
  let ended: { side: Side, col: number, row: number, at: number } | null = null
  /** What the Move tool holds, if anything. */
  const held = ref<Held | null>(null)
  /** The Block tool's settings (the Edit tab), and the first corner it was given. */
  const blockKind = ref<BlockKind>('zone')
  const blockReason = ref('keep clear')
  const mountSize = ref<MountSize>('M3')
  const blockStart = ref<Hole | null>(null)
  /** The Place tool: what the picker chose, where the copy is and how it is turned. */
  const placeChoice = ref<PlaceChoice | null>(null)
  const placing = ref<Placing>({ ...PLACING_START })
  /** The last choice set down (the picker's recent list). */
  const lastPlaced = ref<PlaceChoice | null>(null)
  /** The Place copy, on the board as it is now (only in the Place tool). */
  const placeView: ComputedRef<PlacePreview | null> = computed(() => {
    const b = deps.board.value
    return b && tool.value === 'place' ? placePreview(b, placeChoice.value, placing.value) : null
  })
  const placingTwoLead = computed(() => !!(placeChoice.value && FOOTPRINTS[placeChoice.value.footprint]?.twoLead))
  /** Inspect: the part whose card is open (its ref). */
  const selected = ref<string | null>(null)
  /** The held item at its target, on the board as it is now. */
  const preview: ComputedRef<MoveResult | null> = computed(() => {
    const b = deps.board.value
    const h = held.value
    return b && h ? moveHeld(b, h) : null
  })

  /** Applies an ok result (only when it changed the board); returns false on a rejection. */
  function take(r: EditResult, current: BoardFile): r is Extract<EditResult, { ok: true }> {
    if (locked()) return false
    if (!r.ok) {
      message.value = r.reason
      deps.notify(r.reason)
      return false
    }
    message.value = null
    // Ending a drawing on its last hole leaves the trails as they were: no undo step.
    if (r.board.trails !== current.trails || r.board.wires !== current.wires || r.board.cuts !== current.cuts) deps.apply(r.board)
    return true
  }

  /** Ends the current drawing. A trail left with a single point is removed (as pencilClick does). */
  function endDrawing() {
    const d = drawing.value
    drawing.value = null
    const b = deps.board.value
    if (!d || !b) return
    if (d.jumper) {
      // A jumper is a wire only once it has two points: ending earlier leaves nothing behind.
      // A wire link left on a hole that cannot hold its end is cut back to one that can.
      const f = finishLink(b, d)
      if (f.board !== b && deps.apply(f.board) === false) return
      if (f.note) deps.notify(f.note)
      return
    }
    const t = b.trails.find(x => x.id === d.trailId)
    if (!t || t.points.length !== 1) return
    const r = pencilClick(b, d.side, parseHole(t.points[0]!), d)
    if (r.ok) deps.apply(r.board)
  }

  function onHoleClick(side: Side, hole: Hole) {
    const b = deps.board.value
    if (!b) return
    const breadboard = b.board.type === 'breadboard'
    if (tool.value === 'cut') {
      take(toggleCut(b, hole), b)
      return
    }
    if (tool.value === 'joint') {
      if (!breadboard) take(toggleJoint(b, side, hole), b)
      return
    }
    if (tool.value !== 'pencil') return // inspect, navigate: nothing; erase acts on segments
    if (breadboard) {
      const r = jumperClick(b, hole, drawing.value)
      if (take(r, b)) drawing.value = r.drawing
      return
    }
    // The side a click lands on is the side being edited.
    if (drawing.value && drawing.value.side !== side) endDrawing()
    // Double click on a hole that already has a trace: the first click added it and ended
    // the trail; the second must not start a new trail there.
    const e = ended
    ended = null
    if (!drawing.value && e && e.side === side && e.col === hole.col && e.row === hole.row
      && now() - e.at < DOUBLE_CLICK_MS) return
    const cur = deps.board.value!
    const wasDrawing = drawing.value !== null
    const r = pencilClick(cur, side, hole, drawing.value)
    if (!take(r, cur)) return
    drawing.value = r.drawing
    if (wasDrawing && !r.drawing) ended = { side, col: hole.col, row: hole.row, at: now() }
  }

  function onSegmentClick(side: Side, a: Hole, b: Hole) {
    const cur = deps.board.value
    if (!cur || tool.value !== 'erase') return
    take(eraseSegment(cur, side, a, b), cur)
  }

  /** Applies a Block tool edit; says what it did, or why not. */
  function takeFeature(r: FeatureEdit, removed = false) {
    if (locked()) return
    if (!r.ok) {
      message.value = r.reason
      deps.notify(r.reason)
      return
    }
    message.value = null
    if (deps.apply(r.board) !== false && removed) deps.notify(`Removed ${r.what}.`)
  }

  /**
   * Block tool, at a point (fractional hole coordinates): on a feature, takes it away; else a
   * mounting hole goes there, or (zone, cutout) the first click is a corner and the second the other.
   */
  function onBlockPoint(point: { col: number, row: number }) {
    const b = deps.board.value
    if (!b || tool.value !== 'block' || locked()) return
    const p = b.board.pitchMm
    const at = { x: (point.col - 1) * p, y: (point.row - 1) * p }
    const start = blockStart.value
    if (!start) {
      const gone = removeFeatureAt(b, at)
      if (gone) return takeFeature(gone, true)
      if (blockKind.value === 'mount') return takeFeature(addMountingHole(b, at, mountSize.value))
    }
    const hole = { col: Math.round(point.col), row: Math.round(point.row) }
    if (!holeExists(b.board, hole)) return
    if (!start) {
      blockStart.value = hole
      return
    }
    blockStart.value = null
    const reason = blockReason.value.trim() || 'keep clear'
    takeFeature(blockKind.value === 'cutout' ? addGridCutout(b, start, hole, reason) : addZone(b, start, hole, reason))
  }

  /** Applies toggleCut at a hole whatever the tool (the findings panel's "Cut here"). */
  function addCut(hole: Hole) {
    const cur = deps.board.value
    if (cur) take(toggleCut(cur, hole), cur)
  }

  /** Applies toggleJoint at a hole whatever the tool (the findings panel's "Add joint"). */
  function addJoint(side: Side, hole: Hole) {
    const cur = deps.board.value
    if (cur) take(toggleJoint(cur, side, hole), cur)
  }

  /** Move tool: not holding, a click picks up what is there; holding, a click on the target places, elsewhere moves the target. */
  function onMoveClick(side: Side, point: { col: number, row: number }) {
    if (dropIfLocked()) return
    const b = deps.board.value
    if (!b || tool.value !== 'move') return
    const h = held.value
    if (!h) {
      const pick = pickAt(pickable(b), side, point)
      if (!pick) return
      held.value = { pick, side, target: pick.at, turns: 0, bend: 'row-first', snapshot: stable(pickedItem(b, pick)) }
      return
    }
    if (side !== h.side) return
    const hole = { col: Math.round(point.col), row: Math.round(point.row) }
    // Off the board there is no hole to aim at (the hover offers none either): the copy stays put.
    if (!holeExists(b.board, hole)) return
    if (hole.col === h.target.col && hole.row === h.target.row) place()
    else held.value = { ...h, target: hole }
  }

  /** Move tool: the pointer over a hole of the held side moves the target there. */
  function onMoveHover(side: Side, hole: Hole | null) {
    if (dropIfLocked()) return
    const h = held.value
    if (!h || side !== h.side || !hole) return
    if (hole.col !== h.target.col || hole.row !== h.target.row) held.value = { ...h, target: hole }
  }

  /**
   * Turns a held part or whole wire a quarter turn on screen (1 clockwise, -1 counter-clockwise):
   * on a mirrored side that is the other way on the board. A wire end does not turn.
   */
  function rotate(dir: 1 | -1) {
    if (dropIfLocked()) return
    const h = held.value
    if (!h || h.pick.kind === 'wire-end') return
    const cw = (dir === 1) !== mirrored(h.side)
    held.value = { ...h, turns: ((h.turns + (cw ? 1 : 3)) % 4) as Turns }
  }

  /** True when the held thing is one end of a laid wire (the only thing with a bend). */
  function holdsLaidEnd(): boolean {
    const h = held.value
    if (!h || h.pick.kind !== 'wire-end') return false
    const id = h.pick.id
    return deps.board.value?.wires.find(w => w.id === id)?.kind === 'laid'
  }

  /** Switches a held laid-wire end between row first and column first. */
  function switchBend() {
    if (dropIfLocked()) return
    const h = held.value
    if (!h || !holdsLaidEnd()) return
    held.value = { ...h, bend: h.bend === 'row-first' ? 'col-first' : 'row-first' }
  }

  /** Says the held thing cannot be set down while the board is read-only (it stays held). */
  function refuseReadOnly(h: Held) {
    const name = h.pick.kind === 'part' ? h.pick.ref : `wire ${h.pick.id}`
    const reason = `Could not place ${name}: the board is read-only right now.`
    message.value = reason
    deps.notify(reason)
  }

  /** Sets the held thing down at its target, if allowed; otherwise shows why and keeps holding. */
  function place() {
    const h = held.value
    if (h && locked() && paused()) return refuseReadOnly(h)
    if (dropIfLocked()) return
    const r = preview.value
    if (!h || !r) return
    if (r.reason !== null) {
      message.value = r.reason
      deps.notify(r.reason)
      return
    }
    message.value = null
    // Let go first: the apply changes the held item, which is not a remote change.
    held.value = null
    if (deps.apply(r.board) === false) {
      // The live board refused the write (read-only now): keep holding, say why.
      held.value = h
      refuseReadOnly(h)
    }
  }

  /** Place tool: a click on the copy's hole places it (or sets a two-lead part's lead a); elsewhere it moves the copy there. Parts go on the top. */
  function onPlaceClick(side: Side, point: { col: number, row: number }) {
    const b = deps.board.value
    if (!b || tool.value !== 'place' || locked()) return
    if (side !== 'top') {
      deps.notify('Parts go on the top side: place them in the top view.')
      return
    }
    if (!placeChoice.value) {
      deps.notify('Pick a part in the Edit tab first.')
      return
    }
    const hole = { col: Math.round(point.col), row: Math.round(point.row) }
    if (!holeExists(b.board, hole)) return
    const s = placing.value
    if (!s.target || hole.col !== s.target.col || hole.row !== s.target.row) {
      placing.value = { ...s, target: hole }
      return
    }
    if (placingTwoLead.value && !s.leadA) {
      placing.value = { ...s, leadA: hole }
      return
    }
    setPart()
  }

  /** Sets the Place copy down, if allowed; a two-lead part then starts again at lead a. */
  function setPart() {
    if (locked()) return
    const v = placeView.value
    if (!v) return
    if (v.result.reason !== null) {
      message.value = v.result.reason
      deps.notify(v.result.reason)
      return
    }
    message.value = null
    if (deps.apply(v.result.board) === false) return deps.notify(`Could not place ${v.ref}: the board is read-only right now.`)
    lastPlaced.value = placeChoice.value
    placing.value = { ...placing.value, leadA: null }
  }

  /**
   * Place tool: the pointer over a top hole moves the copy there. Off the top side (`null`: over
   * the side panel, the bottom, the canvas around the board) the copy is put away, so the outline
   * of the next part does not stay where the last one went. A two-lead part with lead a set keeps
   * its copy: it shows where lead a is.
   */
  function onPlaceHover(side: Side, hole: Hole | null) {
    if (tool.value !== 'place' || side !== 'top' || locked()) return
    if (!hole) {
      if (placing.value.target && !placing.value.leadA) placing.value = { ...placing.value, target: null }
      return
    }
    const t = placing.value.target
    if (!t || t.col !== hole.col || t.row !== hole.row) placing.value = { ...placing.value, target: hole }
  }

  /** Place tool: a quarter turn (1 clockwise, -1 counter-clockwise; the top is never mirrored). Lead b, once lead a is set, follows the pointer instead. */
  function placeTurn(dir: 1 | -1) {
    if (locked() || placing.value.leadA) return
    placing.value = { ...placing.value, turns: ((placing.value.turns + (dir === 1 ? 1 : 3)) % 4) as Turns }
  }

  /** Place tool: mirrors the part (not a two-lead one: its leads are its whole shape). */
  function placeFlip() {
    if (locked() || placingTwoLead.value) return
    placing.value = { ...placing.value, flip: !placing.value.flip }
  }

  /**
   * A two-lead part with lead a set and no lead b is being given up: says that nothing was
   * placed (browser test, 2026-12-02: an LED was lost this way without a word). `choice` is the
   * part it was (the watcher of a new choice passes the old one).
   */
  function sayAbandoned(how: 'tool' | 'esc' | 'choice', choice: PlaceChoice | null = placeChoice.value) {
    const a = placing.value.leadA
    const b = deps.board.value
    if (!a || !b || !choice) return
    const ref = placePreview(b, choice, { ...placing.value, target: a })?.ref
    if (ref) deps.notify(abandonedNote(ref, a, how))
  }

  /** Place tool, Esc: a two-lead part goes back to lead a (and says nothing was placed); true when there was one to go back from. */
  function placeBack(): boolean {
    if (!placing.value.leadA) return false
    sayAbandoned('esc')
    placing.value = { ...placing.value, leadA: null }
    return true
  }

  /** Inspect: a click on a part (top view, as drawn) selects it; anywhere else clears the selection. */
  function onInspectClick(side: Side, point: { col: number, row: number }) {
    const b = deps.board.value
    if (!b || tool.value !== 'inspect') return
    const pick = pickAt(pickable(b), side, point)
    selected.value = pick?.kind === 'part' ? pick.ref : null
  }

  /** Applies a part card edit; false (and why) when refused or read-only. */
  function takePart(r: PartEdit, current: BoardFile): r is Extract<PartEdit, { ok: true }> {
    if (locked()) return false
    if (!r.ok) {
      message.value = r.reason
      deps.notify(r.reason)
      return false
    }
    message.value = null
    return r.board === current || deps.apply(r.board) !== false
  }

  /** The part card: changes the selected part's ref, value or label (one edit). A rename keeps it selected. */
  function editSelected(fields: PartFields): boolean {
    const b = deps.board.value
    const ref = selected.value
    if (!b || !ref) return false
    const r = editPart(b, ref, fields)
    const renamed = r.ok ? r.board.parts.find(p => !b.parts.includes(p))?.ref : undefined
    // Select the new name first: the board watcher must not take the rename for a deletion.
    if (renamed && renamed !== ref) selected.value = renamed
    if (takePart(r, b)) return true
    selected.value = ref
    return false
  }

  /** Deletes the selected part (the card's Delete, or the Delete key). */
  function deleteSelected() {
    const b = deps.board.value
    const ref = selected.value
    if (!b || !ref) return
    const r = deletePart(b, ref)
    if (!r.ok) return void takePart(r, b)
    selected.value = null
    if (takePart(r, b)) deps.notify(`Deleted ${ref}. Ctrl/Cmd+Z brings it back.`)
    else selected.value = ref
  }

  /** Puts the held thing back: nothing changes. */
  function cancel() {
    held.value = null
  }

  /**
   * While editing is off nothing may be held: drops the pick quietly. A pause (reconnecting)
   * keeps it: the action is only ignored. True when locked.
   */
  function dropIfLocked(): boolean {
    if (!locked()) return false
    if (!paused()) cancel()
    return true
  }

  function onKeydown(e: KeyboardEvent) {
    if (isTyping(e.target)) return
    const key = e.key.toLowerCase()
    // Putting back changes nothing, so Esc works even while editing is off or paused.
    if (held.value && e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.altKey) return cancel()
    // Navigate edits nothing, so it may be picked in 3D too.
    if (dropIfLocked()) {
      if (key === 'h' && !e.metaKey && !e.ctrlKey && !e.altKey) tool.value = 'navigate'
      return
    }
    if ((e.metaKey || e.ctrlKey) && key === 'z') {
      e.preventDefault()
      cancel()
      if (e.shiftKey) deps.redo()
      else deps.undo()
      return
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return
    if (held.value) {
      const turnable = held.value.pick.kind !== 'wire-end'
      if (e.key === 'Escape') return cancel()
      if (turnable && key === 'r') return rotate(1)
      if (turnable && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
        // The arrows would scroll the page.
        e.preventDefault()
        return rotate(e.key === 'ArrowRight' ? 1 : -1)
      }
      if (e.key === 'Tab') {
        if (holdsLaidEnd()) {
          e.preventDefault()
          switchBend()
        }
        return
      }
    }
    if (tool.value === 'inspect' && selected.value) {
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        return deleteSelected()
      }
      if (e.key === 'Escape') {
        selected.value = null
        return
      }
    }
    if (tool.value === 'place' && placeChoice.value) {
      if (e.key === 'Escape' && placeBack()) return
      if (key === 'r') return placeTurn(1)
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault()
        return placeTurn(e.key === 'ArrowRight' ? 1 : -1)
      }
      if (key === 'x') return placeFlip()
    }
    if (e.key === 'Escape') {
      endDrawing()
      blockStart.value = null
      return
    }
    const t = TOOL_KEYS[key]
    // A breadboard has no solder: no Joint tool. Only a stripboard has strips to cut.
    const b = deps.board.value?.board
    if (t && toolOnBoard(t, { breadboard: b?.type === 'breadboard', stripboard: !!b && isStripboard(b) })) tool.value = t
  }

  // Switching tool ends the drawing and puts back what Move holds.
  // A first corner belongs to the kind it was given for: changing the kind forgets it.
  watch(blockKind, () => {
    blockStart.value = null
  }, { flush: 'sync' })
  watch(tool, () => {
    endDrawing()
    blockStart.value = null
    cancel()
    sayAbandoned('tool')
    placing.value = { ...PLACING_START }
    selected.value = null
  }, { flush: 'sync' })
  // A new choice starts at its lead a, turned as the last one was.
  watch(placeChoice, (_now, before) => {
    sayAbandoned('choice', before)
    placing.value = { ...placing.value, leadA: null, flip: false }
  }, { flush: 'sync' })
  // Undo, a reload or an outside edit can take the drawn trail away.
  watch(deps.board, (b) => {
    // The selected part was deleted (undo, another device): its card closes.
    const sel = selected.value
    if (sel && !b?.parts.some(p => p.ref === sel)) {
      selected.value = null
      if (b) deps.notify(`${sel} is gone (deleted, renamed or undone).`)
    }
    const d = drawing.value
    const gone = d && (d.jumper ? !d.start && !b?.wires.some(w => w.id === d.trailId) : !b?.trails.some(t => t.id === d.trailId))
    if (gone) drawing.value = null
    // Someone else changed or deleted the held item: drop it and say so.
    const h = held.value
    if (!h) return
    const item = b ? pickedItem(b, h.pick) : undefined
    if (item !== undefined && stable(item) === h.snapshot) return
    held.value = null
    if (!b) return
    const name = h.pick.kind === 'part' ? h.pick.ref : `Wire ${h.pick.id}`
    deps.notify(`${name} was changed on another device; pick it up again.`)
  }, { flush: 'sync' })

  return {
    tool, drawing, message, onHoleClick, onSegmentClick, addJoint, addCut, endDrawing, onKeydown,
    held, preview, onMoveClick, onMoveHover, rotate, switchBend, place, cancel,
    blockKind, blockReason, mountSize, blockStart, onBlockPoint,
    selected, onInspectClick, editSelected, deleteSelected,
    placeChoice, placing, placeView, placingTwoLead, lastPlaced, onPlaceClick, onPlaceHover, placeTurn, placeFlip, placeBack, setPart
  }
}

/** The tools for the page, on its live board; keys are listened to while mounted. */
export function useTools(
  live: Pick<LiveBoard, 'board' | 'apply' | 'undo' | 'redo'>,
  opts: Pick<ToolDeps, 'locked' | 'paused' | 'mirrored' | 'pickable'> = {}
) {
  const { board, apply, undo, redo } = live
  const warn = useWarning()
  const tools = createTools({
    board,
    apply,
    undo,
    redo,
    locked: opts.locked,
    paused: opts.paused,
    mirrored: opts.mirrored,
    pickable: opts.pickable,
    notify: warn
  })
  onMounted(() => window.addEventListener('keydown', tools.onKeydown))
  onBeforeUnmount(() => window.removeEventListener('keydown', tools.onKeydown))
  return tools
}
