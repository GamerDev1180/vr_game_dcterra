import type { Mesh, Scene } from '@babylonjs/core';
import type { CoolerSpec, CpuSpec, GpuSpec, RamSpec, StorageSpec } from '@itvr/shared';
import type { MaterialLibrary } from '../../scene/materials';
import { PartBuilder } from '../part-builder';
import { buildFan } from './fan';

/**
 * Component models. Local frame convention (matches slot anchors):
 *   origin = the point that seats on the slot anchor,
 *   -Z     = away from the motherboard (toward the player when installed),
 *   +Y     = up, +X = toward the case front.
 * All dimensions in mm, real-world proportions.
 */

export interface PartModel {
  mesh: Mesh;
  rotors: Mesh[];
}

const HALF_PI = Math.PI / 2;

export function buildCpu(scene: Scene, mats: MaterialLibrary, spec: CpuSpec): PartModel {
  const b = new PartBuilder(scene, spec.id);
  const isIntel = spec.socket.startsWith('LGA');
  const [w, h] = isIntel ? [37.5, 45] : [40, 40];
  b.box(w, h, 1.3, [0, 0, -0.65], mats.greenSubstrate);
  b.box(w - 2, h - 2, 0.15, [0, 0, -0.05], mats.gold); // land pads underside
  // IHS: AM-style with cutouts exposing caps, LGA-style rectangular
  const ihsMat = mats.nickel;
  if (isIntel) {
    b.box(w - 7, h - 10, 4.3, [0, 0, -3.4], ihsMat);
    b.box(w - 1, 6, 1.6, [0, h / 2 - 5, -2], ihsMat);
    b.box(w - 1, 6, 1.6, [0, -h / 2 + 5, -2], ihsMat);
  } else {
    b.box(32, 32, 4.6, [0, 0, -3.6], ihsMat);
    for (const [x, y] of [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ] as const) {
      b.box(x ? 3.5 : 12, y ? 3.5 : 12, 3, [x * 17.5, y * 17.5, -2.8], ihsMat);
    }
    for (const [x, y] of [
      [-1, -1],
      [-1, 1],
      [1, -1],
      [1, 1],
    ] as const) {
      for (let i = 0; i < 3; i++) b.box(1, 0.6, 0.6, [x * 17.6, y * (13 + i * 1.6), -1.6], mats.plasticGrey);
    }
  }
  const sticker = mats.sticker(
    spec.id,
    [spec.model, `${spec.socket}  ${spec.cores}C`, `${spec.baseClockMhz} MHz`],
    '#b9bcc0',
    '#3c3f44',
    '#b9bcc0',
  );
  b.plane(isIntel ? 22 : 26, isIntel ? 22 : 26, [0, 0, isIntel ? -5.6 : -5.95], sticker);
  b.box(2.5, 2.5, 0.2, [-w / 2 + 2, -h / 2 + 2, -1.35], mats.gold); // pin-1 triangle
  return { mesh: b.build(), rotors: [] };
}

export function buildRam(scene: Scene, mats: MaterialLibrary, spec: RamSpec): PartModel {
  const b = new PartBuilder(scene, spec.id);
  const len = 133.35;
  const height = 31.25;
  const isDdr5 = spec.memoryType === 'DDR5';
  // Key notch offset from centre differs between DDR4 and DDR5 — the physical reason they cannot swap.
  const notchY = isDdr5 ? 3.5 : -8.5;
  const pcbZ = -height / 2;
  b.box(1.2, len, height - 3.6, [0, 0, pcbZ - 1.8], mats.ramPcb);
  // Contact edge split around the key notch
  const left = len / 2 + notchY - 1.2;
  const right = len / 2 - notchY - 1.2;
  b.box(1.22, left, 3.6, [0, -len / 2 + left / 2, -1.8], mats.ramPcb);
  b.box(1.22, right, 3.6, [0, len / 2 - right / 2, -1.8], mats.ramPcb);
  b.box(1.3, left - 2, 2.8, [0, -len / 2 + left / 2, -1.6], mats.gold);
  b.box(1.3, right - 2, 2.8, [0, len / 2 - right / 2, -1.6], mats.gold);
  // Retention notches at the short edges
  b.box(1.25, 3, 4, [0, -len / 2 + 1.5, -18], mats.pbr('ram-notch', { albedo: '#050505' }));
  b.box(1.25, 3, 4, [0, len / 2 - 1.5, -18], mats.pbr('ram-notch', { albedo: '#050505' }));

  if (isDdr5) {
    // Aluminium heat spreader on both sides + top fin
    const hs = mats.pbr('ram-heatsink', {
      albedo: '#202226',
      metallic: 0.85,
      roughness: 0.35,
      bumpTexture: mats.brushedNormal,
      bumpLevel: 0.2,
    });
    b.box(1.4, len - 2, height - 8, [-1.4, 0, -height / 2 - 3.5], hs);
    b.box(1.4, len - 2, height - 8, [1.4, 0, -height / 2 - 3.5], hs);
    b.box(4.6, len - 2, 8, [0, 0, -height - 4], hs);
    b.box(4.7, 30, 4, [0, 30, -height - 4], mats.aluminium);
    const label = mats.sticker(
      spec.id,
      [spec.model.split(' ')[0] ?? '', `${spec.capacityGb}GB ${spec.memoryType}`, `${spec.speedMtps} MT/s`],
      '#e5e5e5',
      '#202020',
      '#c23b2a',
    );
    b.plane(26, 70, [-2.15, 0, -height / 2 - 2], label, [0, HALF_PI, HALF_PI]);
    // PMIC visible below spreader
    b.box(1.6, 5, 4, [-0.9, -len / 2 + 22, -6], mats.chip);
  } else {
    // Bare green DDR4 stick with visible DRAM packages
    for (let side = -1; side <= 1; side += 2)
      for (let i = 0; i < 8; i++) b.box(1, 10, 11, [side * 1.05, -len / 2 + 12 + i * 15.5, -16], mats.chip);
    const label = mats.sticker(
      spec.id,
      [`${spec.capacityGb}GB ${spec.memoryType}`, `${spec.speedMtps}`],
      '#f0f0f0',
      '#202020',
      '#2a6bc2',
    );
    b.plane(10, 30, [-1.7, len / 2 - 25, -26], label, [0, HALF_PI, HALF_PI]);
  }
  return { mesh: b.build(), rotors: [] };
}

