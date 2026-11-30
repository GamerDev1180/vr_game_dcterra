import {
  Color3,
  DirectionalLight,
  HemisphericLight,
  type Mesh,
  MeshBuilder,
  PointLight,
  ReflectionProbe,
  RenderTargetTexture,
  type Scene,
  ShadowGenerator,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import type { MaterialLibrary } from './materials';
import { PartBuilder } from '../hardware/part-builder';
import { makeCanvasTexture, makeNormalFromHeight, seededRandom, speckle } from './textures';

export const BENCH = {
  topY: 0.92,
  width: 2.0,
  depth: 0.8,
} as const;

export interface Workbench {
  root: TransformNode;
  /** Meshes a dropped part can land on. */
  surfaces: Mesh[];
  monitorScreen: Mesh;
}

export interface Lab {
  floor: Mesh;
  surfaces: Mesh[];
  player: Workbench;
  opponent: Workbench;
  shadows: ShadowGenerator | null;
  sun: DirectionalLight;
  probe: ReflectionProbe;
  setShadowQuality(size: 0 | 1024 | 2048): void;
  /** Enable/disable probe reflections. Applied only after the probe has captured (avoids a feedback loop). */
  setReflections(on: boolean): void;
  addShadowCaster(mesh: Mesh): void;
}

const ROOM = { w: 9, d: 7, h: 3.1, x: 1.2, z: 0.6 } as const;

function floorMaterial(scene: Scene, mats: MaterialLibrary) {
  const tile = (ctx: CanvasRenderingContext2D, s: number, light: boolean) => {
    ctx.fillStyle = light ? '#5f6267' : '#808080';
    ctx.fillRect(0, 0, s, s);
    if (light) speckle(ctx, s, 5000, 0.08, 21);
    ctx.fillStyle = light ? '#3b3d41' : '#2a2a2a';
    ctx.fillRect(0, 0, s, 3);
    ctx.fillRect(0, 0, 3, s);
  };
  const albedo = makeCanvasTexture(scene, 'floor-a', 512, (c, s) => tile(c, s, true), {
    uScale: 15,
    vScale: 12,
  });
  const normal = makeNormalFromHeight(scene, 'floor-n', 256, (c, s) => tile(c, s, false), 2, {
    uScale: 15,
    vScale: 12,
  });
  return mats.pbr('floor', {
    albedo: '#ffffff',
    albedoTexture: albedo,
    bumpTexture: normal,
    bumpLevel: 0.5,
    roughness: 0.35,
    metallic: 0,
  });
}

function woodMaterial(scene: Scene, mats: MaterialLibrary) {
  const albedo = makeCanvasTexture(
    scene,
    'wood-a',
    512,
    (ctx, s) => {
      ctx.fillStyle = '#9b7653';
      ctx.fillRect(0, 0, s, s);
      const r = seededRandom(5);
      for (let i = 0; i < 160; i++) {
        const y = r() * s;
        ctx.strokeStyle = `rgba(${70 + r() * 30},${45 + r() * 20},${25},${0.15 + r() * 0.25})`;
        ctx.lineWidth = 1 + r() * 3;
        ctx.beginPath();
        ctx.moveTo(0, y);
        for (let x = 0; x <= s; x += 32) ctx.lineTo(x, y + Math.sin(x * 0.02 + i) * 4);
        ctx.stroke();
      }
    },
    { uScale: 2, vScale: 1 },
  );
  return mats.pbr('bench-wood', {
    albedo: '#ffffff',
    albedoTexture: albedo,
    roughness: 0.55,
    clearCoat: 0.3,
  });
}

function esdMat(scene: Scene, mats: MaterialLibrary) {
  const albedo = makeCanvasTexture(scene, 'esd-a', 512, (ctx, s) => {
    ctx.fillStyle = '#2f5d78';
    ctx.fillRect(0, 0, s, s);
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.lineWidth = 1;
    for (let i = 0; i < s; i += 32) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, s);
      ctx.moveTo(0, i);
      ctx.lineTo(s, i);
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.font = 'bold 18px Arial';
    ctx.fillText('ESD SAFE WORK AREA', 16, s - 16);
    speckle(ctx, s, 3000, 0.06, 9);
  });
  // Box top-face UVs face the far side of the bench: rotate so the player reads it.
  albedo.vScale = -1;
  return mats.pbr('esd-mat', { albedo: '#ffffff', albedoTexture: albedo, roughness: 0.85 });
}

