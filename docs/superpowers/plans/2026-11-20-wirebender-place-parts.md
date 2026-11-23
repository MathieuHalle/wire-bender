# WireBender: placing parts — plan

Spec: `docs/superpowers/specs/2026-11-20-wirebender-place-parts-and-models-design.md` (Part A,
build steps 1–3). Part B gets its own plan.

## Task 1 — core: add, delete, edit (`core/placeParts.ts`)

- Move's placement checks become one shared function in `core/move.ts`
  (`placementReason(before, moved, ref, conflictsBefore)`): off the board, blocked, new conflicts.
  `movePart` calls it; behaviour unchanged (tests/core/move.test.ts stays green).
- `nextRef(board, prefix)`: lowest free number.
- `addPart(board, part)` → `MoveResult`: unknown footprint, used ref, a two-lead span outside
  `minSpan`–`maxSpan` or not on one row or column, then the shared checks with no earlier
  conflicts. Pins are filled in as `null` for every footprint pin.
- `deletePart(board, ref)` → `FeatureEdit`-like `{ ok, board } | { ok: false, reason }`:
  removes the part and its leg folds.
- `editPart(board, ref, { ref?, value?, label? })`: rename (unused, non-empty, no `.`), leg
  folds follow; empty value or label removes the key.
- Tests: `tests/core/placeParts.test.ts`.

## Task 2 — core: the catalogue (`core/catalogue.ts`)

- Entries by category, each with a ref prefix, an optional default value, and its size
  choices resolving to one footprint id. Built over `FOOTPRINTS`; a test checks every
  footprint id is reachable from some entry, and every entry resolves to a real footprint.
- `searchCatalogue(query)`.

## Task 3 — the Place tool (`useTools`, Edit tab picker, the copy)

- Tool `place`, key `A`. Held state: the catalogue choice, turns, flip, and for two-lead parts
  the lead `a` once set. Preview through `addPart`, drawn like Move's copy (red + reason).
- R / → / ← turn, F flips, Esc steps back, click places (one `apply`). Touch: Move's bar.
- Recent footprints: last five, `localStorage` in try/catch.

## Task 4 — Inspect: selection, the part card, Delete

- A click on a part in Inspect (top view) selects it (outline on both views). The card at the
  top of the Edit tab: ref, footprint name, value, label, pins, Delete. Delete / Backspace key.
- The card follows remote changes; a deleted selection closes with a message.

## Task 5 — docs

- README / `docs/format` notes on placing in the app; keys line.
