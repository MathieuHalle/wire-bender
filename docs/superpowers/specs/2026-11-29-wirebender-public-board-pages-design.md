# WireBender: public board pages — design (short)

## Intent

The owner wants a shared board link to be the standard way the DIY community shows a board: a
link that opens anywhere, reads well when pasted into a forum or a chat, and can be found by a
search engine once someone has linked to it.

Today (checked 2026-11-29): `/b/<key>` server-renders the app shell with the title `WireBender`
and the words `Loading board…`; it sets no description, canonical URL, Open Graph or Twitter
tags; the only picture is `GET /api/boards/:key/thumbnail`, an SVG (link previews do not show
SVG); there is no `robots.txt`.

## Goals

- **Link metadata** on `/b/<linkId>`, rendered on the server, for a board anyone with the link
  may view: `<title>`, description, canonical URL, Open Graph and Twitter-card tags, a preview
  image.
- **Readable without JavaScript**: the server-rendered page carries the board's name, a text
  summary, its parts list, the preview picture and a link to the bench sheet.
- **`GET /api/boards/:key/preview.png`**: the board's top side, 1200 × 630, drawn on the server
  from the existing SVG. Same access rules as the thumbnail.
- **`/robots.txt`** served by the app.
- **No leak**: a private board, a trashed board, a board id asked for by a stranger and a link
  whose password has not been entered put nothing of the board in the page, its metadata or
  the image. Tests say exactly that.

## Non-goals