/** One repair station. Both players get an identical copy (competitive fairness). */
function buildWorkbench(scene: Scene, mats: MaterialLibrary, name: string, origin: Vector3): Workbench {
  const root = new TransformNode(name, scene);
  root.position.copyFrom(origin);
  const b = new PartBuilder(scene, `${name}-static`);
  const W = BENCH.width * 1000;
  const Dp = BENCH.depth * 1000;
  const top = BENCH.topY * 1000;
  const frame = mats.steelGrey;

  // Legs, rails, lower shelf
  for (const [x, z] of [
    [-1, -1],
    [-1, 1],
    [1, -1],
    [1, 1],
  ] as const)
    b.box(50, top - 40, 50, [x * (W / 2 - 40), (top - 40) / 2, Dp / 2 + z * (Dp / 2 - 40)], frame);
  b.box(W - 60, 40, 30, [0, top - 60, 40], frame);
  b.box(W - 60, 40, 30, [0, top - 60, Dp - 40], frame);
  b.box(W - 100, 20, Dp - 100, [0, 180, Dp / 2], mats.darkAluminium);
  // Drawer unit under the right side
  b.box(
    500,
    420,
    Dp - 80,
    [W / 2 - 300, top - 270, Dp / 2],
    mats.pbr('drawer', { albedo: '#2c3e50', metallic: 0.5, roughness: 0.4 }),
  );
  for (let i = 0; i < 3; i++) {
    b.box(480, 2, 2, [W / 2 - 300, top - 110 - i * 130, 38], mats.steelBlack);
    b.box(140, 16, 14, [W / 2 - 300, top - 140 - i * 130, 34], mats.aluminium);
  }
  // Back upright with pegboard and shelf
  b.box(
    W,
    900,
    18,
    [0, top + 450, Dp + 10],
    mats.pbr('pegboard', {
      albedo: '#ffffff',
      roughness: 0.7,
      albedoTexture: makeCanvasTexture(
        scene,
        'peg-a',
        256,
        (ctx, s) => {
          ctx.fillStyle = '#c9c4b8';
          ctx.fillRect(0, 0, s, s);
          ctx.fillStyle = '#2e2b26';
          for (let y = 8; y < s; y += 16)
            for (let x = 8; x < s; x += 16) {
              ctx.beginPath();
              ctx.arc(x, y, 2.5, 0, Math.PI * 2);
              ctx.fill();
            }
        },
        { uScale: 8, vScale: 4 },
      ),
    }),
  );
  b.box(W, 20, 260, [0, top + 620, Dp - 120], frame);
  // Tools on the pegboard: screwdrivers, pliers, cutters
  const handle = mats.pbr('tool-handle', { albedo: '#c0392b', roughness: 0.5 });
  const handle2 = mats.pbr('tool-handle-2', { albedo: '#f1c40f', roughness: 0.5 });
  for (let i = 0; i < 6; i++) {
    const x = -W / 2 + 180 + i * 60;
    b.cyl(22, 90, [x, top + 400, Dp - 15], i % 2 ? handle : handle2, undefined, 12);
    b.cyl(5, 110 + (i % 3) * 20, [x, top + 300 - (i % 3) * 10, Dp - 15], mats.nickel, undefined, 8);
  }
  for (let i = 0; i < 3; i++) {
    const x = -W / 2 + 620 + i * 90;
    b.box(16, 120, 10, [x - 10, top + 380, Dp - 12], handle, [0, 0, 0.1]);
    b.box(16, 120, 10, [x + 10, top + 380, Dp - 12], handle, [0, 0, -0.1]);
    b.box(30, 60, 8, [x, top + 470, Dp - 12], mats.steelGrey);
  }
  // Shelf props: parts bins
  const bin = mats.pbr('bin', { albedo: '#2f6fb3', roughness: 0.5 });
  for (let i = 0; i < 8; i++) b.box(150, 90, 200, [-W / 2 + 120 + i * 175, top + 675, Dp - 120], bin);

  // Bench top + ESD mat
  b.box(W, 40, Dp, [0, top - 20, Dp / 2], woodMaterial(scene, mats));
  b.box(1100, 3, 600, [150, top + 1.5, Dp / 2 - 40], esdMat(scene, mats));

  // Monitor on a stand (diegetic UI host)
  const mx = 640;
  const mz = Dp - 160;
  b.box(220, 12, 180, [mx, top + 6, mz], mats.darkAluminium);
  b.box(50, 300, 30, [mx, top + 160, mz + 30], mats.darkAluminium);
  b.box(560, 340, 30, [mx, top + 380, mz], mats.plasticBlack);
  // Mouse (the keyboard is interactive and built by the PC rig / opponent station)
  b.box(60, 30, 110, [mx + 260, top + 15, 160], mats.plasticDark);
  // Multimeter (prop; interactive measurements are planned for advanced challenges)
  b.box(90, 40, 170, [-W / 2 + 200, top + 20, 220], mats.pbr('meter', { albedo: '#e0a419', roughness: 0.5 }));
  b.box(
    70,
    2,
    50,
    [-W / 2 + 200, top + 41, 170],
    mats.pbr('meter-lcd', { albedo: '#8fa38a', roughness: 0.3 }),
  );
  b.cyl(40, 10, [-W / 2 + 200, top + 45, 250], mats.plasticBlack, undefined, 20);
  // Desk lamp
  b.cyl(140, 18, [-W / 2 + 140, top + 9, Dp - 140], mats.steelBlack, undefined, 24);
  b.cyl(16, 420, [-W / 2 + 140, top + 220, Dp - 140], mats.steelBlack, [0.25, 0, 0], 10);
  b.cyl(130, 70, [-W / 2 + 140, top + 420, Dp - 240], mats.steelBlack, [0.9, 0, 0], 24);
  b.cyl(110, 2, [-W / 2 + 150, top + 395, Dp - 265], mats.emissive('lamp', '#fff3d6', 2), [0.9, 0, 0], 24);

  const mesh = b.build();
  mesh.parent = root;
  mesh.receiveShadows = true;
  mesh.freezeWorldMatrix();

  // Monitor screen (separate: hosts GUI). Plane normal is -Z (toward the player).
  const monitorScreen = MeshBuilder.CreatePlane(`${name}-monitor`, { width: 0.53, height: 0.3 }, scene);
  monitorScreen.parent = root;
  monitorScreen.position.set(mx / 1000, (top + 385) / 1000, (mz - 16) / 1000);

  // Invisible landing surfaces for dropped parts
  const benchTop = MeshBuilder.CreateBox(
    `${name}-surface`,
    { width: BENCH.width, height: 0.02, depth: BENCH.depth },
    scene,
  );
  benchTop.parent = root;
  benchTop.position.set(0, BENCH.topY - 0.01 + 0.003, BENCH.depth / 2);
  benchTop.isVisible = false;
  return { root, surfaces: [benchTop], monitorScreen };
}

