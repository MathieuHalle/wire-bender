# The `wirebender/1` board file

A WireBender board is one JSON file. This page describes it for anyone writing another tool that reads or writes these files. The app, the CLI and the API all use the same format.

- JSON Schema: [wirebender-1.schema.json](wirebender-1.schema.json) (generated from the code with `pnpm schema`; a test fails if it drifts).
- Examples: [minimal.wirebender.json](examples/minimal.wirebender.json) (one resistor) and [channel-board-2.wirebender.json](examples/channel-board-2.wirebender.json) (a real two-sided board with trails, wires and rules).

Files are UTF-8 JSON, usually written with 2-space indent and a trailing newline, and named `<board name>.wirebender.json`. A file is at most 2 000 000 bytes.

## Strict objects

Every object is strict: a key this page does not list is an error. Do not add your own keys. If you need to keep extra data, keep it outside the board file.

Two things are optional when you write a file: `revision` (default `0`) and `bench` (and every key inside it, which get the defaults below). Every other key listed as required must be there. The JSON Schema describes what a reader accepts (zod's input mode), so it does not list `revision` or `bench` as required.

## Units and coordinates

- Lengths named `...Mm` are millimetres.
- Everything else is counted in holes. The hole grid has `pitchMm` between neighbouring holes (2.54 mm is the usual 0.1 inch).
- A hole is named by a row letter and a column number: `B7` is row B, column 7. Rows are letters `A` to `Z`, then `AA`, `AB` and on. Columns start at 1 and have no leading zeros. Row `A` is the first row, `1` is the first column.
- A hole must be inside the board: its column is at most `board.cols` and its row is at most `board.rows`.
- Rows run down the board and columns run across, as seen from the top. `A1` is the first hole, in the top left corner of the top side.
- Trails and laid wires run straight: each step goes along a row or along a column, never diagonally. Flying wires may go anywhere.

## Sides

A side is `"top"` or `"bottom"`. Parts sit on the top. Solder pads are on the bottom, and on the top too when `board.type` is `two-sided`. A `one-sided` board has no top pads, so a top trail, or a joint on a top wire, is an error. A `breadboard` has no sides to solder: parts and jumpers plug in from the top.

## Top-level fields

| Key | Type | Meaning |
| --- | --- | --- |
| `format` | `"wirebender/1"` | The version tag. Always this exact string. |
| `revision` | integer | Informational. See "The `revision` field". Default `0`. |
| `name` | string | The board's name. |
| `board` | object | The size and type of the perfboard. |
| `netClasses` | object | Groups of nets, by name. The rules refer to classes. |
| `nets` | object | The nets, by name. |
| `rules` | object | `keepAway` and `adjacency` rules for the checker. |
| `parts` | array | The parts on the board. |
| `trails` | array | Bare copper (solder) paths. |
| `wires` | array | Wires. |
| `legFolds` | array | Component leads folded over to another hole. |
| `solderBridges` | array | Solder blobs joining two neighbouring pads. |
| `cuts` | array of holes, optional | A stripboard's cuts. See `cuts` below. |
| `bench` | object | Settings for the bench sheet (wire lengths and paper). |

### `board`

| Key | Type | Meaning |
| --- | --- | --- |
| `cols` | integer, 1 or more | Number of columns. |
| `rows` | integer, 1 or more | Number of rows. |
| `pitchMm` | number, above 0 | Distance between holes, in mm. |
| `type` | `"one-sided"`, `"two-sided"` or `"breadboard"` | Whether there are pads on the top side too. A `breadboard` is soldered nowhere: its `strips` are the clips inside the holes, and leads and wire ends plug into them. |
| `blocked` | array | Holes you must not use (mounting holes, cut-outs). Each item is `{ "holes": [hole, ...], "reason": string }`. |
| `shape` | object, optional | The board's outline when it is not the full rectangle. `{ "kind": "round" }`: a circle centred on the grid, as wide as the shorter side (`min(cols, rows)` pitches). `{ "kind": "corners", "corners": { ... } }`: a rectangle with cut corners; each of `topLeft`, `topRight`, `bottomLeft`, `bottomRight` (as seen from the top) may be `{ "cut": "chamfer" \| "notch", "holes": n }`, `n` a whole number from 1. A **notch** removes the `n × n` holes at the corner; a **chamfer** removes the holes nearer the corner than a 45° line (`n` = 1: the corner hole; 2: three holes). `{ "kind": "strips" }`: only the holes on a strip exist (a breadboard's channel and the gaps between rail groups); the outline stays the rectangle. Without `shape`, the board is the full rectangle. |
| `strips` | array, optional | Copper the board comes with. Each strip is `{ "from": hole, "to": hole, "skip"?: [hole, ...] }` along one row or one column, and joins every hole from `from` to `to`. `skip` lists holes between the ends that aren't drilled (a breadboard rail's gaps between groups of five): the copper runs past them, and with the `strips` shape they don't exist. On a `one-sided` board (a stripboard) strips are copper on the bottom: every hole on one is soldered to it. On a `breadboard` they are the clips. |
| `cutouts` | array, optional | Openings through the board: a slot, a window, a hole for a pot shaft. `{ "kind": "grid", "from": hole, "to": hole }` removes that rectangle of holes and the board half a pitch past them; `{ "kind": "rect", "x", "y", "widthMm", "heightMm" }` and `{ "kind": "round", "x", "y", "diameterMm" }` are any size, centred at `x`, `y`: mm from the centre of hole `A1`, `x` to the right and `y` down (toward the last row). Each may have a `reason`. |
| `mountingHoles` | array, optional | Holes drilled for a screw or a standoff: `{ "x", "y", "diameterMm", "clearanceMm"? }`, centred at `x`, `y` (mm from `A1`, as for cutouts), in the margin or among the holes. Holes under it are missing; holes within `clearanceMm` of its edge are blocked, with the reason "mounting hole". |
| `rowLabels` | array of strings, optional | Display only: the printed name of each row, one per row, `""` for a row with none (as `+`, `-`, `a` … `j` on a breadboard). Files, the API and the MCP still name holes by the grid (`D12`); the app shows `a12`. |

