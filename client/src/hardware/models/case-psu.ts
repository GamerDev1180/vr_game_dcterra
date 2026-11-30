import { type Mesh, type Scene, Vector3 } from '@babylonjs/core';
import type { MaterialLibrary } from '../../scene/materials';
import { makeCanvasTexture } from '../../scene/textures';
import { PartBuilder } from '../part-builder';
import { buildFan } from './fan';

/**
 * Mid-tower ATX case. Local origin: centre of the case footprint at the bottom.
 * Axes: +X toward the case front, +Y up, -Z toward the player (glass side panel).
 * Outer size 450 (D) x 460 (H) x 210 (W) mm.
 */
export const CASE = {
  depth: 450,
  height: 460,
  width: 210,
  shroudHeight: 100,
  /** Motherboard tray plane (component side) z, mm. */
  boardZ: 78,
  /** Motherboard PCB centre in case space, mm. */
  boardCentre: { x: -83, y: 262 },
  psu: { x: -142, y: 48, z: 8 },
} as const;

export interface CaseModel {
  mesh: Mesh;
  sidePanel: Mesh;
  powerButton: Mesh;
  powerLed: Mesh;
  rotors: Mesh[];
  rgb: Mesh[];
}

export interface PsuModel {
  mesh: Mesh;
  rockerSwitch: Mesh;
  rotors: Mesh[];
  /** Modular port positions (mm, PSU local) where cables are attached. */
  ports: Record<'atx24' | 'eps8' | 'pcie8', Vector3>;
}

export function buildCase(scene: Scene, mats: MaterialLibrary): CaseModel {
  const b = new PartBuilder(scene, 'pc-case');
  const { depth: D, height: H, width: W, shroudHeight: SH } = CASE;
  const t = 1.2; // steel thickness
  const steel = mats.steelBlack;
  const meshTex = makeCanvasTexture(
    scene,
    'front-mesh',
    256,
    (ctx, s) => {
      ctx.fillStyle = '#0b0b0c';
      ctx.fillRect(0, 0, s, s);
      ctx.fillStyle = '#2a2b2e';
      for (let y = 0; y < s; y += 8)
        for (let x = (y / 8) % 2 ? 4 : 0; x < s; x += 8) ctx.fillRect(x, y, 5, 5);
    },
    { uScale: 6, vScale: 12 },
  );
  const frontMesh = mats.pbr('front-mesh', {
    albedo: '#ffffff',
    albedoTexture: meshTex,
    roughness: 0.6,
    metallic: 0.5,
  });

  // Shell
  b.box(D, t, W, [0, t / 2, 0], steel); // bottom
  b.box(D, t, W, [0, H - t / 2, 0], steel); // top
  b.box(D, H, t, [0, H / 2, W / 2 - t / 2], steel); // right panel (behind tray)
  b.box(
    D - 4,
    H - 4,
    1,
    [0, H / 2, CASE.boardZ + 2],
    mats.pbr('tray', { albedo: '#121315', metallic: 0.6, roughness: 0.45 }),
  ); // motherboard tray
  // Front: bezel frame + mesh
  b.box(18, H, W, [D / 2 - 9, H / 2, 0], mats.plasticBlack);
  b.box(2, H - 30, W - 30, [D / 2 + 0.6, H / 2, 0], frontMesh);
  // Rear wall with I/O cutout and expansion brackets
  b.box(t, H, W, [-D / 2 + t / 2, H / 2, 0], steel);
  b.box(2, 160, 48, [-D / 2 - 0.5, 330, 30], mats.pbr('io-hole', { albedo: '#020202' }));
  for (let i = 0; i < 7; i++) b.box(1.6, 14, 120, [-D / 2 - 0.4, 270 - i * 20.32, -10], mats.steelGrey);
  // Top dust filter
  b.box(D - 80, 1, W - 50, [-20, H + 0.5, 0], frontMesh);
  // Feet
  for (const [x, z] of [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ] as const)
    b.cyl(30, 10, [x * (D / 2 - 35), -5, z * (W / 2 - 25)], mats.rubber, undefined, 16);

  // PSU shroud (with cable grommet cutout near the board edge)
  b.box(D - 20 - 70, t, W - 20, [-35 - 10, SH, 0], steel);
  b.box(D - 20, SH, t, [0, SH / 2, -W / 2 + 6], steel);
  const shroudLogo = mats.sticker('case-logo', ['TECHLAB'], '#0e0f11', '#d0d0d0', '#0e0f11');
  b.plane(80, 26, [80, SH / 2, -W / 2 + 5.3], shroudLogo);
  b.box(60, 1, 70, [D / 2 - 18 - 35, SH, W / 2 - 50], mats.rubber); // grommet strip

  // Front I/O + power button on the top-front
  const powerButton = b.cyl(16, 4, [D / 2 - 40, H + 2, -40], mats.aluminium, undefined, 28, true);
  powerButton.name = 'case-power-button';
  const powerLed = b.torus(
    18,
    1.4,
    [D / 2 - 40, H + 0.8, -40],
    mats.emissive('power-led', '#000000'),
    undefined,
    true,
  );
  b.cyl(7, 2, [D / 2 - 40, H + 1, -10], mats.plasticDark, undefined, 16);
  for (let i = 0; i < 2; i++)
    b.box(13, 2, 5, [D / 2 - 40, H + 1, 20 + i * 18], mats.pbr('usb-port', { albedo: '#050505' }));

  // Glass side panel (separate so it can be removed)
  const sidePanel = b.boxSeparate(D - 10, H - 10, 4, [0, H / 2, -W / 2 + 2], mats.glass);
  sidePanel.name = 'case-side-panel';
  b.box(D, 10, 6, [0, H - 5, -W / 2 + 3], steel);
  b.box(D, 10, 6, [0, 5, -W / 2 + 3], steel);
  // Thumbscrews on the rear for the side panel
  b.cyl(9, 6, [-D / 2 - 3, H - 30, -W / 2 + 8], mats.nickel, [0, 0, Math.PI / 2], 16);
  b.cyl(9, 6, [-D / 2 - 3, 30, -W / 2 + 8], mats.nickel, [0, 0, Math.PI / 2], 16);

  // Fans: 2 front intakes + 1 rear exhaust, all RGB
  const rotors: Mesh[] = [];
  const rgb: Mesh[] = [];
  const fanAt = (name: string, x: number, y: number) => {
    const fan = buildFan(scene, mats, name, 120, true);
    b.attach(fan.mesh, [x, y, -5], [0, Math.PI / 2, 0]);
    rotors.push(fan.rotor);
    if (fan.rgb) rgb.push(fan.rgb);
  };
  fanAt('front-fan-1', D / 2 - 32, 200);
  fanAt('front-fan-2', D / 2 - 32, 330);
  fanAt('rear-fan', -D / 2 + 15, 380);

  const mesh = b.build();
  return { mesh, sidePanel, powerButton, powerLed, rotors, rgb };
}

