import { LEG_DIAMETER_MM } from '../footprints'

/** Physical sizes for the 3D scene, mm. */
export const BOARD_THICKNESS_MM = 1.6
/** A breadboard's plastic block. Its top is y = 0 like a board's; legs and jumper ends go into it. */
export const BREADBOARD_THICKNESS_MM = 8.5
export const HOLE_DIAMETER_MM = 1.0
export const PAD_DIAMETER_MM = 1.8
export const COPPER_THICKNESS_MM = 0.05
export const BARE_WIRE_DIAMETER_MM = 0.6
export const INSULATED_WIRE_DIAMETER_MM = 1.4
/** Legs share core's diameter, which the check's touchesTab also uses. */
export { LEG_DIAMETER_MM }
/** How far legs stick out below the bottom surface. */
export const LEG_BELOW_MM = 1.5
export const SOLDER_BASE_DIAMETER_MM = 1.8
export const SOLDER_HEIGHT_MM = 0.9
/** The slab's margin past the outer holes, in pitches: room for the printed numbers. */
export const EDGE_MARGIN_PITCH = 1.5
/** Where the printed numbers sit, in pitches past the outer holes: where one more hole would be. */
export const LABEL_OFFSET_PITCH = 1
/** Height of the printed numbers on the top surface, mm. */
export const LABEL_TEXT_MM = 1.4
/** y of the bottom surface; the top surface is y = 0. */
export const BOARD_BOTTOM_Y = -BOARD_THICKNESS_MM
/** y of a leg's cut end under the board. */
export const LEG_END_Y = BOARD_BOTTOM_Y - LEG_BELOW_MM
/** y of a folded leg's axis: lying on the bottom surface. A folded leg ends here, not at LEG_END_Y. */
export const LEG_FOLD_Y = BOARD_BOTTOM_Y - LEG_DIAMETER_MM / 2

export const COLORS = {
  board: '#8a7a45',
  pad: '#c9ccc4',
  copper: '#b87333',
  insulatedFallback: '#1f6fb2',
  leg: '#c3c7cb',
  solder: '#a9aeb3',
  bridge: '#c8c8c8',
  black: '#1d1f21',
  relay: '#2f4f7a',
  relayBase: '#1f2a38',
  relayPrint: '#c8d2de',
  tab: '#c0c4c8',
  terminal: '#2f8f4e',
  headerPin: '#d4af37',
  polyfuse: '#e3c23a',
  resistor: '#d9c7a0',
  diode: '#1d1f21',
  /** A glass signal diode (1N4148): the orange-brown glass. */
  diodeGlass: '#c4622d',
  diodeStripe: '#9aa0a6',
  capDisc: '#d9822b',
  socket: '#2b2d30',
  /** A USB socket's tin shell. */
  usbShell: '#c3c7cb',
  /** A metal can: a crystal, a TO-18 transistor. */
  can: '#c6cacd',
  /** A light-dependent resistor's ceramic head and the track on its face. */
  ldr: '#e6dfcc',
  ldrTrack: '#c2452d',
  /** The 8-pin Wi-Fi module's PCB and its printed antenna. */
  pcbEsp01: '#1f3a5f',
  antenna: '#c9a646',
  /** A JST connector's nylon housing. */
  jstHousing: '#ece4cf',
  rubber: '#2a2a2a',
  capElec: '#1f3f73',
  capElecStripe: '#c9d2dc',
  ledRed: '#d8263a',
  ledGreen: '#2fb34a',
  ledBlue: '#2a63d8',
  ledYellow: '#f2c230',
  ledWhite: '#eef2f4',
  ledOrange: '#f07d1e',
  buttonCover: '#b9bec3',
  relaySrd: '#1f5fbf',
  trimmer: '#2b5fb4',
  brass: '#c9a646',
  dial: '#ececec',
  /** Pin-1 marks on dark or blue bodies (relay dot, header triangle). */
  markLight: '#e8e8e8',
  /** Moulded marks on a black body (DIP notch and dot). */
  markDark: '#4a4e52',
  screw: '#9aa0a6',
  slot: '#2a2c2e',
  wireEntry: '#16201b',
  tabHole: '#16150f',
  /** The column and row numbers printed on the top surface. */
  print: '#ece6d2',
  breadboard: '#f1ede2',
  breadboardPrint: '#5d5a52',
  channel: '#dcd4c1',
  railPlus: '#d62839',
  railMinus: '#1f5fbf',
  /** A blocked hole's patch (no-go zones, round mounting holes). */
  noGo: '#c8695a',
  mountRing: '#d8d8d0'
} as const
