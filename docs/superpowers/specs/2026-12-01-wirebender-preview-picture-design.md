# WireBender: the preview picture as a layout drawing — design (short)

Date: 2026-12-01 · Status: built on branch `preview-picture`; not yet reviewed by the owner.
Extends `2026-11-29-wirebender-public-board-pages-design.md` (the preview: size, cache, access)
and overrules two lines of it: its non-goals "Text in the picture" and "a picture of the bottom
side". Changes nothing in the board format, the database or the API's shape.

## Intent

`GET /api/boards/:key/preview.png` is what a forum or a chat shows for a board's link, and the
picture of every board in a public example library. The owner wants a shared board to be "the
standard way the DIY community shows a board": someone glancing at it should recognise a
stripboard layout the way they recognise the layout pictures on pedal-building forums.

Today (checked 2026-12-01 on the three example boards): the top side only, parts as unlabelled
white boxes, wire links as coloured bars. A stripboard shows no strips and no cuts. A perfboard
wired with bare trails on the bottom shows no wiring at all.

## Goals

- **Copper in the one picture.** Stripboard and breadboard strips under the parts, cuts clearly
  marked, bare trails, wires, solder bridges and folded legs of both sides.
- **Parts told apart** by shape and colour: resistor (with its colour bands), diode (band),
  capacitor, electrolytic (minus stripe), LED (its colour, flat side), DIP (notch, pin-1 dot),
  TO-92, TO-220 (tab), metal can, headers, screw terminal, JST, modules, relay, trimmer, switch.
- **Labels**: every part's reference, and its value where it fits. A caption strip with the
  board's name and what it is (`Stripboard · 20 × 8 holes`). A parts list beside a board that
  leaves room for one.
  *(Changed 2026-12-03, browser test with two accounts: the list holds the parts that have a
  value, and is drawn only for two or more of them. A part with no value is on the board
  already; one resistor without a value drew a second, stray `R1` in the margin. Without the
  list the board is centred and its labels carry the values. Look version `v5`.)*
- **The same picture on any machine**: one font file in the repository, loaded by the renderer;
  no system font is ever read.
- **Framing**: a 2 × 2 board and a 5 × 7 cm one both fill the frame sensibly. Outline, cutouts
  and mounting holes shown.
- Access, the padlock, the plain picture for a very large board, the in-memory cache and
  ETag / 304 exactly as they are.

## Non-goals

- Changing the board list's SVG thumbnail or the bench sheet's drawings (`boardOverviewSvg`):
  untouched.
- Net colours on copper, the check's findings, hole names (A1, B2) round the board.
- A second picture for the bottom side, per-revision pictures, a picture in another size.
- Text in scripts the font does not hold (see "Claude's calls").

## Anti-goals

- Pixels of a board the asker may not view: the route still goes through `access()`, and the
  padlock and the plain picture hold no text and nothing of any board.
- A claim about safety. The picture is a drawing of the plan; it shows no "ok" and no finding.
- A system font, or a font fetched at run time.
- A drawing that mirrors anything: everything is as seen from the parts side.

## How

**The drawing** is `export/previewSvg.ts`, pure TypeScript like `export/svg.ts`:
`boardPreviewSvg(board)` gives a 1200 × 630 SVG in pixels. It reads the board through the same
`core/` functions as the app and the bench sheet (`placePart`, `stripSegments`, `existingHoles`,
`boardOutline`, `cutoutShape`, `mountingShapes`, `resistorBands`). From back to front:

1. background, the board (its outline with cutouts and mounting holes cut out of it; a
   breadboard in ivory with its channel and rail lines);
2. **seen through the board**: strips, bottom-side trails, bottom-side wires (dashed), solder
   bridges and folded legs;
3. holes (pads on a two-sided board), blocked holes crossed;
4. top-side trails, then part bodies by kind with their leads and pins;
5. **cut marks**, over the parts, so a cut under a chip still shows;
6. top-side wires (links), flying wires dashed;
7. labels, the caption strip, the parts list.

**Text** is measured with a table of the font's advance widths (`export/previewFontMetrics.ts`,
generated from the font file by `tools/fontMetrics.ts`; a test regenerates it and compares), so
"does it fit" is decided the same everywhere and without the font. A label goes inside its
part's body when it fits there, else on a free spot beside it; the value is added only where
there is room. Characters the font does not hold are left out of the caption.

