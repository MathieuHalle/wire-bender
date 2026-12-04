<script setup lang="ts">
import { parseHole, tryParseHole, type Hole } from '~core/holes'
import type { BoardFile, Side } from '~core/schema'
import { PREVIEW_TITLE, previewBanner, type RevisionRow } from '~/utils/history'
import { runCheck, type Finding } from '~core/check'
import { tagNets, type Tag } from '~core/scene3d'
import { placePart } from '~core/footprints'
import { buildConnectivity } from '~core/connectivity'
import { drawingEnd } from '~core/edit'
import { isStripboard } from '~core/strips'
import { jointSide, LOCKED_TITLE, makeGeo, PAUSED_TITLE, pageKey, RETURN_KEY, returnEntry, shareButton, SIGN_IN_TITLE, sideBox, sideFrames, VIEW_TITLE, visitingTitle, type View } from '~/utils/boardView'
import { NO_ACCESS } from '~/composables/useLiveBoard'
import { fallbackAlert } from '~/utils/board3dFallback'
import { defaultPanel, loadPanel, savePanel, type PanelState, type PanelTab } from '~/utils/sidePanel'
import { ALL_LAYERS } from '~/utils/layers'
import {
  boardItems, drawnBoard, editTarget, hiddenCount, isShown, itemLit, itemNets, itemsAtFinding, loadHidden, pickableBoard, pruneHidden,
  saveHidden, setShown, type BoardItems, type ViewState
} from '~/utils/hiddenItems'
import { benchUrl, loadFlip, saveFlip } from '~/utils/bottomFlip'
import { moveHint } from '~/utils/moveHint'
import { hoverMovesTarget } from '~/utils/movePointer'
import { moveSides, type Moving } from '~/utils/moveCopy'
import { placeHint } from '~/utils/place'
import { moveBar as moveBarFor } from '~/utils/moveBar'
import type { Flip, Mirror } from '~core/sideView'
import { boardHead, PREVIEW_HEIGHT, PREVIEW_WIDTH, type BoardPageInfo } from '#shared/boardPage'
import { explorePath, reportHref } from '#shared/explore'
import { boardShell, hiddenTabs as hiddenTabsFor, isPlain } from '~/utils/boardShell'
import { keysLine } from '~/utils/keys'
import { sideTitle } from '~/utils/sideTitle'
import { drawingLine, pencilBoard, pencilLine } from '~/utils/pencilHelp'
import { setPaper, type Paper } from '~core/paper'

// `id` is the key the board was opened by: its board id (the owner) or its share link id
// (everyone else, who never sees the board id).
const route = useRoute()
const id = computed(() => String(route.params.id))
const live = useLiveBoard(id)
const { status, readOnly, missing, revision, canUndo, canRedo, peers, undo, redo, role, meta, canEdit, needsPassword, noAccess } = live
// The board was taken away while open. If that is because this account's session ended (a
// suspension), the sign-in page says so; else the page's own "no longer have access" stays.
const { recheck: recheckSession } = useSessionCheck()
watch(noAccess, (gone) => {
  if (gone) void recheckSession()
})

// What the server may say about this board before it is live (server/middleware/boardPage.ts):
// the head a link preview and a search engine read, and the summary shown until the board has
// loaded, which is all a reader without JavaScript gets. Null on a page reached inside the app.
const pageInfo = useState<BoardPageInfo | null>(`board-page:${id.value}`, () =>
  import.meta.server ? ((useRequestEvent()?.context.boardPage as BoardPageInfo | undefined) ?? null) : null)
const shared = computed(() => (pageInfo.value?.kind === 'shared' ? pageInfo.value : null))
useHead(() => boardHead(pageInfo.value, live.board.value?.name))
const { me } = useMe()
const isPublic = computed(() => me.value?.mode === 'public')
const signedIn = computed(() => !!me.value?.user)
/** Someone else's board, opened by its link. */
const visiting = computed(() => meta.value !== null && role.value !== 'owner')
const viewOnly = computed(() => role.value === 'view')
/**
 * What shows around the board (utils/boardShell.ts). Until the role is read nothing of the
 * editor does: the role starts as the owner's, and the asker may be anyone, or the board gone.
 */
const shell = computed(() => boardShell({
  missing: missing.value, noAccess: noAccess.value, needsPassword: needsPassword.value, hasMeta: meta.value !== null, serverKind: pageInfo.value?.kind ?? null
}))
/** No board to show (not found, or access lost): a plain page, never the editor's frame. */
const plain = computed(() => isPlain(shell.value))
/**
 * Where a plain page, and the logo of every board page, sends its reader: the boards when
 * signed in, else the start page (`/boards` would send a guest to sign in).
 */
const wayOut = computed(() => (signedIn.value ? { to: '/boards', label: 'Back to the board list' } : { to: '/', label: 'WireBender home' }))
/** This server has the public browse page: said by the server with the page, or by /api/me once loaded. */
const exploreOn = computed(() => shared.value?.explore ?? me.value?.explore ?? false)
/** "Report this board", for a visitor on a link: a mailto naming this page; null when the server has no address for it. */
const reportLink = computed(() => {
  if (shared.value) return shared.value.report
  const address = me.value?.reportEmail
  return address && visiting.value && import.meta.client ? reportHref(address, `${window.location.origin}/b/${encodeURIComponent(id.value)}`) : null
})

/**
 * A past revision on show (History tab): its row, and its board once fetched. While it is
 * set the canvas, findings and 3D view show it, and editing is locked.
 */
