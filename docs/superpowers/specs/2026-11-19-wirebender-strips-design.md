# WireBender: stripboard and breadboard — design (short)

## Intent

Every connection on a WireBender board today is one the owner drew: a trail, a wire, a folded
leg. Stripboards (Veroboard) and breadboards come with copper already joining rows of holes. The
owner wants to draw both as they are. Agreed 2026-11-16 (stripboard), widened to breadboards
2026-11-19. Owner's calls (2026-11-19): strips are an **explicit list** in the file; a stripboard
is cut **at a hole**; the check **proposes** cuts and the owner places them; breadboard presets for
the **full (830), half (400) and mini (170)** boards. The other calls are mine, marked for the
owner to check.

Four steps, each one released on its own:

1. **Strips:** built-in copper in the board file, in connectivity, the checks, 2D and 3D.
2. **Breadboard:** a board type with nothing soldered, and the three presets.
3. **Stripboard:** cuts, the Cut tool, cut proposals, and cuts on the bench sheet.
4. **Board features:** no-go zones drawn with a Block tool, cutouts through the board, and
   mounting holes. All three show in 2D, in 3D and on the bench sheet. (Owner, 2026-11-19:
   "add both to the design as an extra step", and the 3D view must include them.) It doesn't
   depend on strips, and it applies to every board type.

## Goals

- `board.strips` lists the copper the board comes with. Every hole on a strip is joined to the
  others on it, as if a trail were soldered at each one.
- Shorts, opens and nets take strips into account. A strip joining two nets is a short, like any
  other.
- **Breadboard:** parts and jumper wires plug in. Nothing is soldered, so there are no trails,
  joints, leg folds or solder bridges. The bench sheet lists where each part and jumper goes.
- **Stripboard:** the owner cuts strips at holes with a Cut tool. When a strip joins two nets,
  the finding names the holes where a cut would separate them. The bench sheet lists the cuts
  first, before anything is soldered.
- 2D and 3D show the copper: strips under the holes on a stripboard, and the clip groups and the
  red and blue rails on a breadboard.

## Non-goals

- Two-sided stripboards, strips on the top side, and pad-per-hole boards with strips on top
  ("tri-pad"). The list format can hold these later.
- Cutting between holes with a knife (owner: cuts are at holes).
- An auto-cut button that places every proposed cut (owner: proposals only).
- Breadboards other than the three presets, and anything not on a 2.54 mm grid.
- Changing an existing board into a stripboard or breadboard in the app (a PUT through the API
  can).

## Anti-goals

- Copper the drawing doesn't show. A hole that is joined must look joined, on both sides and in
  3D.
- Strip noise. The adjacency and keep-away checks must not report every hole of two strips side by
  side.
- Old boards changing meaning. Without `strips`, a board reads and checks exactly as today.

## The format (my calls)

```json
"board": { "cols": 63, "rows": 18, "pitchMm": 2.54, "type": "breadboard", "blocked": [],
           "shape": { "kind": "strips" },
           "strips": [{ "from": "F1", "to": "J1" }, { "from": "A3", "to": "A62" }] }
"cuts": ["C7", "C12"]
```

- **`board.strips`** (optional): each strip is `{ from, to }` along one row or one column. It
  covers every hole in between, like a trail. Strips may not overlap, and every one of their holes
  must exist (shape, range). On a one-sided board strips are bottom copper. On a breadboard they
  are the clips inside the holes.
- **`board.type: "breadboard"`:** a third type. It may have no trails, no leg folds, no solder
  bridges and no wire joints; wires are jumpers whose ends plug in. A lead or a wire end in a hole
  joins that hole's strip. A breadboard has no sides: it is drawn from the top only.
- **`shape: { "kind": "strips" }`:** only the holes on a strip exist. This gives a breadboard its
  centre gap, the space before the rails and the gaps between rail groups, using the same
  `holeExists` as round boards. The holes in between are not drawn and the tools refuse them.
