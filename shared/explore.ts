// The public browse page (`/explore`) and a tag's page (`/explore/tag/<tag>`): what the server
// hands the page (server/utils/explore.ts) and the page's <head>. A card holds only what the
// board's own public page shows: never its owner, never a board id.
import type { BoardKind } from '~core/boardSummary'
import { PREVIEW_HEIGHT, PREVIEW_WIDTH, SITE_NAME } from './boardPage'

export interface ExploreCard {
  /** The board's page, `/b/<link id>`: a link that views, never one that edits. */
  path: string
  name: string
  /** `Stripboard, 20 × 8 holes (51 × 20 mm)`. */
  boardLine: string
  kind: BoardKind
  partCount: number
  tags: string[]
  /** The preview picture, as a path on this server. */
  image: string
  featured: boolean
}

export interface ExploreAsk {
  /** A tag's page; null on `/explore`. */
  tag: string | null
  /** The board type filter. */
  type: BoardKind | null
  page: number
}

export interface ExplorePage extends ExploreAsk {
  kind: 'page'
  /** `/explore`, first page: the boards an admin featured. Empty on a tag's page and on later pages. */
  featured: ExploreCard[]
  /** `/explore`: the other boards, newest change first. A tag's page: every board with the tag. */
  boards: ExploreCard[]
  /** There is a next page. */
  next: boolean
  /** The most used tags, for the filter. */
  tags: { tag: string, count: number }[]
  /** `WIREBENDER_URL` without a trailing slash. */
  base: string
  /** Where "Report" writes to; null for no link. */
  report: string | null
}

/** What `/explore` or a tag's page may show: a page, or the 404 of an unknown address. */
export type ExploreData = ExplorePage | { kind: 'missing' }

export const KIND_LABEL: Record<BoardKind, string> = { perfboard: 'Perfboard', stripboard: 'Stripboard', breadboard: 'Breadboard' }

/** The address of a browse page, as a path: the first page and "any type" are left out of the query. */
export function explorePath(ask: Partial<ExploreAsk>): string {
  const q = new URLSearchParams()
  if (ask.type) q.set('type', ask.type)
  if (ask.page && ask.page > 1) q.set('page', String(ask.page))
  const qs = q.toString()
  return `/explore${ask.tag ? `/tag/${encodeURIComponent(ask.tag)}` : ''}${qs ? `?${qs}` : ''}`
}

/** "Report this board": a message to `address` that names the board's page. */
export function reportHref(address: string, boardUrl: string): string {
  return `mailto:${address}?subject=${encodeURIComponent(`Report a board on ${SITE_NAME}`)}&body=${encodeURIComponent(`${boardUrl}\n\nWhat is wrong with this board:\n`)}`
}

export const EXPLORE_TITLE = 'Explore boards'
export const EXPLORE_DESCRIPTION = 'Perfboard, stripboard and breadboard layouts shared by the people who built them: featured boards, then the most recent. Each has its parts list, a layout drawing and a bench sheet. Planned with WireBender.'
export const EXPLORE_MISSING_TITLE = 'Page not found'

export const tagTitle = (tag: string): string => `Boards tagged ${tag}`
export const tagDescription = (tag: string): string =>
  `Perfboard, stripboard and breadboard layouts tagged ${tag}, newest first. Each has its parts list, a layout drawing and a bench sheet. Planned with WireBender.`

type Meta = { name: string, content: string } | { property: string, content: string }
export interface ExploreHead { title: string, meta: Meta[], link: { rel: 'canonical', href: string }[] }

const NOINDEX: Meta = { name: 'robots', content: 'noindex' }

/** When a board shows in the listings, for a page with none to show. */
export const LISTED_WHEN = 'A board appears here a day after its last change, once anyone with its link can view it and it has at least one part.'

/** A tag's page with no board to show: any tag has one, so it is never indexed (and never in the sitemap). */
export const emptyTagPage = (data: ExplorePage): boolean => data.tag !== null && data.boards.length === 0

/**
 * The page's head. Indexable: the unfiltered pages, each page number its own canonical
 * address. A page filtered by board type is `noindex` (its boards are all on the unfiltered
 * page), and so are a tag's page with no board and the 404. The picture is the first card's.
 */
export function exploreHead(data: ExploreData | null): ExploreHead {
  if (!data || data.kind === 'missing') return { title: `${EXPLORE_MISSING_TITLE} · ${SITE_NAME}`, meta: [NOINDEX], link: [] }
  const paged = data.page > 1 ? `, page ${data.page}` : ''
  const title = `${data.tag ? tagTitle(data.tag) : EXPLORE_TITLE}${paged}`
  const description = data.tag ? tagDescription(data.tag) : EXPLORE_DESCRIPTION
  const url = `${data.base}${explorePath({ tag: data.tag, page: data.page })}`
  const first = data.featured[0] ?? data.boards[0]
  const image = first ? `${data.base}${first.image}` : null
  const meta: Meta[] = [
    { name: 'description', content: description },
    { property: 'og:type', content: 'website' },
    { property: 'og:site_name', content: SITE_NAME },
    { property: 'og:title', content: title },
    { property: 'og:description', content: description },
    { property: 'og:url', content: url },
    ...(image
      ? [
          { property: 'og:image', content: image },
          { property: 'og:image:type', content: 'image/png' },
          { property: 'og:image:width', content: String(PREVIEW_WIDTH) },
          { property: 'og:image:height', content: String(PREVIEW_HEIGHT) },
          { property: 'og:image:alt', content: `${first!.name}: a board layout drawn by ${SITE_NAME}` },
          { name: 'twitter:card', content: 'summary_large_image' },
          { name: 'twitter:image', content: image }
        ]
      : [{ name: 'twitter:card', content: 'summary' }]),
    { name: 'twitter:title', content: title },
    { name: 'twitter:description', content: description }
  ]
  if (data.type || emptyTagPage(data)) return { title: `${title} · ${SITE_NAME}`, meta: [...meta, NOINDEX], link: [] }
  return { title: `${title} · ${SITE_NAME}`, meta, link: [{ rel: 'canonical', href: url }] }
}
