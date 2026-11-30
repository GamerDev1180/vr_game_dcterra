import { DynamicTexture, type Scene, Texture } from '@babylonjs/core';

/**
 * Procedural texture helpers. These generate albedo / normal / roughness maps on
 * a canvas at load time so the project renders with real PBR detail before the
 * Blender-authored GLB assets land (see tools/blender/README.md). They are
 * generated once and shared — never per frame.
 */

export type Ctx = CanvasRenderingContext2D;

export function makeCanvasTexture(
  scene: Scene,
  name: string,
  size: number,
  draw: (ctx: Ctx, size: number) => void,
  opts: { uScale?: number; vScale?: number; srgb?: boolean } = {},
): DynamicTexture {
  const tex = new DynamicTexture(name, { width: size, height: size }, scene, true);
  const ctx = tex.getContext() as unknown as Ctx;
  draw(ctx, size);
  tex.update(false);
  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  tex.uScale = opts.uScale ?? 1;
  tex.vScale = opts.vScale ?? 1;
  tex.anisotropicFilteringLevel = 8;
  return tex;
}

/** Builds a tangent-space normal map from a greyscale height canvas (Sobel filter). */
export function makeNormalFromHeight(
  scene: Scene,
  name: string,
  size: number,
  drawHeight: (ctx: Ctx, size: number) => void,
  strength = 2,
  opts: { uScale?: number; vScale?: number } = {},
): DynamicTexture {
  const tex = new DynamicTexture(name, { width: size, height: size }, scene, true);
  const ctx = tex.getContext() as unknown as Ctx;
  drawHeight(ctx, size);
  const src = ctx.getImageData(0, 0, size, size);
  const out = ctx.createImageData(size, size);
  const h = (x: number, y: number): number => {
    const xi = (x + size) % size;
    const yi = (y + size) % size;
    return (src.data[(yi * size + xi) * 4] ?? 0) / 255;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx =
        h(x + 1, y - 1) +
        2 * h(x + 1, y) +
        h(x + 1, y + 1) -
        (h(x - 1, y - 1) + 2 * h(x - 1, y) + h(x - 1, y + 1));
      const dy =
        h(x - 1, y + 1) +
        2 * h(x, y + 1) +
        h(x + 1, y + 1) -
        (h(x - 1, y - 1) + 2 * h(x, y - 1) + h(x + 1, y - 1));
      let nx = -dx * strength;
      let ny = -dy * strength;
      let nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len;
      ny /= len;
      nz /= len;
      const i = (y * size + x) * 4;
      out.data[i] = (nx * 0.5 + 0.5) * 255;
      out.data[i + 1] = (ny * 0.5 + 0.5) * 255;
      out.data[i + 2] = (nz * 0.5 + 0.5) * 255;
      out.data[i + 3] = 255;
    }
  }
  ctx.putImageData(out, 0, 0);
  tex.update(false);
  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  tex.uScale = opts.uScale ?? 1;
  tex.vScale = opts.vScale ?? 1;
  return tex;
}

/** Deterministic value noise so textures look the same on every client (fair visuals). */
export function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function speckle(
  ctx: Ctx,
  size: number,
  count: number,
  alpha: number,
  seed: number,
  light = true,
): void {
  const r = seededRandom(seed);
  for (let i = 0; i < count; i++) {
    const v = light ? 255 : 0;
    ctx.fillStyle = `rgba(${v},${v},${v},${alpha * r()})`;
    const s = 1 + r() * 2;
    ctx.fillRect(r() * size, r() * size, s, s);
  }
}
