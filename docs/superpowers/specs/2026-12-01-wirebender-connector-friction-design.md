# WireBender: an assistant that knows only the tools — design

Date: 2026-12-01 · Status: **draft by Claude, not yet read by the owner.** Adds to
`2026-11-29-wirebender-remote-mcp-design.md` (the tools) and to §9 of
`2026-11-06-wirebender-service-design.md` (the API); nothing there is replaced.

## Intent

An agent drew three example boards through `/mcp` and wrote down what got in its way
(`examples/FRICTION.md` in the hosted repo, 15 items). It could read this repository to find
footprint ids and pin names. A customer's assistant cannot: it has the tools and what they
answer, nothing else. The product's promise is "your AI drafts the layout".

Phase gate: **an assistant that has read nothing but the tool list places a DIP, a resistor,
an LED and a connector on a stripboard, wires them, and gets a clean check, without a
refused write it could not correct from the error alone.**

## Goals

- The assistant can ask what parts exist, with pins, geometry and rotation (`list_parts`).
- It can ask for the board format, with one complete example (`get_format`).
- It can see what it drew: the picture (`get_board_picture`) and the bench sheet as text
  (`get_bench_sheet`).
- A write through the API with a wrong pin name, a missing pin, a pin off the board or an
  unknown net class is refused (422, a list), each line naming the part, the bad value and
  the valid choices.
- The check reports a body that hangs over the board's edge, a two-lead part at an
  impossible span, and a pin name the footprint does not have (for boards already stored).
- The bench sheet stops calling a resistor's lead a cathode.
- Each tool's description is enough to know the workflow.
  *(Changed 2026-12-02, 0.3.1: the order of work is in the server's `instructions` (the
  initialize answer, one definition for the stdio command and `/mcp`), not in "Step n" at the
  start of each description. claude.ai lists a connector's tools by name with the first words
  of each description, so the person read "Step 5. Run the board checks", then "Step 3 for a
  new board", out of order. Each description now starts with what the tool does, as a person
  wants to read it in a permissions list; what to call before it and the base revision rule
  come later in it. Not every client shows `instructions` to its model, so `create_board` and
  `replace_board` each say "Call list_parts and get_format first.")*

## Non-goals