/** GPU: PCB horizontal (XZ plane), fans facing down (-Y), fingers at z=0 enter the slot along +Z. */
export const GPU_POWER_SOCKET = { x: 172, y: 6, z: -119 } as const;

export function buildGpu(scene: Scene, mats: MaterialLibrary, spec: GpuSpec): PartModel {
  const b = new PartBuilder(scene, spec.id);
  const L = spec.lengthMm;
  const x0 = -75; // bracket end
  const x1 = x0 + L;
  const cx = (x0 + x1) / 2;
  const zH = -120; // top edge (toward side panel)
  // Edge fingers
  b.box(89, 1.7, 8, [0, 0, -4], mats.gold);
  b.box(6, 1.7, 8, [-48, 0, -4], mats.pbr('pcb-black', { albedo: '#0f1012', roughness: 0.5 }));
  // PCB
  b.box(
    L - 30,
    1.6,
    112,
    [cx - 15, 0, -8 - 56],
    mats.pbr('pcb-black', { albedo: '#0f1012', roughness: 0.5 }),
  );
  // Backplate (top, +Y)
  b.box(L - 4, 2, 114, [cx + 2, 2.2, -8 - 57], mats.darkAluminium);
  b.box(60, 2.1, 14, [cx + 60, 2.3, -100], mats.aluminium);
  // Heatsink fin stack under the PCB
  const fins = 70;
  for (let i = 0; i < fins; i++)
    b.box(0.4, 30, 104, [x0 + 20 + i * ((L - 40) / fins), -18, -66], mats.aluminium);
  for (let i = 0; i < 4; i++) b.cyl(6, L - 50, [cx, -6, -30 - i * 22], mats.copper, [0, 0, HALF_PI], 12);
  // Shroud
  const shroud = mats.plasticDark;
  b.box(L - 2, 3, 122, [cx + 1, -35, -64], shroud); // bottom plate
  b.box(L - 2, 32, 3, [cx + 1, -19, zH - 1], shroud); // top edge wall
  b.box(L - 2, 32, 3, [cx + 1, -19, -9], shroud);
  b.box(3, 32, 112, [x1 - 1, -19, -64], shroud);
  b.box(L - 30, 2, 3.4, [cx, -6, zH - 1.1], mats.aluminium); // accent strip
  const brand = mats.sticker(`${spec.id}-brand`, ['NOVA  RX', '12 GB'], '#16171a', '#d8d8d8', '#c23b2a');
  b.plane(60, 22, [cx - 40, -20, zH - 2.6], brand);
  // I/O bracket with display outputs
  b.box(1.2, 56, 122, [x0 - 2, -20, -62], mats.nickel);
  for (let i = 0; i < 4; i++)
    b.box(
      1.6,
      i === 3 ? 6 : 5,
      i === 3 ? 15 : 11,
      [x0 - 2.4, -8 - (i % 2) * 14, -26 - Math.floor(i / 2) * 40],
      mats.pbr('port', { albedo: '#020202' }),
    );
  b.box(1.2, 10, 12, [x0 - 1, 5, -116], mats.nickel); // bracket tab
  // 8-pin power socket on the top edge
  const p = GPU_POWER_SOCKET;
  b.box(21, 9, 13, [p.x, p.y, p.z + 6.5], mats.plasticBlack);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 2; r++)
      b.box(
        3,
        3,
        0.5,
        [p.x - 6.3 + c * 4.2, p.y - 2.1 + r * 4.2, p.z - 0.1],
        mats.pbr('pin-hole', { albedo: '#030303' }),
      );

  // Fans (separate rotors)
  const rotors: Mesh[] = [];
  const fanCount = L >= 290 ? 3 : 2;
  for (let i = 0; i < fanCount; i++) {
    const fan = buildFan(scene, mats, `${spec.id}-fan${i}`, 90, false);
    b.attach(fan.mesh, [x0 + 30 + 45 + i * ((L - 90) / fanCount), -37, -64], [-HALF_PI, 0, 0]);
    rotors.push(fan.rotor);
  }
  return { mesh: b.build(), rotors };
}

