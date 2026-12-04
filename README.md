# WireBender

WireBender is a Nuxt app for planning hand-soldered perfboards: parts, trails and wires on a hole grid, checked with the same engine in the browser and on the command line. Findings are advisory only: check the board with a meter before powering it.

It also plans solderless breadboards (830, 400 and 170 holes, from "New board"): the clip strips and rails are built in, the board shows its printed row names (`a`–`j`, `+`, `-`), the pencil draws jumpers, and the check says when a part sits on one strip (a DIP chip not across the channel). And stripboards (Veroboard 95 × 127 and 64 × 95 mm, or any size with Holes: strips): the copper strips are built in, the Cut tool (C) cuts a strip at a hole, the check says where a strip joins two nets, or two pins of one part that has no nets yet (a chip set across the strips by hand), and proposes the holes to cut (with a Cut at … button), and the bench sheet starts with the list of cuts.

Some presets have not yet been checked against a real board: the four breadboards (the rails' `+` and `-` order, the row letters, where the rails are split), and the hole counts of the two Veroboards and of the 4 × 6 cm prototype board. "New board" says so under the menu, and the bench sheet of such a board opens with the same line: compare with your board before placing parts.

Parts can be placed by hand with the Place tool (A): pick one in the Edit tab (search, or the recent list), click a hole on the top side to put the copy there and again to place it (R or the arrows turn it, X flips it; a resistor, LED or capacitor takes lead a, then lead b along its row or column). It gets the next free ref (R3, U2…) and its pins start on no net. In Inspect, a click on a part opens its card: change its ref, value or label, or delete it (Delete key, Ctrl/Cmd+Z to undo).

Any board can have no-go zones, cutouts (a slot, a window, a hole for a pot shaft) and mounting holes (M2, M2.5, M3), drawn with the Block tool (B): two corner clicks for a zone or a cutout, one click for a mounting hole, a click on one to remove it. Holes under an opening are gone, holes round a mounting hole are blocked, the 2D and 3D views show them through the board, the check warns of a part over one, and the bench sheet lists what to drill and cut out first.

- **Design the board with your AI tool.** Connect Claude, Claude Code, or any AI tool that speaks MCP, to WireBender's MCP server: on a hosted server by its address, with nothing to install (see Connect an assistant below); any script can use the HTTP API with a token. The AI places parts and routes wires; you draw, fix and review alongside it.
- **The board page is the live preview.** Every change, from the AI, from you, or from a tablet beside you, shows up at once in every open copy: both sides, a 3D view, and the check's findings as you go. Every change is a revision you can undo or restore.
- **Then build it from the bench sheet.** One printable guide (true 1:1, or a single offline HTML file for a phone or iPad) takes you through the build: what to cut, strip, bend, place and solder, in order, with the meter test list to go through before you power it.

## Run it

```sh
pnpm install
pnpm start              # build, then run: http://localhost:3000
pnpm dev                # the dev server, while you change WireBender itself
WIREBENDER_DATA=/tmp/wb PORT=3002 pnpm dev   # a second server: its own port and data folder
```

For everyday use, run `pnpm start` (`PORT=3001 pnpm start` for another port). It builds WireBender, then runs the build in local mode, listening on the network like `pnpm dev`. Unlike the dev server, it does not rebuild when the code changes (a `git pull` or merge leaves it running the old version: stop it and run `pnpm start` again), and it shows nobody the project source.

`pnpm dev` runs in local mode and listens on the network (`--host`), so a tablet on the same Wi-Fi can open `http://<this computer's LAN address>:<port>`. Open the board list, import a `.wirebender.json` file or start a new board. Boards are live: every open copy updates as you edit, and a copy that loses the server goes read-only (`Reconnecting… editing is paused`) until it is back.

Check a board file from the terminal with `pnpm check path/to/board.wirebender.json`.

Dev-mode exposure: because of `--host`, the dev server shows the project source to anyone on your LAN. Board data files are blocked. Run it on networks you trust.

`WIREBENDER_BOARD` is gone: the app no longer reads or writes a board file. Boards live in the server's database; import and export files from the board list (or `GET /api/boards/:id/download`).

## Modes

WireBender runs in one of two modes, set by `WIREBENDER_MODE`:

- `local` (`pnpm dev`): you, on your computer and your paired devices. No accounts. This is everything above.
- `public` (`pnpm dev:public`): a server other people sign in to, with GitHub or Google. Loopback and paired devices are not trusted there, and the pairing routes answer `404`.

Any other value stops the server with `WIREBENDER_MODE must be local or public`.

## Public mode

Set these before you start:

| Variable | Meaning |
| --- | --- |
| `WIREBENDER_URL` | the address people use to reach this server, e.g. `https://wire.example.org`. Without it the server stops: `public mode needs WIREBENDER_URL, the address people use to reach this server` |
| `WIREBENDER_DATA` | the data folder, as above |
| `WIREBENDER_TRUST_PROXY` | behind a reverse proxy: its addresses or ranges, comma-separated (e.g. `192.168.213.2` or `10.0.0.0/8`). See below |
| `WIREBENDER_MAX_BOARDS` | optional: the most boards a non-premium account may own, not counting the trash (default `200`). See Limits |
| `WIREBENDER_MAX_STORAGE_MB` | optional: the most one account may store, in MB (default: no ceiling). See Limits |
| `WIREBENDER_MAX_STORAGE_MB_PREMIUM` | optional: a larger storage ceiling for premium accounts, in MB (default: the same as `WIREBENDER_MAX_STORAGE_MB`). See Limits |
| `WIREBENDER_PREVIEW_MARK` | optional: a short text, such as this server's address, drawn in the caption of the preview picture of boards whose owner is not premium (default: none). See Link previews and search engines |
| `WIREBENDER_EXPLORE` | optional: `on` gives this server a public browse page, `/explore`, where anyone can look through the boards that are public (default `off`: no such page). See The browse page |
| `WIREBENDER_REPORT_EMAIL` | optional: an address; public board pages and the browse page's cards then carry a "Report this board" link that writes to it (default: no link). See The browse page |
| `WIREBENDER_CONTACT_EMAIL` | optional: an address where people can write to whoever runs this server. It is shown with "This account is suspended." on the sign-in page. Unset, the report address above is used for that; with neither, no address is shown. Setting it does not turn the "Report this board" links on. Checked at start like the report address |
| `WIREBENDER_RATE_LIMIT`, `WIREBENDER_RATE_LIMIT_WRITES`, `WIREBENDER_RATE_LIMIT_SIGN_IN` | optional: API requests a minute per visitor address and per account (defaults `600`, `120`, `20`; `0` is off). See Limits |
| `NUXT_OAUTH_GITHUB_CLIENT_ID`, `NUXT_OAUTH_GITHUB_CLIENT_SECRET` | the GitHub sign-in |
| `NUXT_OAUTH_GOOGLE_CLIENT_ID`, `NUXT_OAUTH_GOOGLE_CLIENT_SECRET` | the Google sign-in |

You need at least one provider pair, or the server stops: `public mode needs a sign-in provider: set NUXT_OAUTH_GITHUB_CLIENT_ID and NUXT_OAUTH_GITHUB_CLIENT_SECRET, or the Google pair`.

**Behind a reverse proxy** (Caddy, nginx, a load balancer), every request comes from the proxy, so the per-address limits (the request rate limit, setup codes, password-link tries, bundle downloads for visitors) would lump all signed-out visitors together. Set `WIREBENDER_TRUST_PROXY` to the proxy's address: a request from it is counted by the visitor address it adds to `X-Forwarded-For` (the last entry that is not itself a listed proxy). A request from anywhere else is counted by its own address, whatever it sends. List only your proxies: anything listed can choose which address its requests count as. A wrong entry stops the server at start, naming it. Local mode never reads it. The Docker setup below sets it for you.

**Register the OAuth app** with each provider:

- GitHub: create an OAuth app. Homepage URL is `WIREBENDER_URL`; callback URL is `<WIREBENDER_URL>/auth/github`.
- Google: create an OAuth client (web application). Redirect URI is `<WIREBENDER_URL>/auth/google`.

**Never commit the client id or secret.** Keep them in a file outside the repo, or in an untracked env file (`.env` and `.env-*` are ignored by the repo). Then pass the file in:

```sh
# ~/wirebender.env
WIREBENDER_URL=https://wire.example.org
NUXT_OAUTH_GITHUB_CLIENT_ID=<your client id>
NUXT_OAUTH_GITHUB_CLIENT_SECRET=<your client secret>
```

```sh
pnpm dev:public --dotenv ~/wirebender.env
```

**Use https in a real deployment.** The session cookie is `Secure` only when `WIREBENDER_URL` is https (in local mode: when the request came over TLS). `NUXT_SESSION_COOKIE_SECURE` overrides this. If `WIREBENDER_URL` is `http://` on an address other than loopback, the server logs a warning at start, because anyone on the network path can read the cookie.

**Session secret.** Sessions are sealed with a secret, taken from the first of these that is set:

1. `NUXT_APP_SECRET`
2. `NUXT_SESSION_PASSWORD`
3. the file `<data>/session-secret`, which `pnpm dev:public` creates once (random, readable only by you)

`pnpm dev:public` sets it for you: before the server starts, it copies the first of these into `NUXT_APP_SECRET`, which is what nuxt-auth-utils seals sessions with. (`pnpm dev` is local mode, which has no sessions and needs no secret.) A production build in public mode must have `NUXT_APP_SECRET` set before it starts; nothing copies it there. If only `NUXT_SESSION_PASSWORD` or the file is set, the server refuses to start and names the fix, `NUXT_APP_SECRET="$NUXT_SESSION_PASSWORD"` or `NUXT_APP_SECRET=$(cat <data>/session-secret)`; start the server with that variable set. With none of the three, a production build writes no file: it refuses to start and says to set `NUXT_APP_SECRET` to the output of `openssl rand -hex 32`.

Whenever `NUXT_SESSION_PASSWORD` is set, nuxt-auth-utils logs that it "is not used anymore" and to set `NUXT_APP_SECRET` instead. Under `pnpm dev:public` this is harmless, because WireBender has copied it into `NUXT_APP_SECRET`. In a production build, set `NUXT_APP_SECRET` as the start-up message says.

### First admin

A public server with no admin prints a setup code in its log, `[wirebender] setup code: …`. Sign in, then enter the code at `/setup`. You become admin and premium, and every board owned by the built-in Local user (your local-mode boards) moves to you, with its history. **Moving from local to public:** those boards arrive **Private**, whatever they were before (you are premium from the same step), so nothing you drew at home is public because the server now is; open a board's Sharing tab to give it a link. Each restart prints a new code until an admin exists; the old one stops working. After 5 wrong codes from one address, it is refused for 10 minutes. Once the server has an admin, `/setup` says that setup is done and shows no form, to everyone; it never says who the admin is.

### Admin page

`/settings/admin` (Settings › Server Admin) lists the accounts. Each has a premium switch, an admin switch and a suspend button. A suspended account cannot sign in, its share links stop working (`404`), and its open boards disconnect until it is unsuspended. The person is told: the browser that was signed in is sent to the sign-in page, which says "This account is suspended." and, when the server has a contact address (`WIREBENDER_CONTACT_EMAIL`, else `WIREBENDER_REPORT_EMAIL`), where to write. This happens at their next page load, their next action on a page already open, or when they come back to its window. Only that browser is told; to anyone else the API's `401` and the sign-in page say nothing about the account.

Below the accounts, **A board in the public listings** takes a board's link or id and shows two switches. **Hidden from public listings** takes that one board out of the browse page, the tag pages, the tag counts and the sitemap, without touching its owner's account; the board's own page and link keep working exactly as before, and nothing tells its owner. **Featured** gives it the tag `featured` (see Tags). An admin signed in also has both on each card of `/explore`. Neither can be done with a token.

The admin switch makes another account an admin, with the same powers as you. The server always keeps one active (not deleted, not suspended) admin: the only admin can neither turn off their own admin switch nor delete their account, and is told `You are the only admin. Make another account admin first.` Turn on someone else's admin switch first.

## Sharing

Every board has a share link, `<WIREBENDER_URL>/b/<link id>`. The owner chooses who it admits in the board's **Sharing** tab (the **Share** button opens it):

- **View**: anyone with the link can look (both sides, 3D, findings, bench sheet, download). The board may appear in search engines (see below).
- **Edit**: signed-in visitors can edit live. A signed-out visitor can look, but must sign in to edit.
- **Private**: the link is off. Only the owner sees the board.

**What a new board starts as.** A premium account's new boards start **Private**, whatever makes them: New board, Import, a bundle, Fork, Duplicate, the API, or an assistant. The Share button reads **Private** with a padlock until the owner picks View or Edit. Any other account cannot have private boards, so its new boards start as **View**. A fork or a duplicate follows the account that makes it, not the board it copies. Boards that already exist are not changed, and neither is local mode, which has no sharing.

An optional link password is asked once per session. The owner can show it again in the Sharing tab: the server keeps it encrypted with the session secret, so a new secret means setting the password again to see it (the link keeps asking for the old one until then). Private and passwords need premium (`Premium is needed for private boards and link passwords.`). Losing premium keeps what is set; lowering visibility or removing a password is always allowed.

### Your name, and what visitors see

An account has two names, both in Settings › Account:

- **Name**: the account name. It comes from GitHub or Google when you first sign in (with Google it is usually your real name), and you can change it. Only you and the people who can **edit** a board with you see it: the board's owner, and signed-in visitors on an **Edit** link.
- **Public display name**: optional, empty to begin with. It is all that someone who can only **view** is shown of you. Leave it empty and nothing about you is shown. The rules:
  - 2 to 40 characters, any script, emoji too; not unique. It is stored in one Unicode form (NFKC), trimmed, with runs of spaces made one. Characters that render blank (odd spaces, Hangul fillers, the braille blank) count as spaces, so a name cannot be made of them.
  - No line breaks, control characters or invisible characters, and no stack of combining marks (at most 4 in a row, 20 in all).
  - Not a name a reader would take for the app or for a role in it: `WireBender` anywhere in the name; `Admin`, `Administrator`, `Moderator`, `Support` or `Staff` as a word in it; and, as the whole name, `System`, `Local`, `Guest`, `Visitor`, `Anonymous`, `Owner`, `Collaborator`, `Recovered`, `The owner`, `A collaborator`, `A script or assistant` (the words the app itself shows in place of a name). Case, spacing, accents and the common Cyrillic and Greek look-alike letters do not get one through (`Аdmin` with a Cyrillic А is refused). That look-alike check covers these reserved words only: two people may still pick names that look alike.
  - An admin can clear a display name in Settings › Server Admin (**Clear**), never set one.

| Who looks at a board | sees for an account |
| --- | --- |
| The account itself | its account name |
| The board's owner; a signed-in visitor on an **Edit** link | the account name, and in the presence bar the avatar |
| Anyone on a **View** link, signed in or not; a signed-out visitor on an **Edit** link | the public display name, or nothing |
| Search engines, link previews, the browse page, the sitemap | no name at all |

For a visitor who can only view, "nothing" reads like this: the banner says `Viewing <board>.` without `by …` (`Editing …` for a signed-in visitor on an Edit link); the Board tab has no Owner line; the history names each change by the author's display name, or `The owner` or `A collaborator`; the presence bar shows display names or `Guest`, never an avatar; a token or an assistant is `A script or assistant`, never the name you gave it; and a downloaded **Board with history** carries the same names as that history. The board file, the bench sheet and the preview picture never held a name. The stored history is not rewritten: the owner and editors still read every change under the name it was made with.

A token or an assistant cannot change either name (`PATCH /api/me` is `403` with a token).

Changing the settings disconnects everyone who joined by link; they reconnect and are checked again. **New link** gives the board a new link, and the old one stops working.

The Sharing tab also lists the signed-in people who opened the link: what the link gives them now, and when they last opened it, or **here now**. People who only had a link replaced by **New link** show greyed out as **old link**. Visitors who aren't signed in leave no trace. A signed-in visitor sees a line on the board saying the owner can see that they opened it.

### Link previews and search engines

A share link pasted into a forum or a chat shows the board's name, a one-line description (board type, size, the kinds of parts) and a layout drawing of it (`/api/boards/<link id>/preview.png`, 1200 × 630): seen from the parts side, with the strips and their cuts, the bottom side's wiring showing through, the parts drawn by kind with their references, and the board's name. The page itself carries the same text, the parts list and a link to the bench sheet without JavaScript. A link with a password shows a padlock and `Password-protected board`, nothing of the board; a private board's link is a `404`.

**A mark in the caption (optional).** With `WIREBENDER_PREVIEW_MARK` set to a short text, for example the server's address (`WIREBENDER_PREVIEW_MARK=wire.example.org`), that text is drawn at the right end of the picture's caption, after the board line, on the picture of every board whose owner is not a premium account. A premium account's boards have none, and neither have the padlock and the blank picture of a board too large to draw. Unset, which is the default, no picture has a mark. Local mode never draws it. The text may be 40 characters at most and may only hold characters the picture's font has (Latin letters, digits, punctuation, single spaces); anything else stops a public server at start, naming the setting. When an account becomes premium or stops being premium, its boards' pictures change at the next request (the mark is part of the picture's `ETag`); a copy a forum or a cache already holds stays until it asks again.

