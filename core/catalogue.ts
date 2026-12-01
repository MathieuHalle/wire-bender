// What the Place tool's picker offers: the footprint library as parts a maker reaches for,
// grouped by category. A family (headers, DIPs, terminals…) is one entry with its sizes, each
// size one footprint id. Built over FOOTPRINTS, so a footprint the library drops can't linger.
import { BUTTON_HEIGHTS, CAP_ELEC_SIZES, DIP_PINS, FOOTPRINTS, HEADER_MAX, JST_XH_PINS, TERMINAL_POLES } from './footprints'

export const CATEGORIES = ['Passives', 'LEDs', 'Semiconductors', 'ICs', 'Connectors', 'Switches', 'Relays', 'Modules'] as const
export type Category = (typeof CATEGORIES)[number]

export interface CatalogueSize { label: string, footprint: string }

export interface CatalogueEntry {
  /** Stable key for the picker (and its "recent" list). */
  id: string
  name: string
  category: Category
  /** The ref letters a new part gets (KiCad's): R, C, D, Q, U, J, SW, RV, K, F, A, Y. */
  prefix: string
  /** The value a new part starts with, when the footprint alone doesn't say what it is. */
  value?: string
  /** More words the search finds it by: what people call it, and the parts it is for. */
  keywords?: string
  sizes: CatalogueSize[]
  /** The size picked first. */
  defaultFootprint: string
}

const range = (from: number, to: number, step = 1): number[] =>
  Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step)

const size = (footprint: string, label = FOOTPRINTS[footprint]?.name ?? footprint): CatalogueSize => ({ label, footprint })

function entry(e: Omit<CatalogueEntry, 'defaultFootprint'> & { defaultFootprint?: string }): CatalogueEntry {
  return { ...e, defaultFootprint: e.defaultFootprint ?? e.sizes[0]!.footprint }
}

const dipSizes = (wide: boolean, socket: boolean) =>
  range(wide ? DIP_PINS.wideMin : DIP_PINS.min, DIP_PINS.max, 2)
    .map(n => size(`dip${n}${wide ? '-wide' : ''}${socket ? '-socket' : ''}`, `${n} pins`))

const headerSizes = (kind: 'header' | 'socket', rows: 1 | 2) =>
  range(1, HEADER_MAX).map(n => size(`${kind}-${rows}x${n}`, `${rows} x ${n}`))

