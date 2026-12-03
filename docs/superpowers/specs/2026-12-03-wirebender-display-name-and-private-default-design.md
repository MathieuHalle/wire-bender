# WireBender: a public display name, and private by default for premium — design (short)

Date: 2026-12-03 · Status: **the owner's two decisions of 2026-12-03, written up and built by
Claude; the calls at the end are not yet read by the owner.** Changes §4, §5, §6, §7 and §9
of `2026-11-06-wirebender-service-design.md` (dated notes there) and adds to
`2026-11-29-wirebender-public-board-pages-design.md`.

## Intent

A board's public page said who owns it ("Viewing X by <name>", "Owner: <name>", the author
of each change), and that name is the account name the sign-in provider gave: with Google,
usually a person's real name. View links without a password are indexed by search engines.
Nobody chose to publish that name.

And every new board started as "anyone with the link can view", also in an account that may
have private boards: a premium account's draft was public (and, a day later, listed) until
its owner thought of Share.

## The owner's decisions (2026-12-03)

1. **A public display name.** An account has an optional display name the person chooses.
   People who are not collaborators on a board see only that name, and nothing about the
   owner when it is not set (the default). The provider's account name is never shown to the
   public.
2. **A premium account's new boards start private**, whatever makes them: the app, the API,
   an import, a fork or duplicate, or an assistant through MCP. Non-premium accounts cannot
   have private boards, so theirs keep starting as View.

## Goals

- One rule, in one function, for "what name does viewer V see for account A on board B";
  every surface asks it.
- No account name, avatar address, account id, token name or connection name in anything a
  view-only visitor can fetch: API answers, the live presence, the page's HTML, downloads.
- "Nothing" reads well: no dangling "by", no empty "Owner" line.
- Every creation path sets the visibility from the creator's account at that moment.

## Non-goals

- Unique display names, profile pages, or a name in any address. The display name is text
  to show, never an identifier.
- Rewriting stored history. A revision keeps the author text it was written with; the public
  is shown a mapping of it.
- Changing existing boards' visibility. No migration touches `boards.visibility`.
- Tags, the browse page's listing rules, the sitemap, the preview picture, the check: untouched.

## Anti-goals

- A surface that decides on its own what name to show (a second copy of the rule).
- A token or an assistant connection that can change who the account appears as.
- A board made private or public by a change of the premium flag (service spec §5 stands).

## 1. The display name

**Storage.** `users.display_name`, text, null by default (migration `0008`; every existing
account has none).

**The value** (`shared/displayName.ts`, `judgeDisplayName`, pure, tested):

- Unicode NFC; trimmed; a run of spaces becomes one space.
- 2 to 40 characters, counted in code points. Free text otherwise: accents, non-Latin
  scripts and emoji are fine.
- Refused (422, with the reason): control characters, line and paragraph breaks, lone
  surrogates, and invisible format characters (zero-width space, the bidirectional
  overrides), except the zero-width joiner and non-joiner inside a name, which Persian, Indic
  scripts and emoji sequences need.
- Refused: a name that imitates the app or a role in it. With case, spaces and punctuation
  ignored, the name may not be one of `wirebender`, `admin`, `administrator`, `moderator`,
  `support`, `staff`, `system`, `local`, `guest`, `visitor`, `anonymous`, `owner`, `theowner`,
  `collaborator`, `acollaborator`, `recovered`, and may not start with `wirebender`
  (`WireBender Team`). Look-alike letters from another script are not caught.
- Empty, or only spaces, or `null`: no display name.
- Not unique. It is escaped wherever it is shown (Vue text interpolation; JSON), and is in no
  URL, file name or header.

**Setting it.** Settings › Account has a "Public display name" field: "Shown to people who
look at your public boards. Leave empty to show nothing." and one more sentence: it is also
what a view-only visitor sees for you on someone else's board you work on or have open.
Saved with `PATCH /api/me` `{ "displayName": "…" | null }` (`name` and `displayName` may be
sent together; either alone is fine). `GET /api/me` carries `displayName`.