**A board anyone can view may appear in search engines.** A new board starts as **View**, so this holds for every board until its owner changes it. The page of a View link without a password can be indexed, and `/sitemap.xml` (named in `/robots.txt`) lists the server's start page (always: the list is never empty), the browse page when the server has one, and those pages, newest change first: `<WIREBENDER_URL>/b/<link id>` with the time of the board's last change, for boards that have at least one part, are not in the trash, whose owner is neither suspended nor deleted, and whose last change is at least 24 hours old: a board still being worked on, or a draft given up after a few minutes, is not listed, and every change starts the 24 hours again. The last change is the board's newest revision (an edit, an undo, a restore, a rename); opening a board, looking at it or changing its sharing is not one. Only the sitemap waits; the page itself can be indexed from the start by a search engine that is given its link. It holds at most 50,000 boards (past that, the ones changed longest ago are left out) and is made again every 5 minutes.

A private board and a link with a password do not appear: a private board's page is a `404`, and a password link's page is marked `noindex` and is not in the sitemap. An Edit link's page is `noindex` too, and never in the sitemap, so a search result never hands out a link that edits. Making a board private, giving its link a password or trashing it takes it out of the sitemap the server makes at once (a copy of `/sitemap.xml` a cache kept can be up to 5 minutes old) and its page stops being indexable at once; a search engine drops its copy when it next visits, which can take days. **New link** makes the address a search engine knows a `404`. WireBender's own browse page is off unless the server turns it on (see The browse page). `/robots.txt` keeps crawlers out of the API and the app's own pages; in local mode it keeps them out of everything, and there is no sitemap (`404`).