- A sitemap, a gallery, a search, or any listing of users' boards (service spec §2). Public
  still means "anyone with the link".
  *(Changed 2026-12-01: there is a sitemap, and view links are indexed. See "Indexing and the
  sitemap". A gallery or search inside WireBender stays a non-goal.)*
  *(Changed 2026-12-02: a browse page, `/explore`, and tag pages exist on a server that sets
  `WIREBENDER_EXPLORE=on`. See `2026-12-02-wirebender-tags-and-explore-design.md`. Search stays a non-goal.)*
- A database column or migration (see "Later: a listed flag").
  *(Changed 2026-12-02: migration 0007 adds columns for the listings; same note.)*
- Text in the picture (board name, part refs): see Claude's calls.
  *(Changed 2026-12-01: the picture is a layout drawing with labels, the board's name and the
  bottom side's wiring, drawn with a bundled font. See
  `2026-12-01-wirebender-preview-picture-design.md`.)*
- Structured data (JSON-LD), per-revision pictures, a picture of the bottom side.

## Anti-goals

- Metadata, HTML or pixels of a board the asker may not view.
- A second place that decides access: the page's metadata and the picture go through
  `access()` in `server/utils/boardAccess.ts`, like every board route.
- A claim about safety in the description. It says what the board is made of, never that it
  works or is safe to power. (It is not a finding, so it does not carry the meter line; the
  bench sheet it links to does.)

## How

**The summary** is pure logic in `core/boardSummary.ts`: `boardSummary(board)` gives the board
line (`Two-sided perfboard, 24 × 18 holes (61 × 46 mm)`), the count of each kind of part (from
the footprint: resistor, diode, LED, capacitor, DIP chip, pin header, …), the parts list
(`R1: resistor, 10k`) and one description sentence:

> Two-sided perfboard, 24 × 18 holes (61 × 46 mm), with 12 parts: 4 resistors, 2 LEDs, 1 DIP
> chip and 5 more. 6 copper trails and 3 wires. Planned with WireBender.

**What a page request may show** is decided once per `GET /b/<key>` on the server
(`server/utils/boardPage.ts`, called by a small middleware that runs after the access
middleware and leaves the result on the request), and read by the page with `useState`, so the
HTML and the hydrated page agree and no board data is fetched over HTTP during rendering.

| Asked for | Title | Description, Open Graph, picture, HTML summary | Robots | Status |
|---|---|---|---|---|
| View link, no password | the board's name | yes | indexable | 200 |
| Edit link, no password | the board's name | yes | `noindex` | 200 |
| Link with a password, not entered | `Password-protected board` | neutral text; the picture is a padlock | `noindex` | 200 |
| Link with a password, entered in this session | the board's name | none | `noindex` | 200 |
| The owner, by board id (and local mode) | the board's name | none | `noindex` | 200 |
| Unknown key, private or trashed link, someone else's board id | `Board not found` | none | `noindex` | 404 |

The canonical URL and the picture's URL are built from `WIREBENDER_URL` and the link id, never
from the request's `Host`, and never hold the board id. The picture's URL carries `?v=<head>`
so a chat that cached an old picture fetches the new one.

**The picture** (`server/utils/preview.ts`): `boardOverviewSvg(board, 'top')` with its `<text>`
elements removed, centred on a 1200 × 630 plain background, turned into a PNG by
`@resvg/resvg-js` (prebuilt binaries for linux x64 and arm64, glibc and musl, from the npm
registry; no system library). It is rendered off the main thread (`renderAsync`), kept in
memory by a hash of the board (the newest 64), and answered with an `ETag`; `If-None-Match`
gets `304` without rendering. `HEAD` is answered like `GET`. A link without a password is `Cache-Control: public,
max-age=300`; everything else `private, no-cache`.

**robots.txt** (`server/routes/robots.txt.ts`): in public mode it allows pages and
`/api/boards/*/preview.png` (Twitter and Facebook will not show a picture `robots.txt` blocks)
and disallows `/api/`, `/auth/`, `/_ws/`, `/settings`, `/account`, `/boards`, `/login`,
`/logout`, `/pair` and `/setup`. In local mode it disallows everything. No `Sitemap` line.
*(Changed 2026-12-01: public mode ends with `Sitemap: <WIREBENDER_URL>/sitemap.xml`.)*

*(Added 2026-12-02.)* The server-rendered summary of a board anyone may view also carries
its **tags** (links to their pages when the server has the browse page) and, when
`WIREBENDER_REPORT_EMAIL` is set, a **Report this board** `mailto:` link. Both are in
`BoardPageInfo` (`tags`, `explore`, `report`), decided by the same access step; a locked,
named or missing page has neither.

## Names on a public page (owner, 2026-12-03)

The page's own HTML and metadata never named the owner, and still do not. Once the board is
live, the app showed "Viewing X by <account name>", an Owner line and the authors of the
history to anyone with the link. Since 2026-12-03 a visitor who can only view is shown the
public display name each account chose, or nothing; see
`2026-12-03-wirebender-display-name-and-private-default-design.md`. A premium account's new
boards also start Private, so they have no public page until their owner shares them.

## Indexing and the sitemap (owner, 2026-12-01)

The owner's decision: "Every public board will be indexed so they show up on search engines."
It overrules service spec §13 ("Public = unlisted: viewable by link, never listed or
searchable"), that spec's non-goal about search, and the 2026-11-30 ruling below that turned
indexing off. The `INDEX_VIEW_LINKS` constant is gone: there is no switch.

**Indexable** (no `noindex`): the page of a board whose link gives **View** and has no
password, asked for by its link id. The table above is in force again as written. Everything
else is `noindex` as before: an edit link (a search result must never hand out a link that
edits), a link with a password (entered or not), a board id address, a private, trashed or
unknown board (404), and every in-app page.

**`/sitemap.xml`** (`server/utils/sitemap.ts`, `server/routes/sitemap.xml.ts`), public mode
only (local mode: 404, and `robots.txt` disallows everything there). It lists
`<WIREBENDER_URL>/b/<link id>` with `<lastmod>` (the board's `updatedAt`, which a sharing
change does not move) for every board where all of this holds:

- the link gives View (`visibility = 'view'`) and has no password;
- the board is not in the trash;
- its owner's account exists and is neither suspended nor deleted (a deletion waiting out its
  30 days counts as deleted, as it does for the link itself);
- it has at least one part. The test is on the stored text: boards are stored as compact JSON
  with one `parts` key, so a board without parts holds exactly `"parts":[]` and SQLite's
  `instr` finds it without parsing a board or handing one to JavaScript. A board with trails
  or wires but no part counts as empty. Were a board ever stored in another spelling, it
  would be listed although empty, never the reverse. An empty board's page is still
  indexable when someone links to it; it is only left out of the sitemap.
- *(Added 2026-12-02, 0.3.1.)* its last change (`updatedAt`, the `<lastmod>`) is at least
  24 hours old (`SITEMAP_QUIET_MS` in `server/utils/sitemap.ts`). The first day of real use
  showed why: an assistant's drafts and abandoned attempts were listed for search engines
  minutes after they were made. Every change starts the wait again, so a board edited daily
  is listed only once it rests for a day; a sharing change does not move `updatedAt`, so
  making a settled board private and public again does not make it wait. Only the listing
  waits: the page of a new board is indexable as before (the owner did not ask to change
  that), so a link someone posts can still be found. The clock is a parameter
  (`sitemapEntries(db, limit, now)`, `sitemap(db, base, now)`), as in the tests.
- *(Corrected 2026-12-02, review of pull request 9.)* **The last change is the head revision's
  time** (`revisions.created_at` where `n = boards.head`), for the quiet day, the order and
  `<lastmod>` alike; not `boards.updated_at`, as written above and in the first version of
  this change. `updated_at` is "last saved": a live room saves when its last peer leaves, so a
  visitor who only looked, or an API call that opened the room, moved it. A board looked at
  daily would never have been listed, and `<lastmod>` said when someone last opened it (wrong
  since the sitemap exists). Every real change makes a revision with the server's clock
  (edit, undo, redo, restore, rename, fork, import: an imported bundle's old revisions keep
  their dates but its head is the `import` revision, made now). `updated_at` itself is left
  as it is: the board list sorts by it and shows it, and that is its only other reader
  (limits, trash, purge and backups do not read it; the board page shows no modified time).
  Still one query: each board row reaches its head revision through the revisions table's
  primary key (`board_id`, `n`); SQLite's plan is `SEARCH r USING INDEX
  sqlite_autoindex_revisions_1 (board_id=? AND n=?)`, pinned by a test. The sort is on the
  joined column, as it was on an unindexed one before.

- *(Changed 2026-12-02, tags and explore.)* **The rule is now `listable()` in
  `server/utils/listable.ts`**, shared with the browse page and the tag pages so they cannot
  drift from the sitemap. It is the list above with three changes of how, and one of what:
  - *what*: a board **the admin has hidden** (`boards.hidden_at`) is left out. Its page is
    indexable as before; only listings drop it.
  - "at least one part" reads `boards.part_count > 0`, a column written with every save, not
    a search of the stored text.
  - "the head revision's time" reads `boards.changed_at`, a copy of that time written in the
    transaction that makes the revision (`createBoard`, `commitRevision`, bundle import).
    Nothing else writes it: a save without a revision, a sharing change and a tag change leave
    it alone, so everything said above about `updated_at` still holds. Rows from before
    migration 0007 are filled at the next start.
  - the query no longer joins `revisions`: it reads the boards in order from the partial index
    `boards_listing_idx` (`SEARCH boards USING INDEX boards_listing_idx (changed_at<?)`, no
    sort), each owner by primary key. A test pins that plan in place of the old one. Ties in
    time are ordered by board id (never emitted) instead of link id.
- *(Added 2026-12-02.)* With `WIREBENDER_EXPLORE=on` the sitemap lists, before the boards,
  `<WIREBENDER_URL>/explore` (once any board is listable) and `/explore/tag/<tag>` for every
  tag at least one listable board carries, each with the newest last change among its boards
  as `<lastmod>`. They count toward the 50,000. `robots.txt` is unchanged: no `Disallow` is a
  prefix of `/explore`.

Newest change first, at most 50,000 (the protocol's limit for one file). **Past 50,000 the
boards changed longest ago are left out** of the sitemap; their pages stay indexable. A
sitemap index with several files is the next step when a server gets there. It is one query
(boards joined to their owners), kept in memory for 5 minutes and sent with
`Cache-Control: public, max-age=300`.

**View and edit links are one address.** A board has one link id and one visibility
(`boards.link_id`, `boards.visibility`), not a link per role. The sitemap query reads only
rows whose visibility is `view` and selects only the link id and the last change, so it can
emit neither an edit link nor a board id. But a view link that was indexed becomes an edit
link, at the same address, when its owner picks Edit: from then its page is `noindex` and it
is out of the sitemap, and a search engine drops it at its next visit. Until then the search
result leads to a page where a signed-in visitor can edit. "New link" ends that at once.

**Dropping out.** Making a board private, giving the link a password, setting it to Edit,
trashing it, or its owner being suspended or deleted: the page answers as it did before this
change (404 or `noindex`) from the next request, and the board leaves the sitemap at the
next refresh (5 minutes at most, plus 5 for a cache that kept the file).
*(Changed 2026-12-02, review of pull request 10: the server's kept sitemap is forgotten by
every change that takes a board out of the listable set (`resetListings()`), so the board is
out of the next answer at once; only a cache that kept the file, `max-age=300`, can still
hold it.)*

**Every board starts indexable.** A new board's visibility is `view` (the schema's default)
and Private and passwords need premium, so a free account's boards with a part are all in
the sitemap, shared or not, including boards made before this change. *(2026-12-02: once
they have rested for 24 hours; see the list above.)* The Sharing tab says
so: View reads "Anyone with the link can look, check and download. The board may appear in
search engines.", and under the choices: "A board anyone can view may appear in search
engines. A private board or a link with a password does not."

**The "listed" flag below is no longer needed for this**: it was the owner's consent per
board, and the owner decided for all public boards. No column, no migration.

## Later: a "listed" flag (proposal, not built)

*(2026-12-01: not needed for the sitemap any more; see "Indexing and the sitemap". Kept as
written, in case a gallery ever wants per-board consent.)*

*(2026-12-02: the gallery came (`2026-12-02-wirebender-tags-and-explore-design.md`) and the owner did not ask for
per-board consent: the browse page lists what the sitemap lists. What exists instead is the
reverse switch, the admin's `hidden_at`, and the server-wide setting. This proposal stays
unbuilt.)*

A sitemap or a gallery needs the owner's consent per board, because "public" was promised as
"anyone with the link". Proposal:

- `boards.listed` (integer 0/1, default 0), set by the owner in the sharing dialog: "Show this
  board in WireBender's public list and sitemap". Only offered while the board is a view or
  edit link without a password; making the board private or adding a password clears it.
- `PATCH /api/boards/:id/sharing` takes `{ "listed": boolean }`; a token cannot set it (it
  widens who can find a board, like the rest of sharing).
- `/sitemap.xml` and any gallery read only `listed = 1` boards of active owners, by link id.
- Regenerating the link keeps `listed` (the new link takes the old one's place).
- Until then nothing lists boards. It needs a migration; the `remote-mcp` branch owns the only
  new one for now.

## Claude's calls (the owner can overrule any)

- **View links are indexable; this changes service spec §13** ("Public = unlisted: viewable by
  link, never listed or searchable"). The brief asks for boards a search engine can find once
  someone links to them, so a view link without a password carries no `noindex`. Nothing lists
  boards, so a link nobody posted stays unfindable. One constant
  (`INDEX_VIEW_LINKS` in `server/utils/boardPage.ts`) turns it back to `noindex` everywhere.
  Boards shared before this change become indexable too: the owner may prefer `noindex` by
  default until the "listed" flag exists.
  **Overruled (owner, 2026-11-30): the constant is `false`.** Every board page is `noindex`
  until the "listed" flag exists; service spec §13 stands.
  **Overruled again (owner, 2026-12-01): every public board is indexed.** View links are
  indexable, there is a sitemap, and the constant is removed. See "Indexing and the sitemap".
- **Edit links are never indexable**: a search result would hand every signed-in stranger a
  link that edits the board. They still get a title, description and picture for chats.
- **A board id never gets link metadata**, even for its owner: only the owner can open that
  address, so there is nothing to preview, and the id stays out of every tag.
- **An unknown or private board answers 404** on the page (it was 200 with "Nothing to show."),
  so search engines drop a link that was made private. The page still loads for people.
- **A password link says it is password-protected** in its title and preview (the API already
  tells 401 from 404). Its name, parts and picture stay out, even after this session unlocked
  it, except the tab's title.
- **The picture has no text**: 1200 × 630, the top side on a light grey-green background, no
  board name, part refs or logo. The Docker image has no fonts; bundling one adds a font file
  and its licence. The name is in the title beside the picture in every link preview.
  *(Changed 2026-12-01: overruled by `2026-12-01-wirebender-preview-picture-design.md`. One
  font file is bundled, with its licence; the padlock and the plain picture still hold no text.)*
- **The description** names the board type, size in holes and mm, the number of parts and the
  six most common kinds, and counts trails and wires. It leaves out the owner's name (it would
  put a person's name in search results) and the check's findings (advisory only: a preview
  must not read as "this board passes").
- **The parts list in the HTML** stops at 200 parts ("and N more"); refs, values and labels
  are shown as the owner typed them.
- **The picture is cached 5 minutes by anyone** for a link without a password, so a board made
  private can still be served from a cache for up to 5 minutes (chat apps keep their own copy
  for longer whatever we send).
- **A board over 20 000 holes gets a plain placeholder picture**, not a drawing: the endpoint
  is open to anyone with the link.
- **The route is `/api/boards/:key/preview.png`**, beside the thumbnail, with a `robots.txt`
  `Allow` line, not a page-level `/b/:key/preview.png`.

## Left to the builder

- The background colour and margins of the picture; the padlock drawing.
- Where the summary sits in the page before the live board has loaded.
- Tests: the summary text; the page info for each row of the table; the picture's access,
  cache headers and `304`; `robots.txt` in both modes.