**The font** lives in `server/assets/fonts/`, which Nitro bundles into the built server
(`assets:server`); a server plugin reads it from there. *(Changed 2026-12-02, 0.3.1: read from
`assets:wirebender`; see "The font when the app is a Nuxt layer" below.)* Outside Nitro (tests, scripts) the file
is read from the repository. resvg's Node build takes a font by path only (`fontFiles`; an
option it does not know, such as the browser build's `fontBuffers`, makes it drop every option
and read the system's fonts, which is how that was found out), so the bytes are written to a
copy in the system's temporary folder, with `loadSystemFonts: false`. That copy is not trusted
to last:

- before each render it is checked (there, a file, the right size) and written again if not;
- after the render it must still be the same file, or the render is thrown away and done once
  more, then refused;
- when the font is first loaded, a probe is rendered with and without a word of text and the two
  must differ: bytes that are not a font fail there, and nothing is rendered without that proof;
- a failed render is never kept: the cache only takes pictures that came out of the above;
- the copy is removed when the process ends.

**A ceiling on the work** (the picture is built on the server's one thread, for anyone with the
link). A board past any of these gets the plain picture, as a very large board already did, decided
in one pass over the board before anything is drawn:

| What | Limit |
|---|---|
| holes (`cols × rows`) | 20,000 (unchanged) |
| parts | 500 |
| trail and wire points, joints, bare segments, solder bridges, folded legs, cuts and blocked holes, together | 5,000 |
| cutouts and mounting holes, together | 100 |

Inside the drawing: at most the first 200 UTF-16 units of any text are read (the name, a
reference, a value, a label, an id), before any measuring; fitting a text to a width is one pass
over it; a value loses its bracketed part with `indexOf`, not a regular expression; at most the
150 largest parts get a label on the board (the rest are drawn, and listed), a reference on the
board is cut to 12 characters, and a label only looks at the obstacles near its part. Checked for
the same kind of cost and found linear: the holes, the strips and their cuts, trails, wires (bare
segments through a set), bridges, folds, blocked holes, the parts list, the escaping. Holes ×
openings is 20,000 × 100 at most.

**The renderer is given nothing to fetch.** Every text is escaped, so a board cannot write an
element; `renderPng` also refuses any SVG holding `image`, `feImage`, `use`, `foreignObject`,
`script` or `style` (resvg does open a local file named by an `<image>`, and has no switch for it).

**The look version** goes from `v2` to `v3`: every cached picture and every ETag changes.

### 2026-12-02 (0.3.1): labels keep off wires and each other

From the first real board: the label "R3 470R" was drawn across a wire link. What 0.3.0 did:
a label *beside* a body stayed clear of a top-side wire's run (as a box 0.8 mm round it, a
little less than the dot drawn at each end), a label *inside* a body looked only at the part's
own pins, the cuts and other labels, never at a wire laid over the body, and a part with no
free spot got its reference on the body's centre whatever lay there. Now:

- **What is in a label's way**: bodies and pins of every part, cuts, cutouts, each top-side
  wire's run (a line with its real half-width, so a slanted flying wire blocks only where it
  runs), the dot at each wire end and joint (1 mm), and the labels already placed. A label
  inside a body minds what is drawn over the body too: cuts and top-side wires.
- **The spots are the same, in the same order**: inside the body (centre, then off-centre),
  then beside it (the long sides first, then the ends and the corners), with the value first
  and the reference alone after. The first spot that covers nothing wins, so a board that drew
  well before draws the same.
- **With no free spot, the least-bad one**: every spot tried is weighed by what it covers
  (area × 1 for a body or cutout, 2 for a pin, 3 for a cut or a wire, 4 for another label) and
  the lightest wins; a spot outside the frame is never taken. The centre of the body is only
  the last resort when no spot at all lies inside the frame.
- **Cost**: unchanged in kind. Still the 150 largest parts, still only the obstacles near the
  part (one pass per part), now at most 1,000 of them weighed per label (`NEAR_MAX`), and a
  spot is dropped as soon as it is no better than the best so far. Measured in the hostile
  tests: 500 overlapping parts 64 ms, 500 forty-pin chips with 2,500 wires 97 ms (limit 500).
- Bottom-side wires (dashed, seen through the board) and trails are not obstacles: asked for
  the top side only.

The look version goes from `v3` to `v4`.

### 2026-12-02 (0.3.1): an optional mark in the caption

