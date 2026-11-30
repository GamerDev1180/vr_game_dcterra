/**
 * Physical layout of the ATX motherboard in millimetres, measured from the
 * top-left corner (rear I/O corner) of the PCB as seen with the side panel off.
 * ATX: 305 x 244 mm. Positions follow a typical AM5 ATX board.
 *
 * Board local space (metres): origin at PCB centre on the component side,
 * +X toward the case front, +Y up, -Z out of the board toward the player.
 */
export const BOARD_W = 244;
export const BOARD_H = 305;
export const PCB_THICKNESS = 1.6;

export interface Rect {
  u: number; // centre, mm from left
  v: number; // centre, mm from top
  w: number; // along u
  h: number; // along v
}

export const LAYOUT = {
  socket: { u: 128, v: 82, w: 40, h: 40 } as Rect,
  socketFrame: { u: 128, v: 82, w: 58, h: 70 } as Rect,
  coolerHoles: { u: 128, v: 82, w: 54, h: 90 } as Rect,
  dimm: [
    { id: 'dimm-a1', u: 186, v: 82, w: 6.4, h: 140 },
    { id: 'dimm-a2', u: 195.5, v: 82, w: 6.4, h: 140 },
    { id: 'dimm-b1', u: 205, v: 82, w: 6.4, h: 140 },
    { id: 'dimm-b2', u: 214.5, v: 82, w: 6.4, h: 140 },
  ],
  atx24: { u: 236, v: 120, w: 10, h: 52 } as Rect,
  eps8: { u: 58, v: 9, w: 18.5, h: 8.5 } as Rect,
  pcie: [
    { id: 'pcie-1', u: 72, v: 166, w: 89, h: 8 },
    { id: 'pcie-2', u: 72, v: 250, w: 89, h: 8 },
  ],
  m2: { id: 'm2-1', u: 115, v: 205, w: 80, h: 22 },
  vrmTop: { u: 115, v: 30, w: 70, h: 16 } as Rect,
  vrmLeft: { u: 76, v: 82, w: 16, h: 70 } as Rect,
  ioCover: { u: 18, v: 50, w: 30, h: 96 } as Rect,
  chipset: { u: 190, v: 240, w: 44, h: 44 } as Rect,
  cmos: { u: 160, v: 238, r: 10 },
  debugLeds: { u: 238, v: 22 }, // vertical column, top-right corner (Q-LED style)
  sata: [
    { u: 236, v: 260 },
    { u: 236, v: 274 },
  ],
  frontPanel: { u: 216, v: 297, w: 20, h: 5 } as Rect,
  cpuFan: { u: 162, v: 8, w: 10, h: 5 } as Rect,
  sysFans: [
    { u: 30, v: 300, w: 10, h: 5 },
    { u: 236, v: 210, w: 5, h: 10 },
  ] as Rect[],
  audio: { u: 30, v: 270, w: 50, h: 20 } as Rect,
  mountHoles: [
    [6, 6],
    [128, 6],
    [238, 6],
    [6, 160],
    [128, 160],
    [238, 160],
    [6, 299],
    [128, 299],
    [238, 299],
  ] as [number, number][],
} as const;

const MM = 0.001;

/** mm layout coordinate -> board local metres. */
export function boardX(u: number): number {
  return (u - BOARD_W / 2) * MM;
}
export function boardY(v: number): number {
  return (BOARD_H / 2 - v) * MM;
}
export const mm = (x: number): number => x * MM;