- **`cuts`** (top level, a list of holes, stripboard only): the copper around that hole is
  removed. The strip is in two parts on either side of it, and the hole joins nothing on the
  bottom. A cut must be on a strip hole. A lead in a cut hole is a check warning (nothing to
  solder it to), not a format error.
- The format stays `wirebender/1`: these are new optional fields, and an older reader refuses
  them instead of half-reading them (format rule).

## Connectivity (my calls)

- A strip is one conductor in `buildConnectivity`. It joins the bottom pad of each of its holes,
  except cut ones. On a stripboard every strip hole has copper, so a lead there is soldered to the
  strip.
- **The contact rule:** a bare trail or a bare wire stretch on the bottom touches the copper of
  every strip hole it crosses, as it touches solder today. Through the existing contact findings,
  a bare wire laid across strips is reported.
- On a breadboard the same code applies with the strip as the clip. With no trails and no bare
  copper, nothing else changes.

## Checks (my calls)

- **Strip short + cut proposal:** when a strip's group has more than one net, the finding lists, for
  each span between two leads of different nets on that strip, the free holes where a cut would
  split them. On a breadboard there are no cuts: the finding says which part to move (for example,
  a DIP chip that doesn't straddle the gap).
- **A lead or wire end in a cut hole:** a warning.
- **A cut nothing needs:** a note when both sides of the cut carry the same net or nothing.
- **Adjacency and keep-away:** strips side by side are reported once per pair of strips (with the
  closest holes), not once per hole. On a breadboard there is no adjacency finding at all: with
  nothing soldered, nothing can bridge two neighbouring holes (found in Task 3). Keep-away still
  applies.
- Findings still end with the advisory line.

## The app (my calls)

- **New board:** the two stripboard presets and the three
  breadboards. The custom size gets a "Copper" choice: none (perfboard) or strips along the rows.
- **Stripboard:** a **Cut** tool that toggles a cut at a hole on the bottom side. A cut is drawn
  as a bare ring with no copper. Proposed cuts from a finding show as dashed rings, and clicking
  one places it.
- **Breadboard:** the trail pencil draws jumpers instead (laid wires on the top; the app
  had no wire tool before), and the fold and joint tools are hidden. The
  bottom side is not shown.
- **3D:** copper strips on a stripboard's bottom, with the cuts removed. A breadboard is a white
  block with its holes and red and blue rail lines, and parts and jumpers standing in it.
- **Bench sheet:** a stripboard lists the cuts first, as a checklist with hole names. A breadboard
  lists each part's holes and each jumper's ends and length, and no solder steps.
- **MCP / API:** `create_board` and `POST /api/boards` take the new preset ids. Boards are still
  read and written whole.

## Breadboard layout and look (my calls, owner: "make it look a little like a breadboard")

The owner's reference is the 400-hole half breadboard (BPS-BB400 style): an ivory block, two
halves of 5-hole clip strips across a centre channel, and two rails along each long edge, marked
with red `+` and blue `-` lines. Its holes are grouped in fives, with a space between groups.

- **Grid rows, top to bottom:** rail, rail, one empty row, `j`–`f`, two empty rows (the channel:
  `e` to `f` is 0.3", so a DIP chip straddles it), `e`–`a` (row `a` at the bottom, as on most
  prints), one empty row, rail, rail. That's 18
  grid rows. Empty rows are missing holes (`shape: strips`).
- **Clip strips:** one strip per column on each side, `a`–`e` and `f`–`j`, 5 holes.
- **Rails:** groups of 5 with one missing hole between groups, on the grid columns. A rail is one
  strip when it runs the full length, or two strips when it is split. On real boards the rail
  groups can sit up to half a pitch off the columns. That doesn't change any connection (jumpers
  reach either way), so the grid is kept.
- **Sizes:** **830** (63 columns, rails of 50 holes in 10 groups; many are split in the middle, so
  the preset splits them and says so in the name, with an unsplit one as well), **400** (30
  columns, rails of 25 holes in 5 groups, not split), **170** (17 columns, no rails, 12 grid rows).
  Taken from sellers' drawings: confirm on a real board before release.
