# WireBender: board tags and a public browse page — design

Date: 2026-12-02 · Status: built on branch `tags-and-explore`; not yet reviewed by the owner.
Extends `2026-11-06-wirebender-service-design.md` (sharing §5, tokens §9, the admin §3) and
`2026-11-29-wirebender-public-board-pages-design.md` (board pages, the sitemap). It overrules
the non-goal both still carried, "a gallery or search inside WireBender", for servers that
turn the new setting on. Adds one migration (`0007`). Changes nothing in the `wirebender/1`
board format.

## Intent

The owner's decisions (2026-12-02):

- Public boards are indexed by search engines (2026-12-01). Now there is also a page where
  people browse them.
- It starts curated: the page shows **featured** boards first, then a **recent** section.
  "Featured" is a tag only an admin can set.
- Tags are a flat, simple system (no hierarchy, no synonyms), used to classify public boards
  and to filter the browse page.

WireBender stays generic: an account is non-premium or premium, there is an admin, and nothing
here knows about prices or plans. A self-hosted copy for one person or one team must not grow
a public gallery by upgrading: the browse page is a setting, off by default.

## Goals

- **Tags on a board**: up to 5, set by the board's owner (session, token or assistant
  connection), stored beside the board like its visibility, never in the board file.
- **Reserved tags** (`featured` to start with) that only an admin sets, never with a token.
- **A hidden switch** for the admin: one board out of every public listing, its own page and
  link untouched, the owner not told.
- **`/explore` and `/explore/tag/<tag>`**: server-rendered, public, readable without
  JavaScript, indexable, in the sitemap. Featured first, then recent; filters by board type
  and tag; paging.
- **One rule for "listable"**, used by the browse page, the tag pages, the suggestions and the
  sitemap, so they cannot drift.
- **A "Report this board" link** (a `mailto:`) on public board pages and cards, from a setting.
- **Cheap**: a listing never loads a board body; each page is one or two indexed queries, kept
  for a minute.

## Non-goals

- Tag hierarchy, synonyms, renaming a tag everywhere, tag descriptions, following a tag.
- Full-text search of boards. Likes, counts of views, comments, rankings.
- Owner profiles or "more by this person": a listing never names an owner.
- A per-board "list me" consent switch for owners. The owner decided for all public boards on
  2026-12-01 (indexing); a board leaves the listings the same way it leaves the sitemap
  (private, a password, the trash) or by the admin's hidden switch.
- A moderation queue, a report form, storing reports. Reporting is an email.

## Anti-goals

- A listing that shows anything the board's public page does not: the owner's name or
  account, a board id, a private, password-protected, trashed or hidden board.
- A listing that emits a link which edits. A board has one link id and one visibility; only
  rows whose visibility is `view` are ever read.
- A second "listable" rule: the sitemap and the browse page disagreeing.
- A token or assistant connection that features a board, hides one, or reads the admin's switch.
- A public page that makes the server do unbounded work (unbounded queries, unbounded
  pictures).
- A safety claim: a card says what a board is made of, never that it works or is safe to power.

## Tags

**The rule** (`core/tags.ts`, pure): a tag is lowercase ASCII letters, digits and single
hyphens, 2 to 24 characters, no hyphen at either end. Input is cleaned first: trimmed, lower
case, spaces and underscores to hyphens, repeated hyphens to one, hyphens at the ends dropped.
What still does not fit (another script, punctuation, too short, too long) is refused with a
`422` naming the tag and the rule; nothing is silently dropped. A list is at most 5 tags
(`MAX_TAGS`), duplicates after cleaning count once.

**Reserved tags** (`RESERVED_TAGS = ['featured']`): the admin's. They do not count toward the
owner's 5.

**Storage**: a join table, `board_tags (tag, board_id)` with primary key `(tag, board_id)` and
an index on `board_id`. Tags are listing metadata like visibility: they are not in the
`wirebender/1` file, not in a bundle, make no revision, and do not move the board's last
change. Deleting a board for good deletes its tags.

**Who sets them**

