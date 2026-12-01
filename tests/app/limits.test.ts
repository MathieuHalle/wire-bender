import { describe, expect, it } from 'vitest'
import { boardsLabel, limitNotice, storageLabel, type MeLimits } from '../../app/utils/limits'

const limits = (count: number, limit: number | null, storage: MeLimits['storage'] = null): MeLimits => ({ boards: { count, limit }, storage })

describe('the account\'s limits in words', () => {
  it('the board count against the limit, only when there is one', () => {
    expect(boardsLabel(limits(3, 5))).toBe('3 of 5 boards')
    expect(boardsLabel(limits(7, 5))).toBe('7 of 5 boards')
    expect(boardsLabel(limits(3, null))).toBeNull()
    expect(boardsLabel(null)).toBeNull()
    expect(boardsLabel(undefined)).toBeNull()
  })

  it('the storage used against the ceiling, only when there is one', () => {
    expect(storageLabel(limits(1, 5, { usedBytes: 1_234_567, limitBytes: 100_000_000 }))).toBe('1.2 of 100.0 MB used')
    expect(storageLabel(limits(1, 5))).toBeNull()
    expect(storageLabel(null)).toBeNull()
  })
})

describe('the notice when no more boards can be made', () => {
  it('none under the limits, signed out, or with no limits (local mode)', () => {
    expect(limitNotice(limits(2, 5, { usedBytes: 10, limitBytes: 100 }), false)).toBeNull()
    expect(limitNotice(limits(900, null), true)).toBeNull()
    expect(limitNotice(null, false)).toBeNull()
  })

  it('at or over the board limit: what still works, and how to make room', () => {
    expect(limitNotice(limits(5, 5), false)).toEqual({
      title: 'Board limit reached (5 of 5)',
      description: 'You can still open, edit, download and delete every board you have. To make, import, duplicate or fork another, move one to the trash or ask for premium.'
    })
    expect(limitNotice(limits(8, 5), false)?.title).toBe('Board limit reached (8 of 5)')
    // A premium account is not told to ask for premium.
    expect(limitNotice(limits(2000, 2000), true)?.description).toMatch(/move one to the trash\.$/)
  })

  it('at the storage ceiling', () => {
    expect(limitNotice(limits(2, 5, { usedBytes: 101_500_000, limitBytes: 100_000_000 }), true)).toEqual({
      title: 'Storage limit reached (101.5 of 100.0 MB)',
      description: 'You can still open, edit, download and delete every board you have. To make, import, duplicate or fork another, download a board you no longer need, then delete it for good from the trash.'
    })
  })

  it('the ceiling is the one the server reports for the account\'s kind', () => {
    // 60 MB stored; the server gives premium accounts 1000 MB and non-premium accounts 50 MB.
    const premium = limits(2, 2000, { usedBytes: 60_000_000, limitBytes: 1_000_000_000 })
    expect(limitNotice(premium, true)).toBeNull()
    expect(storageLabel(premium)).toBe('60.0 of 1000.0 MB used')
    // The same account after losing premium: over the smaller ceiling, and told so.
    const lost = limits(2, 200, { usedBytes: 60_000_000, limitBytes: 50_000_000 })
    expect(limitNotice(lost, false)?.title).toBe('Storage limit reached (60.0 of 50.0 MB)')
    expect(limitNotice(lost, false)?.description).toMatch(/^You can still open, edit, download and delete every board you have\./)
    expect(storageLabel(lost)).toBe('60.0 of 50.0 MB used')
  })
})