- **Printed names (owner: yes):** the board file carries (`board.rowLabels`) a display-only label for each grid row (`+`,
  `-`, `a`–`j`, nothing for empty rows) and numbers columns 1, 5, 10, … like the print. The edges
  of 2D and 3D, the bench sheet and findings show these names, as in `a12` (the file and the API
  keep grid names, as in `D12`). A finding gives both when they differ: `a12 (D12)`. Labels may repeat (both pairs of
  rails print `+` and `-`), so a rail hole always keeps its grid name: `+3 (A3)`.
- **2D look:** an ivory board, square holes, the channel drawn as a groove, the red and blue rail
  lines with `+` and `-` at both ends, and the printed row letters and column numbers. A clip
  strip lights up whole when hovered, so the owner can see what is joined.
- **3D look:** an ivory block about 8.5 mm thick, square holes, the channel as a groove, the rail
  lines and print on the top. Parts stand in it with their legs going in, not soldered. Jumpers
  arch over it.

## Stripboard presets (my calls, owner: "pick the top 1–2 most common")

- **Veroboard 95 × 127 mm:** 36 strips × 50 holes.
- **Veroboard 64 × 95 mm:** 24 strips × 37 holes.
- Both are one-sided, with copper strips on the bottom along the long side (each grid row is one
  strip). The counts come from sellers' listings: unconfirmed, like `proto-4x6`. "Custom" can
  make any other size with strips along the rows.

## Order (owner: "as it makes most sense")

1. **Strips**, then **breadboard**: one release. Breadboard is the first user of strips, so strips
   aren't released untested, and it needs no new tool.
2. **Stripboard**: cuts, the Cut tool and proposals, on top of strips.
3. **Board features**: last, because the mounting hole positions are to be measured first (with
   the `proto-4x6` count). It changes `holeExists`, which strips already use, so nothing built
   before has to change.

## Step 3 as built (2026-11-20)

- `cuts` is optional at the top level. A cut splits its strip into pieces named by their own
  ends (`B1-B3`, `B5-B10`), and its hole has no bottom pad at all.
- Rules: `cutProposal` (warning: the free holes between two leads of different nets on one
  piece; none free, "move one of the parts"), `onCut` (warning: a lead or wire end in a cut
  hole), `idleCut` (caution: the same net on both sides, or nothing on one side). Free holes
  exclude wire ends, bottom trail ends and joints, and leg-fold targets.
