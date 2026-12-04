// The paper a NEW board's bench sheet starts on: read from the browser's languages when the
// board is made in the app, and sent with the create request. A4 unless the region prints on US
// Letter (core/paper.ts). A board made by a script, an assistant or an import is not touched:
// it gets what it says, or the file's default (letter). Existing boards never change.
import { paperOfRegion, type Paper } from '~core/paper'

/**
 * The region of a language tag: its own (`fr-CA`: CA), else the likely one (`en`: US, `de`: DE),
 * as `Intl.Locale.maximize` gives it. Null for a tag that is not one, or a region that is not a
 * country (`es-419`, Latin America: half of it prints on each).
 */
export function regionOf(tag: string): string | null {
  try {
    const l = new Intl.Locale(tag)
    const region = l.region ?? l.maximize().region
    return region && /^[A-Z]{2}$/.test(region) ? region : null
  } catch {
    return null
  }
}

/**
 * The paper for a browser's languages (`navigator.languages`, most wanted first): that of the
 * first one with a region. Letter when none has one (no languages at all: a server, a test).
 */
export function defaultPaper(languages: readonly string[] | undefined | null): Paper {
  for (const tag of languages ?? []) {
    const region = regionOf(tag)
    if (region) return paperOfRegion(region)
  }
  return 'letter'
}

/** `defaultPaper` for this browser; letter where there is no `navigator`. */
export function browserPaper(): Paper {
  if (typeof navigator === 'undefined') return 'letter'
  return defaultPaper(navigator.languages?.length ? navigator.languages : [navigator.language])
}