- Patch tools (`add_parts`, `set_cuts`): whole-board writes stay the only write.
- Pins joined inside a part (a module's two grounds), pin aliases for a TO-92, a solder
  bridge in place of a 20 mm jumper: each needs a format or connectivity decision of its own.
- MCP resources or prompts: tools only, as before (stateless `/mcp`).
- Any change to how the preview picture is drawn (branch `preview-picture`).

## Anti-goals

- A board that stops opening, or loses a detail, because a rule is new (service spec §2, §8).
- A tool that can do what a token cannot, or a second copy of a rule: every tool is still
  one API call.
- Wording that says a board is safe to power.

## How it works

### New routes and tools

| Tool | Title | Kind | API call |
|---|---|---|---|
| `list_parts` | List parts | read-only | `GET /api/parts?search=&category=&footprint=` |
| `get_format` | Read the board format | read-only | `GET /api/format` (`?schema=1` adds the JSON Schema) |
| `get_board_picture` | Look at a board | read-only | `GET /api/boards/:id/preview.png` (as MCP image content) |
| `get_bench_sheet` | Read the bench sheet | read-only | `GET /api/boards/:id/bench?format=json` (its `text`) |
| `rename_board` | Rename a board | writes, destructive | `PATCH /api/boards/:id` |
| `trash_board` | Trash a board | writes, destructive | `POST /api/boards/:id/trash` |

- **`GET /api/parts`** (`core/partsGuide.ts`, built over `FOOTPRINTS` and `CATALOGUE`).
  Without arguments: the families (30 lines: name, category, ref prefix, footprint ids as a
  pattern, pins in words). `search` (words; `8 pin dip`, `resistor`, `7805`) and `category`
  narrow it. Up to four matching footprints come back **in full**: pins in order with their
  hole offsets from `at`, and for each rotation the pin offsets, the holes under the body, and
  how many columns and rows the part needs on each side of `at` to stay on the board. More
  matches come back as families, with the ids that matched. `footprint=<id>` is one footprint
  in full; an unknown id is 404 with the nearest ids. A two-lead part has its span, and the
  holes its body covers besides its own two (a round LED covers the holes beside it). In a
  search a number is a pin count or part of an id (`2 pin connector`, `led 5`), never the
  row count of a `2 x N` header.
- **Rotation**, stated in the tool, the output and the format page: clockwise seen from the
  top, about the hole `at` (pin 1); `flip` mirrors left-right first. A two-lead part ignores
  both: it is placed by `at` (lead `a`) and `to` (lead `b`).
- **`GET /api/format`**: a compact reference written for an assistant (`core/formatGuide.ts`,
  about 120 lines) and one small complete board (a stripboard with a resistor, an LED, a
  header, a wire, a cut, net classes and a supply rule), and `fields`: one line per field,
  made from the schema at run time (`parts[].rotation: 0 | 90 | 180 | 270, required`), so
  that list cannot fall behind. A test compares field by field: the generated list and the
  two hand-written tables (top level, parts) against the schema, required or optional
  included; every other field and each of its values must be named in the section that
  describes its object; every rule title of `docs/format/wirebender-1.md` must be there;
  and the example must be accepted by the write rules and check with no error or warning.
- **The picture** is the existing preview PNG. The route names it in a header
  (`x-wirebender-preview`: `board`, `locked`, `plain`; `server/utils/previewKind.ts`, beside
  the drawing code, not in it), and for a padlock or a too-large board the tool answers a
  sentence, never the picture captioned as the board. `Call` (the one way a tool reaches the API)
  now also hands back the bytes of an answer that is a picture; the stdio client and the
  in-process call both do.
- **The bench text** (`core/bench/text.ts`, from the same `benchModel` as the HTML): cuts,
  placement (ref, part, value, pin:hole, orientation), wires with cut lengths, leg folds,
  the two meter lists, the check's errors, the advisory line. `?format=text` is that text for
  a person with `curl`; `?format=json` is the model with the same text as `text`, which is
  what the tool reads.

### Refusing wrong input (`core/writeRules.ts`)

Today `parseBoard` refuses: an unknown key, a hole outside the grid (`at`, `to`, every wire
and trail point, cuts), an unknown footprint id, duplicate refs. It accepts in silence: a
pin name the footprint does not have (the net is dropped), pins left out (no net), a role
for a pin that does not exist, a net class or a rule naming a class that is not in
`netClasses` (the rule never fires), and a pin other than pin 1 that lands outside the grid
(a check error, not a refusal).

`writeProblems(board)` lists those. `PUT /api/boards/:id` and `POST /api/boards` with a
`board` answer `422 { errors: [...] }`, for example:

```
parts[0].pins: "VCC" is not a pin of U1 (dip8). Its pins are 1, 2, 3, 4, 5, 6, 7, 8.
parts[0].pins: U1 (dip8) leaves out pins 2, 3, 6, 7. Name every pin; use null for a pin that connects to nothing.
parts[2]: pin 3 of J1 (header-1x3 at A19, rotation 0) lands on column 21, outside the 20 x 8 board.
nets.GND.class: "ground" is not in netClasses (power, signal).
```

An unknown footprint now names the nearest ids, and a bad `rotation` says what is allowed.

**Boards that already exist.** `parseBoard` itself is unchanged in what it accepts, so
reading, the live editor, undo, restore, forks and bundle imports are as lenient as before.

- Opened: always, as stored.
- Edited in the editor (the live socket): saved as before; the detail stays. The check now
  shows `Unknown pin` (warning) for a pin name the footprint lacks, so it is visible.
- Replaced through the API: a problem **the stored board already has** (same part, same
  footprint, same detail) is let through and listed in the answer as `warnings`; only a
  problem the write introduces is refused. So a script can still change such a board, and
  cannot add a new mistake to it. Each pin left out is a stored problem of its own: a write
  that names some of them is a better board and goes through. A stored problem is known by
  the part's ref, its footprint and the pin (not by where the part sits or which net the pin
  names): moving the part leaves the same problem, never lets a new one through.
- Imported from a file: strict, unless the request says `"lenient": true`, which the app's
  Import button and `wirebender import` do, so a file a person kept imports as it did.
  The MCP tools never send it.

### The check

- `overEdge` (warning): `Over the edge: the body of J1 reaches 3.8 mm past the left edge of
  the board`. The body's real shape (a round body, or a part stood on end, is a circle; any
  other its rectangle) against the board's real outline (its rectangle, a round board's
  circle, the polygon of a board with cut corners). **Up to 3 mm is let pass.** The number
  comes from the whole catalogue with each part's pins in the edge rows, at every rotation
  (`tests/core/overEdge.test.ts` walks it, so a new footprint cannot start warning unseen):

  | Past the edge, mm | Parts |
  |---|---|
  | 0 to 1.3 | headers, DIPs, buttons, axial, disc, TO-92, TO-220, the Pico, a screw terminal's ends and wire side |
  | 1.4 to 1.9 | TO-18, relay SRD, crystals, 5 mm LED (1.6), 6.3 mm electrolytic (1.9) |
  | 2.1 to 2.7 | JST XH's front (2.1), ESP-01's sides (2.2), trimmer 3362P (2.3), 8 mm electrolytic (2.7) |
  | **reported** 3.7 to 3.8 | 10 mm electrolytics, a screw terminal with its back to the edge, the Nano's USB end |
  | **reported** 19 | the ESP-01's antenna end |

  **Not on a breadboard**: nothing is soldered, its plastic reaches past the outer holes, and
  a module standing over the end is the usual way. A body over a cutout or a mounting hole
  was already `overOpening`.