- The Cut tool (C) only shows on a stripboard; Cut at … on a proposal cuts its middle hole.
- 2026-12-03, after the first browser test (a DIP-8 placed by hand across four strips got "No
  findings"): `pinsJoined` (warning) needs no nets. One uncut piece of strip under two pins of
  the same part, where at least one of the two has no net: "Pins joined: … Cut at …, unless they
  are meant to be joined", with the same free holes and the same Cut at … button as
  `cutProposal`; a two-lead part is "Shorted out: …". Both pins on one net: meant, nothing.
  Both on different nets: `short` and `cutProposal` already say it, so nothing more. On a
  breadboard it says to move the part (no cuts there). And the Findings panel of a board with
  parts but not one net says that only placement, spacing and strips were looked at. The editor
  has no way to give a pin a net (the part card edits ref, value and label): open.
- 2026-12-03, review of that change: pins a footprint joins inside the part (`joinedInside`: a
  tact switch's 1-2 and 3-4, a Nano's two grounds and two resets, a Pico's numbered grounds)
  never raise `pinsJoined` between themselves. On a breadboard only a part with two rows of
  pins three or more holes apart is told to go across the channel; the others to turn. The
  no-nets note is in the check's result (`notes`), so the CLI, the API and `check_board` carry
  it as the panel does.
- New board: "Holes: pads or strips" for Custom; the API and MCP take `copper: "strips"`.

## Step 4: no-go zones, cutouts and mounting holes (my calls)

Today `board.blocked` (holes with a reason) is drawn crossed in 2D, refused by the tools and
reported by the check. But only a preset, the API or the MCP can add one, and 3D drills and pads
a blocked hole like any other. The board itself is always solid: a shape removes holes only at
the outline (the shapes design left "holes or slots inside the board" out; this step takes them
in).

Three kinds of feature, from lightest to heaviest:

| Feature | The board there | Holes in it | 3D |
| --- | --- | --- | --- |
| **No-go zone** (`blocked`, exists) | solid | exist, must not be used | a hatched patch on the top, with its reason on hover |
| **Cutout** (new) | removed | missing | an opening through the slab |
| **Mounting hole** (new) | a round hole drilled | missing under it; blocked around it | a hole through the slab, with a ring for the screw head or standoff |

```json
"board": { ...,
  "blocked":  [{ "holes": ["H10", "H11", "J10", "J11"], "reason": "heatsink" }],
  "cutouts":  [{ "from": "D5", "to": "F12", "reason": "slot for the ribbon cable" }],
  "mountingHoles": [{ "x": -2.5, "y": -2.5, "diameterMm": 3.2, "clearanceMm": 3 }] }
```

- **The Block tool:** drag over holes to block that rectangle, and type a reason (a list
  offers: mounting hole, standoff, heatsink, keep clear). Click a zone to edit its reason or remove
  it. A zone is one `blocked` item, so the format doesn't change. Blocked holes are still drilled
  and padded: blocking says "don't use", it doesn't remove anything.
- **Cutouts** come in three kinds (owner: round and free-size ones "would be nice"):
  - `{ "from": "D5", "to": "F12" }`: a rectangle on the grid. The material is removed half a
    pitch past those holes, like a notch. The Block tool's drag can make one.
  - `{ "kind": "rect", "x", "y", "widthMm", "heightMm" }`: any size, in mm from hole `A1` (a
    connector's window, a slot).
  - `{ "kind": "round", "x", "y", "diameterMm" }`: a pot shaft, a LED bezel, a cable hole.

  Each has an optional `reason`. A grid hole is missing when its centre is inside a cutout or
  less than ¼ pitch from its edge (the same ¼ pitch rule as shapes). Cutouts may not touch the
  outline or each other (the board would come apart, or the hole would be a notch). The 3D slab
  is built with them as openings, and the 2D view and the bench sheet draw them.
- **Mounting holes** are placed in mm from the centre of hole `A1`, so they can sit between holes
  or in the margin, as on real proto boards. A grid hole whose centre is within the radius is
  missing. One within the radius plus `clearanceMm` is blocked, with the reason "mounting hole".
  3D drills it through the slab and draws the clearance ring on both sides. The margin grows when
  a mounting hole needs it.
- **Strips and features:** a blocked hole on a strip is still copper (only a cut separates). A
  cutout or a mounting hole across a strip removes that copper, so it splits the strip the way a
  cut does. Connectivity takes the strip's holes from `holeExists`.
- **Checks:** anything on a missing hole is "Off the board" (as today). Anything on a blocked hole
  is "Blocked hole", with its reason (as today). A part's body over a cutout or a mounting hole's
  clearance is a warning.
- **New board and presets:** the blank proto boards get their corner mounting holes once
  measured.
- The format stays `wirebender/1` (new optional fields).

## Step 4 as built (2026-11-20)

- `board.cutouts` items carry a `kind`: `grid` (`from`, `to`), `rect` and `round` (centred at
  `x`, `y`, mm from A1). `board.mountingHoles`: `{ x, y, diameterMm, clearanceMm? }`.
- A hole is missing when its centre is inside a cutout or mounting hole or within ¼ pitch of its
  edge (the shapes' rule, not "within the radius"). Clearance blocks are derived, never written
  into `blocked` (`blockedZones`), so moving or removing the hole frees them.
- A mounting hole beyond the margin grows a plain board's rectangle (1.5 mm past the hole's edge);
  a shaped board doesn't grow. Cutouts may not reach the rectangle's edge.
- Block tool (B), in the Edit tab: kind (no-go zone, cutout, mounting hole), reason or size.
  Editing a zone's reason means removing and redrawing it.
- The check's `overOpening` warns of a part body over a cutout or a clearance circle.
- The bench sheet's "Prepare the board" lists them first (mm from A1 and the nearest hole).

## Wire links by hand (2026-12-04, from the guides' screenshots session)

- A stripboard is built with wire links on the parts side: a wire from one strip to another, its
  ends through two holes and soldered to the strips. The format, connectivity, the check, the
  bench sheet and both views already had them (a top-side wire without joints on a one-sided
  board); the editor could not make one ("This board has no pads on the top side.").
- **The Pencil, by board and side** (`pencilClick`, `drawsLink` in `core/edit.ts`):
  breadboard: a jumper (as before). Two-sided board: a bare trail on the side clicked (as
  before). One-sided board, stripboard or perfboard: a bare trail on the bottom (as before), and
  on the top a **wire link**: a laid insulated wire, drawn like a jumper (first click the start,
  each click a corner along a row or a column, the last hole again or Esc to end).
- **One rule, whoever makes the link** (review of pull request 16, 2026-12-04; `core/wireEnds.ts`,
  tested case by case in `tests/core/wire-agreement.test.ts`). The Pencil and the Move tool
  refuse exactly what the check calls an error for the wire; what the check calls a warning or a
  caution they allow, and the Findings panel reports it. The API's write rules refuse none of
  these (they hold a write to what the reader would drop, not to the check).

  | case | Pencil | Move | API | check |
  |---|---|---|---|---|
  | an end in a leg's hole | refuses | refuses | accepts | `twoInOneHole`, error |
  | an end in another wire's end hole | refuses | refuses | accepts | `twoInOneHole`, error |
  | an end on its own start | refuses | refuses | accepts | `twoInOneHole`, error |
  | under a part that sits flat (terminal, relay, header) | refuses | refuses | accepts | `underBody`, error |
  | an end in a cut hole | allows | allows | accepts | `onCut`, warning |
  | under a chip or a part on two leads | allows | allows | accepts | `underBody`, warning |
  | both ends already joined, or doubled back | allows | allows | accepts | `idleLink`, caution |
  | an end soldered to nothing | allows | allows | accepts | `looseEnd`, warning |

- **Corners and ends.** An end (the first hole, and the hole the wire ends on) is in its hole. A
  corner is not: it may be on a leg's hole, a cut hole, another wire's end. So a hole clicked on
  the way is not held to the end's rule; the wire is, when its last hole is clicked again. Esc or
  another tool on a hole that cannot hold an end cuts the wire back to the last hole that can,
  and says so. A link never passes a hole twice. A bare trail is never made on a side with no
  pads. The format is unchanged: a wire whose two ends are one hole still parses (as a trail of
  one point does) and the check reports it.
- **Erase** on that side takes the whole link out (a wire is one piece). Other insulated wires
  are still not touched by Erase (main design §5).
- "Pins joined" is a rule about one piece of strip: a link between two pins of one chip is the
  builder's own join and is not reported by it. A link between two nets is `short`, as any
  conductor.
- **3D:** each strip hole is drawn on the outer face of its copper band (`Scene3D.stripHoles`),
  except under a solder joint; a cut has no band and shows the slab's hole.

## Owner's answers (2026-11-19)

1. Breadboard row names: show the printed names (above).
2. Breadboard: "around 5–8 holes per side", make it look like one (above; 5, from the reference).
3. Stripboard: the owner doesn't use them; the two most common sizes (above).
4. Order: as it makes most sense (above).
5. Round and free-size cutouts: "would be nice" (step 4).
6. Mounting hole sizes and places: the owner measures them with the `proto-4x6` count.

## To confirm before each release

- Strips + breadboard: the three layouts against a real board (rail groups, the 830's split).
- Stripboard: the two Veroboard hole counts.
- Board features: mounting hole sizes and places on the proto boards; the `proto-4x6` count.
