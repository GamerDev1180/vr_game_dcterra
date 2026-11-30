import type { Mesh, Scene } from '@babylonjs/core';
import type { DebugLed } from '@itvr/shared';
import type { MaterialLibrary } from '../../scene/materials';
import { BOARD_H, BOARD_W, LAYOUT, PCB_THICKNESS } from '../layout';
import { PartBuilder } from '../part-builder';

export interface MotherboardModel {
  mesh: Mesh;
  leds: Record<DebugLed, Mesh>;
}

/** Layout (u,v mm from top-left) -> board-local mm (x right, y up). */
const X = (u: number): number => u - BOARD_W / 2;
const Y = (v: number): number => BOARD_H / 2 - v;

/** Socket-side anchor depths (mm, negative = out of the board toward the player). */
export const ANCHOR_Z = {
  cpuSocket: -4.2,
  coolerMount: -11.2,
  dimm: -2.5,
  pcie: -4,
  m2: -3.5,
  atx24: -9,
  eps8: -8,
} as const;

export function buildMotherboard(scene: Scene, mats: MaterialLibrary): MotherboardModel {
  const b = new PartBuilder(scene, 'motherboard');
  const L = LAYOUT;

  // PCB: textured front face + thin body behind it
  b.plane(BOARD_W, BOARD_H, [0, 0, -0.05], mats.motherboardPcb());
  b.box(
    BOARD_W,
    BOARD_H,
    PCB_THICKNESS,
    [0, 0, PCB_THICKNESS / 2],
    mats.pbr('pcb-edge', { albedo: '#0c0d0e', roughness: 0.6 }),
  );

  // ---- CPU socket (LGA, AM5-style) ----
  const s = L.socket;
  const f = L.socketFrame;
  b.box(f.w, f.h, 1.2, [X(f.u), Y(f.v), -0.6], mats.steelBlack); // backing frame
  // Load-frame rails around the socket
  b.box(f.w, 6, 3.2, [X(f.u), Y(f.v - f.h / 2 + 3), -1.6], mats.nickel);
  b.box(f.w, 6, 3.2, [X(f.u), Y(f.v + f.h / 2 - 3), -1.6], mats.nickel);
  b.box(6, f.h - 12, 3.2, [X(f.u - f.w / 2 + 3), Y(f.v), -1.6], mats.nickel);
  b.box(6, f.h - 12, 3.2, [X(f.u + f.w / 2 - 3), Y(f.v), -1.6], mats.nickel);
  b.box(
    s.w,
    s.h,
    3.4,
    [X(s.u), Y(s.v), -1.7],
    mats.pbr('socket-body', { albedo: '#3a3833', roughness: 0.6 }),
  );
  b.box(s.w - 4, s.h - 4, 0.3, [X(s.u), Y(s.v), -3.5], mats.gold); // LGA contact field
  b.box(3, 3, 0.4, [X(s.u - s.w / 2 + 3), Y(s.v + s.h / 2 - 3), -3.8], mats.plasticWhite); // pin-1 triangle marker
  // Retention lever
  b.cyl(2, f.h + 8, [X(f.u + f.w / 2 + 3), Y(f.v), -2.5], mats.nickel, undefined, 10);
  b.box(8, 3, 2, [X(f.u + f.w / 2 + 3), Y(f.v - f.h / 2 - 5), -3], mats.nickel);
  // Cooler mounting brackets (AM-style plastic retention)
  b.box(12, 10, 9, [X(L.coolerHoles.u), Y(L.coolerHoles.v - L.coolerHoles.h / 2), -4.5], mats.plasticBlack);
  b.box(12, 10, 9, [X(L.coolerHoles.u), Y(L.coolerHoles.v + L.coolerHoles.h / 2), -4.5], mats.plasticBlack);

  // ---- VRM: chokes, caps and heatsinks ----
  const vrmFins = (r: { u: number; v: number; w: number; h: number }, vertical: boolean) => {
    b.box(r.w, r.h, 6, [X(r.u), Y(r.v), -3], mats.darkAluminium);
    const n = 9;
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n - 0.5;
      if (vertical) b.box(r.w - 1, 2.2, 10, [X(r.u), Y(r.v + t * r.h), -11], mats.darkAluminium);
      else b.box(2.2, r.h - 1, 10, [X(r.u + t * r.w), Y(r.v), -11], mats.darkAluminium);
    }
  };
  vrmFins(L.vrmTop, false);
  vrmFins(L.vrmLeft, true);
  for (let i = 0; i < 7; i++) {
    b.box(6, 6, 4.5, [X(L.vrmTop.u - 30 + i * 10), Y(L.vrmTop.v + 13), -2.2], mats.plasticGrey); // chokes
    b.cyl(5, 7, [X(L.vrmTop.u - 30 + i * 10), Y(L.vrmTop.v + 20), -3.5], mats.chip, [Math.PI / 2, 0, 0], 12); // solid caps
    b.cyl(
      5.2,
      0.4,
      [X(L.vrmTop.u - 30 + i * 10), Y(L.vrmTop.v + 20), -7.1],
      mats.aluminium,
      [Math.PI / 2, 0, 0],
      12,
    );
  }

  // ---- Rear I/O cover with accent stripe ----
  b.box(L.ioCover.w, L.ioCover.h, 24, [X(L.ioCover.u), Y(L.ioCover.v), -12], mats.plasticDark);
  b.box(2, L.ioCover.h - 10, 24.4, [X(L.ioCover.u + 8), Y(L.ioCover.v), -12], mats.aluminium);

  // ---- DIMM slots ----
  for (const d of L.dimm) {
    b.box(d.w, d.h, 6.5, [X(d.u), Y(d.v), -3.25], mats.plasticBlack);
    b.box(
      d.w - 2.4,
      d.h - 6,
      0.6,
      [X(d.u), Y(d.v), -6.6],
      mats.pbr('slot-groove', { albedo: '#020202', roughness: 0.9 }),
    );
    b.box(d.w + 0.6, 2, 5, [X(d.u), Y(d.v - 27), -4], mats.plasticBlack); // key ridge area
    // latches
    b.box(d.w + 1, 6, 10, [X(d.u), Y(d.v - d.h / 2 - 2), -5], mats.plasticGrey);
    b.box(d.w + 1, 6, 10, [X(d.u), Y(d.v + d.h / 2 + 2), -5], mats.plasticGrey);
  }

  // ---- PCIe slots (slot 1 steel-reinforced) ----
  L.pcie.forEach((p, i) => {
    b.box(p.w, p.h, 11, [X(p.u), Y(p.v), -5.5], mats.plasticBlack);
    b.box(p.w - 6, p.h - 4, 0.6, [X(p.u), Y(p.v), -11.1], mats.pbr('slot-groove', { albedo: '#020202' }));
    if (i === 0) b.box(p.w + 1, p.h + 1, 9, [X(p.u), Y(p.v), -5], mats.nickel);
    b.box(6, p.h + 2, 12, [X(p.u + p.w / 2 + 4), Y(p.v), -6], mats.plasticGrey); // retention latch
  });

  // ---- M.2 slot ----
  const m2 = L.m2;
  b.box(6, 22, 4.2, [X(m2.u - m2.w / 2 - 3), Y(m2.v), -2.1], mats.plasticBlack); // key-M connector
  b.cyl(5, 3, [X(m2.u + m2.w / 2), Y(m2.v), -1.5], mats.gold, [Math.PI / 2, 0, 0], 12); // standoff
  b.cyl(2.5, 1.2, [X(m2.u + m2.w / 2), Y(m2.v), -3.4], mats.nickel, [Math.PI / 2, 0, 0], 10);

  // ---- Power connectors ----
  const a = L.atx24;
  b.box(a.w, a.h, 14, [X(a.u), Y(a.v), -7], mats.plasticBlack);
  for (let r = 0; r < 12; r++)
    for (let c = 0; c < 2; c++)
      b.box(
        3,
        3,
        0.5,
        [X(a.u - 2.1 + c * 4.2), Y(a.v - a.h / 2 + 2.2 + r * 4.2), -14.1],
        mats.pbr('pin-hole', { albedo: '#030303' }),
      );
  const e = L.eps8;
  b.box(e.w, e.h, 13, [X(e.u), Y(e.v), -6.5], mats.plasticBlack);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 2; r++)
      b.box(
        3,
        3,
        0.5,
        [X(e.u - 6.3 + c * 4.2), Y(e.v - 2.1 + r * 4.2), -13.1],
        mats.pbr('pin-hole', { albedo: '#030303' }),
      );

  // ---- Chipset, CMOS battery, SATA, headers ----
  const ch = L.chipset;
  b.box(ch.w, ch.h, 9, [X(ch.u), Y(ch.v), -4.5], mats.darkAluminium);
  b.box(ch.w - 10, 4, 9.3, [X(ch.u), Y(ch.v), -4.6], mats.aluminium);
  b.cyl(L.cmos.r * 2 + 2, 4, [X(L.cmos.u), Y(L.cmos.v), -2], mats.plasticBlack, [Math.PI / 2, 0, 0], 28);
  b.cyl(L.cmos.r * 2, 3.2, [X(L.cmos.u), Y(L.cmos.v), -4.2], mats.nickel, [Math.PI / 2, 0, 0], 28);
  for (const p of L.sata) b.box(8, 12, 7, [X(p.u), Y(p.v), -3.5], mats.plasticBlack);
  const header = (r: { u: number; v: number; w: number; h: number }) => {
    b.box(r.w, r.h, 2.5, [X(r.u), Y(r.v), -1.25], mats.plasticBlack);
    const cols = Math.max(1, Math.round(r.w / 2.54));
    const rows = Math.max(1, Math.round(r.h / 2.54));
    for (let i = 0; i < cols; i++)
      for (let j = 0; j < rows; j++)
        b.box(
          0.64,
          0.64,
          6,
          [X(r.u - r.w / 2 + 1.27 + i * 2.54), Y(r.v - r.h / 2 + 1.27 + j * 2.54), -5.5],
          mats.gold,
        );
  };
  header(L.frontPanel);
  header(L.cpuFan);
  L.sysFans.forEach(header);
  // Audio codec + gold caps
  b.box(10, 10, 1.4, [X(L.audio.u), Y(L.audio.v), -0.7], mats.chip);
  for (let i = 0; i < 5; i++)
    b.cyl(
      6,
      9,
      [X(L.audio.u - 18 + i * 8), Y(L.audio.v + 6), -4.5],
      mats.pbr('audio-cap', { albedo: '#C9A227', metallic: 0.6, roughness: 0.35 }),
      [Math.PI / 2, 0, 0],
      14,
    );
  // Mounting screws
  for (const [u, v] of L.mountHoles) b.cyl(6, 1.6, [X(u), Y(v), -0.8], mats.nickel, [Math.PI / 2, 0, 0], 14);

  // ---- Debug LEDs (separate meshes so their emissive can change) ----
  const leds = {} as Record<DebugLed, Mesh>;
  (['CPU', 'DRAM', 'VGA', 'BOOT'] as DebugLed[]).forEach((name, i) => {
    const m = b.boxSeparate(
      3,
      2,
      1.2,
      [X(L.debugLeds.u), Y(L.debugLeds.v + i * 9), -0.6],
      mats.emissive(`led-${name}-off`, '#200606'),
    );
    leds[name] = m;
  });
  const mesh = b.build();
  return { mesh, leds };
}
