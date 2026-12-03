import { sql } from 'drizzle-orm'
import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

export const REVISION_HOW = ['create', 'import', 'edit', 'api', 'undo', 'redo', 'restore', 'recovered', 'fork'] as const
export type RevisionHow = typeof REVISION_HOW[number]

export const BOARD_VISIBILITY = ['view', 'edit', 'private'] as const
export type BoardVisibility = typeof BOARD_VISIBILITY[number]

/** What a board is, for a listing (core/boardSummary.ts `boardKind`). */
export const BOARD_KIND = ['perfboard', 'stripboard', 'breadboard'] as const

export const boards = sqliteTable('boards', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
  /** JSON BoardFile */
  current: text('current').notNull(),
  head: integer('head').notNull(),
  ownerId: text('owner_id').notNull().default('local'),
  linkId: text('link_id').notNull(),
  visibility: text('visibility', { enum: BOARD_VISIBILITY }).notNull().default('view'),
  passwordHash: text('password_hash'),
  /** The link password sealed for its owner to see again (utils/sealed.ts); null before it was kept. */
  passwordSealed: text('password_sealed'),
  trashedAt: integer('trashed_at'),
  /** The board this one was forked from. */
  forkedFrom: text('forked_from'),
  /**
   * The source's link id the fork was made through (null for a duplicate of one's own
   * board). `forkedFrom` shows it only while the source's link is still this one (R12).
   */
  forkedFromLink: text('forked_from_link'),
  /**
   * When the admin hid the board from every public listing (the browse page, tag pages, the
   * sitemap); null when it is not hidden. Its own page and link are untouched, and its owner
   * is never shown this.
   */
  hiddenAt: integer('hidden_at'),
  // What a listing reads instead of a board body (server/utils/listable.ts). Null only on a
  // row from before these columns that the start-up backfill has not reached: not listable.
  /** When the head revision was made: the board's last change. Written with every revision, by nothing else. */
  changedAt: integer('changed_at'),
  /** Parts in the stored board. */
  partCount: integer('part_count'),
  kind: text('kind', { enum: BOARD_KIND }),
  /** `Stripboard, 20 × 8 holes (51 × 20 mm)`, as core/boardSummary.ts writes it. */
  boardLine: text('board_line')
}, t => [
  uniqueIndex('boards_link_id_unique').on(t.linkId),
  // The boards a listing may show by the row's own terms, in listing order. Its WHERE is the
  // text of LISTABLE_ROW in server/utils/listable.ts: SQLite uses the index only for a query
  // that repeats these terms.
  index('boards_listing_idx').on(t.changedAt, t.id)
    .where(sql`visibility = 'view' and password_hash is null and trashed_at is null and hidden_at is null and part_count > 0`)
])

/** A board's tags (core/tags.ts): listing metadata, like visibility; never in the board file. */
export const boardTags = sqliteTable('board_tags', {
  tag: text('tag').notNull(),
  boardId: text('board_id').notNull()
}, t => [
  primaryKey({ columns: [t.tag, t.boardId] }),
  index('board_tags_board_idx').on(t.boardId)
])

export const revisions = sqliteTable('revisions', {
  boardId: text('board_id').notNull(),
  n: integer('n').notNull(),
  createdAt: integer('created_at').notNull(),
  /** Display name, e.g. "Local · iPad". */
  author: text('author').notNull(),
  how: text('how', { enum: REVISION_HOW }).notNull(),
  /** The revision an undo, redo or restore refers to. */
  target: integer('target'),
  summary: text('summary').notNull(),
  /** JSON BoardFile */
  board: text('board').notNull(),
  authorId: text('author_id'),
  /** The API token a revision was made with, if any. */
  tokenId: text('token_id'),
  /** 1 for a revision that came in with an imported bundle (its author is only a name). */
  imported: integer('imported').notNull().default(0)
}, t => [
  primaryKey({ columns: [t.boardId, t.n] }),
  index('revisions_board_idx').on(t.boardId)
])

export const devices = sqliteTable('devices', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  tokenHash: text('token_hash').notNull(),
  createdAt: integer('created_at').notNull(),
  lastSeen: integer('last_seen').notNull()
})