### Tags

A board can carry up to 5 tags: short words that say what it is (`fuzz`, `audio`, `power-supply`). Its owner sets them in the board's **Board** tab, which suggests tags as you type; they show in your board list and on the board's public page. A tag is 2 to 24 characters: lowercase letters a-z, digits and single hyphens. What you type is tidied (capitals, spaces and underscores), and what cannot be made a tag is refused with the reason. Tags are not part of the board file: changing them makes no revision, a bundle does not carry them, and a fork or a duplicate starts with none.

The tag `featured` is reserved: only an admin sets or removes it (in Settings › Server Admin or on `/explore`; in local mode you are the admin), never a token or a connected assistant. When you change your tags, a `featured` an admin put on the board stays.

### The browse page

Off by default: a server for one person or one team does not grow a public gallery by upgrading. With `WIREBENDER_EXPLORE=on`, `/explore` shows, to anyone, the boards an admin featured and then the most recent ones, as cards: the layout drawing, the name, the board's type and size, how many parts, and its tags. It can be filtered by board type (perfboard, stripboard, breadboard) and by tag; each tag has its own page, `/explore/tag/<tag>`. The pages read the same without JavaScript, can be indexed, and are in the sitemap. Any tag has a page: while no listed board carries it the page says so, is marked `noindex` and is not in the sitemap, and it reads the same whether no board has the tag or only boards that are not listed do (a private board's tags are not given away; a new board's tag links work from its first day). Links to `/explore` appear on the sign-in page, on a visitor's view of a board and in the sidebar.

A board is listed there exactly when it is in the sitemap: anyone with its link can view it without a password, it has at least one part, it is not in the trash, its last change is at least 24 hours old, and its owner is neither suspended nor deleted; and an admin has not hidden it (see Admin page). A card shows what the board's own page shows and nothing more: never the owner's name. Making a board private, giving its link a password, setting it to Edit, trashing it or changing it takes it out at once, and out of the sitemap the server hands out too; the pages and `GET /api/explore` are never kept by a shared cache. The tag `featured` has no page of its own: the featured boards are the first section of `/explore`.

With `WIREBENDER_REPORT_EMAIL` set to an address, every public board page and every card has a **Report this board** link, a `mailto:` to that address with the board's link in it. It works with or without the browse page. The server sends no email itself.

Local mode has no browse page, whatever the setting says: it has no public.

The browse pages are drawn in the app's own frame, for everyone: the sidebar of the board lists, with **Explore** as the current page. What the sidebar holds follows who is looking, and the server decides it before it sends the page, so it is right in the first HTML:

- **Signed in**: your sections as everywhere else (Boards, with My boards, Shared with me and Trash), then **Explore**, Settings last, and your account menu at the foot.
- **Not signed in** (a guest, a search engine; also an account that is suspended or deleted): only what needs no account. **Explore**, Help & docs, and a **Sign in** link at the foot that brings you back to the page you were on. No board list, no settings, no search, nothing of an account. `/boards` and `/settings` still send a guest to the sign-in page, as before.

The listing is the same for both. A page sent to a signed-in person leaves with `Cache-Control: private, no-store`, a guest's with `private, no-cache`, both with `Vary: Cookie`: no cache can hand one person's sidebar to another, and a guest's page sets no cookie. On a phone the sidebar opens from the button at the top of the page, as on every other page of the app. A visitor's view of a board (`/b/<link>`) keeps its own full-screen frame.

#### The frame and its footer

Every page but the board editor (`/b/<link>`) is drawn in that same frame: the board lists and the settings, the browse pages, and also the start page, `/login`, `/logout`, `/setup`, `/pair`, the consent page for an assistant (`/oauth/authorize`), the two pages of a deleted account, and the error page (an unknown address, a page that failed). What is said above about the browse pages holds for all of them:

