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
- A database column or migration (see "Later: a listed flag").
- Text in the picture (board name, part refs): see Claude's calls.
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

## Later: a "listed" flag (proposal, not built)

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