function buildRoom(scene: Scene, mats: MaterialLibrary): Mesh {
  const b = new PartBuilder(scene, 'room');
  const W = ROOM.w * 1000;
  const D = ROOM.d * 1000;
  const H = ROOM.h * 1000;
  const cx = ROOM.x * 1000;
  const cz = ROOM.z * 1000;
  const wall = mats.pbr('wall', {
    albedo: '#ffffff',
    roughness: 0.9,
    albedoTexture: makeCanvasTexture(
      scene,
      'wall-a',
      256,
      (ctx, s) => {
        ctx.fillStyle = '#d6d8d4';
        ctx.fillRect(0, 0, s, s);
        speckle(ctx, s, 3000, 0.05, 31, false);
      },
      { uScale: 6, vScale: 3 },
    ),
  });
  b.box(W, H, 20, [cx, H / 2, cz + D / 2], wall);
  b.box(W, H, 20, [cx, H / 2, cz - D / 2], wall);
  b.box(20, H, D, [cx - W / 2, H / 2, cz], wall);
  b.box(20, H, D, [cx + W / 2, H / 2, cz], wall);
  b.box(W, 20, D, [cx, H, cz], mats.pbr('ceiling', { albedo: '#e8e8e6', roughness: 0.95 }));
  // Accent stripe + skirting
  const accent = mats.pbr('accent', { albedo: '#1f6fb2', roughness: 0.6 });
  b.box(W - 30, 120, 6, [cx, 1300, cz + D / 2 - 14], accent);
  b.box(W - 30, 100, 6, [cx, 50, cz + D / 2 - 14], mats.plasticDark);
  b.box(W - 30, 100, 6, [cx, 50, cz - D / 2 + 14], mats.plasticDark);
  // Ceiling LED panels
  const panel = mats.emissive('ceiling-panel', '#fbfbf6', 1.6);
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 3; j++) {
      b.box(600, 12, 600, [cx - 3000 + i * 2000, H - 16, cz - 2200 + j * 2200], mats.aluminium);
      b.box(570, 2, 570, [cx - 3000 + i * 2000, H - 23, cz - 2200 + j * 2200], panel);
    }
  // Steel shelving rack on the left wall with boxed hardware
  const rackX = cx - W / 2 + 350;
  for (const z of [-1400, -400, 600])
    for (const side of [-1, 1]) b.box(30, 2200, 30, [rackX + side * 250, 1100, cz + z + 450], mats.steelGrey);
  for (let lvl = 0; lvl < 5; lvl++) b.box(560, 20, 2000, [rackX, 200 + lvl * 480, cz - 450], mats.steelGrey);
  const card = mats.pbr('cardboard', {
    albedo: '#ffffff',
    roughness: 0.85,
    albedoTexture: makeCanvasTexture(scene, 'card-a', 256, (ctx, s) => {
      ctx.fillStyle = '#b48a5a';
      ctx.fillRect(0, 0, s, s);
      speckle(ctx, s, 2500, 0.08, 41, false);
      ctx.fillStyle = 'rgba(40,30,20,0.7)';
      ctx.fillRect(0, s / 2 - 10, s, 20);
      ctx.fillStyle = '#1a1a1a';
      ctx.font = 'bold 28px Arial';
      ctx.fillText('THIS SIDE UP', 24, 60);
    }),
  });
  const boxColours = [
    card,
    mats.pbr('gpu-box', { albedo: '#1b1f2a', roughness: 0.4 }),
    mats.pbr('mb-box', { albedo: '#8a1c1c', roughness: 0.45 }),
  ];
  const r = seededRandom(77);
  for (let lvl = 0; lvl < 5; lvl++) {
    let z = cz - 1400;
    while (z < cz + 400) {
      const w = 220 + r() * 260;
      const h = 120 + r() * 300;
      b.box(
        480,
        h,
        w - 20,
        [rackX, 210 + lvl * 480 + h / 2, z + w / 2],
        boxColours[Math.floor(r() * boxColours.length)]!,
      );
      z += w;
    }
  }
  // Whiteboard
  const wb = makeCanvasTexture(scene, 'whiteboard', 512, (ctx, s) => {
    ctx.fillStyle = '#f7f7f5';
    ctx.fillRect(0, 0, s, s);
    ctx.fillStyle = '#1f4e8c';
    ctx.font = 'bold 34px Arial';
    ctx.fillText('NO POST CHECKLIST', 30, 60);
    ctx.font = '24px Arial';
    ctx.fillStyle = '#222';
    [
      '1. PSU switch + mains',
      '2. 24-pin ATX seated',
      '3. 8-pin EPS (CPU)',
      '4. CPU + cooler',
      '5. RAM (A2 / B2 first)',
      '6. GPU + PCIe power',
      '7. Read the Q-LEDs',
    ].forEach((l, i) => ctx.fillText(l, 40, 120 + i * 48));
    ctx.fillStyle = '#c0392b';
    ctx.fillText('ESD strap ON before touching!', 40, 480);
  });
  b.plane(
    1600,
    1000,
    [cx + W / 2 - 25, 1700, cz + 400],
    mats.pbr('whiteboard', { albedo: '#ffffff', albedoTexture: wb, roughness: 0.2 }),
    [0, -Math.PI / 2, 0],
  );
  b.box(10, 1040, 1640, [cx + W / 2 - 18, 1700, cz + 400], mats.aluminium);
  // Server rack prop in the corner
  b.box(600, 2000, 1000, [cx + W / 2 - 400, 1000, cz - D / 2 + 600], mats.steelBlack);
  const led = mats.emissive('rack-led', '#2ecc71', 2);
  for (let i = 0; i < 14; i++) {
    b.box(560, 80, 6, [cx + W / 2 - 400, 300 + i * 110, cz - D / 2 + 1100], mats.darkAluminium);
    b.box(8, 8, 8, [cx + W / 2 - 160, 300 + i * 110, cz - D / 2 + 1104], led);
  }
  const mesh = b.build();
  mesh.freezeWorldMatrix();
  return mesh;
}

