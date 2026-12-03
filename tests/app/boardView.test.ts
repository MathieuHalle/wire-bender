import { describe, expect, it } from 'vitest'
import { shareButton, visitingTitle } from '../../app/utils/boardView'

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
