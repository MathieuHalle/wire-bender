import { describe, expect, it } from 'vitest'
import { searchEnginesNote, shareButton, visitingTitle } from '../../app/utils/boardView'

describe('wording by what the person can do', () => {
  it('the banner says Editing to a visitor with the edit role, Viewing to one who can only look', () => {
    expect(visitingTitle('Fuzz', { name: 'Ann K' }, 'edit')).toBe('Editing Fuzz by Ann K.')
    expect(visitingTitle('Fuzz', null, 'edit')).toBe('Editing Fuzz.')
    expect(visitingTitle('Fuzz', { name: 'Ann K' }, 'view')).toBe('Viewing Fuzz by Ann K.')
    // An edit link opened signed out is the view role until the visitor signs in.
    expect(visitingTitle('Fuzz', null, 'view')).toBe('Viewing Fuzz.')
  })

  it('the Share panel tells an account without premium only what it can act on', () => {
    const whole = 'A board anyone can view may appear in search engines. A private board or a link with a password does not.'
    const short = 'A board anyone can view may appear in search engines.'
    expect(searchEnginesNote({ canUsePremium: true, visibility: 'view', hasPassword: false })).toBe(whole)
    expect(searchEnginesNote({ canUsePremium: false, visibility: 'view', hasPassword: false })).toBe(short)
    expect(searchEnginesNote({ canUsePremium: false, visibility: 'edit', hasPassword: false })).toBe(short)
    // Kept after premium lapsed: the board is private, or its link has a password, so the rest applies.
    expect(searchEnginesNote({ canUsePremium: false, visibility: 'private', hasPassword: false })).toBe(whole)
    expect(searchEnginesNote({ canUsePremium: false, visibility: 'view', hasPassword: true })).toBe(whole)
    // What the app shows such an account, as the function picks it: nothing about premium or prices.
    for (const visibility of ['view', 'edit'] as const) {
      const shown = searchEnginesNote({ canUsePremium: false, visibility, hasPassword: false })
      expect(shown).not.toMatch(/premium|price|private|password|\$/i)
      expect(shown).toMatch(/search engines/)
    }
  })
})

describe('visitingTitle', () => {
  it('names the owner when the server gave a name to show', () => {
    expect(visitingTitle('Fuzz', { name: 'Ann K' })).toBe('Viewing Fuzz by Ann K.')
  })

  it('says nothing about the owner otherwise: no dangling "by"', () => {
    for (const owner of [null, undefined, { name: '' }]) expect(visitingTitle('Fuzz', owner)).toBe('Viewing Fuzz.')
  })
})

describe('shareButton', () => {
  it('reads Private with a padlock while the board is private', () => {
    expect(shareButton('private')).toMatchObject({ label: 'Private', icon: 'i-lucide-lock' })
  })

  it('reads Share otherwise, and before the setting is known', () => {
    for (const v of ['view', 'edit', undefined] as const) expect(shareButton(v)).toMatchObject({ label: 'Share', icon: 'i-lucide-share-2' })
  })
})