A general setting, `WIREBENDER_PREVIEW_MARK`: a short text (a server's address, say) drawn in
the caption of the preview picture of a board **whose owner is not premium**. Unset, which is
the default, no picture has one: a self-hosted copy is unmarked. This overrules, for a server
that sets it, the line "No address" under Claude's calls above; the caption still makes no
claim and names no owner.

- **Read and checked** in `server/utils/previewMark.ts`, at start like the limit settings
  (public mode only; local mode never draws it and does not read it): trimmed; blank is unset;
  more than 40 characters, or any character the picture's font does not hold (a control
  character, a line break, another script, two spaces in a row), stops the server with a
  message naming the setting.
- **Who gets it**: `previewMarkFor(db, ownerId, env)`: public mode, the setting present, and
  the owner's `is_premium` not 1, read at each request. The built-in Local user counts as
  premium, as in `canUsePremium`, so local mode never draws it. It goes by the board's owner,
  never by who asks: the picture of a link is the same for everyone.
- **Drawn** by `boardPreviewSvg(board, size, { mark })`, which treats it like any text again
  (40 characters, printable, escaped), so the drawing is safe whoever calls it.
- **The cache key and the ETag** carry the mark's text when one is drawn (`…:<board hash>:mark:<text>`)
  and are exactly as before when none is. So the marked and the unmarked picture of one board
  are two cache entries and two ETags: an owner who becomes premium, or stops being, gets the
  other picture at the next request, and an `If-None-Match` from before the change is not a
  `304`. A changed text (set, restart) changes the ETag too. A copy held elsewhere (a forum, a
  shared cache, `max-age=300`) stays until it asks again.
- **`get_board_picture`** calls the route, so it shows the same picture, mark included.

Claude's calls (the owner can overrule any):

- **Name**: `WIREBENDER_PREVIEW_MARK`, as suggested; it sits with `preview.png` and
  `x-wirebender-preview`.
