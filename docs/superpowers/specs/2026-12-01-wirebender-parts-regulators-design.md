# WireBender: regulators in TO-220, and four missing parts — design (short)

Date: 2026-12-01 · Status: built on branch `parts-regulators-and-more`; not yet reviewed by the owner.
Extends `2026-11-10-wirebender-parts-library-design.md` and
`2026-11-20-wirebender-place-parts-and-models-design.md`. Changes nothing in the board format's
shape, the database schema or the API's shape: only new footprint ids are accepted.

## Intent

Several of the example boards the owner wants to build are blocked by the library: a TO-220
voltage regulator can only be placed as a MOSFET (pins `G`, `D`, `S`), and there is no crystal,
no light-dependent resistor, no metal-can transistor and no small Wi-Fi module. A wrong pin
name or pin order here becomes a wrong build at the bench, so each order below names its source.

## What I found: how pin names work

- A part has no pin names of its own. `part.footprint` is a footprint id, and the **footprint**
  owns the pin names; `part.pins` maps those names to nets (`{ "G": "gate", … }`). The reader
  does not compare the two: a name the footprint does not have is ignored without a word, and
  the footprint's own pin then reads as unassigned. (So a regulator written as `to220-gds` with
  `IN`, `GND`, `OUT` loads, and is three unconnected legs. Not changed here; a finding for it
  would be a small follow-up.)
- So `to220-gds` is one footprint with fixed names. Nothing lets two parts share a footprint with
  different names. What several footprints can share is the **shape** (`shape: 'to220'`): the same
  holes, body, height, tab and 3D model. The library already does this (`dipN` and `dipN-socket`).
- The fix that keeps old boards exactly as they are: **new footprint ids beside `to220-gds`**,
  same geometry, other names. `to220-gds` itself is not touched (a test compares it, placed, with
  each new variant, and channel board 2's 3D snapshot is unchanged).
- `tabPin` (the pin the metal tab is connected to, read by the "touches the metal tab" finding)
  is per footprint, so each variant names its own.
- **TO-92 does not have the problem**: its pins are `1`, `2`, `3`, with no part's names baked in.
  Seen from the flat face, legs down, `1` is on the left (the usual numbering). It stays as it is;
  the format doc now gives that view and three common orders.

## TO-220 variants

All seen from the front (the printed plastic face, the metal tab at the back), legs down, left to
right: the JEDEC TO-220 lead numbering 1, 2, 3; the tab is joined to lead 2 in every one of them.
At rotation 0 the tab faces +x and the leads run down the column, so lead 1 is the first pin.

| Id | Leads 1, 2, 3 | Tab | For | Source | Confidence |
|---|---|---|---|---|---|
| `to220-gds` (unchanged) | `G`, `D`, `S` | `D` | N-channel and P-channel power MOSFETs (IRF520, IRF540, IRLZ44, IRF9540) | the parts' datasheets (gate, drain, source; drain to tab) | high |
| `to220-igo` | `IN`, `GND`, `OUT` | `GND` | fixed positive regulators: 78xx (7805, 7812…), and LDOs that copy it (LM2940) | the LM78xx / L78xx datasheets (1 input, 2 ground, 3 output; tab is ground) | high |
| `to220-aoi` | `ADJ`, `OUT`, `IN` | `OUT` | LM317 and kin (LM338, LM350); the LD1117 / LM1117 in TO-220 has the same order with `ADJ` as ground | the LM317 datasheet (1 adjust, 2 output, 3 input; tab is output) | high |
| `to220-bce` | `B`, `C`, `E` | `C` | bipolar power transistors, NPN and PNP (TIP31, TIP41, TIP120, TIP32, TIP42, BD243) | the parts' datasheets (1 base, 2 collector, 3 emitter; collector to tab) | high |

These are from my own knowledge of the datasheets, not looked up again for this note; all four
are among the most reproduced pin-outs there are. The rule for anything else stands in the format
doc: check the part's datasheet. **Left out on purpose**: negative regulators (79xx: `GND`, `IN`,
`OUT`, tab is the input), which would be a fifth id and were not asked for. Nobody should place a
79xx as `to220-igo`; the picker's label says "78xx".

