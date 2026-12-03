import { describe, expect, it } from 'vitest'
import {
  DISPLAY_NAME_CHARACTERS, DISPLAY_NAME_LENGTH, DISPLAY_NAME_MARKS, DISPLAY_NAME_RESERVED, MAX_DISPLAY_NAME, NEUTRAL_AUTHOR, NEUTRAL_LABELS,
  NEUTRAL_OWNER, NEUTRAL_PEER, NEUTRAL_TOKEN, RESERVED_ROLE_WORDS, RESERVED_WHOLE_NAMES, displayNameKey, judgeDisplayName, nameShown, type NamedAccount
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
    expect(stored('Ann\u00a0\u00a0K')).toBe('Ann K')
    // Stored in one form (NFKC): full-width letters become plain ones.
    expect(stored('\uff21\uff4e\uff4e\u3000\uff2b')).toBe('Ann K')
    // A line break pasted after the name is not in it.
    expect(stored('Ann K\n')).toBe('Ann K')
  })

  it('is free text: accents, other scripts, emoji, punctuation', () => {
    for (const name of ['Zoë Müller-Šimić', 'Нина', '山田 太郎', 'محمد', 'Ngọc Ánh', 'D\'Arcy & co.', '<b>Ann</b>', 'Ann 🛠️']) expect(stored(name)).toBe(name)
    // Composed and decomposed forms are stored the same.
    expect(stored('Zoë')).toBe('Zoë')
  })

  it('keeps the joiners a script needs inside a name, drops them at its edges', () => {
    expect(stored('می\u200cخواهم')).toBe('می\u200cخواهم')
    expect(stored('👩\u200d🔧 Ann')).toBe('👩\u200d🔧 Ann')
    expect(stored('\u200dAnn\u200c')).toBe('Ann')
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
    for (const name of ['Ann\nK', 'Ann\r\nK', 'Ann\tK', 'Ann\u0000K', 'Ann\u2028K', 'Ann\u2029K', 'Ann\u200bK', 'Ann\u202eK', 'Ann\u2066K', 'Ann\ufeffK', 'Ann\ud800K', 'Ann\u001bK']) {
      expect(refused(name), JSON.stringify(name)).toBe(DISPLAY_NAME_CHARACTERS)
    }
  })

  it('characters that render blank are spaces: a name made of them is no name, and they hide nothing', () => {
    // Hangul fillers, the braille blank, the odd space separators.
    for (const blank of ['\u3164\u3164', '\u2800\u2800', '\u115f\u1160', '\uffa0\uffa0\uffa0', '\u2003\u3000', ' \u3164 \u2800 ']) expect(stored(blank), JSON.stringify(blank)).toBeNull()
    expect(stored('Ann\u3164\u2800K')).toBe('Ann K')
    expect(stored('\u2800Ann K\u3164')).toBe('Ann K')
    // One visible character padded with blanks is still one character.
    expect(refused('A\u3164\u3164')).toBe(DISPLAY_NAME_LENGTH)
    expect(refused('A\u200d\u200d\u2800')).toBe(DISPLAY_NAME_LENGTH)
    // A reserved word padded with a blank renders exactly as the word.
    for (const name of ['Admin\u3164', '\u2800Guest', 'Admin\u2800\u2800', 'The\u3164owner']) expect(refused(name), JSON.stringify(name)).toBe(DISPLAY_NAME_RESERVED)
  })

  it('refuses tags, unassigned code points and other invisible format characters', () => {
    for (const name of ['Ann\u{e0041}K', 'Ann\u061cK', 'Ann\u{10ffff}K', 'Ann\u2060K']) expect(refused(name), JSON.stringify(name)).toBe(DISPLAY_NAME_CHARACTERS)
  })

  it('refuses the app\'s name anywhere in a name, however it is spaced, cased or dressed up', () => {
    for (const name of ['WireBender', 'wirebender', 'Wire Bender', 'WIRE-BENDER', 'W I R E B E N D E R', 'WireBender Team', 'Official WireBender', 'The WireBender crew', 'wirebender.net', 'Ｗｉｒｅｂｅｎｄｅｒ', 'Wírébéndér']) {
      expect(refused(name), name).toBe(DISPLAY_NAME_RESERVED)
    }
    expect(stored('The bender of wire')).toBe('The bender of wire')
  })

  it('refuses a role word as a word anywhere in a name', () => {
    for (const word of RESERVED_ROLE_WORDS) {
      for (const name of [word, word.toUpperCase(), `Site ${word}`, `${word} (official)`, `x-${word}-x`]) expect(refused(name), name).toBe(DISPLAY_NAME_RESERVED)
    }
    for (const name of ['Admin', ' a d m i n ', 'a-d-m-i-n', 'Ａｄｍｉｎ', 'Ádmin', 'Ann (admin of nothing)', 'Tom Staff']) expect(refused(name), name).toBe(DISPLAY_NAME_RESERVED)
    // A name that only contains the letters of one is a name.
    for (const name of ['Adminta', 'Badminton fan', 'Staffan', 'Supportive Sue']) expect(stored(name)).toBe(name)
  })

  it('refuses every neutral label the app shows in place of a name, and the other names it uses for someone', () => {
    expect(NEUTRAL_LABELS).toEqual([NEUTRAL_OWNER, NEUTRAL_AUTHOR, NEUTRAL_PEER, NEUTRAL_TOKEN])
    expect([...NEUTRAL_LABELS]).toEqual(['The owner', 'A collaborator', 'Guest', 'A script or assistant'])
    for (const label of NEUTRAL_LABELS) {
      for (const name of [label, label.toUpperCase(), label.toLowerCase(), `  ${label}.`, label.replace(/ /g, '\u3164'), label.replace(/ /g, '')]) expect(refused(name), name).toBe(DISPLAY_NAME_RESERVED)
    }
    for (const word of RESERVED_WHOLE_NAMES) expect(refused(word), word).toBe(DISPLAY_NAME_RESERVED)
    for (const name of ['Local', 'guest!', 'Ｇｕｅｓｔ', 'Visitor', 'Recovered', 'Owner', 'Collaborator']) expect(refused(name), name).toBe(DISPLAY_NAME_RESERVED)
    // These are refused as a whole name only: inside a longer name they claim nothing.
    for (const name of ['Guestav', 'Local Larry', 'Localhost', 'Owner of two cats', 'System of a Dawn']) expect(stored(name)).toBe(name)
  })

  it('look-alike letters do not get a reserved word through; real Cyrillic and Greek names are names', () => {
    // A Cyrillic А, о, е, с; a Greek Α, ο, Ρ.
    for (const name of ['\u0410dmin', 'Adm\u0456n', 'The \u043ewner', 'Wir\u0435Bender Team', 'Gu\u0435st', 'A \u0441ollaborator', '\u0391dmin', 'M\u03bfderator', 'Supp\u043ert', 'St\u0430ff', 'S\u0443st\u0435m']) {
      expect(refused(name), JSON.stringify(name)).toBe(DISPLAY_NAME_RESERVED)
    }
    expect(displayNameKey('\u0410dm\u0456n')).toBe('admin')
    for (const name of ['Ольга', 'Нина', 'Сергей', 'Αλέξανδρος', 'Ελένη', 'Renée', '李雷', 'José María', 'Zoë Müller-Šimić', 'Мама Оля']) expect(stored(name)).toBe(name)
  })

  it('caps combining marks: no stack of them, and legitimate accents pass', () => {
    expect(refused(`Z${'\u0301'.repeat(39)}`)).toBe(DISPLAY_NAME_MARKS)
    expect(refused(`Ann${'\u0336'.repeat(6)}`)).toBe(DISPLAY_NAME_MARKS)
    // Many characters with a few marks each: too many in all.
    expect(refused('a\u0336\u0335\u0334'.repeat(8))).toBe(DISPLAY_NAME_MARKS)
    // Marks with nothing to sit on at the start are dropped.
    expect(stored('\u0301\u0301Ann')).toBe('Ann')
    // Two marks are not two characters.
    expect(refused('a\u0336\u0335')).toBe(DISPLAY_NAME_LENGTH)
    for (const name of ['Nguyễn Thị Ánh', 'Ngọc Ánh', 'हिन्दी प्रेमी', 'สมชาย ใจดี', 'עִבְרִית', 'Ann 🛠️', 'Zoe\u0308 Mu\u0308ller']) expect(judgeDisplayName(name).ok, name).toBe(true)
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