/** ATX PSU, 150 (W) x 86 (H) x 140 (D) mm, mounted fan-down in the shroud. Origin at centre. */
export function buildPsu(scene: Scene, mats: MaterialLibrary): PsuModel {
  const b = new PartBuilder(scene, 'psu');
  const [Dx, Hy, Wz] = [140, 86, 150];
  b.box(Dx, Hy, Wz, [0, 0, 0], mats.pbr('psu-body', { albedo: '#151618', metallic: 0.7, roughness: 0.4 }));
  const label = mats.sticker(
    'psu',
    ['VOLTIS 750W', '80+ GOLD', 'FULLY MODULAR'],
    '#1a1b1e',
    '#e3e3e3',
    '#d2a21d',
  );
  b.plane(110, 70, [0, 0, -Wz / 2 - 0.2], label);
  // Rear: IEC socket, rocker switch frame, honeycomb vent
  b.box(1, 26, 32, [-Dx / 2 - 0.5, 18, 30], mats.plasticBlack);
  b.box(1.2, 18, 24, [-Dx / 2 - 0.9, 18, 30], mats.pbr('iec', { albedo: '#030303' }));
  b.box(1.2, 18, 12, [-Dx / 2 - 0.6, 18, 4], mats.plasticBlack);
  const rockerSwitch = b.boxSeparate(
    6,
    14,
    9,
    [-Dx / 2 - 3, 18, 4],
    mats.pbr('rocker', { albedo: '#1d1d1f', roughness: 0.35 }),
  );
  rockerSwitch.name = 'psu-switch';
  for (let i = 0; i < 6; i++)
    for (let j = 0; j < 4; j++)
      b.box(1, 6, 6, [-Dx / 2 - 0.4, -30 + j * 10, -60 + i * 12], mats.pbr('vent', { albedo: '#020202' }));
  // Modular panel on the front face
  b.box(1, 60, 120, [Dx / 2 + 0.5, 0, 0], mats.plasticBlack);
  const ports = {
    atx24: new Vector3(Dx / 2 + 1, 10, -30),
    eps8: new Vector3(Dx / 2 + 1, 10, 10),
    pcie8: new Vector3(Dx / 2 + 1, 10, 40),
  };
  for (const p of Object.values(ports))
    b.box(2, 12, 22, [p.x, p.y, p.z], mats.pbr('psu-port', { albedo: '#202022' }));
  // Bottom fan (intake through the case floor)
  const fan = buildFan(scene, mats, 'psu-fan', 120, false);
  b.attach(fan.mesh, [0, -Hy / 2 + 13, 0], [Math.PI / 2, 0, 0]);
  return { mesh: b.build(), rockerSwitch, rotors: [fan.rotor], ports };
}
