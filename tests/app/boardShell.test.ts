// Browser test A5 and the public page (2 December 2026): the page of a board that does not
// exist was the editor's frame, and a view-role visitor saw the Edit tab and the editing keys.
import { describe, expect, it } from 'vitest'
import { boardShell, hiddenTabs, isPlain, type ShellFacts } from '../../app/utils/boardShell'

const facts = (over: Partial<ShellFacts> = {}): ShellFacts =>
  ({ missing: false, noAccess: false, needsPassword: false, hasMeta: false, serverKind: null, ...over })

describe('boardShell', () => {
  it('a board the server answered 404 for is a plain page from the first paint', () => {
    const s = boardShell(facts({ serverKind: 'missing' }))
    expect(s).toBe('missing')
    expect(isPlain(s)).toBe(true)
  })
  it('shows nothing of the editor until the role is read', () => {
    for (const serverKind of [null, 'shared', 'named', 'locked'] as const) expect(boardShell(facts({ serverKind }))).toBe('loading')
    expect(isPlain('loading')).toBe(false)
  })
  it('is the board once the role is known, whatever the server said with the page', () => {
    expect(boardShell(facts({ hasMeta: true, serverKind: 'shared' }))).toBe('board')
    // Signed in since the page was rendered: the read is the later word.
    expect(boardShell(facts({ hasMeta: true, serverKind: 'missing' }))).toBe('board')
  })
  it('a board found missing by the client, inside the app, is the same plain page', () => {
    expect(boardShell(facts({ missing: true }))).toBe('missing')
    // Gone while it was open (deleted for good): the role read earlier does not keep the frame.
    expect(boardShell(facts({ missing: true, hasMeta: true }))).toBe('missing')
  })
  it('access lost while open is a plain page too; a password link is its prompt', () => {
    expect(isPlain(boardShell(facts({ noAccess: true, hasMeta: true })))).toBe(true)
    expect(boardShell(facts({ needsPassword: true, serverKind: 'locked' }))).toBe('password')
    expect(isPlain('password')).toBe(false)
    expect(isPlain('board')).toBe(false)
  })
})

describe('hiddenTabs', () => {
  it('the view role has no Edit tab and no Sharing', () => {
    expect(hiddenTabs({ canShare: false, viewOnly: true })).toEqual(['sharing', 'edit'])
  })
  it('an edit-link visitor keeps Edit; only the owner has Sharing', () => {
    expect(hiddenTabs({ canShare: false, viewOnly: false })).toEqual(['sharing'])
    expect(hiddenTabs({ canShare: true, viewOnly: false })).toEqual([])
  })
})
