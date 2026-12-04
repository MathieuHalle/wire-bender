// What `/setup` shows: the form only while the server has no admin (browser tests of 3 and
// 4 December 2026: the live server, long set up, still said "Your account becomes the admin").
import { describe, expect, it } from 'vitest'
import { setupView } from '../../app/utils/setupPage'

const open = { mode: 'public' as const, setupOpen: true }
const closed = { mode: 'public' as const, setupOpen: false }
const idle = { accepted: false, gone: false }

describe('setupView', () => {
  it('a server with no admin: the form, then "sign in next" once the code is accepted, as before', () => {
    expect(setupView({ me: null, ...idle })).toBe('loading')
    expect(setupView({ me: open, ...idle })).toBe('form')
    expect(setupView({ me: open, accepted: true, gone: false })).toBe('accepted')
  })

  it('a server with an admin: "setup is done" for everyone, never the form', () => {
    expect(setupView({ me: closed, ...idle })).toBe('done')
    // Whatever this page did before: an accepted code that someone else's sign-in used up.
    expect(setupView({ me: closed, accepted: true, gone: false })).toBe('done')
    // The server said 410 to a code sent from a page that still showed the form.
    expect(setupView({ me: open, accepted: false, gone: true })).toBe('done')
  })

  it('local mode has no setup', () => {
    expect(setupView({ me: { mode: 'local', setupOpen: false }, ...idle })).toBe('local')
    expect(setupView({ me: { mode: 'local' }, accepted: true, gone: true })).toBe('local')
  })

  it('a server that does not say (an older one) shows the form, and its 410 still closes it', () => {
    expect(setupView({ me: { mode: 'public' }, ...idle })).toBe('form')
    expect(setupView({ me: { mode: 'public' }, accepted: false, gone: true })).toBe('done')
  })
})