export const CATALOGUE: CatalogueEntry[] = [
  entry({ id: 'resistor', name: 'Resistor', category: 'Passives', prefix: 'R', sizes: [size('axial', 'Axial, 1/4 W')] }),
  entry({ id: 'cap-disc', name: 'Disc capacitor', category: 'Passives', prefix: 'C', sizes: [size('cap-disc', 'Disc, 2.54 or 5.08')] }),
  entry({
    id: 'cap-elec', name: 'Electrolytic capacitor', category: 'Passives', prefix: 'C',
    sizes: CAP_ELEC_SIZES.map(({ d, h }) => size(`cap-elec-${d}x${h}`, `${d} x ${h} mm`))
  }),
  entry({ id: 'polyfuse', name: 'Polyfuse', category: 'Passives', prefix: 'F', sizes: [size('polyfuse-radial', 'Radial')] }),
  entry({
    id: 'trimmer', name: 'Trimmer', category: 'Passives', prefix: 'RV',
    sizes: [size('trimmer-3362p', '3362P, single turn'), size('trimmer-3296w', '3296W, multi-turn')]
  }),
  entry({
    id: 'crystal', name: 'Crystal (quartz), HC-49', category: 'Passives', prefix: 'Y', keywords: 'xtal resonator oscillator',
    sizes: [size('crystal-hc49s', 'HC-49/S, low profile (3.5 mm)'), size('crystal-hc49u', 'HC-49/U, tall (13.5 mm)')]
  }),
  entry({
    id: 'ldr', name: 'Light-dependent resistor (LDR)', category: 'Passives', prefix: 'R', keywords: 'photoresistor photocell light sensor',
    sizes: [size('ldr-5mm', '5 mm head (bend to fit)')]
  }),
  entry({ id: 'led', name: 'LED', category: 'LEDs', prefix: 'D', sizes: [size('led-3mm', '3 mm'), size('led-5mm', '5 mm')], defaultFootprint: 'led-5mm' }),
  // isDiodePart reads the value: a diode on the axial footprint needs one (owner: 1N4148).
  entry({ id: 'diode', name: 'Diode', category: 'Semiconductors', prefix: 'D', value: '1N4148', sizes: [size('axial', 'Axial')] }),
  entry({ id: 'to92', name: 'TO-92 transistor', category: 'Semiconductors', prefix: 'Q', sizes: [size('to92', 'TO-92')] }),
  entry({
    id: 'to220', name: 'TO-220 transistor', category: 'Semiconductors', prefix: 'Q', keywords: 'IRF540 IRF520 TIP31 TIP41 TIP120 darlington',
    sizes: [size('to220-gds', 'G D S (power MOSFET)'), size('to220-bce', 'B C E (bipolar power transistor)')]
  }),
  // Its own entry: a regulator is a U, and nobody looks for a 7805 under "transistor".
  entry({
    id: 'regulator-to220', name: 'Voltage regulator, TO-220', category: 'Semiconductors', prefix: 'U', keywords: '7805 7809 7812 LM7805 78xx LM317 LM338 linear',
    sizes: [size('to220-igo', 'IN GND OUT (78xx, fixed positive)'), size('to220-aoi', 'ADJ OUT IN (LM317, adjustable)')]
  }),
  entry({
    id: 'to18', name: 'TO-18 metal can transistor', category: 'Semiconductors', prefix: 'Q', keywords: 'BC107 BC108 BC109 2N2222',
    sizes: [size('to18-ebc', 'E B C, tab at the emitter (bend to fit)')]
  }),
  entry({ id: 'dip', name: 'DIP chip', category: 'ICs', prefix: 'U', sizes: dipSizes(false, false), defaultFootprint: 'dip8' }),
  entry({ id: 'dip-wide', name: 'DIP chip, 0.6" wide', category: 'ICs', prefix: 'U', sizes: dipSizes(true, false), defaultFootprint: 'dip40-wide' }),
  entry({ id: 'dip-socket', name: 'DIP chip in a socket', category: 'ICs', prefix: 'U', sizes: dipSizes(false, true), defaultFootprint: 'dip8-socket' }),
  entry({ id: 'dip-wide-socket', name: 'DIP chip, 0.6" wide, in a socket', category: 'ICs', prefix: 'U', sizes: dipSizes(true, true), defaultFootprint: 'dip40-wide-socket' }),
  entry({ id: 'header-1', name: 'Pin header, 1 row', category: 'Connectors', prefix: 'J', sizes: headerSizes('header', 1), defaultFootprint: 'header-1x4' }),
  entry({ id: 'header-2', name: 'Pin header, 2 rows', category: 'Connectors', prefix: 'J', sizes: headerSizes('header', 2), defaultFootprint: 'header-2x5' }),
  entry({ id: 'socket-1', name: 'Female header, 1 row', category: 'Connectors', prefix: 'J', sizes: headerSizes('socket', 1), defaultFootprint: 'socket-1x4' }),
  entry({ id: 'socket-2', name: 'Female header, 2 rows', category: 'Connectors', prefix: 'J', sizes: headerSizes('socket', 2), defaultFootprint: 'socket-2x5' }),
  entry({
    id: 'terminal-508', name: 'Screw terminal, 5.08', category: 'Connectors', prefix: 'J',
    sizes: range(TERMINAL_POLES.min, TERMINAL_POLES.max).map(n => size(`terminal-${n}p-508`, `${n} poles`))
  }),
  entry({
    id: 'jst-xh', name: 'JST XH connector (2.50)', category: 'Connectors', prefix: 'J',
    sizes: range(JST_XH_PINS.min, JST_XH_PINS.max).map(n => size(`jst-xh-${n}p`, `${n} pins`))
  }),
  entry({
    id: 'button-6x6', name: 'Tact switch 6 x 6', category: 'Switches', prefix: 'SW',
    sizes: BUTTON_HEIGHTS.map(h => size(`button-6x6-h${h}`, `${h} mm tall`)), defaultFootprint: 'button-6x6-h5'
  }),
  entry({
    id: 'nano', name: 'Arduino Nano', category: 'Modules', prefix: 'A',
    sizes: [size('module-nano', 'On its pins'), size('module-nano-socket', 'In female headers')]
  }),
  entry({
    id: 'pico', name: 'Raspberry Pi Pico', category: 'Modules', prefix: 'A',
    sizes: [size('module-pico', 'On its pins'), size('module-pico-socket', 'In female headers')]
  }),
  entry({
    id: 'wifi-esp01', name: 'Wi-Fi module, 2 x 4 pins (ESP-01)', category: 'Modules', prefix: 'A', keywords: 'wifi ESP8266',
    sizes: [size('module-esp01', 'On its pins'), size('module-esp01-socket', 'In a female header')]
  }),
  entry({
    id: 'relay', name: 'Relay', category: 'Relays', prefix: 'K',
    sizes: [size('relay-g5v2', 'Omron G5V-2 (DPDT)'), size('relay-srd', 'Songle SRD (SPDT, bend to fit)')]
  })
]

export const CATALOGUE_BY_ID: Record<string, CatalogueEntry> = Object.fromEntries(CATALOGUE.map(e => [e.id, e]))

/**
 * The entries matching `query`: every word of it found in the entry's name, category, prefix,
 * keywords, or one of its sizes' labels or footprint ids (case ignored). An empty query matches all.
 */
export function searchCatalogue(query: string): CatalogueEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return CATALOGUE
  return CATALOGUE.filter((e) => {
    const text = [e.name, e.category, e.prefix, e.value ?? '', e.keywords ?? '', ...e.sizes.flatMap(s => [s.label, s.footprint])].join(' ').toLowerCase()
    return words.every(w => text.includes(w))
  })
}