export const IDENTITY_PROVIDERS = ['github', 'google'] as const

export const users = sqliteTable('users', {
  /** A uuid; `'local'` for the local user. */
  id: text('id').primaryKey(),
  /** The account name: from the sign-in provider (often a real name), shown to collaborators only. */
  name: text('name').notNull(),
  /**
   * The public display name the person chose (shared/displayName.ts), null for none: all that
   * someone who may only view a board is shown of the account (server/utils/whoSees.ts).
   */
  displayName: text('display_name'),
  avatar: text('avatar'),
  isAdmin: integer('is_admin').notNull().default(0),
  isPremium: integer('is_premium').notNull().default(0),
  createdAt: integer('created_at').notNull(),
  suspendedAt: integer('suspended_at'),
  deletedAt: integer('deleted_at')
})

export const identities = sqliteTable('identities', {
  provider: text('provider', { enum: IDENTITY_PROVIDERS }).notNull(),
  providerId: text('provider_id').notNull(),
  userId: text('user_id').notNull()
}, t => [
  primaryKey({ columns: [t.provider, t.providerId] })
])

/** One row at most. */
export const setup = sqliteTable('setup', {
  codeHash: text('code_hash'),
  doneAt: integer('done_at')
})

export const linkVisits = sqliteTable('link_visits', {
  userId: text('user_id').notNull(),
  boardId: text('board_id').notNull(),
  linkId: text('link_id').notNull(),
  lastOpened: integer('last_opened').notNull()
}, t => [
  primaryKey({ columns: [t.userId, t.boardId] })
])

/** Personal API tokens. Only the sha256 of a token is stored. */
export const tokens = sqliteTable('tokens', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),
  name: text('name').notNull(),
  /** Hex sha256 of the whole token string. */
  hash: text('hash').notNull().unique(),
  /** The first 8 characters after `wb_`, for display. */
  prefix: text('prefix').notNull(),
  createdAt: integer('created_at').notNull(),
  lastUsedAt: integer('last_used_at')
}, t => [
  index('tokens_user_idx').on(t.userId)
])

/**
 * OAuth clients that registered themselves (`POST /oauth/register`), for assistants that
 * connect to `/mcp`. A client named by a metadata document URL has no row: its URL is its id.
 */
export const oauthClients = sqliteTable('oauth_clients', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  /** JSON array of the redirect addresses it registered. */
  redirectUris: text('redirect_uris').notNull(),
  /** Hex sha256 of its secret; null for a public client (PKCE only). */
  secretHash: text('secret_hash'),
  createdAt: integer('created_at').notNull()
})

/** Authorization codes: single-use, five minutes. Only the sha256 of a code is stored. */
export const oauthCodes = sqliteTable('oauth_codes', {
  hash: text('hash').primaryKey(),
  userId: text('user_id').notNull(),
  clientId: text('client_id').notNull(),
  /** The client's name as the person saw it when approving. */
  clientName: text('client_name').notNull(),
  redirectUri: text('redirect_uri').notNull(),
  /** The PKCE `code_challenge` (S256). */
  challenge: text('challenge').notNull(),
  expiresAt: integer('expires_at').notNull()
})

/** A connection: an assistant a user approved. To the rest of the server it is a token (`who.token`). */
export const oauthGrants = sqliteTable('oauth_grants', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),
  clientId: text('client_id').notNull(),
  name: text('name').notNull(),
  createdAt: integer('created_at').notNull(),
  lastUsedAt: integer('last_used_at')
}, t => [
  index('oauth_grants_user_idx').on(t.userId)
])

export const OAUTH_TOKEN_KINDS = ['access', 'refresh'] as const

/** A connection's access and refresh tokens. Only the sha256 of a token is stored. */
export const oauthTokens = sqliteTable('oauth_tokens', {
  hash: text('hash').primaryKey(),
  grantId: text('grant_id').notNull(),
  kind: text('kind', { enum: OAUTH_TOKEN_KINDS }).notNull(),
  expiresAt: integer('expires_at').notNull()
}, t => [
  index('oauth_tokens_grant_idx').on(t.grantId)
])
