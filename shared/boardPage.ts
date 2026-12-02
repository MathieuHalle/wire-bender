// What the page of a board (`/b/<key>`) may say about it before the live board has loaded: its
// <head> (title, description, link-preview tags) and the summary in the server-rendered HTML.
// The server decides it per request (server/utils/boardPage.ts); only `shared` holds anything
// of the board beyond its name, and only a link anyone may view without a password is `shared`.

export const SITE_NAME = 'WireBender'
export const PREVIEW_WIDTH = 1200
export const PREVIEW_HEIGHT = 630

export const LOCKED_TITLE = 'Password-protected board'
export const LOCKED_DESCRIPTION = 'This WireBender board opens with a password. Ask the person who sent you the link for it.'
export const MISSING_TITLE = 'Board not found'

export type BoardPageInfo
  /** A link anyone may view, no password: everything a link preview and a crawler get. */
  = | {
    kind: 'shared'
    name: string
    description: string
    /** `<WIREBENDER_URL>/b/<linkId>`. */
    url: string
    /** The PNG preview, absolute. */
    image: string
    /** True for a view link: search engines may index it. False: `noindex` (an edit link). */
    index: boolean
    boardLine: string
    /** The first parts, one line each, and how many more there are. */
    parts: string[]
    moreParts: number
    /** The bench sheet, as a path on this server. */
    bench: string
    /** The board's tags (core/tags.ts). */
    tags: string[]
    /** This server has the browse page: a tag links to its page (`/explore/tag/<tag>`). */
    explore: boolean
    /** "Report this board": a `mailto:` address, or null for no link. */
    report: string | null
  }
  /** A link whose password this session has not entered: nothing of the board. */
  | { kind: 'locked', url: string | null, image: string | null }
  /** The viewer may see the board, but the address is theirs alone (a board id, an unlocked password link, local mode). */
  | { kind: 'named', name: string }
  /** No such board for this asker (unknown, private, trashed, someone else's board id). */
  | { kind: 'missing' }

type Meta = { name: string, content: string } | { property: string, content: string }
export interface BoardHead { title: string, meta: Meta[], link: { rel: 'canonical', href: string }[] }

const titled = (name: string): string => `${name} · ${SITE_NAME}`
const NOINDEX: Meta = { name: 'robots', content: 'noindex' }

function card(title: string, description: string, url: string | null, image: string | null, alt: string): Meta[] {
  return [
    { name: 'description', content: description },
    { property: 'og:type', content: 'website' },
    { property: 'og:site_name', content: SITE_NAME },
    { property: 'og:title', content: title },
    { property: 'og:description', content: description },
    ...(url ? [{ property: 'og:url', content: url }] : []),
    ...(image
      ? [
          { property: 'og:image', content: image },
          { property: 'og:image:type', content: 'image/png' },
          { property: 'og:image:width', content: String(PREVIEW_WIDTH) },
          { property: 'og:image:height', content: String(PREVIEW_HEIGHT) },
          { property: 'og:image:alt', content: alt },
          { name: 'twitter:card', content: 'summary_large_image' },
          { name: 'twitter:image', content: image },
          { name: 'twitter:image:alt', content: alt }
        ]
      : [{ name: 'twitter:card', content: 'summary' }]),
    { name: 'twitter:title', content: title },
    { name: 'twitter:description', content: description }
  ]
}

/**
 * The page's head. `liveName` is the open board's name once the live board has loaded (a
 * rename shows in the tab; someone who has the board open may see its name). `info` is null
 * on a page reached inside the app, which no crawler sees.
 */
export function boardHead(info: BoardPageInfo | null, liveName?: string | null): BoardHead {
  if (info?.kind === 'shared') {
    return {
      title: titled(liveName ?? info.name),
      meta: [
        ...card(info.name, info.description, info.url, info.image, `${info.name}: the top side of the board, drawn by ${SITE_NAME}`),
        ...(info.index ? [] : [NOINDEX])
      ],
      link: [{ rel: 'canonical', href: info.url }]
    }
  }
  if (info?.kind === 'locked') {
    return {
      title: titled(liveName ?? LOCKED_TITLE),
      meta: [...card(LOCKED_TITLE, LOCKED_DESCRIPTION, info.url, info.image, 'A padlock'), NOINDEX],
      link: []
    }
  }
  const name = liveName ?? (info?.kind === 'named' ? info.name : null)
  return { title: name ? titled(name) : info?.kind === 'missing' ? titled(MISSING_TITLE) : SITE_NAME, meta: [NOINDEX], link: [] }
}