const previewRow = ref<RevisionRow | null>(null)
const previewBoard = shallowRef<BoardFile | null>(null)
/** Shown on the canvas: the previewed revision once it has arrived, else the live board. */
const board = computed(() => (previewRow.value ? previewBoard.value : null) ?? live.board.value)
const previewing = computed(() => previewRow.value !== null)
const toast = useToast()
watch(previewRow, async (row) => {
  previewBoard.value = null
  if (!row) return
  try {
    const b = await $fetch<BoardFile>(`/api/boards/${encodeURIComponent(id.value)}/revisions/${row.n}`)
    if (previewRow.value?.n === row.n) previewBoard.value = b
  } catch {
    if (previewRow.value?.n === row.n) {
      previewRow.value = null
      toast.add({ title: `Revision #${row.n} could not be loaded.`, color: 'warning', icon: 'i-lucide-ban' })
    }
  }
})
watch(id, () => (previewRow.value = null))

const restoring = ref(false)
async function restore() {
  const row = previewRow.value
  if (!row || restoring.value || !canEdit.value) return
  restoring.value = true
  try {
    await $fetch(`/api/boards/${encodeURIComponent(id.value)}/revisions/${row.n}/restore`, { method: 'POST' })
    previewRow.value = null
  } catch (e) {
    const reason = (e as { data?: { reason?: unknown } }).data?.reason
    toast.add({ title: typeof reason === 'string' ? reason : `Restoring #${row.n} failed: ${(e as Error).message}`, color: 'warning', icon: 'i-lucide-ban' })
  } finally {
    restoring.value = false
  }
}
/**
 * What the canvas was last framed on: both sides, one side (key F flips), or the 3D view
 * (key 3, look only). In 2D a view is a camera move; the user can pan away from it.
 */
const view = ref<View>('both')
/** Why editing is off, if it is: a board that is not live, or the 3D view (look only). */
const lockedTitle = computed(() => (previewing.value
  ? PREVIEW_TITLE
  : viewOnly.value
    ? (meta.value?.signInToEdit ? SIGN_IN_TITLE : VIEW_TITLE)
    : readOnly.value ? PAUSED_TITLE : view.value === '3d' ? LOCKED_TITLE : null))
const {
  tool, drawing, onHoleClick, onSegmentClick, addJoint, addCut, endDrawing,
  held, preview, onMoveClick, onMoveHover, rotate, switchBend, place, cancel,
  blockKind, blockReason, mountSize, blockStart, onBlockPoint,
  placeChoice, placing, placeView, placingTwoLead, lastPlaced, onPlaceClick, onPlaceHover, placeTurn, placeFlip, placeBack,
  selected, onInspectClick, editSelected, deleteSelected
} = useTools(live, {
  locked: () => lockedTitle.value !== null,
  paused: () => lockedTitle.value === PAUSED_TITLE,
  // The bottom drawn mirrored turns the other way on screen.
  mirrored: side => side === 'bottom' && bottomMirror.value !== 'none',
  // Only what is drawn can be picked up.
  pickable: b => pickableBoard(b, hiddenSet.value, layers.value)
})
// Nothing stays held once editing is off (a revision previewed, view only, 3D). A pause
// (reconnecting) keeps the hold: placing waits for the board to be live again.
watch(lockedTitle, t => t !== null && t !== PAUSED_TITLE && cancel())
/** The 2D view the 3D one was entered from; key 3 goes back to it. */
const last2d = ref<Exclude<View, '3d'>>('both')
// The 3D view has no edit tools: a trail being drawn ends on the way in, and what the Move
// tool holds is put back. A 2D framing only moves the camera: both sides stay drawn.
watch(view, (v) => {
  if (v === '3d') {
    endDrawing()
    cancel()
  } else last2d.value = v
})

const mirrorBottom = ref(true)
/** How the mirrored bottom is turned over (left-right or top-bottom): the viewer's, stored once mounted. */
const bottomFlip = ref<Flip>('lr')
/** How the bottom is drawn in 2D. */
const bottomMirror = computed<Mirror>(() => (mirrorBottom.value ? bottomFlip.value : 'none'))
/** The canvas zoom, in percent of "fit both sides". */
const zoomPct = ref(100)
const canvas = ref<{ frame(which: 'both' | Side, animate?: boolean): void, zoomStep(dir: 1 | -1): void } | null>(null)

/** 2D or 3D from the top bar: in and out of 3D the canvas keeps its camera, as key 3 does. */
function pickMode(m: '2d' | '3d') {
  if (m === '3d') view.value = '3d'
  else if (view.value === '3d') view.value = last2d.value
}

/** The keys, under the 2D canvas (the full line in its tooltip when it is cut): only the looking ones for the view role. */
const keys = computed(() => keysLine({
  viewOnly: viewOnly.value, breadboard: board.value?.board.type === 'breadboard', stripboard: !!board.value && isStripboard(board.value.board)
}))

/** What the 2D canvas frames, from the buttons on it. */
const FRAMINGS = [
  { id: 'both', label: 'Both sides', key: '0' },
  { id: 'top', label: 'Top', key: 'F' },
  { id: 'bottom', label: 'Bottom', key: 'F' }
] as const

/** A breadboard is drawn from the top only: no bottom frame, framing or mirror. */
const topOnly = computed(() => board.value?.board.type === 'breadboard')
const framings = computed(() => (topOnly.value ? [{ id: 'both' as const, label: 'Board', key: '0' }] : FRAMINGS))

/** Picks a view; a 2D one frames its sides (once the canvas is there, coming from 3D). */
function pickView(v: View) {
  view.value = v
  if (v !== '3d') nextTick(() => canvas.value?.frame(v))
}

const placed = computed(() => board.value?.parts.map(placePart) ?? [])
const conn = computed(() => (board.value ? buildConnectivity(board.value) : null))

const hover = ref<{ side: Side, hole: Hole } | null>(null)
const highlight = computed(() => {
  const h = hover.value
  if (!h || !conn.value) return null
  // A breadboard's clips are its "bottom pads": hovering the top lights the whole clip strip.
  const gi = conn.value.groupAtHole(h.hole, topOnly.value ? 'bottom' : h.side)
  return gi === null ? null : conn.value.groups[gi]!
})