### `netClasses` and `nets`

`netClasses` maps a class name to `{ "color"?: string }`. `nets` maps a net name to `{ "class"?: string, "color"?: string }`. The `class` should name a key of `netClasses`; it puts the net in that class. Readers do not check that it does. Colors are CSS color strings such as `"#d62839"`.

A part pin names a net by its name. If the net is not in `nets`, a reader adds it with `{}`, so you do not have to list every net.

### `rules`

- `keepAway` is an array of `{ "a": string, "b": string, "holes": integer }`. `a` and `b` are net class names. The checker warns when a net of class `a` and a different net of class `b` come within `holes` holes of each other on one side, measured as the larger of the row and column distance (a square, so diagonals count). `holes` is 1 or more.
- `adjacency` is an array of `{ "classes": [string, string], "level": "supply" | "mcu" }`. When nets of the two classes sit in holes next to each other along a row or column (diagonals do not count), the checker reports a caution at that level. It means how bad a short would be: `supply` for a supply line against ground or another supply, `mcu` for a short that could harm a microcontroller pin. Class order does not matter. Neighbouring holes with no rule are harmless.

### `parts`

Each part is an object:

| Key | Type | Meaning |
| --- | --- | --- |
| `ref` | string, not empty | The reference, such as `R1` or `U1`. Unique in the board. |
| `footprint` | string, not empty | The footprint id. It must be one of the built-in ones (below). |
| `at` | hole | The hole of pin 1 (for a two-lead part, lead `a`). |
| `to` | hole, optional | Two-lead parts only: the hole of lead `b`. If left out, the part's minimum span is used, along the row. |
| `rotation` | `0`, `90`, `180` or `270` | Degrees clockwise seen from the top, about the `at` hole (pin 1 stays where it is). Required, but only used by footprints with more than two leads; a two-lead part is placed by `at` and `to`. See "Rotation" below. |
| `flip` | boolean, optional | Mirror the part left-right (columns), before it is turned. Like `rotation`, ignored for two-lead parts. |
| `standing` | boolean, optional | Two-lead parts only: stands upright instead of lying down. |
| `value` | string, optional | The value, such as `10k`. |
| `label` | string, optional | A short name of your own. The bench sheet prints it as the part's name in place of the footprint's ("Power LED"), so it is not the place for a remark. |
| `pins` | object | Maps a pin name to a net name, or to `null` for no net. Name every pin of the footprint, by its exact name; see "What the API refuses on a write" below. |
| `roles` | object, optional | Maps a pin name to `"in"`, `"out"`, `"pwr"`, `"oc"` or `"passive"`. It overrides the footprint's default role. A pin with no role is `passive`. |

