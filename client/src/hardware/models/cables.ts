import { type Mesh, MeshBuilder, type Scene, Vector3 } from '@babylonjs/core';
import type { CableSpec, ConnectorType } from '@itvr/shared';
import type { MaterialLibrary } from '../../scene/materials';
import { PartBuilder } from '../part-builder';

/**
 * Cable plug heads. Origin = mating face centre; the housing extends toward -Z
 * (away from the receptacle), wires leave from the back at `wireExit`.
 */
export interface PlugModel {
  mesh: Mesh;
  /** Local point where the wire bundle leaves the plug (metres). */
  wireExit: Vector3;
  /** Tube radius in metres. */
  radius: number;
}

const PLUG_DIMS: Record<
  'atx24' | 'eps8' | 'pcie8' | 'fan4' | 'front-panel',
  { w: number; h: number; pins: [number, number]; r: number; depth: number; pitch: number }
> = {
  atx24: { w: 10.5, h: 52.5, pins: [2, 12], r: 0.0075, depth: 16, pitch: 4.2 },
  eps8: { w: 18.5, h: 9, pins: [4, 2], r: 0.0045, depth: 16, pitch: 4.2 },
  pcie8: { w: 21, h: 9, pins: [4, 2], r: 0.0045, depth: 16, pitch: 4.2 },
  // 2.54 mm pitch header plugs: thin black fan lead, ribbon-like front-panel block.
  fan4: { w: 10.5, h: 5, pins: [4, 1], r: 0.0018, depth: 9, pitch: 2.54 },
  'front-panel': { w: 13, h: 5.5, pins: [5, 2], r: 0.0028, depth: 9, pitch: 2.54 },
};

export function buildPlug(scene: Scene, mats: MaterialLibrary, spec: CableSpec): PlugModel {
  const kind = spec.connector as keyof typeof PLUG_DIMS;
  const d = PLUG_DIMS[kind];
  if (!d) throw new Error(`No plug model for ${spec.connector}`);
  const b = new PartBuilder(scene, spec.id);
  const depth = d.depth;
  b.box(d.w, d.h, depth, [0, 0, -depth / 2], mats.plasticBlack);
  // Pin cavities on the mating face (visual cue for pin count)
  const [cols, rows] = d.pins;
  for (let c = 0; c < cols; c++)
    for (let r = 0; r < rows; r++)
      b.box(
        d.pitch * 0.7,
        d.pitch * 0.7,
        0.4,
        [(c - (cols - 1) / 2) * d.pitch, (r - (rows - 1) / 2) * d.pitch, -0.1],
        mats.pbr('plug-pin', { albedo: '#5a4a2a', metallic: 0.8, roughness: 0.4 }),
      );
  // Latch clip on one long side
  const along = d.h > d.w;
  b.box(
    along ? 2 : Math.min(8, d.w * 0.5),
    along ? 8 : Math.min(2, d.h * 0.3),
    depth * 0.75,
    along ? [d.w / 2 + 1, 0, -depth / 2] : [0, d.h / 2 + 0.8, -depth / 2],
    mats.plasticBlack,
  );
  // Strain relief collar
  b.box(d.w * 0.9, d.h * 0.9, 4, [0, 0, -depth - 2], mats.rubber);
  const label = mats.sticker(
    `${spec.id}-tag`,
    [connectorLabel(spec.connector)],
    '#f0f0f0',
    '#111',
    '#f0f0f0',
  );
  b.plane(
    Math.min(d.w, d.h) * 0.9,
    Math.max(d.w, d.h) * 0.6,
    [0, 0, -depth - 4.1],
    label,
    along ? undefined : [0, 0, Math.PI / 2],
  );
  return { mesh: b.build(), wireExit: new Vector3(0, 0, (-depth - 4) * 0.001), radius: d.r };
}

export function connectorLabel(c: ConnectorType): string {
  switch (c) {
    case 'atx24':
      return 'ATX 24P';
    case 'eps8':
      return 'CPU 4+4';
    case 'pcie8':
      return 'PCIE 6+2';
    case 'fan4':
      return 'FAN';
    case 'front-panel':
      return 'PWR RST';
    default:
      return c.toUpperCase();
  }
}

/** Updatable sleeved cable tube between two world points with a gravity sag. */
export class CableTube {
  private readonly points: Vector3[];
  readonly mesh: Mesh;
  private static readonly SEGMENTS = 28;

  constructor(
    scene: Scene,
    name: string,
    mats: MaterialLibrary,
    private readonly radius: number,
  ) {
    this.points = Array.from({ length: CableTube.SEGMENTS }, (_, i) => new Vector3(i * 0.01, 0, 0));
    this.mesh = MeshBuilder.CreateTube(
      name,
      { path: this.points, radius, tessellation: 10, updatable: true, cap: 0 },
      scene,
    );
    this.mesh.material = mats.sleeve;
    this.mesh.isPickable = false;
  }

  /**
   * Cubic Bézier from `a` (PSU port, leaving along aDir) to `b` (plug back, entering along bDir).
   * Writes into the existing point array: no allocation per update.
   */
  update(a: Vector3, aDir: Vector3, b: Vector3, bDir: Vector3, scene: Scene): void {
    const dist = Vector3.Distance(a, b);
    const k = Math.min(0.25, dist * 0.45);
    const c1x = a.x + aDir.x * k;
    const c1y = a.y + aDir.y * k;
    const c1z = a.z + aDir.z * k;
    const c2x = b.x - bDir.x * k;
    const c2y = b.y - bDir.y * k - Math.max(0, 0.35 - dist) * 0.05;
    const c2z = b.z - bDir.z * k;
    const n = this.points.length - 1;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const u = 1 - t;
      const w0 = u * u * u;
      const w1 = 3 * u * u * t;
      const w2 = 3 * u * t * t;
      const w3 = t * t * t;
      const sag = Math.sin(Math.PI * t) * Math.min(0.06, dist * 0.08);
      (this.points[i] as Vector3).set(
        w0 * a.x + w1 * c1x + w2 * c2x + w3 * b.x,
        w0 * a.y + w1 * c1y + w2 * c2y + w3 * b.y - sag,
        w0 * a.z + w1 * c1z + w2 * c2z + w3 * b.z,
      );
    }
    MeshBuilder.CreateTube('', { path: this.points, radius: this.radius, instance: this.mesh }, scene);
  }
}
