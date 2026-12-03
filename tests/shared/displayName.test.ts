import { describe, expect, it } from 'vitest'
import {
  DISPLAY_NAME_CHARACTERS, DISPLAY_NAME_LENGTH, DISPLAY_NAME_RESERVED, MAX_DISPLAY_NAME, RESERVED_DISPLAY_NAMES,
  judgeDisplayName, nameShown, type NamedAccount
} from '#shared/displayName'

const stored = (input: unknown) => {
  const r = judgeDisplayName(input)
  if (!r.ok) throw new Error(r.error)
  return r.name
}
const refused = (input: unknown) => {
  const r = judgeDisplayName(input)
  return r.ok ? null : r.error
}

describe('judgeDisplayName', () => {
  it('null, an empty text and only spaces are no display name', () => {
    expect(stored(null)).toBeNull()
    expect(stored('')).toBeNull()
    expect(stored('   \n\t ')).toBeNull()
  })

  it('trims, and makes a run of spaces one', () => {
    expect(stored('  Ann   K.  ')).toBe('Ann K.')
    expect(stored('Ann  K')).toBe('Ann K')
    // A line break pasted after the name is not in it.
    expect(stored('Ann K\n')).toBe('Ann K')
  })

  it('is free text: accents, other scripts, emoji, punctuation', () => {
    for (const name of ['Zoë Müller-Šimić', 'Нина', '山田 太郎', 'محمد', 'Ngọc Ánh', 'D\'Arcy & co.', '<b>Ann</b>', 'Ann 🛠️']) expect(stored(name)).toBe(name)
    // Composed and decomposed forms are stored the same.
    expect(stored('Zoë')).toBe('Zoë')
  })

  it('keeps the joiners a script needs inside a name, drops them at its edges', () => {
    expect(stored('می‌خواهم')).toBe('می‌خواهم')
    expect(stored('👩‍🔧 Ann')).toBe('👩‍🔧 Ann')
    expect(stored('‍Ann‌')).toBe('Ann')
  })

  it('2 to 40 characters, counted in code points after trimming', () => {
    expect(refused('A')).toBe(DISPLAY_NAME_LENGTH)
    expect(refused(' A ')).toBe(DISPLAY_NAME_LENGTH)
    expect(stored('Al')).toBe('Al')
    expect(stored('🔌'.repeat(MAX_DISPLAY_NAME))).toBe('🔌'.repeat(MAX_DISPLAY_NAME))
    expect(refused('🔌'.repeat(MAX_DISPLAY_NAME + 1))).toBe(DISPLAY_NAME_LENGTH)
    expect(refused('x'.repeat(41))).toBe(DISPLAY_NAME_LENGTH)
  })

  it('refuses line breaks, control characters and invisible characters inside a name', () => {
    for (const name of ['Ann\nK', 'Ann\r\nK', 'Ann\tK', 'Ann\u0000K', 'Ann K', 'Ann K', 'Ann​K', 'Ann‮K', 'Ann⁦K', 'Ann﻿K', 'Ann\ud800K', 'Ann\u001bK']) {
      expect(refused(name), JSON.stringify(name)).toBe(DISPLAY_NAME_CHARACTERS)
    }
  })

  it('refuses a name that imitates the app or a role in it, however it is spaced or cased', () => {
    for (const name of ['WireBender', 'wirebender', 'Wire Bender', 'WIRE-BENDER', 'WireBender Team', 'wirebender.net', 'Admin', 'ADMIN', ' a d m i n ', 'Administrator', 'Local', 'Guest', 'guest!', 'The Owner', 'A collaborator', 'Support', 'Moderator', 'Ｇｕｅｓｔ']) {
      expect(refused(name), name).toBe(DISPLAY_NAME_RESERVED)
    }
    for (const word of RESERVED_DISPLAY_NAMES) expect(refused(word), word).toBe(DISPLAY_NAME_RESERVED)
    // A name that only contains a reserved word is a name.
    for (const name of ['Guestav', 'Adminta', 'Localhost Larry', 'The bender of wire', 'Ann (admin of nothing)']) expect(stored(name)).toBe(name)
  })

  it('anything but a text or null is refused', () => {
    for (const v of [1, true, [], {}, undefined]) expect(judgeDisplayName(v).ok).toBe(false)
  })
})

describe('nameShown: what name a viewer sees for an account on a board', () => {
  const ann: NamedAccount = { id: 'ann', name: 'Annelise Provider-Name', displayName: null }
  const annK: NamedAccount = { ...ann, displayName: 'Ann K' }

  it('the account itself sees its account name, whatever it may do on the board', () => {
    expect(nameShown({ userId: 'ann', canEdit: false }, ann)).toBe('Annelise Provider-Name')
    expect(nameShown({ userId: 'ann', canEdit: false }, annK)).toBe('Annelise Provider-Name')
  })

  it('whoever may edit the board sees the account name', () => {
    expect(nameShown({ userId: 'bob', canEdit: true }, ann)).toBe('Annelise Provider-Name')
    expect(nameShown({ userId: 'bob', canEdit: true }, annK)).toBe('Annelise Provider-Name')
  })

  it('everyone else sees the display name, or nothing', () => {
    for (const userId of ['cy', null]) {
      expect(nameShown({ userId, canEdit: false }, ann)).toBeNull()
      expect(nameShown({ userId, canEdit: false }, annK)).toBe('Ann K')
    }
  })
})