## New parts

Pin offsets in holes from the first pin at rotation 0 (x right, y down), as in batch 1.

| Ids | Pins | Body | Notes |
|---|---|---|---|
| `crystal-hc49u`, `crystal-hc49s` | `a`, `b`, 2 holes apart | 11.05 x 4.65, 13.5 high (`u`) or 3.5 (`s`, low profile) | two-lead, either way round. Real lead spacing 4.88: 0.1 mm a lead off the holes, under the 0.3 mm limit, so no bend note |
| `ldr-5mm` | `a`, `b`, 1 hole apart | round, 5.1 across, the head 2 mm thick on 3 mm of leg | either way round. Real lead spacing 3.4 (GL55 series): 0.43 mm a lead, so the bench sheet says to bend the legs |
| `to18-ebc` | `E` (0,0), `B` (1,1), `C` (2,0) | round, 5.4 across (the can's flange), 5.3 high on 3 mm of leg | the tab is beside `E`, on the side away from `B`. Bend to fit (below) |
| `module-esp01`, `module-esp01-socket` | 2 x 4: `GND`, `GPIO2`, `GPIO0`, `RX` on the first row, `TX`, `CH_PD`, `RST`, `VCC` under them | PCB 14.5 x 24.75 | the common 8-pin Wi-Fi module; `-socket` is plugged into a 2 x 4 female header, 8.5 mm higher |

### TO-18: can the hole grid take a triangle?

Yes. A footprint's pins are free offsets (`dx`, `dy`), as the tact switch and the relays already
use. A TO-18's three leads sit on a 2.54 mm circle, a quarter turn apart: `E` and `C` opposite
each other (2.54 apart), `B` between them 1.27 to the side. No two holes are that close, so the
legs are splayed to a triangle twice the size: `E` and `C` two holes apart, `B` one row over,
between them. All three holes are on a 5.08 circle round the can's centre, so every leg bends out
by the same 1.27 mm and the can stays centred. `padsMm` holds the real positions and the bench
sheet says "bend the legs to fit (up to 1.3 mm)".

Pin order, source: the JEDEC TO-18 (TO-206AA) outline as the BC107/108/109 and 2N2222 datasheets
draw it: **seen from below (the leads toward you), clockwise from the tab: emitter, base,
collector**; the tab is 45° from the emitter. From above (as the board view shows it) that is
counter-clockwise: tab, `E`, `B`, `C`. A web search confirmed "tab beside the emitter (lead 1)"
but returned no drawing I could read for the rotation direction, so that part is from memory:
confidence high, not checked against a part. On stripboard, turn it 90° so the three leads land
on three strips. The metal can is usually joined to the collector; the check does not know that
(see non-goals). Germanium transistors in the larger TO-1 can (AC128) are another package and are
not covered.

### The Wi-Fi module's pin positions

Source: the module's published pin table (pins 1 to 4 `GND`, `GPIO2`, `GPIO0`, `RX`; 5 to 8
`TX`, `CH_PD`, `RST`, `VCC`; two sources found by web search agree) and a "from top" pinout
drawing (the row at the board's edge is `TX`, `CH_PD`, `RST`, `VCC`; the row toward the antenna is
`GND`, `GPIO2`, `GPIO0`, `RX`; `GND` is across from `TX`, `RX` across from `VCC`), which matches
what I remembered. So at rotation 0, seen from the top with the antenna toward the top of the
screen: `GND` `GPIO2` `GPIO0` `RX` left to right, and under them, at the PCB's edge, `TX` `CH_PD`
`RST` `VCC`. Confidence: medium-high; the manufacturer's own drawing could not be fetched.
`GND` and `VCC` get role `pwr`. The module is a 3.3 V part; the tool does not say so anywhere.

## Off-grid leads

The existing mechanism, unchanged: a footprint gives its real pin positions in `padsMm`;
`pinFitMm` is how far the worst pin is from its hole with the part centred; over 0.3 mm the bench
sheet adds "bend the legs to fit (up to N mm)". Crystal 0.1 mm (no note), LDR 0.4 mm, TO-18
1.3 mm.

## How

