# WireBender: guard rails for a server others can reach — design (short)

Date: 2026-11-29 · Status: built on branch `guard-rails`; not yet reviewed by the owner.
Amended 2026-12-01: a separate storage ceiling for premium accounts (see "Storage ceiling by
account kind").
Extends `2026-11-06-wirebender-service-design.md` (§13 left "request rate limits; a cap on boards
per account" to the builder). Changes nothing in the board format or the database schema.

## Intent

A public-mode server takes sign-ups from anyone. Today nothing limits how many requests one
client sends, or how much one account stores, and the board limit is a fixed number in the code.
This adds three settings-driven limits that any self-hosted copy can use. They are general
server settings: an account is either **non-premium** or **premium** (the admin's flag, spec §2),
and nothing here knows about prices or plans.

## What exists already (kept, extended, not duplicated)

| Limit | Where | Rule today |
|---|---|---|
| Boards per account | `server/utils/lifecycle.ts` | 200 non-premium, 2000 premium, trash not counted; `403` |
| Creates, imports, forks | same | 30 a minute per account; `429` |
| Wrong pairing / setup codes, wrong link passwords | `access.ts`, `accounts.ts`, `boardAccess.ts` | 5 per address in 10 minutes; `429` |
| Bundle and download-all exports | `bundles.ts` | one at a time, 6 a minute per account or address; `429` |
| Board size, body size | `boards.ts` | 2 000 000 bytes stored, 4 000 000 sent; `413` |

The visitor's address for all per-address limits comes from `clientAddress()`
(`WIREBENDER_TRUST_PROXY`); the new rate limit uses the same function.

## Goals

- **Board cap by setting.** `WIREBENDER_MAX_BOARDS` sets how many boards a non-premium account may
  own. Checked wherever a board is made: new, import, fork and duplicate, bundle import (all four
  already pass through `withCreateLimit`) and restore from the trash.
- **Storage ceiling by setting.** `WIREBENDER_MAX_STORAGE_MB` caps what one account stores, premium
  or not (changed 2026-12-01: premium accounts can have a larger one, see "Storage ceiling by
  account kind"). Unset: no ceiling, and nothing is measured.
- **A general request rate limit** for `/api/*` and `/auth/*` in public mode, per client address and
  per account, answering `429` with `Retry-After`. On by default, with numbers a person or an AI
  working on a board does not reach; each number is a setting, and `0` turns it off.
- `GET /api/me` says where the account stands; the boards page shows it and says why a create was
  refused.

## Non-goals

- Payments, plans, or any wording about them.
- A database migration or a schema change (another branch owns the next migration). Everything is
  counted from the existing `boards` and `revisions` tables.
- Limiting the live-editing socket or static files (see "Not covered").
- Limits in local mode. The local user has none, as today.
- An admin view of each account's storage (a follow-up; the measure is there to build it on).

## Anti-goals

- **A limit that loses or locks a board** (service spec §2, §8). Over any limit an account still
  opens, edits, undoes, restores, exports and deletes everything it has. A limit only refuses
  making one more board.
- A limit that changes what a server does when its settings are unset, beyond the rate limit's
  documented defaults.
- A person editing a board by hand, or an AI replacing a board a few times a minute, meeting a `429`.

## Measured facts (this codebase, 2026-11-29)

How boards are stored: `boards.current` holds the board as compact JSON, and **every revision is a
full copy** of the board in `revisions.board` (no deltas, no compression). Yjs updates are not
stored: the live document is rebuilt from `current`. So a board's stored size is about
`(revisions + 1) × board size`. Live edits by one author within about 2 s are one revision.

| What | Stored bytes |
|---|---|
| Empty board from the form or a `proto-*` preset | 364 |
| `minimal` example board | 494 |
| Stripboard presets (`vero-*`) | 975 to 1 295 |
| Breadboard presets (`bb-170` to `bb-830`) | 1 310 to 4 188 |
| Channel board 2 (the owner's real board: `data/`, `tests/fixtures`) | 10 902 |
| Channel board 2 with 100 revisions | about 1.1 MB |
| Channel board 2 with 1 000 revisions | about 11 MB |
| The largest board allowed (`MAX_BOARD_BYTES`) | 2 000 000 per revision |
| The largest bundle import (`MAX_BUNDLE_UNZIPPED`) | up to 200 MB of history in one request |

Cost of measuring: `SELECT sum(octet_length(board))` over 5 000 revisions (54.5 MB of board data,
10 boards) took **6 ms** on this machine (SQLite 3.53 reads the length from each row's header, not
the text; `length()` took 31 ms). The database file was about 13 % larger than the summed bytes
(row overhead, overflow pages, indexes). The fixtures hold no real editing history, so
"revisions per board in real use" is not measured here; the owner's own server can answer that
with one query.

## Design

### 1. Board cap

- `WIREBENDER_MAX_BOARDS=<n>`: the most boards a non-premium account may own, not counting the
  trash. Unset: 200, as today. Premium accounts keep 2000, or `n` if that is larger.
- An account over the cap (the setting was lowered, or the account lost premium) keeps every
  board and can open, edit, export, trash and delete them. It cannot make another, by any route,
  until it is under the cap. The same idea as losing premium in `sharing.ts`: what exists stays.
- Refusal: `403 { error }`, as today, e.g. `Board limit reached (3). Move some to the trash or ask
  for premium.` (the existing sentence, with the number).

### 2. Storage ceiling

- `WIREBENDER_MAX_STORAGE_MB=<n>` (1 MB = 1 000 000 bytes, like the other sizes in the README).
- **Measured exactly, per request that needs it**: the bytes of `current` of every board the
  account owns plus the bytes of every revision of those boards, trash included (it is still
  stored). No counter column, so nothing can drift and no migration is needed.
- **Refused when the new board would not fit**: a create, import, fork, duplicate or bundle import
  whose own size (for a bundle: all its revisions) would take the account past the ceiling gets
  `403 { error }`: `Storage limit reached (<used> of <limit> MB). Your boards still work. To make
  room, download a board you no longer need, then delete it for good from the trash.`
  An account already at the ceiling is refused before the body is read.
- **Never refused**: editing (live or by API), undo, redo, restoring a revision, rename, trash,
  restore from the trash, exports, deleting. So one board's history can still grow past the
  ceiling; see Claude's calls.

### 3. Request rate limit

A token bucket per key, in memory (one container; a restart forgets them). A bucket holds one
minute's allowance and refills evenly, so a burst up to the full allowance is fine.

| Setting | Default (per minute) | Counts |
|---|---|---|
| `WIREBENDER_RATE_LIMIT` | 600 | every `/api/*`, `/auth/*`, `/oauth/*` and `/mcp` request (the last two added when the remote MCP branch was merged) |
| `WIREBENDER_RATE_LIMIT_WRITES` | 120 | of those, the ones that are not `GET` or `HEAD` |
| `WIREBENDER_RATE_LIMIT_SIGN_IN` | 20 | `/auth/*` (sign-in start and the provider's return) and `/oauth/*` (an assistant connecting) |

- **Two keys.** Each request is counted for its client address before anything else runs (so
  refused requests count too). A signed-in or token request is then also counted for its
  account, with the same numbers, so one account spread over many addresses is held too. A token
  shares its account's bucket.
- An IPv6 address is counted by its `/64` (one home or one server usually owns the whole block).
- `429 { error: "Too many requests. Wait <n> seconds and try again." }` with `Retry-After: <n>`.
  A refused request uses no allowance.
- Not counted: `/api/health` (monitoring must never be throttled) and `/api/_nuxt_icon/*` (icon
  files the pages load). Local mode: nothing is counted.
- `0` for a setting turns that limit off; `WIREBENDER_RATE_LIMIT=0` turns all three off.
- Why these numbers: the heaviest page is the board list, which loads one thumbnail per board
  (200 boards: about 205 requests, cached for a minute). A board page makes about ten. An AI
  editing through MCP makes two or three per change. Editing itself goes over the socket.

### 4. Settings are checked at start

A value that is not a whole number of 0 or more stops the server at start, naming the variable
(as `WIREBENDER_TRUST_PROXY` does). Local mode reads none of them.

### 5. `GET /api/me`

Gains `limits`, `null` when nobody is signed in:
`{ boards: { count, limit }, storage: { usedBytes, limitBytes } | null }`. `limit` is `null` for
the local user; `storage` is `null` when no ceiling is set. `count` leaves out the trash.

### 6. The app

- My boards: the header shows `<count> of <limit> boards` when there is a limit, and a notice
  above the list when the account is at the board cap or the storage ceiling, saying what still
  works and how to make room.
- New board, Import and Duplicate already show the server's message; they now also reload
  `/api/me` so the count and the notice are current. Fork on a board page shows the message as before.
- Settings › Account shows boards and storage used.

## As built

- `server/utils/limits.ts` (settings, counting, measuring), `server/utils/rateLimit.ts` (buckets),
  `server/middleware/0.rateLimit.ts` (per address, before `access.ts`) and
  `server/middleware/rateLimitAccount.ts` (per account, after it). `access.ts`, `nuxt.config.ts`,
  `package.json` and the database schema are untouched.
- Tried on a public-mode dev server with two seeded accounts and tokens (limits 2 boards, 1 MB,
  40 / 12 / 3 a minute): the cap, the ceiling, editing over both, the three rate classes and
  `Retry-After` behaved as written here. The app's notice and count were not looked at in a
  browser (sign-in needs a real OAuth app).

## Not covered (found while reading)

- **The live socket** (`/_ws/board`): frames are capped in size, but nothing limits how many
  sockets one address opens or how many updates a second one sends. Each grouped edit is a
  revision, so a script on a socket can grow a board's history about as fast as `PUT` can.
- **Edits grow storage without limit** (the ceiling does not stop them, on purpose). With the
  default write rate, one account could add at most 120 × 2 MB a minute through the API.
- **Pages** (`/b/<id>`, the bench sheet page) and static files are not rate-limited.
- **Free disk space** is only checked by the backup job.

## Claude's calls (the owner can overrule any)

1. **Unset board cap stays 200, not "no cap".** The brief said unset means no cap, but also that
   unset settings must behave exactly as today, and today the code caps at 200 / 2000. Keeping
   today's numbers won. To lift the cap in practice, set a large number.
2. **Premium accounts keep the built-in 2000** (or the setting, if larger). No second setting.
3. **The trash does not count toward the board cap** (today's rule), so "move one to the trash"
   makes room at once without deleting anything for good. In return, **restoring from the trash is
   refused at the cap** (today's rule; otherwise trash-and-restore would walk around the cap).
   Known cost: an account *over* the cap that trashes a board cannot restore it until it is under
   the cap; the board is still openable, downloadable and deletable by its owner for its 30 days.
   The alternative (count the trash, always allow restore) pushes people to delete for good.
4. **`403` for both caps**, like the existing board limit, not `507` or `413`.
5. **Storage is measured exactly on demand** (6 ms per 5 000 revisions), not approximated or
   cached. It counts board data only, not row overhead: the file on disk is about 13 % more.
6. **The trash counts toward storage**; it frees up when purged (30 days) or deleted for good.
7. **Over the storage ceiling, editing is never refused.** Only new boards are. This keeps "never
   lock a board" whole, but the ceiling is then a brake, not a wall: history can grow past it.
   Stricter options, each touching service spec §7/§8, are left to the owner: refuse API `PUT`s
   from tokens over the ceiling; or thin old history.
8. **The ceiling applies to premium accounts too**, and never to the local user. (Since
   2026-12-01 premium accounts can have their own, larger ceiling: see "Storage ceiling by
   account kind" below.)
9. **A board's storage belongs to its owner**, whoever edits it through an edit link.
10. **Megabytes are 1 000 000 bytes.**
11. **Rate numbers: 600 requests, 120 writes, 20 sign-in requests a minute**, the same for an
    address and an account. People behind one shared address (a school, a makerspace) share the
    address allowance: raise it there.
12. **The rate limit is on by default in public mode.** The brief asked for sane defaults; this is
    the one place where an upgrade changes behaviour with no setting.
13. **IPv6 is counted per `/64`.**
14. **Health checks and icon files are not counted.**
15. **A wrong setting stops the server** rather than being ignored.
16. **Restoring a deleted account checks nothing**: it makes no board, and refusing it would lose
    boards.
17. **`limits` sits beside `user` in `/api/me`**, not inside it.

## Storage ceiling by account kind (as built, 2026-12-01, branch `storage-ceiling-tiers`)

The board cap already differed by account kind; the storage ceiling was one number for everyone
(§2, call 8). Now it can differ too. No migration, no schema change, no change in the app's code:
it shows whatever `GET /api/me` reports.

- `WIREBENDER_MAX_STORAGE_MB=<n>`: unchanged. The ceiling of non-premium accounts, and of premium
  accounts too while the new setting is unset. Unset: no ceiling for anyone.
- `WIREBENDER_MAX_STORAGE_MB_PREMIUM=<n>` (new, a whole number of MB, 1 or more): the ceiling of
  premium accounts. The larger of the two numbers holds for them.
- Every place that enforces or reports the ceiling uses the one for the account's kind as it is
  on that request (`storageLimitOf` in `server/utils/limits.ts`): the `403` on a create, import,
  fork, duplicate or bundle import, and `limits.storage.limitBytes` in `GET /api/me`, from which
  My boards and Settings › Account take the notice and the usage.
- An account that loses premium while it stores more than the non-premium ceiling keeps every
  board and can open, edit, undo, export, trash and delete them (the anti-goal above, unchanged);
  it makes no new board until it is under that ceiling. Regaining premium lifts it at once.
- A wrong value stops the server at start, naming the variable, like the other settings.

Claude's calls for this change (the owner can overrule any):

18. **A second variable for premium accounts**, `WIREBENDER_MAX_STORAGE_MB_PREMIUM`, rather than
    renaming the first or one variable holding two numbers. A server that sets only
    `WIREBENDER_MAX_STORAGE_MB` behaves exactly as before.
19. **A premium account never has less than a non-premium one**: if the premium number is the
    smaller, the non-premium number holds for premium accounts too (the board cap's rule, call 2).
    The alternative is to stop the server on such a pair.
20. **The premium setting alone stops the server** (`WIREBENDER_MAX_STORAGE_MB_PREMIUM needs
    WIREBENDER_MAX_STORAGE_MB too`). It would cap premium accounts and nobody else, which is more
    likely a forgotten line than a wish. The alternative is to ignore it (no ceiling for anyone).
21. **No "no ceiling for premium accounts only"**: `0` is still a wrong value for both. Set a very
    large number instead.
22. **The storage refusal and notice do not say "ask for premium"** (the board cap's do): the
    wording is unchanged, and the app does not know whether premium accounts have more room.

## Left to the builder

- The bucket bookkeeping (sweeping idle keys) and how the middleware is ordered around
  `server/middleware/access.ts` without changing it.
- The exact look of the notice and the count.
- Tests: the settings' parsing; each create route at the cap and at the ceiling; an over-cap
  account still edits, exports and trashes; the buckets (burst, refill, `Retry-After`, the three
  classes, the two keys, IPv6, off by setting, local mode).
