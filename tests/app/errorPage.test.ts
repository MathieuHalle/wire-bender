import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { errorPageText, errorPageTitle } from '../../app/utils/errorPage'

describe('the app\'s own error page', () => {
  it('says the status in plain words', () => {
    expect(errorPageText(404).heading).toBe('Page not found')
    expect(errorPageText(500).heading).toBe('Something went wrong')
    expect(errorPageText(503).heading).toBe('Something went wrong')
    expect(errorPageText(403).heading).toBe('Not allowed')
    expect(errorPageText(429).heading).toBe('Too many requests')
    // No status, or one nobody planned for: a failure, never a blank page.
    for (const s of [undefined, null, 0, 418]) expect(errorPageText(s).heading).toBe('Something went wrong')
    for (const s of [404, 500, 403, 429, undefined]) expect(errorPageText(s).detail).toMatch(/\.$/)
  })

  it('the tab is titled with the app\'s name, never the framework\'s', () => {
    expect(errorPageTitle(404)).toBe('Page not found · WireBender')
    expect(errorPageTitle(500)).toBe('Something went wrong · WireBender')
  })

  it('the page shows nothing of the error but its status, and links to the start page', () => {
    const page = readFileSync(fileURLToPath(new URL('../../app/error.vue', import.meta.url)), 'utf8')
    const template = page.slice(page.indexOf('<template>'))
    expect(template).not.toMatch(/stack|\.message|statusMessage|error\.data|v-html/)
    expect(template).toContain('to="/"')
    expect(template).toContain('{{ text.heading }}')
  })
})
