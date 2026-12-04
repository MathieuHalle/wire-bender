// A path of this site, for lists that come from configuration (the sidebar's entries,
// app/utils/nav.ts; the sitemap's extra pages, server/utils/sitemap.ts): nothing about such
// a list is trusted. Pure.

/** A path is at most this long. */
export const MAX_SITE_PATH = 2000

// One leading slash, then nothing that could lead elsewhere (no `//`, no backslash, no space or control character).
// eslint-disable-next-line no-control-regex
const SITE_PATH = /^\/(?![/\\])[^\s\\\u0000-\u001f\u007f]*$/

/** True for a same-site path: `/guides`, `/terms?x=1`; never `//host`, `https://…`, `javascript:…`, a backslash, a space. */
export function isSitePath(path: unknown): path is string {
  return typeof path === 'string' && path.length <= MAX_SITE_PATH && SITE_PATH.test(path)
}
