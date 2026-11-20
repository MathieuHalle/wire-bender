import { describe, it, expect } from 'vitest'
import { CATALOGUE, CATEGORIES, searchCatalogue } from '~core/catalogue'
import { FOOTPRINTS } from '~core/footprints'

describe('the catalogue', () => {
  it('names only real footprints, and its defaults are among its sizes', () => {
    for (const e of CATALOGUE) {
      for (const s of e.sizes) expect(FOOTPRINTS, `${e.id}: ${s.footprint}`).toHaveProperty([s.footprint])
      expect(e.sizes.map(s => s.footprint)).toContain(e.defaultFootprint)
      expect(CATEGORIES).toContain(e.category)
      expect(e.prefix).toMatch(/^[A-Z]+$/)
    }
  })

  it('offers every footprint in the library', () => {
    const offered = new Set(CATALOGUE.flatMap(e => e.sizes.map(s => s.footprint)))
    expect(Object.keys(FOOTPRINTS).filter(id => !offered.has(id))).toEqual([])
  })

  it('has unique entry ids', () => {
    expect(new Set(CATALOGUE.map(e => e.id)).size).toBe(CATALOGUE.length)
  })

  it('starts a diode with a value the drawing reads as a diode', () => {
    expect(CATALOGUE.find(e => e.id === 'diode')).toMatchObject({ prefix: 'D', value: '1N4148', defaultFootprint: 'axial' })
  })
})

describe('searchCatalogue', () => {
  const ids = (q: string) => searchCatalogue(q).map(e => e.id)
  it('matches every word, in names, sizes and footprint ids', () => {
    expect(ids('')).toHaveLength(CATALOGUE.length)
    expect(ids('relay')).toEqual(['relay'])
    expect(ids('dip socket')).toEqual(['dip-socket', 'dip-wide-socket'])
    expect(ids('1N4148')).toEqual(['diode'])
    expect(ids('header 2x5')).toEqual(['header-2', 'socket-2'])
    expect(ids('pin header 2x5')).toEqual(['header-2'])
    expect(ids('zzz')).toEqual([])
  })
})
