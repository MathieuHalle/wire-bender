import type { Mode } from './mode'

/** What only a signed-in person, a script or the app itself has a use for. */
export const ROBOTS_DISALLOW = ['/api/', '/auth/', '/oauth/', '/mcp', '/_ws/', '/settings', '/account', '/boards', '/login', '/logout', '/pair', '/setup']

/**
 * `/robots.txt`. Public mode: pages (a board's `/b/<link>` among them) and the boards' preview
 * pictures may be fetched; link-preview fetchers skip a picture robots.txt blocks, so its
 * `Allow` comes before the API's `Disallow`. The `Sitemap` line names `<base>/sitemap.xml`
 * (server/utils/sitemap.ts); `base` is `WIREBENDER_URL` without a trailing slash. Local mode
 * is one person's own server: nothing is for crawlers, and there is no sitemap.
 */
export function robotsTxt(mode: Mode, base: string | null = null): string {
  if (mode === 'local') return 'User-agent: *\nDisallow: /\n'
  return [
    'User-agent: *',
    'Allow: /api/boards/*/preview.png',
    ...ROBOTS_DISALLOW.map(p => `Disallow: ${p}`),
    ...(base === null ? [] : ['', `Sitemap: ${base}/sitemap.xml`]),
    ''
  ].join('\n')
}
