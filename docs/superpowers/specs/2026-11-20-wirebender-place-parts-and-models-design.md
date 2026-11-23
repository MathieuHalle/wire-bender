# WireBender: placing parts in the editor, and parts library batch 2 — design

Status: **approved by the owner 2026-11-20**, except the ESP32 and buck boards (**(owner)**: to come).

## Intent

Parts still come only from Claude (the API / MCP): the editor can move them (the Move tool)
but not add, delete or rename them. The owner wants to lay out a board by hand from the
library (2026-11-20), and wants more of the library: modules, off-grid parts, and better 3D
models of the first parts. One spec covering both. The tool is built first, so every new
model can be placed and looked at in the app as soon as it lands.

The parts-library batch 1 spec listed "a part picker in the app", "modules" and "off-grid
pitches" as non-goals, and "rework of the existing parts' 3D shapes" too. This spec does
those.

## Goals

- A **Place** tool: pick a footprint from the library, see a copy follow the pointer, rotate
  and flip it, click to set it down. A new part gets the next free ref (R4, U2, J3…).
- In **Inspect**, a click on a part selects it: a part card shows its ref, value and label
  (editable) and a **Delete** button. `Delete` / `Backspace` deletes the selected part.
- Every add, edit and delete is one ordinary edit: one revision, one undo step, live on
  every open copy (iPad included).
- **Modules**: Arduino Nano, Raspberry Pi Pico, an ESP32 dev board, two buck converter boards.
- **Off-grid parts**: JST-XH (2.50 mm), snapped to the grid.
- **Better 3D models** of the batch 0 parts (axial, disc cap, polyfuse, relay G5V2, TO-220,
  terminal, header, DIP), at batch 1's detail level or better.

## Non-goals

- Setting pin nets or roles in the editor. A placed part's pins are all unassigned (`null`);
  Claude or the API assigns them. (The check then has nothing to say about its nets.)
- Placing in 3D, or on the bottom view: parts go on the top view, as the Move tool picks them.
- Wiring following a placed or deleted part. Trails and wires stay as drawn.
- Selecting, deleting or placing several parts at once; copy and paste.
- Real model files (KiCad / EasyEDA STEP). Every shape is still built in code.
- Low parts under a raised module (a Nano in sockets over resistors): the body still counts
  from the board up, so the check refuses it, on the safe side. Possibly later.

## Anti-goals

- A board that opened before no longer opens, or its parts sit, collide or check differently.
  Existing ids keep their pins, body rects and heights exactly; only their 3D look changes.
- A change to the board format (`wirebender/1`): placing writes an ordinary `parts` entry,
  deleting removes one and its own `legFolds`, renaming rewrites `ref` and its folds' `lead`.
- A placement that differs from the copy shown at the moment of the click.
- Claiming a board is safe to power. Findings stay advisory.

## Constraints

- The rules live in `core/` next to `core/move.ts`, returning the same result shape, so the
  copy's red/allowed state and the click can never disagree (the Move tool's rule).
- A placement is refused for the same reasons a move is (`core/move.ts`): a new body
  collision, two leads in one hole, a lead under a body, a pin off the board, a pin on a
  blocked hole. On a breadboard, the same holes the Move tool allows.
- Locked boards (3D view, not live, view-only role) get no Place tool, no part card edits and
  no Delete, like the other edit tools.

## Part A — the Place tool

### The library, in `core/`

`core/catalogue.ts`: what the picker shows, built from `FOOTPRINTS`, so a new family
appears in the picker without touching the app.

- **Entries** grouped by category: Passives, LEDs, Semiconductors, ICs, Connectors,
  Switches, Relays, Modules. A family is **one entry with its size choices** (header: rows
  and pins; DIP: pins, wide, socket; terminal: poles; electrolytic: size; button: height),
  resolving to one footprint id.
