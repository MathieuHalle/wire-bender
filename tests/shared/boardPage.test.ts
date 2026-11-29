import { describe, expect, it } from 'vitest'
import { boardHead, LOCKED_TITLE, type BoardHead, type BoardPageInfo } from '#shared/boardPage'

const SHARED: BoardPageInfo = {
  kind: 'shared', name: 'Fuzz pedal', description: 'One-sided perfboard, 10 × 8 holes (25 × 20 mm), no parts yet. Planned with WireBender.',
  url: 'https://wb.example/b/link-1', image: 'https://wb.example/api/boards/link-1/preview.png?v=3', index: true,
  boardLine: 'One-sided perfboard, 10 × 8 holes (25 × 20 mm)', parts: [], moreParts: 0, bench: '/api/boards/link-1/bench'
}

/** The content of a meta tag by its `name` or `property`. */
function meta(h: BoardHead, key: string): string | undefined {
  return h.meta.find(m => ('name' in m ? m.name : m.property) === key)?.content
}

describe('boardHead', () => {
  it('a shared board: title, description, canonical, Open Graph and Twitter card', () => {
    const h = boardHead(SHARED)
    expect(h.title).toBe('Fuzz pedal · WireBender')
    expect(h.link).toEqual([{ rel: 'canonical', href: 'https://wb.example/b/link-1' }])
    expect(meta(h, 'description')).toBe(SHARED.description)
    expect(meta(h, 'og:title')).toBe('Fuzz pedal')
    expect(meta(h, 'og:description')).toBe(SHARED.description)
    expect(meta(h, 'og:url')).toBe('https://wb.example/b/link-1')
    expect(meta(h, 'og:image')).toBe('https://wb.example/api/boards/link-1/preview.png?v=3')
    expect(meta(h, 'og:image:width')).toBe('1200')
    expect(meta(h, 'og:image:height')).toBe('630')
    expect(meta(h, 'og:image:type')).toBe('image/png')
    expect(meta(h, 'twitter:card')).toBe('summary_large_image')
    expect(meta(h, 'twitter:image')).toBe(meta(h, 'og:image'))
    expect(meta(h, 'robots')).toBeUndefined()
  })

  it('an edit link is noindex but keeps its preview', () => {
    const h = boardHead({ ...SHARED, index: false })
    expect(meta(h, 'robots')).toBe('noindex')
    expect(meta(h, 'og:image')).toBeDefined()
  })

  it('a locked link says only that it needs a password', () => {
    const h = boardHead({ kind: 'locked', url: 'https://wb.example/b/link-1', image: 'https://wb.example/api/boards/link-1/preview.png' })
    expect(h.title).toBe(`${LOCKED_TITLE} · WireBender`)
    expect(meta(h, 'og:title')).toBe(LOCKED_TITLE)
    expect(meta(h, 'robots')).toBe('noindex')
    expect(h.link).toEqual([])
  })

  it('a board id page, a missing board and an in-app page: a title and noindex, nothing else', () => {
    for (const [info, title] of [
      [{ kind: 'named', name: 'Mine' }, 'Mine · WireBender'],
      [{ kind: 'missing' }, 'Board not found · WireBender'],
      [null, 'WireBender']
    ] as [BoardPageInfo | null, string][]) {
      expect(boardHead(info)).toEqual({ title, meta: [{ name: 'robots', content: 'noindex' }], link: [] })
    }
  })

  it('the live board\'s name takes over the title (a rename, a page reached inside the app, an unlock)', () => {
    expect(boardHead(SHARED, 'Fuzz pedal v2').title).toBe('Fuzz pedal v2 · WireBender')
    expect(boardHead(null, 'Mine').title).toBe('Mine · WireBender')
    expect(boardHead({ kind: 'locked', url: null, image: null }, 'Secret').title).toBe('Secret · WireBender')
    // The preview tags stay the server's: the name there is the one it was allowed to give.
    expect(meta(boardHead(SHARED, 'Fuzz pedal v2'), 'og:title')).toBe('Fuzz pedal')
  })
})
