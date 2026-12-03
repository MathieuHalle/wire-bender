// What the app's own error page (app/error.vue) says for a status: plain words, nothing of
// the server's insides. Pure.

export interface ErrorPageText {
  /** The heading, also the page's title. */
  heading: string
  /** One sentence on what to do. */
  detail: string
}

const NOT_FOUND: ErrorPageText = { heading: 'Page not found', detail: 'There is no page at this address. It may be mistyped, or the page has moved.' }
const NOT_ALLOWED: ErrorPageText = { heading: 'Not allowed', detail: 'This page is not open to you.' }
const TOO_MANY: ErrorPageText = { heading: 'Too many requests', detail: 'Wait a moment, then try again.' }
const FAILED: ErrorPageText = { heading: 'Something went wrong', detail: 'The page could not be shown. Try again in a moment.' }

/** The words for an HTTP status; anything unknown (or no status at all) reads as a failure. */
export function errorPageText(status: number | undefined | null): ErrorPageText {
  if (status === 404 || status === 410) return NOT_FOUND
  if (status === 401 || status === 403) return NOT_ALLOWED
  if (status === 429) return TOO_MANY
  return FAILED
}

/** The tab's title: the heading and the app's name. */
export function errorPageTitle(status: number | undefined | null): string {
  return `${errorPageText(status).heading} · WireBender`
}