- `leadSpan` (caution): a lying two-lead part whose leads are closer or further than its
  footprint allows, or not on one row or column.
- `unknownPin` (warning): see above.
- `GET .../check` puts `statsLine` and `stats` before `findings`, and adds `notes` when the
  board has nets but no adjacency rule (shorts between supply and ground are then reported
  as harmless). The `check_board` tool leaves out harmless adjacency cautions unless asked
  (`harmless: true`) and says how many it left out.

### The bench sheet's wording

`axial` is shared by resistors and diodes and carried the diode's mark. `partMark(part, fp)`
in `core/footprints.ts` now decides: the stripe only for a diode (`isDiodePart`: its value
or label; or a ref `D` and a number), else none, and the sheet says `either way`. Checked the others: an LED says
`cathode (flat side)`, an electrolytic `minus (stripe)`, a disc capacitor, polyfuse, crystal
and LDR `either way`: all correct. A screw terminal said `either way`; it now says which way
its wire openings face. The 2D drawings (`export/svg.ts`, the app's `Parts.vue`) still draw
a band on every axial part: the SVG export is being changed on `preview-picture`, and both
should switch to `partMark` together.

## The 15 friction items

| # | Item | Here |
|---|---|---|
| 1 | No way to learn the parts | **Fixed**: `list_parts`, `GET /api/parts` |
| 2 | The format is not reachable | **Fixed**: `get_format`, `GET /api/format`; a small example in it |
| 3 | Wrong or missing pin names accepted | **Fixed**: refused on write with the valid names; `Unknown pin` in the check for stored boards |
| 4 | Rotation and geometry from the source | **Fixed**: stated in the format page, the reference and `list_parts` (offsets per rotation); resolved pin holes are in the bench text. The body rectangle of a placed part is not returned |
| 5 | A body over the edge is not a finding | **Fixed**: `overEdge` |
| 6 | Check output long where nothing is wrong | **Fixed in the tool**: summary first, harmless cautions counted, not listed. Strip pairs still list their holes in the API answer |
| 7 | Nothing says the supply check needs classes and rules | **Fixed**: said in `get_format`, in `replace_board`, and as a `notes` line in the check |
| 8 | Every resistor's lead is a cathode | **Fixed** in the text. The drawn band: other branch (see above) |
| 9 | Cannot look at the board | **Fixed here**: `get_board_picture`, `get_bench_sheet`. **Other branch**: what the picture shows (strips, cuts, names, bottom side) |
| 10 | `label` replaces the part's name | **Documented, not changed**: the format page and reference now say the label is printed as the part's name. Showing both changes the sheet for everyone; the owner's call |
| 11 | Two-lead spans not checked | **Fixed**: `leadSpan` |
| 12 | Pins joined inside a part | **Not fixed**: footprints would declare joined pins and connectivity would use them; a design of its own. `list_parts` notes say it for the modules and the tact switch |
| 13 | Short jumpers are 20 mm of wire | **Not fixed**: changes the wire cards and what `endLeadMm` means for trails; needs the owner |
| 14a | No rename or trash tool | **Fixed**: `rename_board`, `trash_board` |
| 14b | `create_board` answers `{ id }` | **Fixed**: `{ id, head }` |
| 14c | The rule repeated in ten descriptions | **Fixed**: once in the instructions, and on `replace_board` |
| 14d | Whole-board writes only | **Not fixed**: non-goal (patch tools) |
| 14e | Refusals that do not say what is allowed | **Fixed** for footprint and rotation |
| 14f | "either way" for a screw terminal | **Fixed** |
| 14g | A TO-92 has no place for its pin-out | **Not fixed**: a format change (aliases or new ids) |
| 14h | The stripboard presets are large | **Fixed**: the `create_board` description says how to make a small one |
| 14i | Headers touch the outline in the preview | **Other branch** (the drawing) |
| 15 | (the list's "what worked well") | Kept: the 409 rule, path-named errors, the cut proposals |

## Build order

1. `core/partsGuide.ts`, `core/formatGuide.ts`, `core/bench/text.ts`, with tests.
2. `core/writeRules.ts`; the API's use of it; the app's and the CLI's `lenient` import.
3. The check rules; `partMark` and the sheet's wording.
4. The routes; `Call` with bytes; the tools and their descriptions.
5. README, the format page, a trial as a fresh assistant against a built server.

## Claude's calls (the owner can overrule any)

- **Strict on API writes only, not in `parseBoard`.** The editor, restore, fork and bundle
  import never refuse a board for the new rules.
- **A stored problem is let through on `PUT`** (with `warnings`), so nobody is locked out of
  an old board; only new problems are refused.
- **A single-file import is strict unless `lenient: true`**, sent by the app's button and
  the CLI. An assistant's `create_board` is always strict. The flag is documented; a script
  can send it.
- **Every pin must be named** (null for none). The editor already writes them all.
- **A pin outside the grid is refused on write**; a pin on a hole the shape removed stays a
  check error, as the format page says.
- **`overEdge` is a warning with 3 mm of tolerance, and is not raised on a breadboard**;
  one number for every part, no per-part allowance. A Nano with its USB end over the edge of
  a soldered board is reported (3.8 mm), though people do it on purpose: the message is true
  and the owner may prefer an allowance for modules. `leadSpan` is a caution and skips
  standing parts.
- **`check_board` hides harmless adjacency by default**; the stats line still counts them.
- **`trash_board` exists** (a token may already trash; the person restores from the Trash),
  marked destructive, and its description says to use it only when asked or for a board the
  assistant itself just made by mistake. No untrash, no delete.
- **`/api/parts` and `/api/format` need a signed-in caller or a token in public mode**, like
  the rest of `/api`, though they hold nothing private.
- **One `list_parts` tool** with a search, not a list and a describe: one call for a common
  part gives everything.
- **The compact format reference lives in `core/`** as text, so the stdio command and the
  server serve the same one without reading files at run time.
- **`label` is not changed** (item 10).

## The trial: a fresh assistant

A script with the MCP SDK's client against a built server in local mode (`/mcp`), driven one
call at a time from what the tools answered and nothing else. Asked for: an 8-pin DIP, a
resistor, an LED and a 2-pin connector on a small stripboard with one cut, wired, checked,
looked at, and its bench sheet read.

15 calls: `list_parts` x 5 (`8 pin dip`, `resistor`, `led`, `2 pin connector`, then
`footprint: header-1x2`), `get_format`, `create_board`, `get_board`, `replace_board` x 3,
`check_board` x 2, `get_board_picture`, `get_bench_sheet`.

- The first `replace_board` was sent on purpose with function names on the chip
  (`VCC`, `GND`, `PB0`). The answer, verbatim:

  ```
  parts[1].pins: "VCC" is not a pin of U1 (dip8). Its pins are 1, 2, 3, 4, 5, 6, 7, 8.
  parts[1].pins: "GND" is not a pin of U1 (dip8). Its pins are 1, 2, 3, 4, 5, 6, 7, 8.
  parts[1].pins: "PB0" is not a pin of U1 (dip8). Its pins are 1, 2, 3, 4, 5, 6, 7, 8.
  parts[1].pins: U1 (dip8) leaves out pins 1, 2, 3, 4, 5, 6, 7, 8. Name every pin; use null for a pin that connects to nothing.
  ```

- The second was accepted; the check gave two errors: a wire down the column beside the
  5 mm LED was `Under a body`. **The tools had not said that a round LED covers the holes
  beside it** (`room` was 0, and a two-lead part had no `under`). One more write fixed it.
  Since fixed: a two-lead part now lists `under`.
- **`2 pin connector` gave 42 footprints as families** (every `2 x N` header matched the
  `2`), without the screw terminal, so the header took a fifth `list_parts`. Since fixed.
- Every placement landed where it was computed from the offsets: nothing was moved because
  of a rotation or a pin position. The rotated header (90) was right the first time.
- Still not enough, and not fixed here: the picture shows no strips and no cut and draws a
  band on the resistor (the other branch); every `list_parts` answer repeats the five
  placement rules (about 1 kB); the unused chip pins that share a strip (2 with 7, 3 with 6)
  are joined by the strip and nothing says so.
- With the two fixes the same task should take 11 calls when nothing is sent wrong on
  purpose. The trial was not run again after them: the tests cover both fixes.

## Tested, and not

- Tested (vitest): the parts answer against `placePart` for every footprint and rotation,
  and that a part placed with exactly its `room` raises no edge, span or off-board finding;
  the short reference against the schema and the format page; the write rules, and each
  path of an old board (opened, edited live, replaced, undone, restored, imported with and
  without `lenient`); the new findings; the bench text; the tools over the SDK's client in
  memory, and through the real middleware and routes in the remote MCP test (picture,
  bench text, parts, format, a refused write).
- After review (pull request 6): the over-edge rule on round, cut-corner and breadboard
  boards and across the catalogue; a partial fix of pins left out; the picture's kind; the
  format test made structural (it found `side`'s values missing from three places).
- Tested by hand: the trial above, against `pnpm build` output in local mode on its own
  port and data folder.
- **Not tested**: the tools from claude.ai or ChatGPT (image content in their clients);
  public mode by hand (the new routes are covered there by the remote MCP test only); the
  app's Import button with `lenient` in a browser; a board with a pitch other than 2.54
  against `overEdge`.
