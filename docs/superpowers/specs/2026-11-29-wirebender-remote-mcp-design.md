# WireBender: connect an assistant by URL (remote MCP) — design

Date: 2026-11-29 · Status: **draft by Claude, not yet read by the owner.** Adds to §9 of
`2026-11-06-wirebender-service-design.md`; nothing there is replaced.

## Intent

Today the MCP server is a command (`pnpm wirebender mcp`): clone the repo, make a token,
edit a config file. The owner's goal: someone using claude.ai, ChatGPT or another assistant
adds the hosted server's URL as a custom connector, signs in in the browser, and their AI
can list, read, replace and check their boards.

Phase gate (owner's words): **a new user connects an assistant and gets a checked board
without touching a terminal.**

## Goals

- `POST /mcp` on the app server: MCP over Streamable HTTP, with the same ten tools as the
  stdio command, from one definition.
- The sign-in MCP asks of a remote server: OAuth 2.1 with PKCE, with the two discovery
  documents, so the assistant finds everything from the URL alone.
- The person signs in with the account sign-in that exists (GitHub or Google), sees a
  page naming the assistant, and approves.
- What the assistant gets is a **connection**: it can do exactly what a personal token can
  (service spec §9), shows in Settings › Connections with **Disconnect**, and its revisions
  carry its name ("Claude · Ann").
- Every tool has a title and says whether it only reads or changes a board (Claude's
  connector directory asks for both).
- Settings › Connections opens with "Connect your AI": the URL and the steps for Claude.
  Tokens, the API and the stdio command stay below, for scripts and Claude Code.

## Non-goals

- Scopes finer than "what a token can do" (read-only connections, one board only).
- A listing in Claude's or ChatGPT's connector directory (the server is built to pass their
  rules; submitting it is the owner's).
- Browser-based MCP clients calling from another site (no CORS headers; see Claude's calls).
- MCP resources, prompts, server-sent notifications, or sessions: tools only, one request
  one answer.
- OAuth sign-in *for WireBender accounts* by this server (no "Sign in with WireBender").

## Anti-goals

- A connection that can do anything a personal token cannot (service spec §2: delete an
  account, delete a board for good, widen who can see a board, make or revoke tokens or
  connections).
- A second copy of the tool logic, or of the access rules: a tool call is an ordinary API
  call, checked by the same middleware and routes as any other.
- An assistant approved without the person seeing its name and where it sends them back.
- A token, code or secret stored readable, logged, or put in a URL other than the one
  redirect the protocol requires (the code).
- The server fetching an address inside its own network because a stranger asked.

## How it works

### The MCP endpoint

- `shared/mcpServer.ts` holds `createMcpServer(call)` (moved from `cli/mcp.ts`, which keeps
  the stdio runner). Each tool gets `title` and `annotations`.
- `POST /mcp` (`server/routes/mcp.ts`) builds one server per request (stateless, JSON
  answers, no session id) on the SDK's `WebStandardStreamableHTTPServerTransport`. `GET`
  and `DELETE /mcp` answer 405.
- A tool's API call is sent **through the server's own request handler, in process**, with
  the caller's `Authorization` header, so the access middleware and the routes decide as
  for any request. No socket, no second port.
- Who may call it: **public mode**, only a request with a bearer token (a connection's
  access token, or a personal `wb_` token: Claude Code can use `--header`). Anything else
  is `401` with `WWW-Authenticate: Bearer resource_metadata="…"`, which is how a client
  learns where to sign in. **Local mode**: whoever the server already trusts (this
  computer, a paired device, a personal token). There is no OAuth in local mode: there are
  no accounts to sign in to, and the OAuth routes are 404.

| Tool | Title | Kind |
|---|---|---|
| `list_boards`, `get_board`, `check_board`, `list_revisions`, `get_revision` | List boards, Read a board, Check a board, List revisions, Read a revision | read-only |
| `create_board` | Create a board | writes, not destructive |
| `replace_board`, `undo`, `redo`, `restore_revision` | Replace a board, Undo, Redo, Restore a revision | writes, destructive (they change the current board; history keeps the old one) |

### Sign-in (public mode)

| Route | What |
|---|---|
| `GET /.well-known/oauth-protected-resource` (and `…/mcp`) | RFC 9728: the resource is `<WIREBENDER_URL>/mcp`, the authorization server is `<WIREBENDER_URL>` |
| `GET /.well-known/oauth-authorization-server` | RFC 8414: the endpoints below, `S256` only, `client_id_metadata_document_supported: true` |
| `POST /oauth/register` | Dynamic client registration (RFC 7591) |
| `/oauth/authorize` | The consent **page** (Nuxt). It asks `GET /api/oauth/request` what is being asked, and `POST /api/oauth/consent` to approve or refuse |
| `POST /oauth/token` | `authorization_code` (with `code_verifier`) and `refresh_token` |
| `POST /oauth/revoke` | RFC 7009: the assistant gives a token back; the connection ends |

- **Which client.** Both ways the MCP spec names: a **Client ID Metadata Document** (the
  `client_id` is an https URL the server fetches; what the 2025-11-25 spec prefers) and
  **dynamic registration** (what Claude and ChatGPT fall back to, and older clients need).
  Clients are public (PKCE, no secret); a client that registers asking for a secret gets
  one and must then send it.
- **Redirect addresses**: https, or http on loopback (Claude Code; any port). The address
  in the request must be one the client registered, exactly.
- **The consent page** shows the client's name, the host it sends the person back to, the
  account signed in, what the connection can and cannot do, **Connect** and **Cancel**.
  Signed out, it shows the sign-in buttons first and comes back after. It cannot be framed.
- **Approving** makes a single-use code (5 minutes). Exchanging it, with the PKCE verifier,
  makes the connection and its tokens.
- **Tokens**: opaque random strings, `wbo_…` (access, 1 hour) and `wbr_…` (refresh, 60
  days, replaced at each use; the used one works 60 more seconds, for two refreshes sent at
  once). Only sha256 hashes are stored. A connection whose tokens have all run out is
  removed.
- **A connection is a token to the rest of the server**: `who.token = { id, name }`, so
  the token deny-list (`TOKEN_DENIED`), revision authors, presence and live-socket closing
  need no new rule. The deny-list gains the new browser-only routes: `/api/oauth/*`,
  `/api/connections/*`, `/oauth/*`.
- **Settings › Connections** lists connections (name, connected, last used) with
  Disconnect (`GET /api/connections`, `DELETE /api/connections/:id`; browser session only).
  Suspending or deleting an account stops its connections like its tokens.
- **Fetching a Client ID Metadata Document**: only for a signed-in person on the consent
  page; https only, no redirects, 5 s, 64 kB, and never an address that is private,
  loopback or link-local (checked on the address actually connected to).

### Data

One migration (`0006`), four tables: `oauth_clients` (registered clients), `oauth_codes`,
`oauth_grants` (the connections) and `oauth_tokens`.

## Build order

1. `shared/mcpServer.ts` with titles and annotations; stdio unchanged.
2. Schema and migration; `server/utils/oauthServer.ts` (clients, codes, connections,
   tokens) with tests.
3. `who.ts`, the deny-list and the gates; account suspension, deletion and purge.
4. The routes; the in-process API call; `/mcp`.
5. The consent page; Settings › Connections.
6. README, the API route table, a run against a dev server.

## Claude's calls (the owner can overrule any)

- **Both** Client ID Metadata Documents **and** dynamic registration. Claude's docs say it
  falls back to registration; ChatGPT prefers the document when a server offers it.
  Registration is open to anyone (the protocol needs it so): 10 per address per 10 minutes,
  and a registered client nobody approved is removed after 30 days.
- **Access token 1 hour, refresh token 60 days from its last use**, rotated. An assistant
  not used for 60 days must be connected again. No reuse detection beyond rotation.
- **At most 20 connections per account** (as tokens); connecting the same client again
  replaces its earlier connection.
- **A connection can do what a token can**, all boards, read and write. No read-only
  choice on the consent page (one scope, `boards`).
- **A connection's token also works on `/api`** (it is a token of the same server), not
  only on `/mcp`. The `resource` a client names must be this server's `/mcp` (or absent).
- **Personal `wb_` tokens work on `/mcp` too**, so Claude Code needs no clone:
  `claude mcp add --transport http wirebender <url>/mcp` (it then signs in in the browser).
- **Local mode: `/mcp` works with no sign-in** from this computer and paired devices;
  no OAuth routes. A connector on claude.ai cannot reach a local server anyway.
- **The name shown is the client's own claim** (`client_name`), cleaned and cut to 60
  characters; the consent page therefore also shows the host of the redirect address,
  which the client cannot fake.
- **No CORS**: an MCP client running in a browser page on another site is refused (the
  existing "names another site" rule). Claude and ChatGPT call from their servers.
- **Tool calls go through the server's own handler in process**, not over a loopback
  socket: the caller's address and trust stay exactly the original request's.
- **Undo, redo, restore and replace are marked destructive**, although history keeps
  every earlier state: an assistant should ask before them.
- **Stateless `/mcp`** (no session id, no server-to-client stream): simplest, and enough
  for tools.
- `WIREBENDER_URL` is assumed to have no path (the well-known documents sit at the root).

- **A client that asks for a secret at registration gets one** (`client_secret_post` or
  `client_secret_basic`), so a client that insists on being confidential still connects.
  A metadata-document client is public only (no `private_key_jwt`).
- **A token given back (`/oauth/revoke`) ends the whole connection**, whichever of its
  tokens it was.
- **The sign-in comes back to the consent page** through the existing return path (one
  more allowed pattern in `returnPath`): 10 minutes, this tab only.

## Tested, and not

- Tested (vitest): the MCP SDK's own client, with its OAuth support, against the
  middleware and the real routes: discovery from the `401`, registration, consent, code
  exchange, tool calls, refresh, disconnect; every route a token may not use; local mode.
- Tested by hand: a dev server and a production build in public mode (registration, token
  exchange, the ten tools over HTTP, refusals, refresh, revoke; the code was put in the
  database, since the consent step needs a real sign-in), and a dev server in local mode.
- **Not tested**: a real connection from claude.ai or ChatGPT (it needs the public server
  and their side); the consent page in a browser with a real GitHub or Google sign-in;
  fetching a real Client ID Metadata Document over the network (the fetch is blocked on
  the build machine; its parsing and its address rules are tested).
