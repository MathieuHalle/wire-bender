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

## The browse pages in the app's frame (added 2026-12-03)

> **2026-12-04:** the frame is no longer the browse pages' and the account's alone. Every page
> but the board editor is drawn in it, it has a place for an extending app's footer, and the
> cache headers are the layout's own rule: `2026-12-04-wirebender-frame-and-footer-design.md`.
> What this section says about the sidebar and the headers still holds; "Help & docs" can now
> be switched off by an extending app, and a guest has no "Sign in" entry on `/login`.

The owner, 2026-12-03: "The explorer route should have the same sidebar, no?" The pages were
drawn in a bare frame of their own (the app's name, "Explore", a sign-in link), also for a
signed-in person, who lost the sidebar and had no way back to their boards. Decided the same
day: **one frame for everyone**. `/explore` and the tag pages use the dashboard layout; a
guest gets a guest's version of its sidebar. This overrules "How it is served" and "Cost and
abuse" above where they speak of the page's own header and of one `Cache-Control` for all,
and the 2026-11-10 dashboard layout design where it says a signed-out visitor never sees the
dashboard layout. Nothing else changes: the listings, who is listable, tags, the sitemap,
the access rule and the database are as they were (no migration).

**The sidebar by who is looking** (`sidebarNav`, `app/utils/nav.ts`, pure):

| Who | Main entries | Foot | Search |
|---|---|---|---|
| A guest: nobody signed in; a suspended account; a deleted one; a session whose account is gone; a request made with a token; anyone the app could not identify | Explore (when the server has it), the configured entries | Help & docs, the configured foot links, **Sign in** | no |
| An account (public mode, a valid session) | Boards (My boards, Shared with me, Trash), Explore, the configured entries, Settings | Help & docs, the configured foot links, the account menu | yes |
| The local user (local mode) | Boards (My boards, Trash), the configured entries, Settings | Help & docs, the configured foot links, the `Local` control | yes |

- A guest is given no entry that needs an account: not shown, not linked, not rendered. The
  model marks those entries (`account`) and a test holds that a guest's list has none,
  whatever the mode, the page, the setting and the configuration.
- "Explore" is the current page on `/explore` and on every tag page, in any spelling the
  router takes (`isExplorePath`). With the browse page off it is absent for everyone and the
  pages are 404, drawn in the frame of who asks.
- "Sign in" goes to `/login?next=<this page>` from a browse page (filter and page kept), and
  the sign-in page's list of pages it may come back to (`returnPath`) gains `/explore`, a
  tag's page and their `type`/`page` query.
- An account waiting for its deletion is still sent to `/account/deleted` from every page,
  these included.

**Decided on the server.** `server/middleware/access.ts` already reads the session for every
request and leaves who is asking on it. With every page it renders the server states, in the
page's payload, what is the same for everyone (`app/plugins/serverMode.ts`): its mode (as
before) and whether it has the browse page. Who it drew the page for (`statedViewer`,
`shared/dashboard.ts`: `account`, `guest` or `local`) is stated by the dashboard layout
alone, so only pages in that layout differ by viewer. The layout draws the sidebar from those
during server rendering and again, identically, when the browser takes over; `/api/me` is
still read only in the browser, after that, and from then on it decides (so signing out in
the tab turns the sidebar into a guest's). The guest's HTML holds the whole listing and the
guest's sidebar as plain links; nothing in it waits for client code.

**The access rule is untouched.** Its list is still `/boards` and `/settings`; `/explore` is
not on it and must stay public. What changed is the guard in `tests/shared/dashboard.test.ts`
("every page drawn in the dashboard layout is under the rule"): it now names the two browse
pages as the only pages in the layout that are public, so any other page given the layout
must still be under the rule.

**Caches.** The listing *data* is kept by the server for a minute, the same for everyone, as
before. The rendered *page* is never kept by the server. For anything in front of it, the
pages now answer:

| Who | `Cache-Control` | `Vary` |
|---|---|---|
| A guest | `private, no-cache` (as before) | `Cookie` |
| An account | `private, no-store` | `Cookie` |

`private` already keeps both out of shared caches; `no-store` for an account means no copy
of a page with a person's sidebar exists anywhere to be shown later (after signing out, on a
shared computer); `Vary: Cookie` says why two answers for one address differ, for a cache
that ignores the rest. A guest's page sets no cookie: the sidebar's remembered width and
collapsed state (a cookie of the dashboard) are kept for an account or the local user only.

