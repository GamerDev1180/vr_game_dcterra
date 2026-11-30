import { Mesh, MeshBuilder, type Scene, VertexData } from '@babylonjs/core';
import type { MaterialLibrary } from '../../scene/materials';
import { PartBuilder } from '../part-builder';

export interface FanModel {
  mesh: Mesh;
  rotor: Mesh;
  rgb?: Mesh;
}

/** One curved fan blade as a custom twisted quad strip (mm units scaled to m). */
function bladeVertexData(innerR: number, outerR: number, sweep: number, twist: number): VertexData {
  const segs = 6;
  const positions: number[] = [];
  const indices: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const r = innerR + (outerR - innerR) * t;
    const a0 = t * sweep * 0.35;
    const a1 = a0 + sweep;
    const z = twist * (1 - t * 0.4);
    // leading edge / trailing edge
    positions.push(Math.cos(a0) * r, Math.sin(a0) * r, -z, Math.cos(a1) * r, Math.sin(a1) * r, z);
    normals.push(0, 0, -1, 0, 0, -1);
    uvs.push(t, 0, t, 1);
  }
  for (let i = 0; i < segs; i++) {
    const a = i * 2;
    indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const vd = new VertexData();
  vd.positions = positions.map((p) => p * 0.001);
  vd.indices = indices;
  VertexData.ComputeNormals(vd.positions, indices, normals);
  vd.normals = normals;
  vd.uvs = uvs;
  return vd;
}

/**
 * Axial PC fan, airflow along local -Z. `size` is the frame size in mm (120 / 92 / 80).
 * The rotor is a separate child mesh so it can spin; blades are double-sided.
 */
export function buildFan(
  scene: Scene,
  mats: MaterialLibrary,
  name: string,
  size = 120,
  rgb = false,
): FanModel {
  const b = new PartBuilder(scene, name);
  const depth = 25;
  const bar = 6;
  const half = size / 2;
  const frame = mats.plasticBlack;
  // Square frame: 4 bars + 4 mounting corners
  b.box(size, bar, depth, [0, half - bar / 2, 0], frame);
  b.box(size, bar, depth, [0, -half + bar / 2, 0], frame);
  b.box(bar, size - bar * 2, depth, [half - bar / 2, 0, 0], frame);
  b.box(bar, size - bar * 2, depth, [-half + bar / 2, 0, 0], frame);
  for (const [x, y] of [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ] as const) {
    b.box(14, 14, depth, [x * (half - 7), y * (half - 7), 0], frame);
    b.cyl(
      4.3,
      depth + 0.4,
      [x * (half - 7.5), y * (half - 7.5), 0],
      mats.steelBlack,
      [Math.PI / 2, 0, 0],
      10,
    );
  }
  // Venturi ring + rear struts
  b.torus(size - 8, 3.2, [0, 0, -depth / 2 + 2], frame, [Math.PI / 2, 0, 0]);
  b.torus(size - 8, 3.2, [0, 0, depth / 2 - 2], frame, [Math.PI / 2, 0, 0]);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    b.box(size * 0.46, 3, 3, [Math.cos(a) * size * 0.25, Math.sin(a) * size * 0.25, depth / 2 - 1.5], frame, [
      0,
      0,
      a,
    ]);
  }
  b.cyl(size * 0.33, 4, [0, 0, depth / 2 - 2], frame, [Math.PI / 2, 0, 0], 24);
  // Sticker on the motor hub (rear)
  b.cyl(
    size * 0.3,
    0.3,
    [0, 0, depth / 2 + 0.2],
    mats.sticker('fan', ['', '  12V  0.20A']),
    [Math.PI / 2, 0, 0],
    24,
  );

  let rgbRing: Mesh | undefined;
  if (rgb) {
    rgbRing = b.torus(
      size - 14,
      2.2,
      [0, 0, -depth / 2 + 0.6],
      mats.emissive('rgb', '#000000'),
      [Math.PI / 2, 0, 0],
      true,
    );
    rgbRing.name = `${name}-rgb`;
  }

  // Rotor: hub + 7 blades, merged into its own mesh.
  const hub = MeshBuilder.CreateCylinder(
    `${name}-hub`,
    { diameter: size * 0.32 * 0.001, height: 0.02, tessellation: 24 },
    scene,
  );
  hub.rotation.x = Math.PI / 2;
  hub.material = mats.plasticDark;
  const blades: Mesh[] = [hub];
  for (let i = 0; i < 7; i++) {
    const blade = new Mesh(`${name}-blade`, scene);
    bladeVertexData(size * 0.15, size * 0.47, 0.62, 5).applyToMesh(blade);
    blade.rotation.z = (i / 7) * Math.PI * 2;
    blade.material = mats.fanBlade;
    blades.push(blade);
  }
  mats.fanBlade.backFaceCulling = false;
  const rotor = Mesh.MergeMeshes(blades, true, true, undefined, false, true);
  if (!rotor) throw new Error('rotor merge failed');
  rotor.name = `${name}-rotor`;

  const mesh = b.build();
  rotor.parent = mesh;
  rotor.position.set(0, 0, -0.002);
  return rgbRing ? { mesh, rotor, rgb: rgbRing } : { mesh, rotor };
}