/**
 * The mesh hovered in 3D: a conductor or leg lights its group's nets (all of a short, as
 * in 2D), else its own net; a part body only shows its tooltip. `tagNets` is the same rule
 * the 3D highlight uses (core, so the 2D page doesn't import three.js).
 */
const hoverTag = ref<Tag | null>(null)
/** The item hovered in the Layers tab: lit alone, on both views, while it is drawn. */
const hoverItem = ref<string | null>(null)
const highlightNets = computed(() => (hoverItem.value && conn.value
  ? (litItem.value ? itemNets(conn.value, hoverItem.value) : [])
  : tagNets(hoverTag.value)))

/**
 * The side panel: open or collapsed, its tab, and the view layers. Read once mounted (no
 * storage on the server). Until then the panel and the board views are not rendered, on
 * the server and on the client alike (no hydration mismatch), so a stored collapsed or
 * layer-off state never shows its default first.
 */
const panel = ref<PanelState>(defaultPanel())
const loaded = ref(false)
const storage = () => window.localStorage
onMounted(() => {
  // Nothing stored: open from lg up, collapsed below (on a phone it would take the canvas's room).
  const wide = window.matchMedia?.('(min-width: 1024px)').matches ?? true
  panel.value = loadPanel(storage, { ...defaultPanel(), open: wide })
  bottomFlip.value = loadFlip(storage)
  loaded.value = true
  watch(panel, p => savePanel(p, storage), { deep: true })
  watch(bottomFlip, (f) => {
    saveFlip(f, storage)
    // The bottom moved (beside or below): frame what was framed, in its new place.
    const v = view.value
    if (v !== '3d') nextTick(() => canvas.value?.frame(v))
  })
})
/** The layers the views draw: the stored ones once loaded. */
const layers = computed(() => (loaded.value ? panel.value.layers : ALL_LAYERS))

/**
 * This board's hidden items (the Layers tab): this viewer's, in this browser, stored per
 * board key. Never in the board: the views draw `drawnBoard`, the check, history and
 * printouts see the board as it is. Without storage nothing is hidden.
 */
const hidden = ref<string[]>([])
onMounted(() => {
  hidden.value = loadHidden(id.value, storage)
  watch(id, k => (hidden.value = loadHidden(k, storage)))
  watch(hidden, h => saveHidden(id.value, h, storage))
})
// A deleted item's flag is dropped (against the live board, not a previewed revision).
watch([live.board, loaded], ([b, ok]) => {
  if (!b || !ok) return
  const kept = pruneHidden(hidden.value, b)
  if (kept !== hidden.value) hidden.value = kept
})
const hiddenSet = computed(() => new Set(loaded.value ? hidden.value : []))
const NO_ITEMS: BoardItems = { part: [], wire: [], trail: [] }
const items = computed(() => (board.value ? boardItems(board.value) : NO_ITEMS))
const allItems = computed(() => [...items.value.part, ...items.value.wire, ...items.value.trail])
// A row can vanish under the pointer (filter, collapse): the hover ends with the panel.
watch(() => [panel.value.open, panel.value.tab], () => (hoverItem.value = null))
const viewState = computed<ViewState>(() => ({ layers: panel.value.layers, hidden: hidden.value }))
function setView(s: ViewState) {
  panel.value.layers = s.layers
  hidden.value = s.hidden
}
/** Items not drawn, by layer or one by one: the header's "N hidden". */
const hiddenN = computed(() => (loaded.value ? hiddenCount(items.value, viewState.value) : 0))
function openLayers() {
  panel.value.open = true
  panel.value.tab = 'layers'
}
/** What the 3D view draws (the 2D sides filter the same set themselves). */
const drawn = computed(() => (board.value ? drawnBoard(board.value, hiddenSet.value) : null))
/** The hovered item, lit on its own; nothing while it is not drawn. */
const litItem = computed(() => {
  const k = hoverItem.value
  const b = board.value
  if (!k || !b) return null
  const item = allItems.value.find(i => i.key === k)
  return item && isShown(item, viewState.value, hiddenSet.value) ? itemLit(b, k) : null
})
/** Run once here: the Findings tab lists it and its icon counts the errors. */
const check = computed(() => (board.value ? runCheck(board.value) : null))
const badges = computed(() => ({ findings: check.value?.stats.errors ?? 0 }))

/** The finding picked in the panel; its holes are ringed on both sides. */
const picked = ref<Finding | null>(null)
/** The item picked in the Layers tab; its holes are ringed the same way. One pick at a time. */
const pickedItem = ref<string | null>(null)
/** Names that don't parse are skipped: a finding never breaks the drawing. */
const markHoles = computed(() => {
  // The Block tool's first corner, until the second.
  if (blockStart.value) return [blockStart.value]
  if (picked.value) return picked.value.holes.flatMap(n => tryParseHole(n) ?? [])
  const k = pickedItem.value
  return k ? allItems.value.find(i => i.key === k)?.holes ?? [] : []
})
/**
 * Picking a finding shows again the hidden items it points at. Only on a new pick: the
 * panel re-picks the same finding after every edit, which must not undo a later hide.
 */
let revealedFor: string | null = null
watch(picked, (f) => {
  const k = f && `${f.rule}|${f.holes.join(',')}|${f.message}`
  if (f) pickedItem.value = null
  if (!f || !board.value || k === revealedFor) {
    revealedFor = k
    return
  }
  revealedFor = k
  const s = viewState.value
  const at = new Set(itemsAtFinding(board.value, f))
  const off = allItems.value.filter(i => at.has(i.key) && !isShown(i, s, hiddenSet.value)).map(i => i.key)
  if (off.length) setView(setShown(off, true, items.value, s))
})
watch(pickedItem, (k) => {
  if (k) picked.value = null
})