| Who | A board's own tags | A reserved tag | The hidden switch |
|---|---|---|---|
| The owner, signed in | yes | no (`403`) | no (`404`, never shown) |
| The owner's token or assistant connection | yes | no (`403`) | no (`403`) |
| The admin, signed in (public mode) | on their own boards | yes, on any board | yes |
| The admin's token or connection | on their own boards | no (`403`) | no (`403`) |
| The local user (local mode: this computer, a paired device) | yes | yes | not offered (no listings) |
| A token in local mode | yes | no (`403`) | — |
| A share link, view or edit; a stranger | no (`404`) | no | no |

- `PUT /api/boards/:id/tags` `{ "tags": ["fuzz", "audio"] }` replaces the whole list; owner
  only by board id, like renaming (a share link gets the `404` of an unknown board). Answers
  `{ tags }`, the list now on the board, sorted.
- An owner who may not set reserved tags: the list replaces only the non-reserved tags. A
  reserved tag the admin put on the board stays, whether the list names it or not. Naming a
  reserved tag the board does not carry is refused, `403`, with a message that says who sets
  it. Nothing is silently dropped either way.
- Someone who may set reserved tags (the admin signed in on their own board, the local user):
  the list replaces everything.
- The admin sets reserved tags on anyone's board through the admin route (below).
- Read: `tags` is in `GET /api/boards/:key` (anyone who may view the board: tags are public
  when the board is) and in each row of `GET /api/boards?list=mine`.
- `POST /api/boards` takes an optional `tags`, held to the same rules; a refused list makes no
  board.
- MCP: `set_board_tags` (title "Tag a board"), `tags` on `create_board`, `tags` in `get_board`
  and `list_boards`.

**Suggestions**: `GET /api/tags?prefix=fu` → `{ tags: [{ tag, count }] }`, at most 12: the tags
matching the prefix that are most used among listable boards (`count`), then the asker's own
tags, then a built-in list of common ones (`COMMON_TAGS` in `core/tags.ts`). Reserved tags are
never suggested. Signed in (or the local user) only.

**In the app**: the Board tab (where the owner renames the board; it exists in both modes) has
a tag editor with suggestions; the owner's board list shows each board's tags.

## The hidden switch

`boards.hidden_at` (null, or when the admin hid it). A hidden board is out of the browse page,
tag pages, suggestion counts and the sitemap. Its page, link, picture and `noindex` state are
exactly as before, and nothing the owner can read says it is hidden.