**Not with a token.** `PATCH /api/me` joins the routes a token or a connection may not use
(`TOKEN_DENIED` in `server/utils/access.ts`, 403 `Not allowed with a token.`; the route
checks again). That also stops a token renaming the account, which it could do until now:
both names are who the person appears as.

### Who sees what

`nameShown(viewer, account)` in `shared/displayName.ts` is the rule; `server/utils/whoSees.ts`
feeds it from the database (who asks, their role on the board, the account).

| Viewer on board B | sees for account A |
|---|---|
| A themself | A's account name |
| B's owner | A's account name (and avatar, in presence) |
| Signed in on B's **edit** link (may edit) | A's account name (and avatar, in presence) |
| Signed in on a **view** link | A's display name, or nothing |
| Signed out, on a view or an edit link | A's display name, or nothing |
| Crawlers, the page's HTML and metadata, the browse page, tag pages, the sitemap, the preview picture | no name at all (as before: none of these carried one; a test now holds them to it) |

An edit-link visitor is a collaborator the owner chose to let in: they work beside the
owner live, their changes are recorded under their name, and they see authors in the history
today. They keep seeing account names. A signed-out visitor on an edit link cannot edit and
is a view-only visitor until they sign in.

"Nothing", surface by surface:

| Surface | Collaborator | View-only visitor |
|---|---|---|
| `GET /api/boards/:key` `owner` | `{ name: <account name> }` | `{ name: <display name> }`, or `null` |
| The banner | "Viewing X by Ann Example." | "Viewing X by Ann K." or "Viewing X." |
| Board tab, "Owner" | the account name | the display name, or no Owner line |
| `GET …/revisions` `author`, the History tab, the Board tab's "Last change" | the stored text (`Claude · Ann Example`, `Local · iPad`, an imported name) | the author account's display name; without one, `The owner` for the board's owner and `A collaborator` for anyone else |
| An undo's summary (`undo of #4 by …`) | the stored author of #4 | the same mapping of #4's author |
| Presence (`/_ws/board`) | name and avatar as before; a token by its name | the display name, else `Guest`; never an avatar; a token as `A script or assistant` |
| "Shared with me" (`GET /api/boards?list=shared` `owner`) | on an edit link: the account name | on a view link: the display name, or `null` ("by …" left out) |
| Board with history (`GET …/bundle`) | stored authors | the same mapping as the revisions list |
| Board file (`…/download`), bench sheet, check, thumbnail, preview picture | no name in any of them (the format has no author field) | the same |

A revision's author is tied to an account by `revisions.author_id`. The public gets the
neutral word when there is no such tie: an imported revision (a name only), a revision by
several accounts at once, a `Recovered` revision, the local user's revisions on a board that
moved at setup (`Local · iPad` names a device), an account that is deleted or gone. A
revision made with a token or a connection is mapped the same way, by its account: the
token's or connection's name ("Claude on my laptop") was chosen privately and is never shown
to the public.

**Avatars.** The provider's avatar address identifies a person and makes the viewer's
browser call the provider. A view-only peer is never sent one.

**Presence, how.** The room keeps one awareness document, with the full names. What a peer is
sent is made per peer: a peer that may edit gets it as before; a view-only peer gets, for
each client id, `{ user: { name, color, kind? } }` and nothing else of the state, with the
name from the rule (two tabs of one account on a view link see each other's account name:
"A themself"). The owner and edit-link collaborators still see who is who, view-only
visitors included.

**The bundle.** A view-only visitor may still download the board with its history; the
authors in it are mapped as in the revisions list. Refusing the download would take away
something the page offers today (and that Fork does not replace: a fork has no history), and
dropping the author field would make a bundle that does not import. A mapped bundle imports
anywhere, and says what the public page says.

## 2. Private by default for premium accounts