**Entries an extending app adds.** App config, `wirebender.nav = { main: [], foot: [] }`,
empty here. Layers merge their app configs (`defu`: lists joined, the extending app's first;
seen in the generated `.nuxt/app.config.mjs` of an app extending this one). Each entry is
`{ label, to, icon?, external? }`; `navLinks` checks it where it is used: a text label of 1
to 60 characters; `to` a same-site path (one leading slash, no `//`, no backslash, no space)
or an `https:` address without credentials; at most 12 a list. What does not fit is left
out, a bad icon name is dropped and the entry kept, and nothing throws. An `https:` address
or `external: true` opens in a new tab with `rel="noopener"` and carries "(opens in a new
tab)" for a screen reader (as "Help & docs" now does). They go through the same menu as the
app's own entries, so they are `<a href>` in the server's HTML.

### Claude's calls (the owner can overrule any)

- **Order for an account: Boards, Explore, the configured entries, Settings.** The person's
  own things first, Settings last as before.
- **The configured entries show in local mode.** They are only links.
- **No search for a guest.** It searches a person's boards and lists the account's pages.
- **"Help & docs" stays for a guest**, first in the foot; the configured foot links follow.
- **A configured entry without an icon gets a plain one** (a page, or an arrow for one that
  opens elsewhere): the collapsed sidebar shows icons only, so an entry without one could
  not be reached there. The foot links are menu entries like the others, not small print.
- **`external: true` on a same-site path opens it in a new tab**; an `https:` address always
  does, whatever `external` says. `http:` is refused.
- **`private, no-store` for an account's page; a guest's stays `private, no-cache`.**
  `no-store` also keeps the page out of the browser's back/forward cache in some browsers,
  so going back to it loads it again.
- **A guest's page sets no cookie**, so a guest's collapsed sidebar is not remembered
  between pages.
- **A request with a token gets the guest's page.** A token is not a browser's session, and
  nothing in the frame is for a script.
- **With the browse page off, the 404 is drawn in the same frame** (a guest's or the
  person's sidebar, without "Explore"), in local mode too, where it was the bare page.
- **The `data-viewer` attribute** on the layout's root says who the frame was drawn for
  (`account`, `guest`, `local`): for tests and for an extending app's styles. It names a
  kind, never a person.
- **The board page (`/b/<link>`) is not touched.** A visitor's view of a board is the
  full-screen editor frame with its own toolbar; giving it a sidebar is a change to that
  page's layout, not a small one. Its "Explore" button stays.
- **The command palette also lists "Explore"** for a signed-in person, as it lists the
  other sidebar pages.
- **CI builds before it tests** (the two steps swapped), so the render test runs there.
- **Icons.** "Explore" keeps the Lucide compass. The app's icons are not in the browser's
  bundle (only the component library's own 43 are): the server holds the whole Lucide set
  and the browser asks this server for the ones a page uses (`/api/_nuxt_icon/…`, open to
  anyone), never another site first. That is how every icon of the sidebar already arrives.

### Tested, and not

- `tests/app/nav.test.ts`: the sidebar for each viewer, mode, setting and configuration; a
  guest never gets an account entry; the configured entries, good and bad shapes; the
  sign-in link's way back. `tests/app/returnPath.test.ts`: the browse pages as a way back.
- `tests/shared/dashboard.test.ts`: who the server states it drew a page for; the browse
  pages are no dashboard pages; the guard above.
- `tests/server/exploreFrame.test.ts`: the access and browse middleware run together with a
  stand-in session: no session, a valid one, suspended, deleted, waiting for deletion, a
  missing user, a token; the setting on and off; local mode; the headers in each case.
- `tests/server/exploreRender.test.ts`: the **built** server, started on a free port with a
  seeded data folder and session cookies sealed as nuxt-auth-utils seals them: the guest's
  and the signed-in person's HTML (entries as `<a href>`, cards, title, canonical, not
  `noindex`, the current entry, no account name, no cookie for a guest), a guest fetched
  right after a signed-in person, the headers, invalid sessions, the setting off, local
  mode. It is **skipped without a fresh build** (`pnpm build` first); CI now builds before
  it runs the tests, so it runs there.
- **Not seen in a browser** (none on the build machine): how the pages look in the frame at
  any width, the sidebar opening on a phone (the markup is the dashboard's own: the navbar's
  "Open sidebar" button is in the HTML), the hand-over from the server's sidebar to the
  browser's without a flicker, and the admin's Feature and Hide buttons on the cards (they
  appear once `/api/me` has loaded, as before; their route is tested in the admin tests).
  A configured entry was not rendered by a real extending app here: the model and the
  layout's mapping of it are tested, and "Help & docs" is rendered through the same path.

### Review of pull request 14 (2026-12-03)

- **Only a page in the dashboard layout differs by viewer.** The first version stated the
  viewer in every page's payload, so `/`, the sign-in page and a board's page, the same for
  everyone until then and sent without cache headers, differed by session. The viewer is
  now stated by the layout (`app/layouts/dashboard.vue`) and by nothing else; those pages
  are byte for byte the same for a guest and a signed-in person again, as is any page of an
  extending app outside the layout. A tab that began on such a page and follows a link to a
  browse page draws a guest's sidebar until `/api/me` has loaded.
- **Every answer that differs by viewer says so.** The account's own pages (`/boards…`,
  `/settings…`) now leave with `Cache-Control: private, no-store` and `Vary: Cookie`
  (`server/middleware/access.ts`; they sent neither), and a guest's redirect from them
  gains `Vary: Cookie` beside its `no-store`. The rule's list of pages is unchanged.