function onAddJoint(f: Finding) {
  if (lockedTitle.value) return
  const hole = f.holes[0] ? tryParseHole(f.holes[0]) : null
  if (!hole || !board.value || !conn.value) return
  const side = jointSide(board.value, conn.value, hole) ?? 'bottom'
  addJoint(side, hole)
}

/** "Cut at …": the middle of the proposed holes (the finding lists them in order along the strip). */
function onAddCut(f: Finding) {
  if (lockedTitle.value) return
  const n = f.holes[Math.floor((f.holes.length - 1) / 2)]
  const hole = n ? tryParseHole(n) : null
  if (hole) addCut(hole)
}

/** The last point of the trail or jumper being drawn, on the side it is drawn on. */
const drawFrom = computed(() => {
  const d = drawing.value
  const end = d && board.value ? drawingEnd(board.value, d) : null
  return end ? { side: d!.side, hole: parseHole(end) } : null
})
/** What the Pencil draws on this board: jumpers, trails, or wire links on the parts side. */
const pencilKind = computed(() => (board.value ? pencilBoard(board.value.board) : undefined))
const hint = computed(() => (drawing.value && pencilKind.value
  ? drawingLine(pencilKind.value, drawing.value)
  : tool.value === 'place' && lockedTitle.value === null
    ? placeHint(placeChoice.value, placing.value, placeView.value, placingTwoLead.value)
    : tool.value === 'pencil' && lockedTitle.value === null && pencilKind.value
      ? pencilLine(pencilKind.value)
      : moveHint(held.value, preview.value, lockedTitle.value === PAUSED_TITLE)))
/**
 * A click sequence is under way (a trail or wire half drawn, something held, a two-lead part's
 * lead a set, the Block tool's first corner): the canvas then keeps the board where it is on the
 * screen through any change of the page around it, so the next click lands where it was aimed.
 */
const midClicks = computed(() => drawing.value !== null || held.value !== null || placing.value.leadA !== null || blockStart.value !== null)

/** What the Move tool holds, as each side draws it (a held part's leg folds on the bottom too). */
const moving = computed<Record<Side, Moving | null>>(() => {
  const v = placeView.value
  // The Place copy: the new part, drawn like a held one (top only: parts go on the top).
  if (tool.value === 'place' && v) return { top: { board: v.result.board, key: `part:${v.ref}`, ok: v.result.reason === null }, bottom: null }
  return moveSides(held.value, preview.value)
})

/** A touch screen (no hover, no keys): the Move tool gets a bar of buttons while holding. */
const coarse = ref(false)
let coarseQuery: MediaQueryList | null = null
const onCoarse = (e: MediaQueryListEvent) => (coarse.value = e.matches)
onMounted(() => {
  coarseQuery = window.matchMedia?.('(pointer: coarse)') ?? null
  coarse.value = coarseQuery?.matches ?? false
  coarseQuery?.addEventListener?.('change', onCoarse)
})
onBeforeUnmount(() => coarseQuery?.removeEventListener?.('change', onCoarse))
/** The touch bar's buttons for what is held: Rotate (a part, a whole wire), Switch bend (a laid-wire end). */
/** The part selected in Inspect, as it is on the live board now (its card). */
const selectedPart = computed(() => (selected.value ? live.board.value?.parts.find(p => p.ref === selected.value) ?? null : null))
// Selecting a part opens the Edit tab, where its card is.
watch(selected, (r) => {
  if (r && !viewOnly.value) {
    panel.value.open = true
    panel.value.tab = 'edit'
  }
})

/** The Place tool's buttons on a touch screen, while its copy shows: Rotate, Flip, Place (or Lead a here), Back. */
const placeBar = computed(() => (coarse.value && tool.value === 'place' && placeView.value && lockedTitle.value === null
  ? {
      turn: !placing.value.leadA,
      flip: !placingTwoLead.value,
      canPlace: placeView.value.result.reason === null,
      label: placingTwoLead.value && !placing.value.leadA ? 'Lead a here' : 'Place',
      back: !!placing.value.leadA
    }
  : null))
/** The touch bar's Place: a tap on the copy's own hole, so it sets lead a or places, as a second tap would. */
function placeBarPlace() {
  const t = placing.value.target
  if (t) onPlaceClick('top', t)
}
const moveBar = computed(() => moveBarFor({
  coarse: coarse.value,
  held: held.value,
  preview: preview.value,
  lockedTitle: lockedTitle.value,
  pausedTitle: PAUSED_TITLE,
  board: live.board.value
}))

/** The Board tab's paper choice: one board change (a revision, undone like any other). Not while a past revision is on show. */
function onPaper(paper: Paper) {
  const b = live.board.value
  if (!b || previewing.value) return
  if (live.apply(setPaper(b, paper)) === false) warn('The paper was not changed: the board is read-only right now.')
}

function onHover(side: Side, hole: Hole | null) {
  hover.value = hole ? { side, hole } : null
}

/**
 * Per-side handlers, made once: the canvas re-renders its frames on every pan, and a new
 * handler each time would re-render both sides with it.
 */