`newBoardVisibility(who)` (`server/utils/boards.ts`): `private` for a signed-in premium
account, `view` for everyone else. The flag is the one read from the account's row for this
request, a token's and a connection's included.

| Creation path | Code | Non-premium | Premium | Local mode |
|---|---|---|---|---|
| New board (empty, preset) in the app, `POST /api/boards` | `createOrImport` | view | private | view, as before |
| Import a board file (the app, `wirebender import`, `{ board }`) | `createOrImport` | view | private | view |
| Import a bundle (`POST /api/boards/import-bundle`) | `importBundle` | view | private | view |
| Fork someone's board, duplicate one's own (`POST …/fork`) | `fork` | view | private | view |
| An assistant: MCP `create_board` (a token or a connection) | `POST /api/boards` | view | private | view |
| Account restore (`POST /api/me/restore`) | makes no board | — | — | — |

- A fork or a duplicate follows the forker's account, never the source: a premium account's
  duplicate of its own public board is private; a non-premium fork of anything is view.
- The three paths are the only places a board row is inserted (`createBoard` and
  `importBundle`); a test holds each to the rule for both kinds of account.
- A non-premium account cannot get a private board from any of them: `newBoardVisibility`
  is the only source of the value, and `PATCH …/sharing` refuses `private` as before.
- An account that loses premium keeps its private boards private (§5); its next new board is
  view.
- Local mode: no sharing exists; boards keep the stored value `view`, as before, and nothing
  about pairing changes. (When a local server becomes public, the setup hands the local
  boards to the first admin as they are, View: unchanged, and noted under "Left open".)
- Existing boards are not changed.

**Saying so.** The create answers carry `visibility` in public mode (`POST /api/boards`,
`…/fork`, `…/import-bundle`); MCP `create_board` describes it, so an assistant can tell the
person "this board is private" or "anyone with the link can view it, and it may appear in
search engines". In the app the board list already marks each board (View, Edit, Private);
`GET /api/boards/:id` now gives its owner `visibility`, and the board's Share button reads
"Private" with a padlock while the board is private.

## Claude's calls (the owner can overrule any)

- **Edit-link visitors see account names** (and avatars in presence), as collaborators.
- **A display name follows the account everywhere a view-only visitor would see it**, not
  only on the account's own boards: the changes it made on someone else's board, and its
  presence on a board it merely has open. The other choice (a mere onlooker is always
  `Guest`) hides more and needs a second rule.
- **Neutral words**: `The owner`, `A collaborator`, `Guest`, `A script or assistant`. The
  history keeps its author line for visitors rather than losing the column: who changed
  what still reads, by role.
- **Token and connection names are never shown to view-only visitors**, in history or presence.
- **The reserved list** above, and "may not start with `wirebender`". Short on purpose.
- **Invisible format characters are refused, not silently dropped**, so what is stored is
  what was typed; the two joiners are allowed.
- **`PATCH /api/me` is closed to tokens whole**, the account name with it.
- **The bundle is mapped, not refused**, for a view-only visitor.
- **`owner` is `null`**, not `{ name: "" }`, when there is nothing to show; "Shared with me"
  rows the same.
- **The admin's account list shows the display name** (an admin must be able to see a name
  that is shown to the public). There is no admin control to clear one; suspending the
  account is what exists.
- **`visibility` is in the owner's board read and in create answers**; in local mode the
  create answers leave it out (there is no sharing to describe).
- **Presence keeps the name it was given when the socket joined**, as the account name
  always did: a display name set or cleared shows from the peer's next connect. The API
  answers and the history follow at once.

## Left open

- A local server made public: the local boards become the first admin's, as View. Whether
  they should arrive private is a separate question (the admin is premium).
- A name already published by a search engine stays in its index until the page is crawled
  again; nothing here asks for a recrawl.

## Tested, and not

See "Tested" at the end of the build (filled in below once built).