- `core/footprints.ts`: the new ids; `FootprintShape` gains `crystal-hc49`, `ldr`, `to18` and
  `module-esp01`; `mark` gains `can-tab` (a can's locating tab beside the first pin, on the side
  away from the second).
- `core/scene3d/parts.ts`: a 3D builder for each new shape (the TO-220 variants use the TO-220's).
- `app/components/board/Parts.vue` and `export/svg.ts`: the `can-tab` tick; everything else draws
  through what is there (rect or round body, the module's square first pin).
- `core/bench/sheet.ts`: `can-tab` reads "tab beside E at <hole>". The TO-220 variants read
  "metal tab toward …" as today, and the holes column carries the names (`IN:C3 GND:D3 OUT:E3`).
- `core/catalogue.ts`: entries for the picker, and an optional `keywords` an entry is also found
  by (`7805`, `xtal`, `photoresistor`, `wifi`).
- `core/boardSummary.ts`: kinds for the new shapes; the two regulator ids read "voltage regulator".
- `docs/format/wirebender-1.md`: the footprint list gains the new ids (a test keeps it in step).

## Non-goals

- Renaming or changing `to220-gds` or `to92`, or converting boards that use them.
- A "touches the metal can" finding for the TO-18 or the crystal's can. The tab finding only
  knows the TO-220's plate.
- Negative regulators, TO-1 / TO-5 / TO-39 cans, crystals in other cans, other Wi-Fi modules.
- A mounted crystal's insulating washer, a regulator's heat sink, a TO-220 laid flat.

## Claude's calls (the owner can overrule any)

1. **Variants are new ids, named like `to220-gds`** (`-igo`, `-aoi`, `-bce`), not a new
   "pin names" field on a part. A field would be a format change and a second place to get an
   order wrong.
2. **Regulators are their own picker entry**, "Voltage regulator, TO-220", ref prefix `U`
   (KiCad's letter for a regulator); the TO-220 entry (prefix `Q`) keeps G D S and gains B C E.
3. **TO-92 is left alone** (numbered pins are not wrong for any part); only its doc line grew.
   Named TO-92 variants (`E B C`, `C B E`, `OUT GND IN`) would be cheap to add the same way.
4. **79xx left out**, as said above.
5. **The crystal comes in both heights**, the low one picked first (the common one today).
   Prefix `Y`. Its 2D body is its bounding rectangle, not the rounded can.
6. **The LDR is fixed at one hole** between its leads, like the LEDs; prefix `R`.
7. **The TO-18 is a triangle only** (no in-a-row variant), and named `E B C`: metal-can
   small-signal transistors nearly all follow the JEDEC order. It stands on 3 mm of leg, as the
   TO-92 does.
8. **The Wi-Fi module is named "Wi-Fi module, 2 x 4 pins (ESP-01)"**: its common name is the only
   way to say which pin-out this is, as "Arduino Nano" is for that module. Its pin 1 for the
   square pad and the bench sheet's "pin 1 at" is `GND`.
9. `CH_PD` keeps its older name (newer boards print `EN`).
10. The SVG export (bench sheet, thumbnail, link preview) draws every round body as a square, as
    it already does for LEDs and electrolytics; the LDR and the TO-18 follow. Not changed here.

11. **A fix to the printed drawing, in its own commit** (revert it to overrule): the SVG export
    drew a TO-220's tab line on the short end of its body, and a TO-92's flat on its side,
    because it never got the "explicit tab side" the app's drawing got in `b64ef95`. With
    regulators, where the tab side decides IN from OUT, the picture and the sheet's words ("metal
    tab toward column 4") must agree, so the export now uses the placed part's tab side as the
    app does. This is the one change an existing board shows: on channel board 2's top drawing,
    exactly its two TO-220 tab lines move (the two pinned hashes in the export tests are updated
    for it, and the link preview's look version goes to `v2`). Nothing about how a board loads,
    places or checks changes.

## To check against a real component before a release

- A TO-18 transistor: tab, then E, B, C counter-clockwise seen from above.
- The Wi-Fi module: which row is at the PCB's edge, and `GND` across from `TX`.
- The crystal's can and the LDR's head sizes are typical datasheet values, not measured.