const warn = useWarning()
/** True (and a warning) when the tool would change a hidden trail: what isn't drawn isn't edited. */
function editsHidden(side: Side, a: Hole, b?: Hole): boolean {
  const lb = live.board.value
  if (!lb || !hiddenSet.value.size) return false
  const t = editTarget(lb, hiddenSet.value, side, a, b)
  if (t) warn(`${lb.wires.some(w => w.id === t) ? 'Wire' : 'Trail'} ${t} is hidden: show it in Layers to edit it.`)
  return t !== null
}
const sideEvents = Object.fromEntries((['top', 'bottom'] as const).map(s => [s, {
  hover: (h: Hole | null, pointerType: string | null) => {
    onHover(s, h)
    // Only a mouse drags the target along; a tap previews first (a finger's jiggle must not place).
    if (tool.value === 'move' && hoverMovesTarget(pointerType)) onMoveHover(s, h)
    if (tool.value === 'place' && hoverMovesTarget(pointerType)) onPlaceHover(s, h)
  },
  point: (p: { col: number, row: number }) => (tool.value === 'block'
    ? onBlockPoint(p)
    : tool.value === 'place'
      ? onPlaceClick(s, p)
      // The part card is in the Edit tab, which the view role does not have: nothing to select for.
      : tool.value === 'inspect' ? (viewOnly.value || onInspectClick(s, p)) : onMoveClick(s, p)),
  hole: (h: Hole) => (tool.value === 'joint' && editsHidden(s, h)) || onHoleClick(s, h),
  segment: (a: Hole, b: Hole) => (tool.value === 'erase' && editsHidden(s, a, b)) || onSegmentClick(s, a, b)
}])) as Record<Side, { hover(h: Hole | null, pointerType: string | null): void, point(p: { col: number, row: number }): void, hole(h: Hole): void, segment(a: Hole, b: Hole): void }>

/** The two sides as frames on the canvas, in mm: the bottom beside the top or below it (the flip). */
const frames = computed(() => {
  const b = board.value
  if (!b) return []
  const size = (s: Side) => {
    const box = sideBox(makeGeo(b, s === 'bottom' ? bottomMirror.value : 'none'), placed.value)
    return { w: box.w, h: box.h }
  }
  const at = sideFrames({ top: size('top'), bottom: size('bottom') }, bottomFlip.value)
  return (topOnly.value ? ['top'] as const : ['top', 'bottom'] as const).map(s => ({ id: s, ...sideTitle(s, bottomMirror.value), rect: at[s] }))
})

/** "Share": the owner's, in public mode only (local mode offers none). It opens the Sharing tab. */
const canShare = computed(() => isPublic.value && role.value === 'owner' && shell.value === 'board')
const hiddenTabs = computed<PanelTab[]>(() => hiddenTabsFor({ canShare: canShare.value, viewOnly: viewOnly.value }))
/** The link's setting as last known: read with the board, then whatever the Sharing tab changed it to. */
const visibility = ref<'view' | 'edit' | 'private' | undefined>()
watch(() => meta.value?.visibility, v => (visibility.value = v), { immediate: true })
const share = computed(() => shareButton(visibility.value))
function openSharing() {
  panel.value.open = true
  panel.value.tab = 'sharing'
}
// The board list's Share button opens /b/<id>#sharing: the Sharing tab, once the panel is
// loaded and the role is known (only the owner can share).
const wantsSharing = ref(route.hash === '#sharing')
watch([canShare, loaded], ([can, ok]) => {
  if (!wantsSharing.value || !can || !ok) return
  wantsSharing.value = false
  openSharing()
  // Done with it: a reload or a copied address should not open Sharing again. Same history
  // entry and state, so the router does not see a navigation.
  if (import.meta.client && window.location.hash === '#sharing') {
    window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
  }
}, { immediate: true })
// A stored Sharing tab on a board that has none (not the owner, local mode) falls back.
// Waits for both reads (the account and the board's role), or a slow one would reset it.
// The same for a stored Edit tab on a board this visitor may only view (the role is enough).
watch([hiddenTabs, () => panel.value.tab, meta, me], ([off, tab, m, who]) => {
  if (!m || !off.includes(tab)) return
  if (tab === 'edit' || who) panel.value.tab = 'findings'
})

/** A link visitor's "Sign in to edit" (an edit link, signed out): sign in, then back here. */
async function signInToEdit() {
  try {
    sessionStorage.setItem(RETURN_KEY, returnEntry(`/b/${id.value}`))
  } catch {
    // No storage (a private window): the user lands on the boards.
  }
  await navigateTo('/login')
}

/** Fork: a copy of this board in my account (signed in, someone else's board). */
const forking = ref(false)
async function forkBoard() {
  if (forking.value) return
  forking.value = true
  try {
    const { id: fresh } = await $fetch<{ id: string }>(`/api/boards/${encodeURIComponent(id.value)}/fork`, { method: 'POST' })
    toast.add({ title: `Forked: ${meta.value?.name ?? 'the board'} is now in your boards`, color: 'success', icon: 'i-lucide-check' })
    await navigateTo(`/b/${fresh}`)
  } catch (e) {
    const data = (e as { data?: { error?: unknown } }).data
    toast.add({ title: typeof data?.error === 'string' ? data.error : `Fork failed: ${(e as Error).message}`, color: 'error', icon: 'i-lucide-ban' })
  } finally {
    forking.value = false
  }
}

/** The link password prompt (GET answered 401). */
const password = ref('')
const unlockError = ref<string | null>(null)
const unlocking = ref(false)
watch(id, () => {
  password.value = ''
  unlockError.value = null
})
async function unlock() {
  if (unlocking.value || password.value === '') return
  unlocking.value = true
  unlockError.value = null
  try {
    await $fetch(`/api/links/${encodeURIComponent(id.value)}/unlock`, { method: 'POST', body: { password: password.value } })
    password.value = ''
    live.retry()
  } catch (e) {
    const data = (e as { data?: { error?: unknown } }).data
    unlockError.value = typeof data?.error === 'string' ? data.error : 'Could not check the password. Try again.'
  } finally {
    unlocking.value = false
  }
}

const STATUS = {
  live: { label: 'live', color: 'success' },
  connecting: { label: 'connecting…', color: 'info' },
  offline: { label: 'offline', color: 'warning' }
} as const

