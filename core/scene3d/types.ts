export type V3 = [number, number, number]

export interface Tag {
  kind: 'board' | 'part' | 'leg' | 'trail' | 'wire' | 'joint' | 'fold' | 'bridge'
  /** A part ref, `<ref>.<pin>` for legs and their joints, or a trail or wire id. */
  id: string
  /** The net of this conductor or leg; null for NC. Omitted for part bodies. */
  net?: string | null
  /**
   * The sorted nets of the connectivity group this conductor or leg is in. More than one
   * is a short; empty is no net. Omitted for part bodies, and where the group is unknown.
   */
  nets?: string[]
  label?: string
  /**
   * Joints only: what the solder joint belongs to. A part lead's joint and a leg-fold's
   * joints both carry the lead id (`<ref>.<pin>`), so the id alone cannot tell them apart.
   * One cone is drawn per spot (see `dedupCones`); when several conductors are soldered
   * there, it lists each owner, the drawn one (whose id and label the tag has) first.
   */
  owners?: JointOwner[]
}

export type JointOwner = 'part' | 'trail' | 'wire' | 'fold'

/** What every prim has: its colour, its tag, and whether it is bare metal. */
interface PrimLook {
  color: string
  tag: Tag
  /** Bare metal (copper, solder, legs, gold posts, the TO-220 tab): drawn shiny. */
  metal?: boolean
}

export type Prim
  /** size = [x, y, z] extents; rotY in radians about the centre. */
  = | ({ kind: 'box', center: V3, size: V3, rotY?: number } & PrimLook)
  /** Axis a -> b. */
    | ({ kind: 'cylinder', a: V3, b: V3, radius: number } & PrimLook)
  /** Polyline, sharp corners allowed. */
    | ({ kind: 'tube', points: V3[], radius: number } & PrimLook)
  /** Solder: base disc at `base`, apex `height` along y * up. */
    | ({ kind: 'cone', base: V3, up: 1 | -1, radius: number, height: number } & PrimLook)
  /**
   * A closed outline in x/z (board mm, at least 3 points, either winding) with vertical walls
   * from y0 up to y1: a D-shaped TO-92, a rounded relay case, an LED's flat rim.
   */
    | ({ kind: 'extrude', outline: XZ[], y0: number, y1: number } & PrimLook)
  /**
   * A profile spun round the vertical line through `axis`: points of radius r at height y,
   * bottom to top (an LED dome, an electrolytic can, a trimmer screw).
   */
    | ({ kind: 'lathe', axis: XZ, profile: { r: number, y: number }[] } & PrimLook)

export interface XZ { x: number, z: number }

/**
 * An edge of the board as the top view draws it (row A at the top, column 1 on the left):
 * `top` is past row A (z < 0), `bottom` past the last row, `left` past column 1 (x < 0),
 * `right` past the last column.
 */
export type BoardEdge = 'top' | 'bottom' | 'left' | 'right'

/** A number printed on the top surface (y = 0), centred at x/z, reading upright in the top view. */
export interface EdgeLabel { text: string, edge: BoardEdge, x: number, z: number }

export interface Scene3D {
  /**
   * The slab: a box `widthMm × depthMm`, or for a shaped board (round, cut corners) its `outline`
   * (x/z, board mm) extruded the same thickness, inside that box. `pitchMm` sizes the printed numbers.
   */
  board: {
    widthMm: number
    depthMm: number
    thicknessMm: number
    center: V3
    pitchMm: number
    outline?: XZ[]
    /** Openings through the slab (cutouts, drilled mounting holes), each a closed x/z outline. */
    openings?: XZ[][]
    /** A breadboard's look: its colour, the print's colour, and square holes on the top only. Absent: a board's. */
    look?: { color: string, print: string, squareHoles: true }
  }
  holes: XZ[]
  /**
   * A stripboard only (absent on every other board): the strip holes to draw on the outer face
   * of the copper bands, under the board. `holes` are drawn at the slab's surface, which a band
   * covers; without these a strip looks like solid copper. Every drilled hole of a piece of
   * strip, except one under a solder joint (the joint covers it). A cut hole is not among them:
   * there is no band there, and its hole shows on the slab.
   */
  stripHoles?: XZ[]
  pads: { top: XZ[], bottom: XZ[] }
  /** Column numbers and row letters printed on the top surface's margin (none on the bottom). */
  labels: EdgeLabel[]
  prims: Prim[]
  bounds: { min: V3, max: V3 }
  /** Human-readable, e.g. "part X1: unknown footprint foo". */
  skipped: string[]
}