- Each entry has a **ref prefix**: R resistor, C capacitor, D diode and LED, Q TO-92 and
  TO-220, U DIP, J header, socket and terminal, SW button, RV trimmer, K relay, F polyfuse,
  A module (KiCad's letters).
- The `axial` footprint appears twice: **Resistor** (prefix R) and **Diode** (prefix D,
  value `1N4148`, owner 2026-11-20), since `isDiodePart` reads the value.
- `nextRef(board, prefix)`: the lowest free number (R1, R2, R4 → R3).

### Edits, in `core/`

- `addPart(board, part)`: the board with the part added, or the reason it can't go there.
  Pins all `null`, no roles.
- `deletePart(board, ref)`: removes the part and its own leg folds. Wiring stays.
- `editPart(board, ref, { ref?, value?, label? })`: a new ref must be unused and non-empty;
  the part's leg folds follow the rename. An empty value or label removes the key.

### Using it

- **Place, key `A`** (add; KiCad's key; owner OK 2026-11-20). In the toolbar with the others.
- With Place on, the Edit tab shows the **picker**: a search box (matches name, id, prefix),
  the categories, and the size choices of the chosen family. The last five footprints placed
  come first (remembered per browser).
- **Parts with a footprint**: a copy follows the pointer on the top view, snapped by pin 1,
  red with the reason when not allowed. `R` / `→` turn it clockwise, `←` counter-clockwise,
  `X` flips it (KiCad's mirror key; `F` already frames top and bottom). Click sets it down.
- **Two-lead parts** (axial, LED, electrolytic, disc cap, polyfuse): the first click sets
  lead `a`; then lead `b` follows the pointer along that row or column, held between the
  footprint's `minSpan` and `maxSpan`; the second click sets it. `Esc` goes back to lead `a`.
- After a placement the tool stays on the same footprint, so a row of resistors is a row of
  clicks. `Esc` with nothing held leaves the picker choice as it is.
- Touch (iPad): a bar like the Move tool's: Rotate, Flip, Place (Lead a here), Back.

### Inspect: the part card

- In Inspect, a click on a part (top view) selects it: outlined on both views, and the
  part card opens at the top of the Edit tab: ref, footprint name, value, label, pin count,
  and **Delete**.
- Ref, value and label save on Enter or when the field loses focus; one edit each.
- If the selected part is changed or deleted on another device, the card follows the new
  board (or closes, with a message), as Move does for a held part.

## Part B — library batch 2

Pin offsets in holes from pin 1 at rotation 0, as batch 1. Pins are named as printed on
the module's silkscreen, so a net name reads like the board (`D2`, `A0`, `VIN`, `3V3`).
Power pins get role `pwr`, others `passive` (Claude sets the rest).

### Modules

| Ids | Pins | Body | Notes |
|---|---|---|---|
| `module-nano` | 2 x 15, rows 6 holes apart (15.24) | 18 x 43.2 PCB | USB end marked; pin 1 = D1/TX |
| `module-pico` | 2 x 20, rows 7 holes apart (17.78) | 21 x 51 PCB | castellated, on headers; USB end marked |
| `module-esp32-…` | 2 x 15 or 2 x 19 **(owner)** | **(owner)** | row spacing varies by board: 9 or 10 holes |
| `module-mp1584` | 4 pads **(owner)** | 22 x 17 | pads off grid: on header pins, bend to fit |
| `module-lm2596` | 4 pads **(owner)** | 43 x 21 | pads at the corners, off grid |

- Each module has a **`-socket`** variant: plugged into female headers, 8.5 mm higher, as
  `dipN-socket`. Without it: soldered on male pins, PCB 2.5 mm off the board (the plastic
  spacer).
- 3D: the PCB (green or blue per board), the main chip, the USB connector at its end, the
  pin header under it, and a pin 1 mark. Not every component on it.
- **(owner)**: which ESP32 board and which buck boards you actually have. Measuring the
  pad positions on the boards in hand beats datasheets that disagree by board maker.

### Off-grid parts

A new optional footprint field **`padsMm`**: the real pin positions in mm from pin 1 (as
`RELAY_SRD_PADS_MM` today, now general). The pins are those snapped to the nearest holes. The
bench sheet says "bend to fit" for a part whose pins are more than 0.3 mm from their holes
(the relay SRD, the buck boards' pads).

| Ids | Pins | Notes |
|---|---|---|
| `jst-xh-Np`, N 2–8 | `1`…`N`, 2.50 apart | snapped 1 hole apart; worst pin 0.04 x (N−1) / 2 out (0.14 mm at 8), so no bend note |

3.5 mm terminal blocks are left out (owner, 2026-11-20): their pins land about 1 mm off the
holes and the block can't bend, so they don't fit perfboard without drilling. With them goes
the "Off the grid" finding: nothing left in the library would raise it.

### Better models of the batch 0 parts

Same ids, pins, body rects and heights; the 3D only:

- **Axial**: resistor body with end caps and **colour bands from its value** (`4k7` → yellow
  violet red, gold); glass or black diode with the cathode stripe. A value that doesn't parse
  gets plain bands.
- **Disc capacitor**: a rounded disc (lathe), not a box, legs kinked at the base.
- **Polyfuse**: a yellow rounded flat body.
- **Relay G5V2**: cover with a seam and a base step, printed face.
- **TO-220**: chamfered plastic, the tab's notch, the legs' wide shoulders.
- **Terminal blocks**: screw heads on top, wire openings on the side.
- **Headers / sockets**: the plastic's chamfers and pin tips (if not already there).
- **DIP**: the pin 1 notch on the end, the dot, angled pins out of the side.

## Build order

1. `core/`: catalogue, `nextRef`, `addPart`, `deletePart`, `editPart` (with tests).
2. The Place tool and picker.
3. Inspect selection, the part card, Delete.
4. Better models of the batch 0 parts (no measuring needed).
5. Off-grid: `padsMm`, the bench note, JST-XH.
6. Modules (after the owner's measurements).

## My calls (mark for the owner)

- Module pin names are the silkscreen's; a name printed twice gets its pin number (`GND4`,
  `GND29`, `RESET3`; the Pico's analog ground is `AGND`), since a part's pins are keyed by name.
- The Nano and the Pico were built before the measurements came back: their pinouts and PCB
  sizes are standard (KiCad's Arduino_Nano, the Pico datasheet). Only the ESP32 and the buck
  boards wait for the boards in hand.
- `X` flips in the Place tool (KiCad's mirror key), since `F` already frames top and bottom.
- Selecting a part in Inspect opens the side panel on the Edit tab, where its card is.

## Calls made (owner, 2026-11-20)

1. Diode default value: `1N4148`.
2. ESP32 and buck boards: to come, with their pin rows and pad positions measured.
3. 3.5 mm terminals: left out.
4. Key `A` for Place: yes.