- **Placement**: the far right of the caption, in the board line's size (21 px), white at 70 %
  (quieter than the board line's grey-green), with a thin rule and 30 px between it and the
  board line, which now ends before it. The font has one weight, so the difference is tone,
  not weight. Looked at on the 555 blinker at 1200 and at 600 px wide: name, board line and
  mark all read.
- **When room runs out**: the name is cut first (ellipsis), but keeps at least a quarter of
  the strip; then the board line is cut; the mark takes at most half the strip. With a
  realistic mark (an address) at 1200 px only the name is ever cut. Without a mark the caption
  is laid out byte for byte as before.
- **Cap**: 40 characters, and a wrong value is refused at start rather than cut silently.
- **Which pictures carry it**: the board's drawing only. The padlock and the plain picture
  have no caption, no text and nothing of a board (an anti-goal above), and stay that way.
- **Not validated in local mode**: a local server ignores the setting altogether, as it
  ignores the limit settings.
- **A board still owned by the built-in Local user on a public server** (before the first
  admin is set up) has no mark.
- **Not done**: no mark on the board page, the bench sheet or the thumbnail; no per-board or
  per-account switch.

### 2026-12-02 (0.3.1): the font when the app is a Nuxt layer

An app that extends this one as a Nuxt layer (`extends: ['./node_modules/wirebender']`) built
without the font: Nitro bundles as `assets:server` the `server/assets` folder of the app being
built, not a layer's. The plugin found no font and every preview picture answered 500, until
the extending app registered the layer's folder itself. Fixed here: `nuxt.config.ts` registers
this repo's `server/assets` under a base name of its own, by an absolute path made from the
config file's own location (`nitro.serverAssets: [{ baseName: 'wirebender', dir: … }]`), and
the plugin reads `assets:wirebender`. Layer configs are merged, arrays joined, so an extending
app gets the entry without knowing about it, and one that still registers the folder as
`server` itself loses nothing.

Built on its own the app behaves as before. Nitro still registers `server/assets` as
`assets:server` by itself, so this app's own build names the font twice in the asset table
(`server:fonts:…` and `wirebender:fonts:…`), but both entries import the one chunk
(`.output/server/chunks/raw/IBMPlexSansCondensed-SemiBold.mjs`, 145 kB, the font in base64):
the bytes are in the build once, so the font was not moved (checked in the build output,
2026-12-02, after a review asked). An extending app's build has the `wirebender` entry only. There is no
test in the suite for this (it is a property of the build): checked by hand both ways, this
repo built and a minimal app outside it that extends it by path, each serving a `preview.png`.

Tests: `tests/server/previewMark.test.ts` (the setting, who gets it, the route's picture, the
ETag across a premium change, padlock and plain), `tests/export/previewSvg.test.ts` (the
caption's layout, cap, escaping), `tests/server/remoteMcp.test.ts` (the tool's picture).

## Claude's calls (the owner can overrule any)

- **The bottom side is drawn through the board, unmirrored.** Layout pictures on the forums
  are parts-side views with the copper showing through, and a mirrored second picture is where
  beginners go wrong. Strips are a light copper band; bottom trails are copper at 70 % over the pads and under
  the holes and parts; bottom wires are dashed in their own colour. Top-side copper is full
  strength with a dark edge. What it costs: copper under a large body is hidden, so modules on
  headers are drawn half see-through.
- **Cuts are a white disc with a dark red ring and a cross, drawn over the parts.** A cut under
  a chip socket is the usual place for one and the one most often missed.
- **Font: IBM Plex Sans Condensed SemiBold**, one 108 kB TrueType file, unmodified, from the
  npm package `@expo-google-fonts/ibm-plex-sans-condensed` 0.4.1. SIL Open Font License 1.1
  (Copyright © 2017 IBM Corp., reserved font name "Plex"): it may be bundled and redistributed
  with software; it may not be sold by itself, and a modified copy may not keep the name (it
  is not modified here). The licence is beside the file and `NOTICE` names it. Condensed,
  because labels sit on parts 2.5 mm wide; Plex, because `1`, `l`, `I`, `0` and `O` differ.
- **Trails are copper, wires their own colour**, as on the bench sheet; not coloured by net as
  in the editor (a link preview has no legend for net colours).
- **Parts are coloured as the 3D view colours them** (`core/scene3d/dims.ts`), not the white
  boxes of the 2D editor: the editor has the Inspect card to say what a box is, a picture does
  not. A resistor's bands come from its value, as in 3D.
- **Parts list beside the board** when the board leaves at least 250 px: reference and value,
  as many as fit, then "+ n more". A layout picture on a forum always comes with its parts.
- **The caption says what the board is**, never that it works. No address, no owner's name.
- **Left out**: hole names, the no-go hatching (blocked holes keep their cross), net colours,
  trail and wire ids, the pin names of modules, the `+` and `−` printed beside a breadboard's
  rails (the red and blue lines are there).
- **The font file holds Latin only** (Western and Central European, Vietnamese; 596
  characters, with Ω and µ as signs). A name or a value in Cyrillic, Greek, Chinese, Japanese
  or Arabic loses those characters in the picture; the page's title beside it keeps them. A
  wider font is one file and one command (`tools/fontMetrics.ts`) away, at 3 to 5 times the
  size.
- **A breadboard's clips are drawn** as faint bands (the editor leaves them out): that is what
  makes the picture read as a breadboard plan to someone who knows how one is wired inside.
- **The breadboard's channel and rail lines are worked out again here** (15 lines) rather than
  imported from `app/utils/breadboardLook.ts`: `export/` must not import from `app/`.
- **The thumbnail stays as it is.** It is 200 px wide in the board list, where labels would be
  noise; sharing the drawing was not the natural design.

## Tests

- `tests/export/previewSvg.test.ts`: strips and cuts on a stripboard, none on a perfboard;
  bottom trails and wires present and marked as the bottom's; a breadboard's rails and channel;
  cutouts and mounting holes; each part kind's mark; labels and the caption; escaping; the
  frame for a tiny and a large board; the metrics table against the font file.
- The same file, for position and cost: a cut at its hole's coordinates; the diode band, the
  LED's flat and the electrolytic's stripe at lead b in four directions; a bottom trail between
  its holes' top-view coordinates; an 80,000-character name, a 40,000-character value, 80,000
  spaces and 20,000 overlapping parts each under 500 ms (measured here: 11 ms, 1 ms, under
  1 ms, 38 ms); the only elements ever written.
- `tests/server/boardPage.test.ts`: the privacy cases unchanged; the padlock and the plain
  picture hold no text; the board's picture renders with the bundled font only; the font's copy
  deleted, its folder deleted, the file cut short; bytes that are not a font; a forbidden
  element; a board past the limits; no temporary folder left behind.
