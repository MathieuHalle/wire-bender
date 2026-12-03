// General settings of a public server (spec 2026-12-02 tags and explore): whether it has
// a public browse page, where "Report this board" writes to, and where a person writes to
// whoever runs the server. All default to nothing: a self-hosted copy for one person or one
// team does not grow a gallery by upgrading.
type Env = Record<string, string | undefined>

export const EXPLORE_ENV = 'WIREBENDER_EXPLORE'
export const REPORT_EMAIL_ENV = 'WIREBENDER_REPORT_EMAIL'
export const CONTACT_EMAIL_ENV = 'WIREBENDER_CONTACT_EMAIL'

/** The setting as written: `on`, or `off` (also unset or blank); throws (the server stops at start) on anything else. */
export function exploreSetting(env: Env = process.env): boolean {
  const raw = (env[EXPLORE_ENV] ?? '').trim().toLowerCase()
  if (raw === '' || raw === 'off') return false
  if (raw === 'on') return true
  throw new Error(`${EXPLORE_ENV} must be on or off; this is neither: ${env[EXPLORE_ENV]}`)
}

/**
 * Whether this server has the public browse page (`/explore`, the tag pages, their sitemap
 * entries and the links to them): public mode with the setting on. Local mode never has it,
 * whatever the setting says: a local server has no public and no share links.
 */
export function exploreOn(env: Env = process.env): boolean {
  return env.WIREBENDER_MODE === 'public' && exploreSetting(env)
}

/** One address, nothing a `mailto:` could be bent with. */
const ADDRESS = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/

/** The address in the setting `name`, null when unset or blank; throws (the server stops at start) when it is not an address. */
function addressSetting(env: Env, name: string): string | null {
  const raw = (env[name] ?? '').trim()
  if (raw === '') return null
  if (raw.length > 254 || !ADDRESS.test(raw)) throw new Error(`${name} must be an email address; this is not: ${raw}`)
  return raw
}

/** The address reports go to, null when unset or blank; throws (the server stops at start) when it is not an address. */
export function reportEmailSetting(env: Env = process.env): string | null {
  return addressSetting(env, REPORT_EMAIL_ENV)
}

/**
 * Where a person writes to whoever runs this server (shown with "This account is suspended."):
 * `WIREBENDER_CONTACT_EMAIL`, else the report address, else null. One way only: a contact
 * address never turns the "Report this board" links on. Throws when either is not an address.
 */
export function contactEmailSetting(env: Env = process.env): string | null {
  return addressSetting(env, CONTACT_EMAIL_ENV) ?? reportEmailSetting(env)
}

/** The address shown on public board pages and cards: public mode only (local mode has no public pages). */
export function reportEmail(env: Env = process.env): string | null {
  return env.WIREBENDER_MODE === 'public' ? reportEmailSetting(env) : null
}