export function buildLab(scene: Scene, mats: MaterialLibrary): Lab {
  const floor = MeshBuilder.CreateGround('floor', { width: ROOM.w, height: ROOM.d }, scene);
  floor.position.set(ROOM.x, 0, ROOM.z);
  floor.material = floorMaterial(scene, mats);
  floor.receiveShadows = true;
  floor.freezeWorldMatrix();

  const room = buildRoom(scene, mats);
  const player = buildWorkbench(scene, mats, 'bench-p1', new Vector3(0, 0, 0));
  const opponent = buildWorkbench(scene, mats, 'bench-p2', new Vector3(2.6, 0, 0));

  // Lighting: soft ambient + a key light with shadows + warm/cool bench fills.
  const hemi = new HemisphericLight('ambient', new Vector3(0, 1, 0), scene);
  hemi.intensity = 0.45;
  hemi.groundColor = new Color3(0.25, 0.25, 0.27);
  const sun = new DirectionalLight('key', new Vector3(0.25, -1, 0.35), scene);
  sun.position.set(-0.5, 3, -1);
  sun.intensity = 2.2;
  sun.shadowMinZ = 0.5;
  sun.shadowMaxZ = 5;
  const fill = new PointLight('bench-fill', new Vector3(-0.2, 1.9, -0.3), scene);
  fill.intensity = 1.2;
  fill.diffuse = new Color3(1, 0.96, 0.9);
  fill.range = 4;
  const fill2 = new PointLight('bench-fill-2', new Vector3(2.4, 1.9, -0.3), scene);
  fill2.intensity = 0.9;
  fill2.range = 4;

  // Reflection probe captured once from the bench position: indoor reflections
  // for the PBR metals without any external HDR download.
  const probe = new ReflectionProbe('lab-probe', 256, scene, true);
  probe.position = new Vector3(0, 1.3, 0.3);
  probe.refreshRate = RenderTargetTexture.REFRESHRATE_RENDER_ONCE;
  probe.renderList?.push(
    floor,
    room,
    player.root.getChildMeshes()[0] as Mesh,
    opponent.root.getChildMeshes()[0] as Mesh,
  );
  scene.environmentIntensity = 0.8;
  let probeCaptured = false;
  let reflectionsWanted = true;
  probe.cubeTexture.onAfterRenderObservable.addOnce(() => {
    probeCaptured = true;
    // Assign on the next frame, once the probe pass is fully finished.
    scene.onAfterRenderObservable.addOnce(() => {
      scene.environmentTexture = reflectionsWanted ? probe.cubeTexture : null;
    });
  });

  let shadows: ShadowGenerator | null = null;
  const casters: Mesh[] = [];
  const lab: Lab = {
    floor,
    surfaces: [floor, ...player.surfaces, ...opponent.surfaces],
    player,
    opponent,
    sun,
    probe,
    shadows,
    setReflections(on) {
      reflectionsWanted = on;
      if (probeCaptured) scene.environmentTexture = on ? probe.cubeTexture : null;
    },
    addShadowCaster(mesh) {
      casters.push(mesh);
      shadows?.addShadowCaster(mesh, true);
    },
    setShadowQuality(size) {
      shadows?.dispose();
      shadows = null;
      if (size > 0) {
        shadows = new ShadowGenerator(size, sun);
        shadows.usePercentageCloserFiltering = true;
        shadows.filteringQuality = ShadowGenerator.QUALITY_MEDIUM;
        shadows.bias = 0.0015;
        shadows.normalBias = 0.01;
        shadows.darkness = 0.25;
        for (const c of casters) shadows.addShadowCaster(c, true);
      }
      lab.shadows = shadows;
    },
  };
  lab.setShadowQuality(1024);
  return lab;
}