- **One `<h1>` a page**: the listing's own. The navbar's "Explore" is plain text, and is
  absent on a server without the browse page (local mode's 404 names nothing).
- **The way back from signing in is the page's normal path** (`exploreReturn`): `/Explore`
  comes back as `/explore`, which the sign-in page accepts.
- **The render test fails under `CI` without a fresh build**; elsewhere it skips and prints why.
- The render test now also holds: `/`, `/login`, `/logout`, `/setup` and a public board's
  page are byte for byte the same for a guest, the board's owner and another account; every
  page whose body differs carries `Vary: Cookie` and `private` or `no-store`.
- **Another spelling of a browse page goes to its one address** (`/Explore`, `/EXPLORE/Tag/fuzz`:
  `301`, the same for everyone; Claude's call). Found while fixing the above: the server's
  check read only the address as written, the router took the other spellings too, and the
  page was drawn as "Page not found" with status 200 and no cache headers, now in a frame
  that differs by viewer. What the router reads as no page (`/explore/other`) is still its.

## The tag editor lost tags (added 2026-12-04, browser tests of 3 and 4 December)

**What was seen.** A board had tags (the API and the board list showed them). After a reload,
and once a few seconds after an add, the Board tab's tag field was empty and offered the
board's own tags as suggestions. One click on a suggestion sent that one tag as the whole
list: five tags became one, with no warning.

**The cause.** The app read the board (`GET /api/boards/:key`, which carries `tags`) and kept
only some of its fields as the board's meta: `tags` was not among them (`fetchRole` in
`app/composables/useLiveBoard.ts`). So the editor's `tags` prop was always `meta?.tags ?? []`:
an empty list, and a new one on every render of the Board tab, which reset the editor's local
copy to empty whenever the tab re-rendered. Tags added in the session showed until then; the
write replaced the whole list with the local copy. Reproduced in `tests/app/boardMeta.test.ts`
(failing before the fix).

**The design now** (this overrules "every add or remove sends the whole list" above, for the
app's editor; the route is unchanged for a caller that sends no `base`):

- **The editor reads the tags itself and is handed none.** `GET /api/boards/:key/tags` →
  `{ tags }` (anyone who may read the board; `no-store`). Until it answers the editor is
  `loading`; if it fails, `failed` with a "Try again" button. In both the field is disabled and
  no suggestion is offered: "no tags" is only ever shown when the server said so. The tags are
  read again each time the Board tab comes on show. The state is `app/utils/tagEditor.ts`.
- **A write says what it was made from.** `PUT /api/boards/:id/tags` takes an optional `base`:
  the tags as the sender last read them. When the board's tags are no longer that list
  (compared cleaned and sorted, reserved tags included) nothing is written and the answer is
  `409 { error, tags }` with the list as it is, as a board write does with `baseRevision`. The
  editor always sends `base`. On a `409` it shows the server's list, redoes its one change (add
  this tag, remove that tag) on it, and sends once more; a second `409` stops with a message.
  An add that no longer fits in 5 is refused and nothing is dropped to make room.
- **Without `base` the list replaces whatever is there**, as before: a script, the CLI and the
  MCP tool `set_board_tags` send a whole list on purpose. An admin's reserved tag still
  survives an owner's write, with or without `base`.
- No column, no migration: the comparison is with the stored rows, in the same synchronous
  step as the write.

**The focus after Enter.** The field was disabled while a change was saved; a disabled field
loses the focus to the page, so the next letters were tool keys. The shortcut rule ("typing in
a field must never trigger a shortcut", `isTyping`) held: the keys no longer came from a
field. The field now stays enabled through a save (`tagFieldEnabled`), and the focus is put
back in it after an add (Enter, comma, a suggestion) and after a remove. The board page's own
key handler uses the same `isTyping` as the tools.

**Tested, and not.** By tests: the reproduction; the editor's states (loading and failed never
write; a known empty list does); add and remove; the list changed underneath (another tab, an
assistant, an admin's `featured`, a full list, a second change during the retry); the route's
`base` (200, 409, 422, the 404 of a share link) and the tags read; the typing guard for the
tag field. Not seen in a browser: the editor itself after these changes (no browser on the
machine that made them), so the focus staying in the field in Chrome is argued from the
cause, not observed.

## Any tag has a page (added 2026-12-04, browser test of 4 December)

**What was seen.** A board's public page links each of its tags to `/explore/tag/<tag>`. That
address was 404 until a *listed* board carried the tag, and no board is listed for its first
day (never, if hidden): every new board's tag links led to "Page not found".

**Now** (this overrules "a tag with no listable board is `404`" above):

- For any tag in its clean form, `/explore/tag/<tag>` is `200`: the browse frame, the heading,
  the filters, and "No boards tagged <tag> yet. A board appears here a day after its last
  change, once anyone with its link can view it and it has at least one part."
- That empty page is `noindex`, has no canonical address, and is never in the sitemap (which
  still lists only tags with a listable board). A tag's page with boards is indexable as before.
- It reveals nothing: the page is made from listable boards only, so it is byte for byte the
  same (but for the tag in the address) whether no board has the tag or only private, hidden,
  trashed or day-old boards do. `GET /api/explore?tag=` answers the same data.
- Still 404: what cannot be a tag (`/explore/tag/x`), a reserved tag (`featured`), a page
  number past the last (`?page=2` of an empty tag), and everything while the browse page is off.
- Cost: an invented tag is one indexed query that finds nothing, kept for a minute like any
  page; the kept answers are capped (`MAX_KEPT`) as before.

Tested: the data (`tests/server/explore.test.ts`), the middleware's status and headers
(`exploreFrame.test.ts`), and the built server's HTML for an unused tag against a private
board's, a hidden board's and a day-old board's tag, compared to the byte, with the sitemap
(`exploreRender.test.ts`).

## Review of pull request 15 (2026-12-04)

- **A browser's tags write must carry `base`.** A tab opened before the deploy runs the old
  editor and keeps sending "the tags I was shown, plus one" with no `base`, and it was shown
  none. `PUT /api/boards/:id/tags` without `base` is now refused when a browser sends it:
  `428 { "error": "Reload the page: this tab's editor is out of date. Nothing was changed, and
  the board still has its tags." }`, nothing written. The old editor shows a refusal's `error`
  in red under its field and keeps the text typed, so the person reads that sentence.
  A browser is, in public mode, a signed-in session (no token, no assistant connection). In
  local mode a script on this computer has no token either (the CLI, the stdio MCP server,
  curl), so there a browser is a request with an `Origin` header, which a browser sends with
  every `PUT` and those do not (Claude's call: the review asked for "local mode's own-computer
  user too", which taken alone would have broken `set_board_tags` on a local server). A token,
  a connection and a local script replace the whole list without `base`, as before; a new
  board's `tags` (`POST /api/boards`) need none. `server/utils/tags.ts` `tagsNeedBase`.
- **The editor's state is of one board** (`open(board)`). Found by the review: board A's
  write out, board B opened, B's read answered and was discarded, "Loading" for good. A late
  answer of the board before is now ignored and holds nothing up; a read set aside because a
  write of the same board was out is made again when the writes settle; a failed read is
  `failed`, with "Try again".
- **What is done during a save waits its turn.** A second add or remove while one was saving
  was dropped without a word. Changes now queue and are applied in order, each made from
  the list the one before left. The field is emptied when a tag is sent, so the next can be
  typed at once; an add that fails comes back into the field unless something else was typed,
  and its reason names the tag ("\"led\" was not added. …"). Backspace in an empty field still
  removes nothing while a save is under way: the chip it would remove is not the one the
  person sees last.
- **The regression test says what it is** (`tests/app/boardMeta.test.ts`): it cannot run on
  main (the function it reads was cut out by the fix), so it writes out main's editor state,
  drives it as the page did to show the loss, and holds today's pieces against the same steps;
  its comment says which line to revert to see it fail.
- **The sitemap's configured paths** are read as the router reads them and listed in that
  form, in plain characters only, and never under one of the app's own prefixes (`/explore`,
  on or off: the server lists its own; `/b/`, the dashboard, the API, sign-in).
- **`GET /pair` in public mode** is the not-found page only for a caller whose `Accept` names
  `text/html`; anything else keeps the API's `404 { "error": "not found" }`.