Built-in footprint ids, with their pin names. `N` stands for a number in the range given; any other number is not an id.

<!-- footprint-list:start -->
- `header-1xN`, `socket-1xN` (N 1 to 40): a male header or a female header (socket), pins `1` to `N` in a row.
- `header-2xN`, `socket-2xN` (N 1 to 40): two rows, odd pins `1`, `3`, … on the first and even pins `2`, `4`, … on the second, pin 2 next to pin 1.
- `dipN`, `dipN-socket` (N even, 4 to 40): a DIP chip, pins `1` to `N/2` down one side and the rest back up the other, the sides 3 holes (0.3") apart. `-socket` is the chip in a turned-pin socket, 3 mm higher.
- `dipN-wide`, `dipN-wide-socket` (N even, 24 to 40): the same with the sides 6 holes (0.6") apart.
- `terminal-Np-508` (N 2 to 6): a screw terminal block, pins `1` to `N`, 2 holes (5.08 mm) apart.
- `jst-xh-Np` (N 2 to 8): a JST XH top-entry header (B<N>B-XH-A), pins `1` to `N` in a row. Its 2.50 mm pitch is put one hole (2.54) apart: centred on its holes, the worst pin of an 8 is 0.14 mm out, which the holes take.
- `module-nano`, `module-nano-socket`: an Arduino Nano soldered on its own male pins, or plugged into female headers (8.5 mm higher). 2 x 15 pins, rows 6 holes (0.6") apart, named as printed: `D1/TX` (pin 1), `D0/RX`, `RESET3`, `GND4`, `D2` to `D12` down one row; `D13`, `3V3`, `AREF`, `A0` to `A7`, `5V`, `RESET28`, `GND29`, `VIN` up the other (a name printed twice gets its pin number). The USB end is past `D12`/`D13`.
- `module-pico`, `module-pico-socket`: a Raspberry Pi Pico, on its pins or in female headers. 2 x 20 pins, rows 7 holes (0.7") apart, named as its pinout: `GP0` (pin 1) to `GP15` down one row with the grounds `GND3`, `GND8`, `GND13`, `GND18`; `GP16` up to `VBUS` (pin 40) on the other, with `GND23`, `GND28`, `RUN`, `AGND`, `ADC_VREF`, `3V3`, `3V3_EN`, `GND38`, `VSYS`. The USB end is past `GP0`/`VBUS`.
- `module-esp01`, `module-esp01-socket`: the common 8-pin Wi-Fi module (ESP-01), on its pins or in a 2 x 4 female header. Seen from the top with the antenna toward the top at rotation 0: `GND` (pin 1), `GPIO2`, `GPIO0`, `RX` left to right on the row toward the antenna, and under them, at the edge of its PCB, `TX`, `CH_PD` (the enable pin, `EN` on newer boards), `RST`, `VCC`. `GND` and `VCC` are `pwr`. A 3.3 V part.
- `relay-g5v2` (`1`, `16`, `4`, `13`, `6`, `11`, `8`, `9`).
- TO-220, standing on its legs, the metal tab toward the next column at rotation 0. One id per pin-out, the same holes and body; the pins are named in the order of the leads seen from the front (the printed face, the tab at the back) with the legs down, left to right, and the tab is joined to the middle one: `to220-gds` (`G`, `D`, `S`: power MOSFETs), `to220-igo` (`IN`, `GND`, `OUT`: fixed positive regulators, 78xx), `to220-aoi` (`ADJ`, `OUT`, `IN`: adjustable regulators, LM317) and `to220-bce` (`B`, `C`, `E`: bipolar power transistors). Other parts differ (a negative 79xx is GND, IN, OUT): check the part's datasheet, and use the id whose names fit, or map the nets by lead position.
- `to18-ebc` (`E`, `B`, `C`): a small-signal transistor in a TO-18 metal can. Its leads are on a 2.54 mm circle, so they are bent out to a triangle of holes: `E` and `C` two holes apart, `B` one row over between them. Seen from the top, counter-clockwise: the can's tab, `E`, `B`, `C` (the tab is beside the emitter).
- `relay-srd` (the Songle SRD-05VDC-SL-C and kin, numbered as KiCad's `Relay_SPDT_SANYOU_SRD_Series_Form_C`): `1` COM, `2` and `5` the coil, `3` and `4` the contacts. Which contact is NO and which NC is not given: check it with a meter (with the coil off, NC beeps to COM) or on the diagram printed on the relay. Its pins are off the 2.54 grid; the footprint puts them in the nearest holes, 1 to 1.5 mm out, so the legs are bent to fit.
- `to92` (`1`, `2`, `3` in a row; the flat face toward the next row at rotation 0). Seen from the flat face with the legs down, `1` is on the left. The pin order differs between parts (a 2N3904 is E B C, a BC547 C B E, a 78L05 regulator OUT GND IN): map each pin to its net.
- `button-6x6-hH` (H 4.3, 5, 7, 9.5 or 13, the height in mm): a 6 x 6 tact switch, pins `1` and `2` 3 holes apart, `3` and `4` 2 rows below them. `1`–`2` and `3`–`4` are joined inside; pressing joins the two pairs.
- `trimmer-3296w` (multi-turn) and `trimmer-3362p` (single turn): pins `1`, `2` and `3` in a row; `2` is the wiper.
- Two-lead parts, pins `a` and `b`: `polyfuse-radial`, `axial`, `cap-disc`, `led-3mm` and `led-5mm` (`a` anode, `b` cathode), the electrolytic capacitors `cap-elec-5x11`, `cap-elec-6.3x11`, `cap-elec-8x12`, `cap-elec-10x16` and `cap-elec-10x20` (diameter x height in mm; `a` plus, `b` minus), the quartz crystals `crystal-hc49u` (the tall HC-49/U can) and `crystal-hc49s` (the low-profile HC-49/S; leads 4.88 mm apart, put 2 holes apart), and `ldr-5mm` (a light-dependent resistor with a 5 mm head; leads 3.4 mm apart, bent to holes 1 apart). A crystal and a light-dependent resistor go either way round.
<!-- footprint-list:end -->

Two-lead footprints have an intended span between `at` and `to`: 2 holes for `polyfuse-radial`, 3 to 6 for `axial`, 1 to 2 for `cap-disc`, 1 for the LEDs, the light-dependent resistor and the 5 and 6.3 mm electrolytics, and 2 for the 8 and 10 mm ones and the crystals. Readers need not enforce it; the check reports a lying part outside its span as a caution (`Span`). An `axial` part is a resistor unless its `value` or `label` says it is a diode (`1N4148`, `diode`) or its `ref` starts with `D` and a number: only then does the bench sheet mark a cathode. On a two-lead part with a polarity, `b` is the cathode or minus. The reader refuses a footprint id it does not know.

#### Rotation

A footprint's pins are laid out from pin 1 at rotation 0 (the list above says how: a DIP's pins `1` to `N/2` run down one column, toward later rows). `rotation` turns the part clockwise as seen from the top, about the `at` hole. With columns to the right and rows down, a pin `dx` columns and `dy` rows from `at` at rotation 0 is at `(-dy, dx)` at 90, `(-dx, -dy)` at 180 and `(dy, -dx)` at 270. `flip` changes `dx` to `-dx` first.

A worked example, `dip8` with `at` `E5`:

| `rotation` | Pins 1 to 4 | Pins 5 to 8 |
| --- | --- | --- |
| `0` | `E5`, `F5`, `G5`, `H5` (down the column) | `H8`, `G8`, `F8`, `E8` (back up, 3 columns to the right) |
| `90` | `E5`, `E4`, `E3`, `E2` (toward column 1) | `H2`, `H3`, `H4`, `H5` (3 rows down) |
| `180` | `E5`, `D5`, `C5`, `B5` (up the column) | `B2`, `C2`, `D2`, `E2` (3 columns to the left) |
| `270` | `E5`, `E6`, `E7`, `E8` (toward the last column) | `B8`, `B7`, `B6`, `B5` (3 rows up) |

`GET /api/parts?footprint=dip8` (the MCP tool `list_parts`) gives these offsets for every footprint and rotation, with the holes under the body and the room the part needs.

### `trails`

A trail is bare copper wire laid along the pads. Each is `{ "id": string, "side": side, "points": [hole, ...], "joints": [hole, ...] }`. `points` are the corners of the path, and the trail covers every hole in between. `joints` are the holes where it is soldered to the pad. Without a joint a bare trail is only lying there. Trail and wire ids are unique together.

### `wires`

| Key | Type | Meaning |
| --- | --- | --- |
| `id` | string | Unique together with the trail ids. |
| `kind` | `"laid"` or `"flying"` | A laid wire follows the board along rows and columns. A flying wire goes straight over, in the air. |
| `side` | side | The side it lies on. |
| `points` | array of holes, 2 or more | Its corners. The first and last are the ends. |
| `color` | string, optional | Insulation color. |
| `bareSegments` | array of integers | The segments with the insulation stripped, as indexes of a segment's first point (`0` is the stretch from `points[0]` to `points[1]`). Empty for a fully insulated wire. |
| `joints` | array of holes | Holes where the wire is soldered to the pad. |

### `legFolds`

`{ "lead": string, "to": hole }`. A leg of a part is bent over on the bottom side and soldered at `to`. `lead` is the part's `ref`, a dot, and the pin name: `"DA1.b"` is pin `b` of `DA1`.

### `solderBridges`

`{ "side": side, "a": hole, "b": hole }`. A blob of solder joining two pads on one side.

### `cuts`

A list of holes on a stripboard (a `one-sided` or `two-sided` board with `strips`) where the strip is cut: the copper around the hole is drilled or scraped away. The strip is two conductors, one either side of the cut, and the cut hole joins nothing on the bottom: a lead or wire end there is soldered to nothing (the check warns). A cut must be on a drilled strip hole, once; a `breadboard` has no cuts.

### `bench`

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `endLeadMm` | number, 0 or more | `5` | Bare lead at each end of a wire. |
| `bendAllowanceMm` | number, 0 or more | `1` | Extra wire for each bend. |
| `spareMm` | number, 0 or more | `5` | Spare length for each wire. |
| `flyingSlackMm` | number, 0 or more | `10` | Slack for a flying wire. |
| `roundToMm` | number, above 0 | `5` | Cut lengths are rounded up to a multiple of this. |
| `paper` | `"letter"` or `"a4"` | `"letter"` | The paper for the printed sheet. |

## Rules the schema can't express

The JSON Schema covers the shape: keys, types, enums, and number ranges. A reader must also enforce these rules. They are checked in code, so the schema does not show them. Use the checks in `core/schema.ts` (`parseBoard`) as the reference.

- **Hole names.** Every hole is a string like `B7`: capital letters, then a number from 1 with no leading zero. The schema only says "string".
- **Holes in range.** Every hole must lie inside `board.cols` by `board.rows`.
- **A round board has a hole.** A round board 1 hole wide and an even number long (`2 × 1`, `1 × 4`, …) has none, as every hole centre is half a pitch from the circle's centre. Such a board is refused.
- **`corners` names a cut.** `{ "kind": "corners", "corners": {} }` is refused: for a plain rectangle, leave `shape` out.
- **Corner cuts leave every edge a hole.** The two cuts on one edge (for the top edge, `topLeft` and `topRight`) add up to fewer holes than that edge has.
- **Opposite corner cuts stay apart.** The cuts at `topLeft` and `bottomRight` (and at `topRight` and `bottomLeft`) may not overlap or meet: the board would come apart in pieces.
- **Strips are straight and apart.** A strip runs along one row or one column, and no two strips share a hole. A `skip` hole lies between the strip's ends. The `strips` shape needs at least one strip, and so does a `breadboard`.
- **Row labels.** `rowLabels` has one entry per row, and no label is made of capital letters only (`A`, `AB`), so a printed name is never read as a grid name. Labels may repeat (a breadboard prints `+` and `-` on both pairs of rails); a reader shows a repeated one with its grid name.
- **Cuts are on strips.** Each hole in `cuts` is a drilled hole of a strip that the board has (not under an opening), listed once. A `breadboard` has no `cuts`.
- **Strips stay on the shape.** On a round or cut board, a strip's holes are all inside the shape. A cutout or mounting hole across a strip takes its copper: the strip is split there, as by a cut.
- **Nothing soldered on a breadboard.** A `breadboard` has no `trails`, `legFolds` or `solderBridges`, and its wires lie on the `top` with no `joints` and no `bareSegments`.
- **Cutouts stay inside.** A cutout may not reach the board's rectangle (half a pitch past the outer holes: at the edge it would be a corner cut) and may not overlap or touch another cutout. A mounting hole's centre is within 10 mm of the hole grid.
- **Holes under cutouts and mounting holes are missing.** A grid hole whose centre is inside a cutout or a mounting hole, or less than a quarter pitch from its edge, doesn't exist, as for a shape.
- **Holes outside the shape are missing.** A hole of the grid exists only if its centre is at least a quarter pitch inside the outline. Nothing may sit on a missing hole, but that is a check error (`Off the board`), not a format error: a board whose shape hides an item still reads.
- **Straight steps.** In a trail, and in a laid wire, two neighbouring points share a row or a column. Flying wires are exempt.
- **Known footprints.** `footprint` must be a built-in footprint id.
- **Unique refs and ids.** Part `ref`s are unique. Trail and wire `id`s are unique across both lists together.
- **No top pads on a one-sided board.** A `one-sided` board may have no top trail, and no joint on a top wire.
- **Pins and nets.** A net named by a pin and missing from `nets` is added as `{}`.
- **Integer ranges.** The schema shows the safe-integer bounds (plus and minus 9007199254740991) for integers. Stay well inside them.
- **Defaults.** `revision` and `bench` (and each `bench` key) may be left out and get their defaults. The schema shows this: they are not in its `required` lists.

Any other value is rejected with a list of messages, each naming the path (such as `wires[2].points[1]`).

### What the API refuses on a write

A reader (the app opening a board, a bundle import, the CLI's `check`) accepts the following and drops or ignores the detail. A write through the API (`PUT /api/boards/:id`, `POST /api/boards` with a `board`, and the MCP tools on them) refuses it, with a message that names the part, the bad value and what is allowed:

- **A pin name the footprint does not have**, in `pins` or `roles`: `parts[0].pins: "VCC" is not a pin of U1 (dip8). Its pins are 1, 2, 3, 4, 5, 6, 7, 8.`
- **A pin left out of `pins`**: every pin is named, with `null` for one that connects to nothing.
- **A pin that lands outside the grid**: the part's `at` is inside, but its rotation or size puts another pin past column `cols` or row `rows`, or before column 1 or row A.
- **A class that is not in `netClasses`**, named by a net's `class` or by a rule.

A board stored before these rules still opens and edits as it did. A `PUT` lets through a problem the stored board already has and lists it in the answer's `warnings`; only a new problem is refused. Each pin left out counts on its own, so a write that names some of them is accepted. An import with `"lenient": true` beside the `board` skips these rules (the app's Import button and `wirebender import` send it, for files kept from before). The check reports a pin name the footprint lacks as `Unknown pin`. Advisory only: a board that passes these rules can still be wired wrong. Check the board with a meter before powering it.

## The `revision` field

`revision` in a file is informational: a download writes the current revision there, and an import ignores it. A caller that wants "refuse if the board changed" sends `baseRevision` as a separate request field.

## Bundles (`wirebender-bundle/1`)

A bundle is a `.wirebender.zip` file (`application/zip`) that holds a board and its whole history. It is what **Board with history** downloads, and what an import of a zip reads. A bundle imports as a new board with all its revisions.

### Layout

A bundle holds exactly these entries:

| Entry | Holds |
| --- | --- |
| `manifest.json` | `{ "format": "wirebender-bundle/1", "name": string, "exportedAt": number, "revisions": integer }`. `exportedAt` is milliseconds since the epoch. `revisions` is the number of revision files. |
| `board.wirebender.json` | The current board, a normal `wirebender/1` file. |
| `revisions/<n>.json` | One file per revision. `<n>` is the revision number, padded with zeros to 6 digits: `revisions/000012.json`. |
| `revisions/` | An optional directory entry. |

WireBender writes each entry as compact JSON (no indentation). A reader accepts any JSON formatting, so a pretty-printed bundle, from an older version or made by hand, reads the same.

Each revision file is:

| Key | Type | Meaning |
| --- | --- | --- |
| `n` | integer, 1 to 999999 | The revision number. It must equal the number in the file name. |
| `createdAt` | number | When it was made, in milliseconds since the epoch. |
| `author` | string | The author's display name. It is a name only, never an account id or a token id. |
| `how` | string | How it was made: `create`, `import`, `fork`, `edit` (live editing), `api`, `undo`, `redo`, `restore` or `recovered`. |
| `target` | integer, 1 or more, or `null` | For an `undo`, the revision that was undone: the board went back to the one before it. For a `redo`, the revision that was redone: the board is that revision's board again. For a `restore`, the revision restored: the board is that revision's board. Else `null`. |
| `summary` | string | A short description of the change. |
| `board` | board | The board at that revision, a `wirebender/1` file. |

### Strict reading

A reader must refuse a bundle when:

- the `format` in `manifest.json` is not `wirebender-bundle/1`;
- an entry is not one of the names above, or the same name appears twice;
- a revision's file name does not match its `n`;
- the zip's central directory does not list exactly the entries in the file (a cut or damaged zip);
- `manifest.revisions` is not the number of revision files;
- any board or revision does not pass the `wirebender/1` rules above.

The limits are:

- 50 000 000 bytes for the zip;
- 200 000 000 bytes unzipped, all entries together;
- 20 000 revisions;
- 2 000 000 bytes for each board (the current board and each revision's), measured as the board in compact JSON after reading, the same measure as the server's board limit; so any board the server holds fits;
- 2 400 000 bytes for each entry as stored in the zip, whatever its formatting. A pretty-printed entry takes about twice the bytes of its board, so a pretty-printed bundle reads only while its boards are under about 1 100 000 bytes.

An import never keeps an account id or a token id from another server. Imported authors keep their names, marked "imported".

An import makes a new board and renumbers the revisions 1 to N in order of `n` (gaps close up). Each `target` is changed to the new number of the revision it names. It becomes `null` when that revision is not in the bundle, or when it is not older than its own revision. A `how` the server does not know imports as `import`, and so does revision 1 unless it is `create`, `import` or `fork` (there is nothing before it to undo to). The import then adds one more revision, `how` `import`, by the person importing, which holds the bundle's current board.

## Rules for future versions

New fields are additive; breaking changes bump to `wirebender/2`, and old boards are converted when read, with the original kept.

A reader must reject an unknown `format`. Do not guess at a file whose `format` is not `wirebender/1`, and do not read a bundle whose `format` is not `wirebender-bundle/1`. Today the reader also rejects unknown keys, so a file with a field from a newer version is refused by an older reader, not half-read.