- The sidebar is a signed-in person's or a guest's, decided by the server before it sends the page. On `/login` a guest has no **Sign in** entry (it would lead to the page being shown). A device that local mode has not paired yet sees the pairing page with a guest's sidebar: none of the owner's sections, no search, no account control.
- Any page drawn in the frame leaves with `Vary: Cookie` and `Cache-Control: private, no-store` (signed in, or local mode's own computer) or `private, no-cache` (a guest). This is the layout's own rule, applied as the page is rendered, not a list of addresses: a page that an extending app draws in the layout (`definePageMeta({ layout: 'dashboard' })`) gets it too, and a page outside the frame is not touched.
- A guest is still sent from `/boards` and `/settings` (and everything under them) to the sign-in page by the server, before anything is drawn. A page of your own that needs an account belongs under one of those two prefixes, with `middleware: 'signed-in'`.

**A footer under every page.** The frame has a place for a site footer: at the end of each page's scrolling column, so at the bottom of the window on a short page and after the content on a long one; never fixed over the page and never in the sidebar. This app has no footer and draws nothing there. An app that extends WireBender as a layer supplies one by defining a component with the same name as this app's empty one, `app/components/SiteFooter.vue`:

```vue
<!-- app/components/SiteFooter.vue in the extending app -->
<template>
  <footer class="border-t border-default px-4 py-6 text-sm text-muted sm:px-6">
    <NuxtLink to="/terms">Terms</NuxtLink>
  </footer>
</template>
```

Nuxt lets a component of the extending app replace the layer's component of the same name, so nothing is configured. The footer is in the server's HTML (real links for a search engine) and must be the same for every visitor: do not put anything about who is signed in into it. It then shows under every page of the frame, yours and this app's, the error page included; not on the board editor.

To get the footer (and the navbar with the button that opens the sidebar on a phone), a page of yours in the layout is a `FramePanel`, the panel every page of this app uses, with the slots `#header` and `#body`:

```vue
<script setup lang="ts">
definePageMeta({ layout: 'dashboard' })
</script>

<template>
  <FramePanel id="guides">
    <template #header>
      <UDashboardNavbar />
    </template>
    <template #body>
      <h1>Guides</h1>
    </template>
  </FramePanel>
</template>
```

`FramePage` is the same with a small card in the middle (what `/login` uses). A page that uses Nuxt UI's `UDashboardPanel` directly is still in the frame and gets the cache headers, but has no footer.

#### Adding your own entries to the sidebar

An app that extends WireBender as a [Nuxt layer](https://nuxt.com/docs/getting-started/layers) (`extends: ['./node_modules/wirebender']`) can add links to the sidebar without replacing the layout, in its own `app/app.config.ts`. Nuxt merges it with this app's (lists are joined, yours first):

```ts
export default defineAppConfig({
  wirebender: {
    nav: {
      // Under "Explore", for everyone: guests, signed-in people, local mode.
      main: [
        { label: 'Guides', to: '/guides', icon: 'i-lucide-book-open' },
        { label: 'Open source', to: 'https://github.com/WireBenderNetOrg/wire-bender' }
      ],
      // At the foot of the sidebar, under "Help & docs".
      foot: [
        { label: 'Terms', to: '/terms' },
        { label: 'Privacy', to: '/privacy' }
      ],
      // Optional: `false` takes the built-in "Help & docs" entry out of the foot.
      help: true
    }
  }
})
```

Each entry is `{ label, to, icon?, external? }`. `to` is a path of your site (`/guides`) or an `https://` address; an `https://` address, and an entry with `external: true`, opens in a new tab with `rel="noopener"` and says so to a screen reader. `icon` is the name of a [Lucide](https://lucide.dev/icons) icon as `i-lucide-<name>` (or `i-simple-icons-<name>`); without one the entry gets a plain one, since the collapsed sidebar shows icons only. The entries are ordinary links in the server's HTML, so a search engine follows them. At most 12 in each list. An entry that does not fit (no text label, a `to` that is anything else, such as `http:`, `javascript:` or `//other.site`) is left out without an error; a bad icon name is dropped and the entry kept. Empty by default. An entry of your site is shown as the current page on its own page and on the pages under it (`/guides/first-board` for `/guides`).

`help` is about the one entry this app puts at the foot itself, **Help & docs** (a link to this README). It shows unless your config says exactly `help: false`; any other value keeps it. Switch it off when your own footer or pages do that job. A copy you host yourself has no footer of its own, so the default keeps the entry.

#### Adding your own pages to the sitemap

The same app config takes the extending app's own public pages (its landing sections, terms, privacy, guides) for `/sitemap.xml`, as a list of paths of your site:

```ts
export default defineAppConfig({
  wirebender: {
    sitemap: ['/terms', '/privacy', '/guides', '/guides/first-board']
  }
})
```

`wirebender.sitemap` is a `string[]`. Each path is listed as `<WIREBENDER_URL><path>`, without a date, after the start page and the browse pages and before the boards. A path is read as the app's router reads it (lower case, percent-escapes decoded, no doubled or trailing slash) and listed in that form, so two spellings of a page are one entry. Only a plain path of this site is taken. Left out without an error: an `https://` address or `//other.site`; a path with a query, a `#fragment`, a `.` or `..` segment, or any character other than letters a-z, digits, `-`, `_`, `.`, `~` and `/`; anything that is not text; and a path under one of this app's own prefixes, which are the server's to list or nobody's (`/explore`, `/b/`, `/boards`, `/settings`, `/account`, `/api`, `/auth`, `/oauth`, `/mcp`, `/login`, `/logout`, `/pair`, `/setup`). `/boards-guide` or `/blog` are yours. At most 1000. Empty by default. Do not list a page that needs a sign-in. The server reads the app config when it makes the sitemap, so there is nothing to set in the environment.

Boards opened by someone else's link are listed under **Shared with me** (with the owner's name as that visitor may see it: see "Your name, and what visitors see"). Each row says what the link gives you now. A link that has a password you have not entered in this session shows as **Password-protected board** with no name and no owner, until you open it and enter the password; a link that no longer opens (made private, trashed, its owner gone) is not listed. A signed-in visitor can **Fork** a shared board into their own account, and the owner can **Duplicate** a board.

## Trash, deletion and limits

- Deleting a board moves it to the trash. After 30 days it is purged, with its history. **Restore** brings it back before that.
- **Delete for good** works only from the trash, and you must type the board's exact name.
- Deleting your account starts a 30-day wait. Sign in again within 30 days and choose **Restore** on the page it shows (`/account/deleted`) to keep it. After that the account and its boards are purged.
- A board can be up to 2 000 000 bytes, measured as it is stored (compact JSON). A board's own download is pretty-printed and so larger; a write body (import, `PUT`) may be up to 4 000 000 bytes, so any board that downloads imports again.
- 30 creates, imports or forks per minute per account in public mode, then `429`.

### Limits

Public mode only: local mode has no limits and reads none of these settings. Each is a whole number; a wrong value stops the server at start, naming the variable.

| Variable | Default | Limits |
| --- | --- | --- |
| `WIREBENDER_MAX_BOARDS` | `200` | the boards a non-premium account may own, not counting the trash. A premium account may own 2000, or this number if it is larger |
| `WIREBENDER_MAX_STORAGE_MB` | none | what one account may store, in MB (1 MB is 1 000 000 bytes), `1` or more. Premium accounts too, unless the next setting gives them more |
| `WIREBENDER_MAX_STORAGE_MB_PREMIUM` | the same as `WIREBENDER_MAX_STORAGE_MB` | what a premium account may store, in MB, `1` or more. The larger of the two numbers holds for premium accounts. Setting it without `WIREBENDER_MAX_STORAGE_MB` stops the server at start |
| `WIREBENDER_RATE_LIMIT` | `600` | `/api`, `/auth`, `/oauth` and `/mcp` requests a minute; `0` turns all three rate limits off |
| `WIREBENDER_RATE_LIMIT_WRITES` | `120` | of those, the writes (anything but `GET` and `HEAD`) a minute; `0` is off |
| `WIREBENDER_RATE_LIMIT_SIGN_IN` | `20` | `/auth` and `/oauth` requests (sign-in, an assistant connecting) a minute; `0` is off |

**Boards and storage.** An account at a limit keeps everything it has: it can still open, edit, undo, restore, export, trash and delete its boards. Only making one more board is refused, by every route that makes one (new, import, bundle import, duplicate, fork), with `403` and a message that says how to make room; My boards shows the same. This also holds for an account that ends up over a limit because the setting was lowered or its premium flag was removed.

- The board limit does not count the trash, so moving a board to the trash makes room. Restoring a board from the trash is refused while the account is at the limit.
- Storage is the size of every board the account owns plus every revision of them, each revision being a full copy of the board (compact JSON). Boards in the trash count until they are purged or deleted for good. As a guide, a board with about 30 parts and their wiring is around 11 kB, so 1 000 revisions of it are 11 MB; the database file is about 13 % larger than this figure. A new board must fit: an import whose history would pass the ceiling is refused whole.
- The storage ceiling is the one for the account's kind, non-premium or premium, as the account is now. For example `WIREBENDER_MAX_STORAGE_MB=50` with `WIREBENDER_MAX_STORAGE_MB_PREMIUM=1000` gives non-premium accounts 50 MB and premium accounts 1000 MB. An account that loses premium while it stores more than the smaller ceiling keeps everything; it makes no new board until it is under that ceiling.
- Editing is never refused, so the history of existing boards can grow past the ceiling. The ceiling stops new boards, not edits. A board's storage counts for its owner, also when someone else edits it through an edit link.
- `GET /api/me` shows where the caller stands (`limits`), and so does Settings › Account.

**Request rate.** Every `/api`, `/auth`, `/oauth` and `/mcp` request is counted for the visitor's address (an IPv6 address by its `/64`), and a signed-in or token request also for its account, with the same numbers; a token shares its account's allowance. Each allowance is for a minute and refills evenly, so a burst up to the whole of it passes. Past it the answer is `429 { "error": "Too many requests. Wait <n> seconds and try again." }` with a `Retry-After: <n>` header; a refused request uses none of the allowance. `/api/health`, the pages, static files and the live-editing socket are not counted. People who share one address (a school, a makerspace) share its allowance: raise the numbers there. So do the people of one hosted assistant: its requests to `/mcp` all come from the assistant's own servers, a few addresses for everyone, so a busy server needs higher numbers (the per-account count still holds each account). A call to `/mcp` counts once as a request, and the API call it makes counts as itself. Behind a reverse proxy, set `WIREBENDER_TRUST_PROXY` (above), or every visitor counts as the proxy. The counters are in memory and start empty after a restart.

## Data and backups

Everything is stored in `WIREBENDER_DATA` (default `./.data`, which git ignores):

- `wirebender.sqlite`: all boards, their revision history, the accounts and the paired devices.
- `backups/`: `pre-migration-<time>.sqlite` is written here before the server changes the database layout (a migration that fails is rolled back and the server refuses to start). `daily-<time>.sqlite` is an online snapshot taken at start and then once a day while the server runs, checked with `PRAGMA integrity_check` before older ones are pruned. The newest 14 daily snapshots are kept; `pre-migration-*` files are never pruned. Each copy needs twice the database's size free on the disk: a daily snapshot without that room is skipped, older ones are kept, and the log says `backup failed: not enough free disk space for a backup: <free> free, <needed> needed` (once a day). Without room for the `pre-migration` copy, the server does not start (`not enough free disk space to back up the database before upgrading it: ...`): free some space and start it again.
- `session-secret`: public mode only, made once by `pnpm dev:public` when no `NUXT_APP_SECRET` or `NUXT_SESSION_PASSWORD` is set. Anyone who has it can forge a session as any account: keep it private, including in your backups.

Revisions are never edited. They are deleted only with their board: when the trash is purged (30 days after the board was trashed, or with a purged account), or by **Delete for good**. To back up, stop the server and copy the whole data folder. To restore, put the folder back. Use `WIREBENDER_DATA=/some/folder pnpm dev` to keep experiments apart from your real boards.

One server per data folder: the server holds `<data>/wirebender.lock` while it runs, and a second server on the same folder refuses to start, naming the folder. So `PORT=3002 pnpm dev` without its own `WIREBENDER_DATA` will not start while another server uses `./.data`; give each server its own folder. A lock left by a server that crashed (its process is gone) is taken over, also in Docker, where the restarted server has the same pid as the one that was killed.

### Backups

Daily snapshots are in `<WIREBENDER_DATA>/backups/`, 14 kept. They live on the same disk as the database, so copy them off the machine:

```sh
rsync -a --include='daily-*.sqlite' --exclude='*' you@server:/path/to/data/backups/ ./wirebender-backups/
docker compose cp wirebender:/data/backups/. ./wirebender-backups
```

(Use your own data folder. The `docker compose` line runs in the folder with `compose.yaml`.) The snapshots hold the accounts too, so keep the copies private.

To restore, stop the server, then copy a snapshot over the database and delete the old `-wal` and `-shm` files beside it:

```sh
cp backups/daily-2026-11-09T03-00-00.000Z.sqlite wirebender.sqlite
rm -f wirebender.sqlite-wal wirebender.sqlite-shm
```

With Docker (named volume `wirebender-data`), restore a snapshot like this: stop the server, put the file in the volume, start it:

```sh
docker compose stop wirebender
docker compose run --rm --no-deps -v "$PWD/wirebender-backups:/restore:ro" --entrypoint sh wirebender -c \
  'cp /restore/daily-2026-11-09T03-00-00.000Z.sqlite /data/wirebender.sqlite && rm -f /data/wirebender.sqlite-wal /data/wirebender.sqlite-shm'
docker compose up -d
```

### Moving a board between servers (with history)

On the board list, a board's menu has **Board file** (the current board only) and **Board with history** (a `.wirebender.zip` holding every revision). The board page's **Board** tab (side panel) has both too, for anyone who can open the board, including through a share link; it also shows when the board was created and last changed, its size, what it was forked from, and lets the owner rename it. On the other server, **Import** accepts either file; a zip creates a new board with its history. Each file in the zip is checked against its checksum; a zip damaged on the way is refused (`This bundle is damaged: <file> does not match its checksum.`). Someone who can only view the board gets the zip with the authors as their history shows them (public display names, `The owner`, `A collaborator`), not the account names. Revisions that came from a zip show `(imported)` after the author in the History tab: the author is a name only, and Undo works across them. From a script: `GET /api/boards/:id/bundle` and `POST /api/boards/import-bundle` (raw zip body, `Content-Type: application/zip`), or the CLI below. Bundle downloads share the download-all limit below (6 a minute per account, or per address for a visitor on a view link; past it, `429 Too many exports. Wait a minute and try again.`).

### Download everything

Settings › Account has **Download all my boards**: one zip with a bundle per board (not the trashed ones). It is rate limited (6 a minute; the app shows a message when you hit it). Settings › Server Admin has **Download every board**, a server-wide zip that includes trashed boards. It is for moving boards, not a whole-server restore: each bundle imports as a new board owned by whoever imports it, and accounts, sharing and tokens are not in it. To restore a whole server, use a snapshot (see Backups).

## Self-host with Docker

The image runs the server in public mode. You need Docker with Compose, and a sign-in provider (see Public mode above). For a step-by-step setup on an AWS EC2 instance, see `docs/deploy/aws-ec2.md`.

```sh
cp .env.example .env
```

Edit `.env`: set `WIREBENDER_URL` to the address people will use (e.g. `https://wire.example.org`) and `WIREBENDER_DOMAIN` to its domain (`wire.example.org`), set `NUXT_APP_SECRET` to the output of `openssl rand -hex 32`, and fill in the GitHub pair, and uncomment the Google pair only if you use Google. With no sign-in pair or no secret, the server refuses to start and says why in its log. `.env` is ignored by the repo; never commit it. Then:

```sh
docker compose up -d
docker compose logs wirebender    # the setup code for the first admin is printed here
```

This starts two containers: Caddy, on ports 80 and 443, and WireBender behind it (see HTTPS with Caddy below). The domain's DNS must point at the machine, and ports 80 and 443 must be open, for Caddy to get the certificate. Register the OAuth app with these callback URLs, using your `WIREBENDER_URL`:

- GitHub: `<WIREBENDER_URL>/auth/github`
- Google: `<WIREBENDER_URL>/auth/google`

Then open `WIREBENDER_URL`, sign in and enter the setup code at `/setup` (see First admin).

The data (the database and the backups) is in the named volume `wirebender-data` (Compose prefixes it with the project name, by default the folder name), mounted at `/data`, so it survives `docker compose down` and upgrades. `docker compose down -v` deletes it. The session secret is in `.env`, not in the volume: back up `.env` too, or every session ends. The daily snapshots are in `/data/backups`: see Backups above for copying them off the machine and restoring one into the volume.

The container runs as uid 1000. To use a host folder instead of the named volume (`./data:/data`), make it writable by that user first: `mkdir data && sudo chown 1000:1000 data`.

`GET /api/health` answers `{ "ok": true, "mode": "public" }` without signing in, and 503 when the database does not respond; the image's healthcheck uses it.

**Upgrade:**

```sh
git pull && docker compose up -d --build
```

The server writes a `pre-migration-*` backup before it changes the database layout (see Data and backups).

### CI and releases

GitHub Actions runs `.github/workflows/ci.yml` on every push to `main` and every pull request: lint, typecheck, the app build, tests (one of them reads the pages the built server renders), and the Docker image build (not pushed).

A version tag publishes the image, for amd64 and arm64, after the same checks (`.github/workflows/release.yml`):

```sh
git tag v0.1.0 && git push origin v0.1.0
```

The image is `ghcr.io/<owner>/wire-bender`, tagged `0.1.0`, `0.1` and `latest` (a pre-release tag such as `v0.2.0-rc.1` does not move `latest`). The release workflow deploys nothing and needs no secrets.

### HTTPS with Caddy

Sign-in needs `https` in front of the server. `compose.yaml` runs Caddy for that, when `.env` has `COMPOSE_PROFILES=https` (as `.env.example` does). Caddy reads `Caddyfile` (one site, `WIREBENDER_DOMAIN`), gets and renews the certificate, and passes the live-editing WebSockets through. Its certificates are kept in the `caddy-data` volume.

- WireBender's port 3000 is published on `127.0.0.1` only: reachable from the machine itself (for a quick check), never from the internet. Docker's published ports bypass the host firewall (ufw, firewalld), so keep it that way.
- The two containers share a network, `192.168.213.0/24`, where Caddy always has `192.168.213.2`, and `WIREBENDER_TRUST_PROXY` is set to that address (see Behind a reverse proxy, above). If that range clashes with a network the machine reaches (a cloud VPC, a VPN, the office network), set `WIREBENDER_NET` in `.env` to other first three numbers, e.g. `WIREBENDER_NET=10.213.84`: the range and both addresses follow.
- **On your own computer**, leave `COMPOSE_PROFILES` and `WIREBENDER_DOMAIN` out of `.env` and set `WIREBENDER_URL=http://localhost:3000`: only WireBender starts, on `http://localhost:3000`, with no ports 80 or 443. GitHub and Google accept `http://localhost` callbacks.
- **With your own proxy** (a Caddy or nginx already on the machine, or a load balancer), leave `COMPOSE_PROFILES` out, point the proxy at `localhost:3000`, and set `WIREBENDER_TRUST_PROXY` in `.env` to the address its requests come from (as WireBender sees it inside Docker, usually the network's gateway, e.g. `192.168.213.1`).

## Pair a device

Requests from this computer (`localhost`) are trusted. Any other device must pair once:

1. On this computer, open Settings › Devices and choose **Pair a device**. It shows a 6-digit code and a QR code.
2. On the tablet, open the address shown (`http://<LAN address>:<port>/pair`), enter the code and a name for the device. The code works once and expires after 10 minutes; after 5 wrong tries from one address it is refused for a while.
3. The tablet now lists the boards and edits live. Its edits are recorded as `Local · <device name>`.

The **Paired devices** list on the same page shows them; **Unpair** makes the device's next request fail with `401`.

## API

JSON over HTTP, for the app and for scripts (Claude reads and writes boards this way). In local mode callers must be trusted or paired; in public mode they must be signed in (a script signs in with a token, see Tokens). A foreign `Origin` or `Host` is refused.

| Route | Does |
| --- | --- |
| `GET /api/boards?list=mine\|shared\|trash` | list your boards (`id`, `name`, `head`, `visibility`, `hasPassword`, `tags`, ...; `mine` by default), those in the trash, or those shared with you (`key`, `name`, `owner`, `role`, `lastOpened`; `role` is `view`, `edit` or `locked`, decided as `GET /api/boards/:id` would for you now; `owner` is the owner's account name when you can edit, their public display name when you can only view, or `null`; a `locked` row (a link password not entered in this session; always with a token) has `name: null` and `owner: null`) |
| `POST /api/boards` | `{ "board": <board json> }` imports; `{ "name", "cols", "rows", "type", "shape"?, "copper"? }` creates an empty board (`shape`: round or cut corners, as in the board file; `copper: "strips"`: a stripboard, a strip along every row), or `{ "name", "preset" }` one from a preset (`proto-4x6`, `proto-5x7`, `proto-7x9`, `chogori-22004515`, the breadboards `bb-830` (split rails), `bb-830-full`, `bb-400`, `bb-170`, and the stripboards `vero-95x127`, `vero-64x95`); answers `{ id, head, visibility }` (`visibility` is what the new board starts as: `private` in a premium account, `view` in any other; left out in local mode, which has no sharing), with a `note` when the preset has not yet been checked against a real board (the breadboards, the two stripboards and `proto-4x6`: what to compare with yours). An imported board is held to the write rules below; `"lenient": true` beside `board` skips them (the app's Import button and `wirebender import` send it) |
| `POST /api/boards` with `"tags": [...]` | any of the three, plus the new board's tags, by the rules of `PUT .../tags` below; a refused list makes no board |
| `POST /api/boards/import-bundle` | a bundle zip as the raw body (`Content-Type: application/zip`, up to 50 MB) becomes a new board with its history, `201 { id, name, head, revisions, visibility }` (signed in; counts toward the board limits and the create rate; `visibility` as for `POST /api/boards`) |
| `GET /api/boards/:id` | `{ id, name, head, board, role, signInToEdit, owner, visibility?, tags, forkedFrom }`. `id` is the key you asked with; `role` is `owner`, `edit` or `view`; `owner` is `{ name }` or `null`: the owner's account name for the owner and for an `edit` role, their public display name for a `view` role, `null` when they chose none; `visibility` (`view`, `edit` or `private`) is given to the owner only; `signInToEdit` is true for a signed-out visitor on an edit link; `forkedFrom` is `{ key, name }` of the board this one was forked from, for its owner while they can still open that board by the link they forked it through, else `null` |
| `PUT /api/boards/:id` | `{ "board": <board json>, "baseRevision"?: n }`, answers `{ revision }`; `409` with `{ current }` if `baseRevision` is not the head; `422 { errors }` for a board the format or the write rules below refuse (and `{ revision, warnings }` when the stored board already had such a problem). Only the owner's PUT can change the name; anyone else's keeps it |
| `PATCH /api/boards/:id` | `{ "name" }` renames (owner) |
| `PUT /api/boards/:id/tags` | `{ "tags": ["fuzz", "audio"] }` replaces the board's whole tag list, answers `{ tags }` (owner, by board id; a token may). Up to 5 tags, tidied as typed; `422 { errors }` names what is not a tag. The reserved tag `featured` is an admin's: adding it is `403` unless you are an admin signed in (never with a token), and one an admin put on the board stays whatever list you send. Makes no revision. Optional `"base": [...]`: the board's tags as you last read them; when the board's tags are no longer that list, nothing is written and the answer is `409 { error, tags }` with the list as it is (redo your change on it and send it again with that list as `base`). The app's tag editor always sends `base`, so it cannot replace tags it never showed. With a token or a connected assistant (and, in local mode, from a script on this computer: a request with no `Origin` header), a list without `base` replaces whatever is there. From a browser (a signed-in session; in local mode a request that has an `Origin`) `base` is required: without it the answer is `428 { error }`, "Reload the page: this tab's editor is out of date…", and nothing is written, so a tab left open from before 0.4.3 cannot replace a board's tags |
| `GET /api/boards/:id/tags` | `{ tags }`: the board's tags alone, for anyone who may read the board (they are in `GET /api/boards/:id` too) |
| `GET /api/tags` | `?prefix=fu`: tags to suggest, `{ tags: [{ tag, count }] }`, at most 12: the most used among public listed boards (`count`), then your own, then a built-in list (signed in) |
| `GET /api/explore` | `?type=perfboard\|stripboard\|breadboard`, `?tag=`, `?page=`: what `/explore` shows, `{ featured, boards, next, tags, ... }`, each board as `{ path, name, boardLine, kind, partCount, tags, image, featured }`. No sign-in. `404` unless the server has `WIREBENDER_EXPLORE=on`, and for what is not a tag or a reserved tag (a tag no listed board carries answers an empty `boards`); `Cache-Control: no-store` |
| `DELETE /api/boards/:id` | `{ "confirm": <the board's exact name> }` deletes a board in the trash for good, with its history (owner) |
| `GET /api/boards/:id/check` | `{ statsLine, stats, notes?, findings, advisory }`: the summary, then the findings as in the findings panel; `notes` says when a check has nothing to go on (no adjacency rule) |
| `GET /api/boards/:id/bench` | bench sheet (HTML); `?flip=lr` (default) or `tb` turns the bottom overviews over left-right or top-bottom, anything else is 422. `?format=text` is the sheet as plain text without its drawings (cuts, placement with every pin's hole, wires with cut lengths, meter tests), `?format=json` its data with that text as `text` |
| `GET /api/boards/:id/download` | the board as a `.wirebender.json` file |
| `GET /api/boards/:id/bundle` | the board with its whole history as `<name>.wirebender.zip`, its authors as `.../revisions` gives them to the asker (view; one at a time and 6 a minute with the other exports, per account or per address, then `429`) |
| `GET /api/boards/:id/thumbnail` | an SVG of the top side, for the board lists |
| `GET /api/boards/:id/preview.png` | the board as a layout drawing, a 1200 × 630 PNG, for link previews (a padlock for a link whose password is not entered); the `x-wirebender-preview` header says which picture it is: `board`, `locked`, or `plain` (a board too large to draw) |
| `GET /api/boards/:id/revisions` | history, newest first: `n`, `createdAt`, `author`, `how`, `target`, `summary`, `imported`. For the owner and an `edit` role, `author` is the text the change was stored with (`Ann`, `Claude · Ann`); for a `view` role it is the author's public display name, or `The owner` or `A collaborator`, and never a token's name |
| `GET /api/boards/:id/revisions/:n` | the board as it was at revision `n` |
| `POST /api/boards/:id/revisions/:n/restore` | makes revision `n` the board again, as a new revision |
| `POST /api/boards/:id/undo` | undo the last change (`409` with `{ reason }` if there is nothing to undo) |
| `POST /api/boards/:id/redo` | redo the last undone change (`409` with `{ reason }` if there is nothing to redo) |
| `POST /api/boards/:id/fork` | a copy in your account, `{ id, visibility }` (`visibility` as for `POST /api/boards`: your account decides, not the board copied; signed in; on your own board it is a duplicate named `<name> (copy)`) |
| `POST /api/boards/:id/trash` | moves the board to the trash, `{ trashedAt }` (owner) |
| `POST /api/boards/:id/untrash` | brings it back, `{ trashedAt: null }` (owner) |
| `GET /api/boards/:id/sharing` | `{ visibility, hasPassword, link, canUsePremium, people }` (owner, public mode) |
| `GET /api/boards/:id/sharing/password` | the link password, `{ password }`; `null` with none, or when it was set before passwords were kept (owner, public mode) |
| `PATCH /api/boards/:id/sharing` | `{ "visibility"?: "view"\|"edit"\|"private", "password"?: string\|null }`; answers like the GET (owner, public mode) |
| `POST /api/boards/:id/sharing/regenerate` | a new share link, `{ link }`; the old one stops working (owner, public mode) |
| `POST /api/links/:linkId/unlock` | `{ "password" }` opens a password link for this session (public mode; 5 wrong tries per address per 10 minutes, then `429`) |
| `GET /api/parts` | the parts that can be placed. No query: every family (name, category, ref prefix, footprint ids, pins). `?search=` (words: `8 pin dip`, `resistor`, `7805`) and `?category=` narrow it: up to four matching footprints come back in full, more as families. `?footprint=<id>` is one footprint in full: pin names in order, and for each rotation the pin offsets from `at`, the holes under the body and the room it needs; `404` with the nearest ids for an unknown one |
| `GET /api/format` | the board format in short (`reference`, Markdown), every field with its values and whether it is required (`fields`, made from the schema), and one small complete board (`example`, `exampleNotes`); `?schema=1` adds the JSON Schema |
| `GET /api/me` | `{ mode, user, limits, providers, explore, reportEmail, contactEmail, setupOpen }` (`explore`: this server has the browse page; `reportEmail`: where "Report this board" writes, or `null`; `contactEmail`: where to write to whoever runs the server, or `null`; `setupOpen`: a public server with no admin yet, so `/setup` takes the setup code; plus `ended: "suspended"` for the browser whose session ended because its account was suspended): who is signed in (`id`, `name`, `displayName`, `avatar`, `isAdmin`, `isPremium`, `providers`, `deletedAt`, `isOnlyAdmin`), or `user: null`; `limits` is `{ boards: { count, limit }, storage: { usedBytes, limitBytes } }` (`limit` is `null` in local mode, `storage` is `null` when the server sets no ceiling), or `null` signed out |
| `PATCH /api/me` | `{ "name"?, "displayName"? }`: `name` is your account name (1 to 60 characters), `displayName` your public display name (2 to 40 characters; `null` or `""` for none); `422 { errors }` changes nothing. Answers like `GET /api/me`. Not with a token |
| `DELETE /api/me` | deletes your account, restorable for 30 days, and signs you out (public mode; `409` for the only admin) |
| `POST /api/me/restore` | restores your deleted account after signing in again (public mode) |
| `GET /api/me/export` | `wirebender-boards-<date>.zip`, a bundle per board of yours, not the trashed ones (signed in; one at a time and 6 a minute, then `429`) |
| `POST /api/setup` | `{ "code" }` the setup code from the log, `{ ok, admin }` (public mode, until an admin exists; see First admin) |
| `GET /api/admin/users` | every account (`id`, `name`, `displayName`, `providers`, `boards`, `isPremium`, `isAdmin`, `suspendedAt`, `deletedAt`, ...) (admin) |
| `PATCH /api/admin/users/:id` | `{ "premium"?, "suspended"?, "admin"? }`, each `true` or `false`, and `"displayName": null` to clear the account's public display name (an admin cannot set one); any other key or value is `422` (admin) |
| `GET /api/admin/boards/:key` | a board by its link id or board id: `{ key, name, hidden, tags }` (admin; not with a token) |
| `PATCH /api/admin/boards/:key` | `{ "hidden"?: true\|false, "tags"?: ["featured"] }`: hides the board from every public listing or shows it again; `tags` is the reserved tags it should carry (any other tag is `422`: those are its owner's). Answers like the GET (admin; not with a token) |
| `GET /api/admin/export` | `wirebender-server-<date>.zip`, a bundle of every board of every account, trashed ones too, as `<owner>/<board>.wirebender.zip` (admin; not with a token) |
| `POST /api/pair/start` | this computer only: a new pairing code, `{ code, expiresAt, url }` (local mode) |
| `POST /api/pair` | `{ "code", "name" }` pairs the calling device (the one call an unpaired device may make); sets its cookie (local mode) |
| `GET /api/devices` | the paired devices (`id`, `name`, `createdAt`, `lastSeen`) (local mode) |
| `DELETE /api/devices/:id` | unpairs a device (local mode) |
| `GET /api/devices/me` | the calling device: `{ name, paired }` (local mode) |
| `GET /api/tokens` | your tokens (`id`, `name`, `prefix`, `createdAt`, `lastUsedAt`), never the token itself |
| `POST /api/tokens` | `{ "name" }` makes a token; answers `201 { id, name, prefix, token }`, the only time `token` is shown (up to 20 tokens) |
| `DELETE /api/tokens/:id` | revokes one of your tokens, `204` |
| `GET /api/connections` | the assistants you connected (`id`, `name`, `client`, `createdAt`, `lastUsedAt`), never a token (browser session only) |
| `DELETE /api/connections/:id` | disconnects one, `204`; it stops working at once (browser session only) |
| `POST /mcp` | the MCP server over HTTP (see Connect an assistant); not under `/api` |
| `GET /api/health` | `{ ok: true, mode }` without signing in, or `503 { ok: false }` when the database does not respond; `HEAD` works too |

Sign-in starts at `/auth/github` or `/auth/google`, and `/_ws/board/:id` is the live board's WebSocket (y-websocket protocol; a message over 4,000,000 bytes, a presence update over 8 KB, or a change that makes the board larger than 2,000,000 bytes is refused; only the owner's changes may rename the board). In public mode nuxt-auth-utils also answers `GET` and `DELETE /api/_auth/session` (sign out); any other `/api` path is `404`.

`:id` is a key: a board id (owner only) or a share link id. A role limits what a key can do: `PUT`, undo, redo and restore need edit; rename, tags, trash, sharing and the link need the owner.

Send a token as `Authorization: Bearer <token>`. Every API write is its own revision (`how: api`) and shows live in open tabs. Writes from this computer (loopback, e.g. `curl` or Claude) are recorded as `Local · This computer`; a paired device's as `Local · <device name>`; a token's as `<token name> · <user name>` (`<token name> · Local` in local mode).

To change a board safely while others may be editing it, `GET` it first and `PUT` with `"baseRevision"` set to the `head` from that `GET`. A `409` means someone changed it in between (live edits still being grouped count). `PUT` answers `{ current }`, the head now; undo, redo and restore answer `{ reason }`. Read the board again, redo the change on it, and send that with the new head; never retry the old body.

**Write rules.** A board written through the API (`PUT`, and `POST /api/boards` with a `board`) must name every pin of every part, by a name its footprint has (`GET /api/parts`), with a net or `null`; no pin may land outside the hole grid; and a class named by a net or a rule must be in `netClasses`. Otherwise the answer is `422 { "errors": [...] }`, each line with the path, the bad value and what is allowed, for example `parts[0].pins: "VCC" is not a pin of U1 (dip8). Its pins are 1, 2, 3, 4, 5, 6, 7, 8.` An unknown footprint id names the nearest ids. A board stored before these rules still opens and edits; a `PUT` lets through a problem the stored board already has (listed as `warnings`) and refuses only a new one, pin by pin: naming some of the pins such a board left out is accepted. Rotation is clockwise seen from the top, about the part's `at` hole.

Settings › Connections (`/settings/connections`) lists these routes and the errors.

The board file itself, and the bundle zip, are described in [docs/format/wirebender-1.md](docs/format/wirebender-1.md), with a [JSON Schema](docs/format/wirebender-1.schema.json) (regenerate it with `pnpm schema`) and [example boards](docs/format/examples/).

## Tokens

A token lets a script or an AI client use the API as you. Make one in Settings › Connections (**Tokens**, `/settings/connections`): give it a name, copy it at once, it is shown only that one time. A token starts with `wb_`; keep it private and never commit it. You can have 20. **Revoke** stops it at once, and closes its open live connections.

- In local mode a token can be made only on this computer, not from a paired device (`403`, `Create tokens on this computer.`): a token made on a tablet would outlive unpairing it. A paired device can still list and revoke tokens.
- Send it as `Authorization: Bearer <token>`. It acts as its owner, with that owner's access to boards and share links.
- In public mode a script needs a token. In local mode this computer is trusted, so a token is optional; with one, the change has a named author, `<token name> · Local`.
- While a token works on a board, open copies show it in the presence bar with a robot icon.
- History shows `<token name> · <user name>` to the owner and to people who can edit; a visitor who can only view sees neither name (see Sharing). An undo or redo reads `undo of #N by <author>` (or `redo of ...`), naming the author of change `#N`.

A token cannot (`403`, `Not allowed with a token.`):

- manage tokens, or delete, restore or sign out of your account (`/api/me`), or change its name or public display name (`PATCH /api/me`);
- approve, list or disconnect assistants (`/api/connections`, `/api/oauth/*`, `/oauth/*`);
- delete a board for good, read or change its sharing, or make a new share link;
- use `/api/admin`, `POST /api/setup`, `/auth/*` or `/api/_auth/*`;
- pair or manage devices (`/api/pair`, `/api/devices`);
- unlock a password link;
- set or remove the reserved tag `featured`, or hide a board from the public listings (`PUT .../tags` answers `403` with its own message; a board's other tags a token may set).

Do those in the app.

## CLI import and pull

Besides `check` and `export`, the CLI can talk to a running server:

```sh
pnpm wirebender import board.wirebender.json [--url http://localhost:3000] [--token wb_...]
pnpm wirebender pull <board> -o board.wirebender.json [--force] [--url ...] [--token ...]
pnpm wirebender import board.wirebender.zip      # a board with its history
pnpm wirebender pull <board> --bundle [-o board.wirebender.zip] [--force]
```

`--url` defaults to `$WIREBENDER_SERVER`, then `http://localhost:3000`; `--token` to `$WIREBENDER_TOKEN`. `import` checks the file, creates a board and prints its address. `pull` saves a board (an id or share link id) to a file; it will not replace an existing file without `--force`. A file ending `.zip` is a board bundle: `import` checks it locally (a bad one exits `2` without calling the server) and prints `imported <name> (<n> revisions) → <url>/b/<id>`. `pull --bundle` saves the board with its full history; `-o` defaults to `<board>.wirebender.zip`, and `--force` works as before. Exit codes: `0` done, `1` the server refused (its message is printed), `2` bad usage, a bad board file, or an existing output file.

## Connect an assistant (MCP by URL)

A server in public mode is also an MCP server, at `<its address>/mcp`. In Claude: **Settings › Connectors › Add custom connector**, paste the address, choose **Connect**, sign in to WireBender and choose **Connect** on the page that names the assistant. Other assistants that take a remote MCP server (ChatGPT's connectors, Claude Code) use the same address. Settings › Connections shows the address and these steps, and lists the assistants you connected, each with **Disconnect**.

- The assistant acts as you with a token's limits (the list under Tokens), on all your boards. Its changes are in each board's history under its name (`Claude · <your name>`), and you can undo them.
- The tools are those of the stdio server below, from the same definition (`shared/mcpServer.ts`); each has a title and says whether it only reads or changes a board. Each tool call is an ordinary API call.
- An assistant needs nothing but the tools: the server's instructions and each tool's description give the order (`list_parts`, `get_format`, `get_board` or `create_board`, `replace_board`, `check_board`, `get_board_picture`, `get_bench_sheet`), and a refused write says what is allowed.
- Sign-in is OAuth 2.1 with PKCE, found from the `401` that `/mcp` answers without a token: `/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server`, then `POST /oauth/register` (dynamic client registration) or a Client ID Metadata Document, the consent page `/oauth/authorize`, `POST /oauth/token` and `POST /oauth/revoke`. Access tokens last an hour; the refresh token lasts 60 days from its last use and is replaced at each use. Only hashes are stored.
- A personal token works on `/mcp` too: `claude mcp add --transport http wirebender <address>/mcp --header "Authorization: Bearer wb_..."` (without `--header`, Claude Code signs in in the browser).
- `/mcp` answers one request with one JSON answer: no session, no stream (`GET` is `405`). A program running in a web page on another site cannot call it.
- In local mode there is no sign-in and no OAuth: `/mcp` works from this computer and paired devices as the API does, and an assistant on the web cannot reach it.
- Behind a reverse proxy nothing more is needed than what the app already needs; `WIREBENDER_URL` must be the address people (and assistants) use, with no path.

Check results are advisory only. Check the board with a meter before powering it.

## MCP server for Claude Code (stdio)

`pnpm wirebender mcp` is the same MCP server on stdio. Its tools follow the editing rules under API (`get_board`, then `replace_board` with `baseRevision`). The order of work (list the parts, read the format, read or create the board, replace it with the base revision, check, look at the picture, read the bench sheet) is in the server's `instructions`, which a client gets when it connects, here and on `/mcp`; each tool's description says what that tool does:

| Tool | Does | API call |
| --- | --- | --- |
| `list_parts` | the parts library: footprint ids, pin names, pin offsets for each rotation, the room a part needs (read-only) | `GET /api/parts` |
| `get_format` | the board format in short, with an example board; `schema: true` adds the JSON Schema (read-only) | `GET /api/format` |
| `list_boards`, `get_board`, `list_revisions`, `get_revision` | read boards and their history; a board comes with its `tags` (read-only) | the `GET` routes |
| `check_board` | the check: the summary, then the findings; harmless adjacency cautions are counted, and listed with `harmless: true` (read-only) | `GET .../check` |
| `get_board_picture` | the board's top side as a PNG image, the same picture as `preview.png` (caption mark included, when the server draws one); a sentence, not a picture, for a link whose password is not entered or a board too large to draw (read-only) | `GET .../preview.png` |
| `get_bench_sheet` | the bench sheet as text (read-only) | `GET .../bench?format=json` |
| `create_board` | a new board, `{ id, head, visibility }` (`private` in a premium account, else `view`: the assistant is asked to tell the person which): a whole board file (`data`), a `name` and a `preset`, or a `name` with `cols`, `rows`, `type` and an optional `shape` and `copper`; optionally `tags` | `POST /api/boards` |
| `replace_board` | the whole board as one revision, with `baseRevision` | `PUT /api/boards/:id` |
| `undo`, `redo`, `restore_revision` | as the routes | the `POST` routes |
| `set_board_tags` | the board's whole tag list, replaced (up to 5; never the reserved `featured`, which is the admin's). Not a revision | `PUT .../tags` |
| `rename_board`, `trash_board` | rename a board; move it to the trash (the person brings it back in the app; there is no tool to delete for good) | `PATCH /api/boards/:id`, `POST .../trash` |

Register it with Claude Code. Replace `wb_...` with your token, and `/path/to/wire-bender` with this folder (`--silent` is required, or pnpm's own output breaks the protocol):

```sh
claude mcp add wirebender --env WIREBENDER_SERVER=http://localhost:3000 --env WIREBENDER_TOKEN=wb_... -- pnpm --silent --dir /path/to/wire-bender wirebender mcp
```

For a server on another port or address, change `WIREBENDER_SERVER` (or add `--url <server>` after `mcp`; `--token <token>` works too). In local mode you can leave out `WIREBENDER_TOKEN`; in public mode it is required.
