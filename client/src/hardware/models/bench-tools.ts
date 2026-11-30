import { type Material, type Mesh, MeshBuilder, type Scene } from '@babylonjs/core';
import type { MaterialLibrary } from '../../scene/materials';
import { PartBuilder } from '../part-builder';

/**
 * Interactive bench equipment. Local frames: origin at the centre of the
 * footprint on the bench surface, +Y up, -Z toward the player, mm units.
 */

const MM = 0.001;

/** A plane that stays its own mesh (for GUI textures or per-key labels), facing up. */
function topPlane(scene: Scene, name: string, w: number, h: number, mat: Material | null): Mesh {
  const p = MeshBuilder.CreatePlane(name, { width: w * MM, height: h * MM }, scene);
  p.rotation.x = Math.PI / 2;
  if (mat) p.material = mat;
  return p;
}

export type BenchKey = 'Esc' | 'F1' | 'F10' | 'Del' | 'Left' | 'Up' | 'Down' | 'Right' | 'Enter';

export interface KeyboardModel {
  mesh: Mesh;
  keys: Record<BenchKey, Mesh>;
}

/** Compact bench keyboard. Only the keys firmware needs are live (labelled, separate meshes). */
export function buildKeyboard(scene: Scene, mats: MaterialLibrary, name: string): KeyboardModel {
  const b = new PartBuilder(scene, name);
  b.box(440, 18, 140, [0, 9, 0], mats.plasticDark);
  // Dead keys: plain caps in a realistic grid.
  const cap = mats.plasticGrey;
  for (let r = 0; r < 5; r++)
    for (let c = 0; c < 15; c++) {
      if (r === 0 && (c === 0 || c === 1 || c === 10 || c === 13)) continue; // live keys sit here
      if (r >= 3 && c >= 12) continue; // arrow cluster
      if (r === 2 && c >= 13) continue; // wide Enter
      b.box(22, 6, 18, [-200 + c * 25, 21, 46 - r * 23], cap);
    }
  const keys = {} as Record<BenchKey, Mesh>;
  const live = (k: BenchKey, label: string, x: number, z: number, w = 22, accent = '#e8e8e8') => {
    const sticker = mats.sticker(`${name}-key-${k}`, [label], '#2b2d31', accent, '#2b2d31');
    const m = b.boxSeparate(w, 7, 18, [x, 21.5, z], mats.plasticGrey);
    m.name = `${name}-key-${k}`;
    const top = topPlane(scene, `${name}-keycap-${k}`, w - 2, 16, sticker);
    top.parent = m;
    top.position.set(0, 3.6 * MM, 0);
    top.isPickable = false;
    keys[k] = m;
  };
  live('Esc', 'ESC', -200, 46);
  live('F1', 'F1', -175, 46, 22, '#7fd3ff');
  live('F10', 'F10', 50, 46, 22, '#7fd3ff');
  live('Del', 'DEL', 125, 46, 22, '#ffb347');
  live('Enter', 'ENTER', 150, -0, 46);
  live('Up', '▲', 175, -23);
  live('Left', '◀', 150, -46);
  live('Down', '▼', 175, -46);
  live('Right', '▶', 200, -46);
  return { mesh: b.build(), keys };
}

export interface PsuTesterModel {
  mesh: Mesh;
  button: Mesh;
  lcd: Mesh;
}

/** Handheld ATX PSU tester: 24-pin socket on top, LCD and a TEST button. */
export function buildPsuTester(scene: Scene, mats: MaterialLibrary, name: string): PsuTesterModel {
  const b = new PartBuilder(scene, name);
  const body = mats.pbr(`${name}-body`, { albedo: '#e0a419', roughness: 0.5 });
  b.box(80, 26, 125, [0, 13, 0], body);
  b.box(74, 3, 119, [0, 27, 0], mats.plasticDark);
  b.box(12, 6, 55, [-22, 31, 20], mats.plasticBlack); // 24-pin socket
  for (let i = 0; i < 12; i++)
    b.box(3, 1, 3, [-25, 34.2, -6 + i * 4.3], mats.pbr('pin-hole', { albedo: '#030303' }));
  for (let i = 0; i < 12; i++)
    b.box(3, 1, 3, [-19, 34.2, -6 + i * 4.3], mats.pbr('pin-hole', { albedo: '#030303' }));
  b.box(8, 6, 20, [24, 31, 35], mats.plasticBlack); // 8-pin socket
  const label = mats.sticker(
    `${name}-label`,
    ['ATX PSU TESTER', '24P · 8P · SATA'],
    '#1b1c1f',
    '#e0a419',
    '#e0a419',
  );
  b.plane(60, 18, [0, 29, -48], label, [Math.PI / 2, 0, 0]);
  const button = b.boxSeparate(
    16,
    6,
    16,
    [24, 31, -2],
    mats.pbr(`${name}-btn`, { albedo: '#c0392b', roughness: 0.4 }),
  );
  button.name = `${name}-test-button`;
  const mesh = b.build();
  const lcd = topPlane(scene, `${name}-lcd`, 50, 36, null);
  lcd.parent = mesh;
  lcd.position.set(8 * MM, 29.3 * MM, -28 * MM);
  lcd.isPickable = false;
  return { mesh, button, lcd };
}

/** Thermal paste syringe lying on the bench. */
export function buildPasteSyringe(scene: Scene, mats: MaterialLibrary, name: string): Mesh {
  const b = new PartBuilder(scene, name);
  const HALF_PI = Math.PI / 2;
  b.cyl(
    14,
    90,
    [0, 7, 0],
    mats.pbr(`${name}-barrel`, { albedo: '#d8dde2', roughness: 0.35, alpha: 0.9 }),
    [0, 0, HALF_PI],
    18,
  );
  b.cyl(
    10,
    80,
    [0, 7, 0],
    mats.pbr(`${name}-paste`, { albedo: '#8a8f96', roughness: 0.6 }),
    [0, 0, HALF_PI],
    14,
  );
  b.cyl(
    5,
    18,
    [54, 7, 0],
    mats.pbr(`${name}-tip`, { albedo: '#9aa3ab', roughness: 0.4 }),
    [0, 0, HALF_PI],
    12,
  );
  b.cyl(4, 30, [-58, 7, 0], mats.plasticWhite, [0, 0, HALF_PI], 10);
  b.box(4, 22, 22, [-74, 7, 0], mats.plasticWhite);
  const label = mats.sticker(`${name}-label`, ['THERMAL', 'COMPOUND'], '#1b1c1f', '#e8e8e8', '#2a8bd6');
  b.plane(50, 10, [0, 14.2, 0], label, [HALF_PI, 0, 0]);
  return b.build();
}