/**
 * The sheet is made from the board as the server holds it, which is what every copy shows;
 * its bottom overviews are turned over the way this viewer picked.
 */
function openBench() {
  window.open(benchUrl(id.value, bottomFlip.value), '_blank', 'noopener')
}

function onKey(e: KeyboardEvent) {
  // The one rule for every shortcut (composables/useTools.ts): never while typing in a field.
  if (isTyping(e.target)) return
  if (e.metaKey || e.ctrlKey || e.altKey) return
  const a = pageKey(e.key, view.value, last2d.value, topOnly.value)
  if (!a) return
  if ('panel' in a) panel.value.open = !panel.value.open
  // In and out of 3D the canvas keeps its camera; F frames a side.
  else if ('view' in a) {
    if (view.value === '3d' || a.view === '3d') view.value = a.view
    else pickView(a.view)
  } else if (a.zoom === 0) pickView('both')
  else canvas.value?.zoomStep(a.zoom)
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <div class="flex h-dvh flex-col overflow-hidden">
    <header class="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b border-default px-4 py-2">
      <NuxtLink
        :to="wayOut.to"
        class="flex items-center gap-2"
        :title="plain || !signedIn ? wayOut.label : 'All boards'"
      >
        <img
          src="/icon.svg"
          alt=""
          width="24"
          height="24"
        >
        <span class="font-semibold">WireBender</span>
      </NuxtLink>
      <span
        v-if="board"
        class="font-medium"
      >{{ board.name }}</span>
      <span
        v-if="revision"
        class="font-mono text-sm"
      >rev {{ revision }}</span>
      <UBadge
        v-if="shell === 'board' || (shell === 'loading' && status === 'offline')"
        :color="STATUS[status].color"
        variant="subtle"
        :icon="status === 'offline' ? 'i-lucide-wifi-off' : undefined"
        :label="STATUS[status].label"
        :title="readOnly ? PAUSED_TITLE : undefined"
      />
      <UButton
        v-if="hiddenN"
        size="xs"
        color="warning"
        variant="soft"
        icon="i-lucide-eye-off"
        :label="`${hiddenN} hidden`"
        title="Some items are hidden from view (in this browser only): open Layers"
        @click="openLayers"
      />
      <PresenceBar :peers="peers" />
      <div class="ml-auto flex gap-1">
        <UButton
          v-if="exploreOn && role !== 'owner'"
          size="xs"
          variant="ghost"
          icon="i-lucide-compass"
          label="Explore"
          to="/explore"
        />
        <UButton
          v-if="canShare"
          size="xs"
          variant="ghost"
          :icon="share.icon"
          :label="share.label"
          :title="share.title"
          @click="openSharing"
        />
      </div>
      <UTooltip
        v-if="shell === 'board'"
        text="Open the printable bench sheet in a new tab"
      >
        <span class="inline-flex">
          <UButton
            size="xs"
            variant="outline"
            icon="i-lucide-printer"
            label="Bench sheet"
            @click="openBench"
          />
        </span>
      </UTooltip>
    </header>

    <UAlert
      v-if="previewRow && shell === 'board'"
      class="mx-4 mt-3 shrink-0"
      color="info"
      variant="subtle"
      icon="i-lucide-history"
      :title="previewBanner(previewRow)"
    >
      <template #actions>
        <UButton
          v-if="!viewOnly"
          size="xs"
          label="Restore"
          :loading="restoring"
          :disabled="!canEdit || !previewBoard"
          :title="readOnly ? PAUSED_TITLE : undefined"
          @click="restore"
        />
        <UButton
          size="xs"
          variant="outline"
          label="Back to current"
          @click="previewRow = null"
        />
      </template>
    </UAlert>
    <UAlert
      v-else-if="visiting && meta && shell === 'board'"
      class="mx-4 mt-3 shrink-0"
      color="neutral"
      variant="subtle"
      :icon="viewOnly ? 'i-lucide-eye' : 'i-lucide-pencil'"
      :title="visitingTitle(board?.name ?? meta.name, meta.owner, role)"
      :description="signedIn ? 'The owner can see that you opened this board.' : undefined"
    >
      <template
        v-if="signedIn || meta.signInToEdit || reportLink"
        #actions
      >
        <UButton
          v-if="reportLink"
          size="xs"
          color="neutral"
          variant="ghost"
          icon="i-lucide-flag"
          label="Report"
          :to="reportLink"
          external
        />
        <UButton
          v-if="meta.signInToEdit && !signedIn"
          size="xs"
          icon="i-lucide-log-in"
          label="Sign in to edit"
          @click="signInToEdit"
        />
        <UButton
          v-else-if="signedIn"
          size="xs"
          variant="outline"
          icon="i-lucide-git-fork"
          label="Fork"
          :loading="forking"
          @click="forkBoard"
        />
      </template>
    </UAlert>

    <!-- No board for this asker: a sentence and a way out. Nothing of the editor is drawn. -->
    <main
      v-if="plain"
      class="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-4 p-6"
    >
      <h1 class="text-lg font-semibold">
        {{ shell === 'no-access' ? NO_ACCESS : "This board doesn't exist" }}
      </h1>
      <p class="text-sm text-muted">
        {{ shell === 'no-access'
          ? 'Its owner changed who may open it, or moved it to the trash.'
          : 'The link may be mistyped, or the board is private, in the trash or deleted.' }}
      </p>
      <p>
        <UButton
          :to="wayOut.to"
          variant="outline"
          :label="wayOut.label"
        />
      </p>
    </main>

    <div
      v-else-if="needsPassword"
      class="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-4 p-6"
    >
      <h1 class="text-lg font-semibold">
        This board's link needs a password
      </h1>
      <p class="text-sm text-muted">
        Ask the person who sent you the link for it.
      </p>
      <form
        class="space-y-3"
        @submit.prevent="unlock"
      >
        <UFormField
          label="Password"
          :error="unlockError ?? undefined"
        >
          <UInput
            v-model="password"
            type="password"
            class="w-full"
            autocomplete="current-password"
            autofocus
          />
        </UFormField>
        <UButton
          type="submit"
          label="Open the board"
          :loading="unlocking"
          :disabled="password === ''"
        />
      </form>
    </div>

    <div
      v-else
      class="flex min-h-0 flex-1 flex-col lg:flex-row"
    >
      <main class="flex min-h-0 min-w-0 flex-1 flex-col border-b border-default lg:border-r lg:border-b-0">
        <div
          v-if="!board || !loaded"
          class="min-h-0 overflow-y-auto p-4"
        >
          <p class="text-muted">
            Loading board…
          </p>
          <!-- The board in words and one picture, from the server: what is read without JavaScript. -->
          <article
            v-if="shared"
            class="mt-4 max-w-2xl space-y-3"
          >
            <h1 class="text-xl font-semibold">
              {{ shared.name }}
            </h1>
            <p>{{ shared.description }}</p>
            <ul
              v-if="shared.tags.length"
              class="flex flex-wrap gap-1 text-sm"
              aria-label="Tags"
            >
              <li
                v-for="t in shared.tags"
                :key="t"
              >
                <a
                  v-if="shared.explore"
                  :href="explorePath({ tag: t })"
                  class="rounded-full bg-elevated px-2 py-0.5 hover:underline"
                >{{ t }}</a>
                <span
                  v-else
                  class="rounded-full bg-elevated px-2 py-0.5"
                >{{ t }}</span>
              </li>
            </ul>
            <img
              :src="shared.image"
              :alt="`${shared.name}: the top side of the board`"
              :width="PREVIEW_WIDTH"
              :height="PREVIEW_HEIGHT"
              class="h-auto w-full rounded-md border border-default"
            >
            <p>
              <a
                :href="shared.bench"
                rel="nofollow"
                class="underline"
              >Bench sheet: every wire, cut and bend, to print</a>
            </p>
            <template v-if="shared.parts.length">
              <h2 class="font-semibold">
                Parts
              </h2>
              <ul class="list-disc pl-5 text-sm">
                <li
                  v-for="line in shared.parts"
                  :key="line"
                >
                  {{ line }}
                </li>
                <li v-if="shared.moreParts">
                  and {{ shared.moreParts }} more
                </li>
              </ul>
            </template>
            <p
              v-if="shared.explore || shared.report"
              class="flex flex-wrap gap-x-4 text-sm text-muted"
            >
              <a
                v-if="shared.explore"
                href="/explore"
                class="underline"
              >Explore more boards</a>
              <a
                v-if="shared.report"
                :href="shared.report"
                rel="nofollow"
                class="underline"
              >Report this board</a>
            </p>
          </article>
        </div>
        <ClientOnly v-else-if="view === '3d'">
          <!-- A failed 3D load (or a throw while it starts) shows the fallback, not nothing. -->
          <NuxtErrorBoundary>
            <LazyBoard3D
              class="min-h-0 flex-1"
              :board="drawn ?? board"
              :highlight-nets="highlightNets"
              :mark-holes="markHoles"
              :layers="layers"
              @hover-tag="(t: Tag | null) => hoverTag = t"
              @back="view = 'both'"
            >
              <template #controls>
                <Toolbar
                  :view="view"
                  @mode="pickMode"
                />
              </template>
            </LazyBoard3D>
            <template #error="{ error, clearError }">
              <Board3DFallback
                v-bind="fallbackAlert({ kind: 'error', error })"
                @back="view = 'both'; clearError()"
              />
            </template>
          </NuxtErrorBoundary>
        </ClientOnly>
        <div
          v-else
          class="flex min-h-0 flex-1 flex-col"
        >
          <div class="relative flex min-h-0 flex-1 flex-col">
            <BoardCanvas
              ref="canvas"
              class="min-h-0 flex-1"
              :frames="frames"
              :persist-key="board.name"
              :tool="tool"
              :steady="midClicks"
              @zoom="(p: number) => zoomPct = p"
            >
              <template #overlay>
                <!-- The 2D / 3D switch, then the framings: the same place as in the 3D view. -->
                <div class="flex items-center gap-3">
                  <Toolbar
                    :view="view"
                    @mode="pickMode"
                  />
                  <div
                    class="flex gap-1"
                    role="group"
                    aria-label="Frame"
                  >
                    <UButton
                      v-for="v in framings"
                      :key="v.id"
                      size="xs"
                      class="w-20 justify-center"
                      color="neutral"
                      :variant="view === v.id ? 'subtle' : 'soft'"
                      :label="v.label"
                      :title="`${v.label} (${v.key})`"
                      :aria-pressed="view === v.id"
                      @click="pickView(v.id)"
                    />
                  </div>
                </div>
              </template>
              <template #overlay-end>
                <CanvasControls
                  v-model:mirror-bottom="mirrorBottom"
                  v-model:flip="bottomFlip"
                  :zoom="zoomPct"
                  :top-only="topOnly"
                  @zoom-in="canvas?.zoomStep(1)"
                  @zoom-out="canvas?.zoomStep(-1)"
                  @fit="pickView('both')"
                />
              </template>
              <template #frame="{ frame: f }">
                <BoardSide
                  :board="board"
                  :side="f.id"
                  :mirror="f.id === 'bottom' ? bottomMirror : 'none'"
                  :highlight-net="highlight"
                  :hover-hole="hover?.hole ?? null"
                  :tool="tool"
                  :conn="conn ?? undefined"
                  :placed="placed"
                  :draw-from="drawFrom?.side === f.id ? drawFrom.hole : null"
                  :mark-holes="markHoles"
                  :layers="layers"
                  :hidden="hiddenSet"
                  :highlight-lit="litItem"
                  :moving="moving[f.id]"
                  :selected-ref="selected"
                  @hover="sideEvents[f.id].hover"
                  @point-click="sideEvents[f.id].point"
                  @hole-click="sideEvents[f.id].hole"
                  @segment-click="sideEvents[f.id].segment"
                />
              </template>
            </BoardCanvas>
            <!-- Holding with the Move tool on a touch screen: the keys as buttons, over the canvas's bottom edge. -->
            <div
              v-if="moveBar"
              class="absolute inset-x-0 bottom-2 z-10 flex justify-center gap-2"
              role="toolbar"
              aria-label="Move"
            >
              <UButton
                v-if="moveBar.rotate"
                size="sm"
                color="neutral"
                variant="outline"
                icon="i-lucide-rotate-cw"
                label="Rotate"
                :disabled="moveBar.paused"
                @click="rotate(1)"
              />
              <UButton
                v-if="moveBar.bend"
                size="sm"
                color="neutral"
                variant="outline"
                icon="i-lucide-corner-down-right"
                label="Switch bend"
                :disabled="moveBar.paused"
                @click="switchBend()"
              />
              <UButton
                size="sm"
                icon="i-lucide-check"
                label="Place"
                :disabled="!moveBar.canPlace || moveBar.paused"
                @click="place()"
              />
              <UButton
                size="sm"
                color="neutral"
                variant="outline"
                icon="i-lucide-x"
                label="Cancel"
                @click="cancel()"
              />
            </div>
            <!-- The Place tool on a touch screen: its keys as buttons. -->
            <div
              v-if="placeBar"
              class="absolute inset-x-0 bottom-2 z-10 flex justify-center gap-2"
              role="toolbar"
              aria-label="Place"
            >
              <UButton
                v-if="placeBar.turn"
                size="sm"
                color="neutral"
                variant="outline"
                icon="i-lucide-rotate-cw"
                label="Rotate"
                @click="placeTurn(1)"
              />
              <UButton
                v-if="placeBar.flip"
                size="sm"
                color="neutral"
                variant="outline"
                icon="i-lucide-flip-horizontal-2"
                label="Flip"
                @click="placeFlip()"
              />
              <UButton
                size="sm"
                icon="i-lucide-check"
                :label="placeBar.label"
                :disabled="!placeBar.canPlace"
                @click="placeBarPlace()"
              />
              <UButton
                v-if="placeBar.back"
                size="sm"
                color="neutral"
                variant="outline"
                icon="i-lucide-undo-2"
                label="Back"
                @click="placeBack()"
              />
            </div>
          </div>
          <!-- One line, always there and always one line high, at every width: the hint while
               drawing, placing or moving, else the keys. Nothing here appears or goes while a
               drawing is under way, so the canvas above never changes height between two clicks.
               (On a narrow screen the keys are of no use and are not shown; their line stays.) -->
          <p
            class="shrink-0 truncate border-t border-default px-4 py-1 text-xs"
            :class="hint ? 'font-mono' : 'text-muted'"
            :title="hint ?? keys"
          >
            <template v-if="hint">
              {{ hint }}
            </template>
            <span
              v-else
              class="max-md:invisible"
            >{{ keys }}</span>
          </p>
        </div>
      </main>

      <SidePanel
        v-if="loaded && shell === 'board'"
        v-model:open="panel.open"
        v-model:tab="panel.tab"
        :badges="badges"
        :hidden="hiddenTabs"
      >
        <template #findings>
          <FindingsPanel
            v-if="board"
            v-model:selected="picked"
            :board="board"
            :check="check ?? undefined"
            :locked="lockedTitle !== null"
            :locked-title="lockedTitle ?? undefined"
            :view-only="viewOnly"
            @add-joint="onAddJoint"
            @add-cut="onAddCut"
          />
        </template>
        <template #edit>
          <EditPanel
            v-model:tool="tool"
            v-model:block-kind="blockKind"
            v-model:block-reason="blockReason"
            v-model:mount-size="mountSize"
            v-model:place-choice="placeChoice"
            :last-placed="lastPlaced"
            :selected-part="selectedPart"
            :layers="layers"
            :can-undo="canUndo"
            :can-redo="canRedo"
            :locked="lockedTitle !== null"
            :locked-title="lockedTitle ?? undefined"
            :view-only="viewOnly"
            :breadboard="board?.board.type === 'breadboard'"
            :stripboard="!!board && isStripboard(board.board)"
            :pencil="pencilKind"
            @edit-part="(f, done) => done(editSelected(f))"
            @delete-part="deleteSelected()"
            @close-part="selected = null"
            @undo="cancel(); undo()"
            @redo="cancel(); redo()"
          />
        </template>
        <template #layers>
          <LayersPanel
            :items="items"
            :state="viewState"
            :picked="pickedItem"
            @change="setView"
            @hover="(k: string | null) => hoverItem = k"
            @pick="(k: string | null) => pickedItem = k"
          />
        </template>
        <template #history>
          <HistoryPanel
            v-model:selected="previewRow"
            :board-id="id"
            :revision="revision"
          />
        </template>
        <template #board>
          <BoardInfoPanel
            :board-id="id"
            :board="live.board.value"
            :meta="meta"
            :revision="revision"
            :active="panel.open && panel.tab === 'board'"
            :can-edit="canEdit && !previewing"
            @paper="onPaper"
          />
        </template>
        <template #sharing>
          <SharingPanel
            v-if="canShare"
            :board-id="id"
            :active="panel.open && panel.tab === 'sharing'"
            :peer-count="peers.length"
            @visibility="visibility = $event"
          />
        </template>
      </SidePanel>
    </div>
  </div>
</template>