- `GET /api/admin/boards/:key` and `PATCH /api/admin/boards/:key`
  `{ "hidden"?: boolean, "tags"?: ["featured"] }` (public mode, the admin's session only; `404`
  for anyone else and `403` with a token, as the other admin routes). `:key` is a board's link
  id or board id; `tags` is the reserved tags the board should carry (only reserved tags are
  accepted here; the owner's tags are left alone). The answer is `{ key, name, hidden, tags }`
  with `key` as it was given: a link id is never turned into a board id or back.
- A change clears the kept listings and the kept sitemap, so it shows at once.
- In the app: Settings › Server Admin has a field to paste a board link or id, with a Hidden
  switch and a Featured switch; on `/explore`, an admin sees the same two on each card.

## "Listable": one rule

`server/utils/listable.ts` holds the one condition. A board is listable when all of this holds:

- its link gives View (`visibility = 'view'`) and has no password;
- it is not in the trash;
- the admin has not hidden it;
- it has at least one part;
- its last change, the time of its head revision, is at least 24 hours old (`LIST_QUIET_MS`);
- its owner's account exists and is neither suspended nor deleted (pending deletion included).

The sitemap is refactored to use it, and gains only the "not hidden" term.

**What the listing reads.** A card needs the board type, the size line and the part count;
the order and the quiet day need the head revision's time. Before this change those came from
parsing a board body (type, size, parts) or a join to `revisions` (time), and the "has a part"
test was a text search of every board. So `boards` gains four columns, written wherever a
board is written:

| Column | Holds | Written by |
|---|---|---|
| `changed_at` | the head revision's time | `createBoard`, `commitRevision`, bundle import (same transaction as the revision) |
| `part_count` | parts in the stored board | those, and `saveCurrent` |
| `kind` | `perfboard`, `stripboard` or `breadboard` (`boardKind` in `core/boardSummary.ts`) | the same |
| `board_line` | `Stripboard, 20 × 8 holes (51 × 20 mm)` (`boardSummary`'s line) | the same |

`changed_at` is the head revision's time and nothing else: opening, viewing, sharing, tagging,
hiding and a save without a revision do not move it (the 2026-12-02 correction of the sitemap
stands; the column is a copy made in the revision's own transaction). **Backfill**: after the
migration, and at every later start, `openDb` writes the four columns of every stale row
(none yet, or a `changed_at` that is not its head revision's time: a row an older version of
the server changed after a roll back), from the stored board
and its head revision, with the same functions a save uses (`backfillListing`). A row not yet
filled has no part count and is therefore not listable: it fails closed.

**Index**: `boards_listing_idx ON boards (changed_at, id) WHERE visibility = 'view' AND
password_hash IS NULL AND trashed_at IS NULL AND hidden_at IS NULL AND part_count > 0`. It
holds only boards that pass the row's own terms, in listing order.

**Plans** (pinned by tests):

- Recent, and the sitemap: `SEARCH boards USING INDEX boards_listing_idx (changed_at<?)`, read
  backwards, no sort; the owner by `users`' primary key.
- Boards with tag X, newest first: `SEARCH board_tags USING PRIMARY KEY (tag=?)`, each board by
  its primary key, then a sort of that tag's boards only.
- A card's tags: a subquery on `board_tags_board_idx` per row, in the same statement.

## The browse page

**The setting**: `WIREBENDER_EXPLORE=on` turns the public browse feature on; unset or `off`
(the default) it is off; any other value stops the server at start. Off: `/explore`, the tag
pages and `GET /api/explore` are `404`, the sitemap has no browse entries, no link to it is
shown anywhere. Tags work either way. **Local mode is always off**, whatever the setting says:
a local server has no public, no share links and no sitemap.

**`GET /explore`**: "Featured" (listable boards tagged `featured`, newest first, at most 6,
first page only), then "Recent" (the other listable boards, newest first, 24 a page). Filters:
`?type=perfboard|stripboard|breadboard` (derived from the board, not a tag) and a tag, which is
its own page; `?tag=x` redirects there. `?page=N`, 1 to 50; a page past the last one, or past
50, is `404`. Order: last change, newest first, then board id (never shown) so the order is
stable. No count query: a page asks for one row more than it shows to know if there is a next.

**`GET /explore/tag/:tag`** (never a reserved tag: 404): the same grid for one tag (featured boards included, in their
place by date), with its own title, description and canonical URL. A tag that is not written
in its clean form redirects to it (capitals; the app's access step already refuses an address
with a space, `+` or `%` in it before any page, as it does everywhere); a tag that cannot be
one, and a tag with no listable board, is `404` (so an empty tag page is never indexable). With a type filter that matches nothing,
a tag that has boards answers 200 with an empty state.

**A card**: the preview picture (`/api/boards/<link id>/preview.png?v=<head>`, the existing
route with its cache and ceilings, `loading="lazy"`, `width`/`height` set), the name, the board
line, the part count, the tags (links to their pages), and "Report" when the address is set.
Its link is `/b/<link id>`. Nothing else leaves the database: no owner, no board id.

**Head**: title, description, canonical, Open Graph and Twitter tags (`shared/explore.ts`,
pure). The first page and later pages are indexable, each its own canonical (`?page=N`). A
page filtered by type is `noindex` (the same boards are on the unfiltered page). `404`s are
`noindex`.

**Sitemap**: with the setting on, `/explore` and `/explore/tag/<tag>` for every tag with at
least one listable board come first, each with the newest last change among its boards as
`<lastmod>`. `robots.txt` needs no change: no `Disallow` is a prefix of `/explore` (`/boards`
is not); a test holds that.

**How it is served**: a server middleware (`server/middleware/explore.ts`, after `access.ts`)
decides what the page may show and leaves it on the request, as the board page does; the page
reads it during server rendering. Inside the app (a click on a filter), the page asks
`GET /api/explore?type=&tag=&page=`, which answers the same data and is under the request
rate limit like every `/api` route. Anyone may read it; it is the only new route an anonymous
visitor may call.

**Cost and abuse**

- Data for one (tag, type, page) is kept 60 seconds in memory (at most 500 answers; past that
  the store is emptied). Every change that takes a board out of the listable set empties it,
  with the tag counts and the kept sitemap (see "Leaving the listings").
- Nothing outside the server keeps a listing: `GET /api/explore` answers
  `Cache-Control: no-store`, the pages `private, no-cache`. The kept answer already makes the
  route cheap, and a copy in a proxy could not be taken back.
- At most 30 pictures a page (6 + 24), under the picture route's cache of 64; each is fetched
  by the browser through `/api`, so the rate limit counts it, and lazily.
- `page` is capped at 50, so `OFFSET` never passes 1 200 rows.

**Links to it** (only when on): the sign-in page and the signed-out home page, a board page's
header for a visitor, and the signed-in sidebar. `GET /api/me` says `explore: true|false` and
`reportEmail`.

## Leaving the listings (added 2026-12-02, review of pull request 10)

A kept answer must never go on showing a board that has left the listable set, least of all
a link that now edits. For each term of `listable()`, every place it can become false calls
`resetListings()` (`server/utils/listable.ts`), which forgets the kept browse pages, the tag
counts and the kept sitemap together:

| Term | Becomes false when | Where |
|---|---|---|
| the link gives View | set to Edit or Private | `patchSharing` |
| no password | a password is set | `patchSharing` |
| (the link id itself) | a new link is made | `regenerateLink` |
| not in the trash | trashed; deleted for good; purged | `trashBoard`, `removeBoards` |
| not hidden | the admin hides it | `patchAdminBoard` |
| at least one part | a save leaves it without one | `saveCurrent`, `commitRevision` |
| quiet for a day | any new revision of a board that was quiet | `commitRevision` |
| owner not suspended | the admin suspends the account | `patchAccount` |
| owner not deleted | the account is deleted; purged | `deleteAccount`, `purge` |

Losing premium takes nothing out (what is set stays, service spec §5), so it forgets nothing.
A revision of a board still inside its quiet day forgets nothing either, so editing is not a
way to empty the kept answers: a board can do it once a day. The start-up repair of stale
rows forgets them too.

Tags given when a board is made are written in the transaction that makes the board.

## Report this board

`WIREBENDER_REPORT_EMAIL`: an address. Set, every public board page (the server-rendered
summary and the visitor's banner) and every card carries a small "Report" link:
`mailto:<address>?subject=…&body=<the board's link>`. Unset (the default): no link. Something
that is not an address stops a public server at start. It is independent of
`WIREBENDER_EXPLORE`.

## Claude's calls (the owner can overrule any)

- **A join table, not a JSON column.** "Boards with tag X" is an index lookup, and "how many
  boards use each tag" an index scan; a JSON column would need every row read for both.
- **5 tags, 2 to 24 characters, ASCII only.** Enough to classify, too few to stuff. ASCII keeps
  one spelling per tag and a clean URL; a tag in another script is refused, not transliterated.
- **Reserved tags do not count toward the 5**, so featuring a board never fails on the owner's
  count and never costs them a tag.
- **The reserved list is `featured` alone.** Add to `RESERVED_TAGS` when there is a second use.
- **An owner naming `featured` on a board that already has it is not refused**: sending back
  the list one read must work. Naming it on a board that does not have it is `403`.
- **A fork or duplicate copies no tags.** A fork is someone's new draft, and a reserved tag
  must never travel; a duplicate usually becomes something else. Bundles carry none either.
- **The hidden switch is not copied and not shown to the owner**, by the brief.
- **Tags are readable by anyone who can view the board**, since they are on its public page.
- **The tag editor is in the Board tab**, not Sharing: Sharing does not exist in local mode,
  and tags are wanted there too.
- **Suggestions also count the asker's own boards** (ranked after public use), so they are
  useful on a server with the browse page off, and in local mode.
- **Built-in suggestions**: `amplifier`, `arduino`, `audio`, `breakout`, `effect`, `esp32`,
  `fuzz`, `guitar-pedal`, `led`, `power-supply`, `raspberry-pi`, `relay`, `sensor`, `synth`,
  `timer`.
- **Listing columns on `boards`, filled by code after the migration**, not by SQL in it: the
  backfill and every later save use the same `core/` functions, so they cannot disagree. The
  board line is stored as text; if its wording ever changes, a migration that empties
  `part_count` makes the next start write every row again.
- **`changed_at` replaces the join to `revisions`** in the sitemap query. Same time, same
  transaction; it lets the listing read boards in order from an index.
- **Page size 24, featured 6, 50 pages.** 30 pictures a page at most. Past 1 200 recent boards
  the oldest are not reachable by paging (they are by tag and by search engine).
- **"Recent" leaves out featured boards**, on every page, so no board shows twice. A tag page
  is one list with featured boards in it.
- **Featured follows the filters**: with a type picked, only featured boards of that type show.
- **The same quiet day for the browse page as for the sitemap**: a draft is not in the gallery
  minutes after it is made. Featuring a board does not skip it.
- **`WIREBENDER_EXPLORE` defaults to off; local mode is always off.**
- **`WIREBENDER_REPORT_EMAIL` defaults to unset** (no link), and works without the browse page.
- **Type-filtered pages are `noindex`; paged pages are indexable** with their own canonical.
- **Whatever takes a board out of the listings shows at once** (see "Leaving the listings");
  an owner's tag change, and a board joining the listings, show within a minute.
- **A reserved tag has no page**: `/explore/tag/featured` is 404, is not in the sitemap, is
  not counted, suggested or linked, and is not among a card's tags (a card says `featured`
  by its section and a flag). The featured boards are the first section of `/explore`.
- **No shared cache keeps a listing** (`no-store` on the data, `private, no-cache` on the
  pages); the sitemap file keeps its `max-age=300`, as on main.
- **The admin route takes a link id or a board id.** The admin can already download every
  board; the answer still echoes only the key it was given.
- **Reporting is a `mailto:`**: no form, no storage, no email sent by the server (service spec
  non-goal).

## Tested, and not

Tests (`tests/core/tags.test.ts`, `tests/server/tags.test.ts`, `tests/server/explore.test.ts`,
and additions to the sitemap, admin, accounts and MCP tests): the tag rule; who may set what
(owner, admin, token, connection, share link, stranger, local user); reserved tags kept and
refused; the hidden switch; the listable rule and its query plans; `changed_at` against the
head revision; the backfill; paging and filters; the setting off and local mode; the
sitemap's browse entries; `robots.txt`; the privacy cases (no owner, no board id, no edit
link, no private, password, trashed, hidden, suspended or deleted owner's board).

**Read as a crawler (2026-12-02).** A production build was run in public mode with the
setting on, on a data folder seeded before the start with the server's own functions (an
owner and an admin account; nine boards from three example boards, their last change set
days back; tags through `setBoardTags`; one featured and one hidden through
`patchAdminBoard`; a private, a password, an edit-link, a trashed and a just-made board), and
fetched with `curl`:

- `/explore`: 200, title `Explore boards · WireBender`, description, canonical, Open Graph
  with the first card's picture, no `robots` tag. In the HTML: `Featured` with the featured
  board, `Recent` with the two others, each card with its picture (`loading="lazy"`,
  `width="1200" height="630"`), name, board line, part count, tags as links and a
  `mailto:` report link; the type and tag filters as links. None of the six boards that must
  not show, no owner name, no board id.
- `/explore?type=stripboard`: the two stripboards, `noindex`. `/explore?type=breadboard`: an
  empty state. `/explore/tag/timer`: `Boards tagged timer`, its own canonical, one card (the
  private, password, edit, trashed and fresh boards share that tag and are absent).
- A tag only a private board carries, an unused tag, `?page=2`, `?type=pcb`: 404 `noindex`.
  `/explore?tag=timer` and `/explore/tag/TIMER`: 301 to the tag's address.
- `/sitemap.xml`: `/explore`, eight tag pages, three boards. `/robots.txt`: unchanged.
- The hidden board's own page: 200, indexable, its summary and picture as before.
- With the setting off: `/explore`, a tag's page and `/api/explore` are 404, the sitemap has
  the three boards only, board pages show tags as plain text and no link to `/explore`.
- With tokens: an owner's token sets tags and is refused `featured` (403, with the reason);
  an admin's token is refused the admin route (403); `set_board_tags` and `create_board`
  with `tags` through `/mcp`.

**Not tested: any of it in a browser** (none on the build machine). The layout of the grid,
the tag editor (typing, suggestions, removing), the admin's switches on the cards and in
Settings, the links on the sign-in page and in the sidebar, and navigation between filters
without a page load were only type-checked, linted and built. The signed-in session paths
(owner, admin) are covered by tests with a stand-in session, not by a real sign-in.
