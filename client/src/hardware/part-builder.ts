import {
  type Material,
  Mesh,
  MeshBuilder,
  type Scene,
  TransformNode,
  Vector3,
  type Vector4,
} from '@babylonjs/core';

const MM = 0.001;

/**
 * Small helper to compose a hardware part from primitives in millimetres and
 * merge them into ONE multi-material mesh. One mesh per grabbable part keeps
 * draw calls low (important at 90 Hz stereo) and gives a single pick target.
 *
 * Moving sub-parts (fan rotors, latches) are added with `keepSeparate` and stay
 * as children of the merged mesh so they can animate.
 */
export class PartBuilder {
  private readonly parts: Mesh[] = [];
  private readonly separate: Mesh[] = [];
  readonly root: TransformNode;

  constructor(
    private readonly scene: Scene,
    readonly name: string,
  ) {
    this.root = new TransformNode(`${name}-builder`, scene);
  }

  private place(m: Mesh, pos: [number, number, number], rot?: [number, number, number]): Mesh {
    m.position.set(pos[0] * MM, pos[1] * MM, pos[2] * MM);
    if (rot) m.rotation.set(rot[0], rot[1], rot[2]);
    m.parent = this.root;
    return m;
  }

  add(m: Mesh, material: Material, keepSeparate = false): Mesh {
    m.material = material;
    if (keepSeparate) this.separate.push(m);
    else {
      if (!m.parent) m.parent = this.root;
      this.parts.push(m);
    }
    return m;
  }

  /** Box sized in mm, centred at pos (mm). */
  box(
    w: number,
    h: number,
    d: number,
    pos: [number, number, number],
    mat: Material,
    rot?: [number, number, number],
    faceUV?: Vector4[],
  ): Mesh {
    const m = MeshBuilder.CreateBox(
      `${this.name}-box`,
      { width: w * MM, height: h * MM, depth: d * MM, faceUV, wrap: true },
      this.scene,
    );
    return this.add(this.place(m, pos, rot), mat);
  }

  /** Box that stays a separate child mesh (LEDs, latches, anything that animates or recolours). */
  boxSeparate(w: number, h: number, d: number, pos: [number, number, number], mat: Material): Mesh {
    const m = MeshBuilder.CreateBox(
      `${this.name}-sep`,
      { width: w * MM, height: h * MM, depth: d * MM },
      this.scene,
    );
    return this.add(this.place(m, pos), mat, true);
  }

  /** Cylinder along local Y by default; pass rot to orient. Dimensions in mm. */
  cyl(
    diameter: number,
    height: number,
    pos: [number, number, number],
    mat: Material,
    rot?: [number, number, number],
    tessellation = 24,
    keepSeparate = false,
  ): Mesh {
    const m = MeshBuilder.CreateCylinder(
      `${this.name}-cyl`,
      { diameter: diameter * MM, height: height * MM, tessellation },
      this.scene,
    );
    return this.add(this.place(m, pos, rot), mat, keepSeparate);
  }

  torus(
    diameter: number,
    thickness: number,
    pos: [number, number, number],
    mat: Material,
    rot?: [number, number, number],
    keepSeparate = false,
  ): Mesh {
    const m = MeshBuilder.CreateTorus(
      `${this.name}-torus`,
      { diameter: diameter * MM, thickness: thickness * MM, tessellation: 32 },
      this.scene,
    );
    return this.add(this.place(m, pos, rot), mat, keepSeparate);
  }

  /** A textured plane (normal toward -Z), size in mm. */
  plane(
    w: number,
    h: number,
    pos: [number, number, number],
    mat: Material,
    rot?: [number, number, number],
  ): Mesh {
    const m = MeshBuilder.CreatePlane(`${this.name}-plane`, { width: w * MM, height: h * MM }, this.scene);
    return this.add(this.place(m, pos, rot), mat);
  }

  /** Repeats a box along a direction (pins, fins, chips). */
  array(
    count: number,
    step: [number, number, number],
    w: number,
    h: number,
    d: number,
    start: [number, number, number],
    mat: Material,
  ): void {
    for (let i = 0; i < count; i++) {
      this.box(w, h, d, [start[0] + step[0] * i, start[1] + step[1] * i, start[2] + step[2] * i], mat);
    }
  }

  /** Adds an already built child (e.g. a fan) that must stay a separate node. */
  attach(node: TransformNode, pos: [number, number, number], rot?: [number, number, number]): void {
    node.parent = this.root;
    node.position.set(pos[0] * MM, pos[1] * MM, pos[2] * MM);
    if (rot) node.rotation.set(rot[0], rot[1], rot[2]);
  }

  /**
   * Merge static primitives into one mesh. Children that must stay separate are
   * re-parented to the merged mesh preserving their local transforms.
   */
  build(): Mesh {
    const children = this.root.getChildren(undefined, true).filter((c) => !this.parts.includes(c as Mesh));
    const merged = Mesh.MergeMeshes(this.parts, true, true, undefined, false, true);
    if (!merged) throw new Error(`Failed to merge ${this.name}`);
    merged.name = this.name;
    // Merged vertices are baked in builder-root space; builder root is identity.
    for (const c of children) (c as TransformNode).parent = merged;
    this.root.dispose(true);
    merged.position = Vector3.Zero();
    return merged;
  }
}