export function buildCooler(scene: Scene, mats: MaterialLibrary, spec: CoolerSpec): PartModel {
  const b = new PartBuilder(scene, spec.id);
  const H = spec.heightMm;
  b.box(40, 40, 4, [0, 0, -2], mats.copper); // cold plate
  b.box(44, 44, 10, [0, 0, -9], mats.nickel); // base block
  b.box(92, 12, 3, [0, 0, -6], mats.steelGrey); // mounting crossbar
  b.cyl(6, 8, [0, 44, -5], mats.nickel, [HALF_PI, 0, 0], 10);
  b.cyl(6, 8, [0, -44, -5], mats.nickel, [HALF_PI, 0, 0], 10);
  // Heatpipes rising out of the base into the stack
  for (let i = 0; i < 4; i++) {
    for (const side of [-1, 1]) {
      b.cyl(
        6,
        H - 20,
        [side * (8 + i * 3), -18 + i * 12, -(H - 20) / 2 - 10],
        mats.copper,
        [HALF_PI, 0, 0],
        12,
      );
    }
  }
  // Fin stack
  const finCount = 46;
  for (let i = 0; i < finCount; i++) {
    const z = -32 - (i * (H - 40)) / finCount;
    b.box(50, 125, 0.45, [0, 0, z], mats.aluminium);
  }
  b.box(52, 127, 3, [0, 0, -H + 1.5], mats.darkAluminium); // top cover
  const capLabel = mats.sticker(`${spec.id}-cap`, ['FROSTPEAK', '120'], '#1b1c1f', '#e8e8e8', '#2a8bd6');
  b.plane(40, 40, [0, 0, -H - 0.1], capLabel);
  for (let i = 0; i < 4; i++)
    for (const side of [-1, 1])
      b.cyl(6.6, 1.2, [side * (8 + i * 3), -18 + i * 12, -H - 0.3], mats.nickel, [HALF_PI, 0, 0], 12);
  // Fan on the front face, exhausting toward the rear (-X)
  const fan = buildFan(scene, mats, `${spec.id}-fan`, 120, false);
  b.attach(fan.mesh, [25 + 12.5, 0, -32 - (H - 40) / 2], [0, HALF_PI, 0]);
  // Fan clips
  b.box(2, 2, 125, [26, 58, -32 - (H - 40) / 2], mats.steelGrey);
  b.box(2, 2, 125, [26, -58, -32 - (H - 40) / 2], mats.steelGrey);
  return { mesh: b.build(), rotors: [fan.rotor] };
}

export function buildNvme(scene: Scene, mats: MaterialLibrary, spec: StorageSpec): PartModel {
  const b = new PartBuilder(scene, spec.id);
  // Lies flat; origin at the centre of the 22x80 PCB, connector toward -X.
  b.box(80, 22, 0.8, [0, 0, -0.4], mats.pbr('nvme-pcb', { albedo: '#0d1a10', roughness: 0.45 }));
  b.box(4, 18, 0.85, [-38, 0, -0.4], mats.gold);
  b.box(2, 2.2, 0.9, [-38, -4.5, -0.4], mats.pbr('slot-groove', { albedo: '#020202' })); // M key notch
  b.box(9, 9, 1.4, [-22, 0, -1.5], mats.chip); // controller
  b.box(14, 12, 1.4, [-4, 0, -1.5], mats.chip); // NAND
  b.box(14, 12, 1.4, [16, 0, -1.5], mats.chip);
  b.box(4, 22, 0.8, [38, 0, -0.4], mats.pbr('nvme-pcb', { albedo: '#0d1a10' }));
  b.cyl(4.5, 0.9, [39.5, 0, -0.5], mats.gold, [HALF_PI, 0, 0], 10); // half-moon screw notch
  const label = mats.sticker(
    spec.id,
    ['SWIFTBYTE', `${spec.capacityGb / 1000} TB NVMe`, 'PCIe 4.0 x4'],
    '#e8e8e8',
    '#1a1a1a',
    '#2a8bd6',
  );
  b.plane(56, 20, [2, 0, -2.25], label);
  return { mesh: b.build(), rotors: [] };
}
