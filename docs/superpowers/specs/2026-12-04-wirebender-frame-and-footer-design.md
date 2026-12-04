# WireBender: one frame for every page but the editor, and a place for a footer — design (short)

Date: 2026-12-04 · Status: **the owner's request of 2026-12-04, written up and built by Claude
on the branch `frame-and-footer`; not merged, not released, and not seen in a browser. The
calls at the end are not yet read by the owner.** Adds to "The browse pages in the app's
frame" of `2026-12-02-wirebender-tags-and-explore-design.md`.

## Intent

Since 2026-12-03 the browse pages are drawn in the app's frame (the sidebar) for everyone.
The other pages a person meets before and around the app (the start page, sign-in, setup,
pairing, an unknown address) were still bare cards in the middle of an empty window, and an
app that extends this one had its own pages in a third frame. Three frames for one site.

## The owner's request (2026-12-04)

Every page that is not the editor uses the sidebar layout, and an extending app can put its
footer under all of them. On that app's side the sidebar then loses the entries its footer
carries, the built-in "Help & docs" among them.

## What changes

1. **Every page but the board editor is in the dashboard layout**: `/`, `/login`, `/logout`,
   `/setup`, `/pair`, `/oauth/authorize`, `/account/deleted`, `/account/goodbye`, and the error
   page (`app/error.vue`, which names the layout itself: an error page is outside layouts
   otherwise). The `auth` layout is gone. `/b/<link>` keeps its full-screen frame, untouched.
   Each page keeps what it did: only what is around its card changed.
2. **A panel of the frame, `FramePanel`**, is what every page in the layout is made of (the
   board lists, the settings, the browse pages, and `FramePage`, the card pages). It ends its
   scrolling column with **`<SiteFooter />`**: a component that renders nothing in this app
   and that an extending app replaces by defining `app/components/SiteFooter.vue` itself.
3. **The cache headers are the layout's rule.** As the layout is rendered on the server it
   states who the page is drawn for (as before) and sets `Vary: Cookie` and
   `Cache-Control: private, no-store` (an account, local mode's own computer) or
   `private, no-cache` (a guest): `frameCacheHeaders` in `shared/dashboard.ts`. Any page in the
   layout gets them, an extending app's included; a page outside it gets none.
4. **The sidebar**: a guest has no "Sign in" entry on `/login` (nor an account waiting for its
   deletion on `/account/deleted`); a configured entry is the current page on its own page and
   under it; `wirebender.nav.help: false` takes "Help & docs" out (default: shown).
5. **The start page's intro is in the first HTML** for a guest (heading, text, the link to the
   browse page); the sign-in buttons join once `/api/me` names the providers. Signed in, it is
   still only passed through ("Loading…", now in the person's own sidebar).

## The safety properties of 0.4.1 and 0.4.2, on the new pages

- **The server still refuses a guest `/boards…` and `/settings…`**, before anything is drawn.
  The list of redirected prefixes did not change, and nothing was added to what a guest may open.
- **A page whose HTML differs by viewer says so to caches**: point 3. The middleware still
  sets the same headers for the account's pages and the browse pages (they also cover a
  redirect and an answer that is never rendered); the layout's rule is what covers every
  other page, without a list.
- **The guard test** (`tests/shared/dashboard.test.ts`) used to read "a page in the dashboard
  layout is under a redirected prefix, but for the two browse pages". The layout no longer
  means "needs an account", so the rule is now: a page that needs an account
  (`middleware: 'signed-in'`) is in the frame and under a redirected prefix, in every
  spelling; every page under such a prefix says it needs an account; and every other page in
  the frame is public and **named in the test, one by one**, so a new page cannot join the
  frame unnoticed. A second test holds "every page but the editor is in the frame, and is a
  frame panel".
- **The render test** (`tests/server/exploreRender.test.ts`, on the built server): for `/`,
  `/login`, `/setup`, an unknown address, `/pair` (public mode's 404) and `/explore`, a guest's
  HTML has no account entry, name, id or avatar, exactly one `<h1>`, a guest's cache headers
  and no cookie, and is byte for byte the same before and after a signed-in person asked for
  the page; the signed-in page has the account's sidebar and `private, no-store`. Sessions
  that are no valid sign-in (suspended, deleted, gone, forged, a token) get the guest's page.
  The board's page is still the same for everyone and carries nothing of the frame.
- **A device local mode has not paired** is sent to `/pair` from every page, as before, and
  the pairing page is drawn for it with a guest's sidebar: no Boards, Trash, Settings, search
  or account control. The server states `guest` for it (it is not trusted), `/api/me` refuses
  it, so the app never upgrades that sidebar. Checked on the built server from the machine's
  own network address.

## The error page in the frame

Sound, with two things to know:

- Nuxt renders the error page by asking the same server for `/__nuxt_error` from inside, a
  request the access middleware lets by unread. For the sidebar to be the asker's, that inner
  request now reads the session of the failed request (it carries its headers): public mode,
  a browser's cookie only, never a token, and it only reads (it ends or clears no session).
  Local mode cannot tell who asked (the inner request has no socket): the error page is first
  drawn with a guest's sidebar there, and the app puts the local one in after `/api/me`.
- If the frame itself is what failed, the error page fails with it and Nuxt's plain built-in
  error page is sent. Before, the bare card had less in it that could fail.

## Claude's calls (the owner can overrule any)

- **The footer is drawn by the page's panel, not by the layout file itself.** The scrolling
  area belongs to each page's panel (Nuxt UI's dashboard panel), so a footer "inside the
  scrolling area" has to be put there by the panel. The cost: an extending app's page must be
  a `FramePanel` to show the footer (README). The other way, one scroller in the layout
  around every page, would have changed how every existing page scrolls, unseen.
- **Overriding by component name** (`SiteFooter`), not by app config: a footer is markup.
- **`/oauth/authorize` moved too**, though the request's list did not name it: it was the
  last page in the old bare frame, and "all pages that are not the editor" covers it.
- **The card pages keep their card**, centred in the panel, with the page's name in the
  navbar as plain text (the one `<h1>` is the card's own).
- **A guest's page is `private, no-cache`, an account's `private, no-store`**, as on the
  browse pages. The start page and the sign-in page were cacheable by a shared cache before
  (no header); they are not any more, because they now differ by viewer.
- **Only exactly `help: false` hides "Help & docs".** Anything else keeps it.
- **No "Sign in" entry on `/account/deleted`** either: that session is signed in, and the
  page has its own Restore and Sign out. (Until `/api/me` loads, the first HTML still shows
  the entry there: the server states a guest.)
- **"Sign in" from a page other than a browse page does not come back to that page**, as
  before: after signing in you land on your boards.
- **The error page reads the session a second time** for one request (above), rather than
  drawing a guest's sidebar for a signed-in person and correcting it in the browser.

## Not done

- **Not seen in a browser** (none on the build machine): the card centred in the panel, the
  empty navbar of the card pages on a wide screen, the sidebar on a phone on the new pages.
- Local mode's error page starts with a guest's sidebar (above).
- `/logout` and `/account/deleted` have no `<h1>` while they work ("Signing out…", "Loading…"),
  as before.
