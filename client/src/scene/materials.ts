import { Color3, PBRMaterial, type Scene, type Texture } from '@babylonjs/core';
import { BOARD_H, BOARD_W, LAYOUT } from '../hardware/layout';
import { type Ctx, makeCanvasTexture, makeNormalFromHeight, seededRandom, speckle } from './textures';

export interface PbrOpts {
  albedo: Color3 | string;
  metallic?: number;
  roughness?: number;
  albedoTexture?: Texture;
  bumpTexture?: Texture;
  bumpLevel?: number;
  emissive?: Color3 | string;
  alpha?: number;
  clearCoat?: number;
}

const toColor = (c: Color3 | string): Color3 => (typeof c === 'string' ? Color3.FromHexString(c) : c);

/**
 * Central PBR material library. Every material is created once and shared;
 * static ones are frozen after scene setup to skip per-frame uniform updates.
 */
export class MaterialLibrary {
  private readonly cache = new Map<string, PBRMaterial>();

  constructor(private readonly scene: Scene) {}

  pbr(name: string, o: PbrOpts): PBRMaterial {
    const existing = this.cache.get(name);
    if (existing) return existing;
    const m = new PBRMaterial(name, this.scene);
    m.albedoColor = toColor(o.albedo);
    m.metallic = o.metallic ?? 0;
    m.roughness = o.roughness ?? 0.6;
    if (o.albedoTexture) m.albedoTexture = o.albedoTexture;
    if (o.bumpTexture) {
      m.bumpTexture = o.bumpTexture;
      m.bumpTexture.level = o.bumpLevel ?? 1;
    }
    if (o.emissive) m.emissiveColor = toColor(o.emissive);
    if (o.alpha !== undefined && o.alpha < 1) {
      m.alpha = o.alpha;
      m.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
    }
    if (o.clearCoat) {
      m.clearCoat.isEnabled = true;
      m.clearCoat.intensity = o.clearCoat;
    }
    m.environmentIntensity = 0.9;
    this.cache.set(name, m);
    return m;
  }

  freezeAll(except: Set<string> = new Set()): void {
    for (const [name, m] of this.cache) if (!except.has(name)) m.freeze();
  }

  // ---------- Common hardware materials ----------
  get gold() {
    return this.pbr('gold', { albedo: '#E8B04B', metallic: 1, roughness: 0.25 });
  }
  get copper() {
    return this.pbr('copper', { albedo: '#C8764A', metallic: 1, roughness: 0.3 });
  }
  get nickel() {
    return this.pbr('nickel', { albedo: '#C9CBCF', metallic: 1, roughness: 0.22 });
  }
  get aluminium() {
    return this.pbr('aluminium', {
      albedo: '#B9BEC4',
      metallic: 1,
      roughness: 0.35,
      bumpTexture: this.brushedNormal,
      bumpLevel: 0.35,
    });
  }
  get darkAluminium() {
    return this.pbr('dark-aluminium', {
      albedo: '#2B2E33',
      metallic: 0.9,
      roughness: 0.4,
      bumpTexture: this.brushedNormal,
      bumpLevel: 0.3,
    });
  }
  get steelBlack() {
    return this.pbr('steel-black', { albedo: '#0E0F11', metallic: 0.6, roughness: 0.42 });
  }
  get steelGrey() {
    return this.pbr('steel-grey', { albedo: '#5A5F66', metallic: 0.8, roughness: 0.38 });
  }
  get plasticBlack() {
    return this.pbr('plastic-black', { albedo: '#111214', roughness: 0.55 });
  }
  get plasticDark() {
    return this.pbr('plastic-dark', { albedo: '#26282C', roughness: 0.5 });
  }
  get plasticWhite() {
    return this.pbr('plastic-white', { albedo: '#E6E6E3', roughness: 0.45 });
  }
  get plasticGrey() {
    return this.pbr('plastic-grey', { albedo: '#6B6E73', roughness: 0.5 });
  }
  get rubber() {
    return this.pbr('rubber', { albedo: '#0B0B0C', roughness: 0.85 });
  }
  get glass() {
    return this.pbr('tempered-glass', { albedo: '#202428', metallic: 0, roughness: 0.04, alpha: 0.22 });
  }
  get fanBlade() {
    return this.pbr('fan-blade', { albedo: '#18191B', roughness: 0.4, alpha: 0.96 });
  }
  get chip() {
    return this.pbr('chip', { albedo: '#141414', roughness: 0.35, metallic: 0.1 });
  }
  get greenSubstrate() {
    return this.pbr('substrate', { albedo: '#1D4F2B', roughness: 0.4, clearCoat: 0.5 });
  }
  get solder() {
    return this.pbr('solder', { albedo: '#A9ADB2', metallic: 1, roughness: 0.3 });
  }
  get thermalPad() {
    return this.pbr('thermal-pad', { albedo: '#8A8F95', roughness: 0.7 });
  }
  get sleeve() {
    return this.pbr('cable-sleeve', {
      albedo: '#121214',
      roughness: 0.75,
      bumpTexture: this.braidNormal,
      bumpLevel: 0.8,
    });
  }
  get ramPcb() {
    return this.pbr('ram-pcb', { albedo: '#0F2A18', roughness: 0.4, clearCoat: 0.4 });
  }

  emissive(name: string, color: string, intensity = 1): PBRMaterial {
    const m = this.pbr(`emissive-${name}`, { albedo: '#000000', emissive: color, roughness: 0.4 });
    m.emissiveIntensity = intensity;
    return m;
  }

  // ---------- Procedural textures ----------
  private _brushed?: Texture;
  get brushedNormal(): Texture {
    this._brushed ??= makeNormalFromHeight(
      this.scene,
      'brushed-n',
      256,
      (ctx, s) => {
        ctx.fillStyle = '#808080';
        ctx.fillRect(0, 0, s, s);
        const r = seededRandom(7);
        for (let i = 0; i < 900; i++) {
          const g = 100 + r() * 60;
          ctx.fillStyle = `rgb(${g},${g},${g})`;
          ctx.fillRect(0, r() * s, s, 1);
        }
      },
      1.2,
      { uScale: 3, vScale: 3 },
    );
    return this._brushed;
  }

  private _braid?: Texture;
  get braidNormal(): Texture {
    this._braid ??= makeNormalFromHeight(
      this.scene,
      'braid-n',
      128,
      (ctx, s) => {
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, s, s);
        const step = s / 8;
        for (let y = 0; y < s; y += step) {
          for (let x = 0; x < s; x += step) {
            const g = ctx.createLinearGradient(x, y, x + step, y + step);
            const flip = (x / step + y / step) % 2 === 0;
            g.addColorStop(0, '#202020');
            g.addColorStop(0.5, flip ? '#ffffff' : '#bbbbbb');
            g.addColorStop(1, '#202020');
            ctx.fillStyle = g;
            ctx.fillRect(x + 1, y + 1, step - 2, step - 2);
          }
        }
      },
      3,
      { uScale: 1, vScale: 40 },
    );
    return this._braid;
  }

  /** The motherboard PCB: matte black solder mask, copper traces, white silkscreen labels. */
  motherboardPcb(): PBRMaterial {
    const size = 1024;
    const pxU = size / BOARD_W;
    const pxV = size / BOARD_H;
    const rect = (ctx: Ctx, r: { u: number; v: number; w: number; h: number }, pad = 0) =>
      ctx.strokeRect(
        (r.u - r.w / 2 - pad) * pxU,
        (r.v - r.h / 2 - pad) * pxV,
        (r.w + pad * 2) * pxU,
        (r.h + pad * 2) * pxV,
      );
    const label = (ctx: Ctx, text: string, u: number, v: number, sizePx = 11, rot = 0) => {
      ctx.save();
      ctx.translate(u * pxU, v * pxV);
      ctx.rotate(rot);
      ctx.font = `bold ${sizePx}px "Segoe UI", Arial, sans-serif`;
      ctx.fillText(text, 0, 0);
      ctx.restore();
    };
    const drawTraces = (ctx: Ctx, color: string, seed: number) => {
      const r = seededRandom(seed);
      ctx.strokeStyle = color;
      for (let i = 0; i < 420; i++) {
        ctx.lineWidth = r() < 0.85 ? 1 : 2.2;
        let x = r() * size;
        let y = r() * size;
        ctx.beginPath();
        ctx.moveTo(x, y);
        for (let k = 0; k < 4; k++) {
          const len = 10 + r() * 70;
          const dir = Math.floor(r() * 8) * (Math.PI / 4);
          x += Math.cos(dir) * len;
          y += Math.sin(dir) * len;
          ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      // Via field
      for (let i = 0; i < 900; i++) {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(r() * size, r() * size, 1.2, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const albedo = makeCanvasTexture(this.scene, 'mb-albedo', size, (ctx) => {
      ctx.fillStyle = '#121416';
      ctx.fillRect(0, 0, size, size);
      drawTraces(ctx, 'rgba(48,56,60,0.9)', 11);
      speckle(ctx, size, 2000, 0.05, 3);
      // Silkscreen
      ctx.strokeStyle = 'rgba(230,230,230,0.85)';
      ctx.fillStyle = 'rgba(235,235,235,0.9)';
      ctx.lineWidth = 1.5;
      rect(ctx, LAYOUT.socketFrame, 3);
      label(ctx, 'AM5', LAYOUT.socket.u - 8, LAYOUT.socketFrame.v + 42, 13);
      for (const d of LAYOUT.dimm) {
        rect(ctx, d, 1.2);
        label(ctx, d.id.replace('dimm-', 'DDR5_').toUpperCase(), d.u - 4, d.v + 76, 8, -Math.PI / 2);
      }
      for (const p of LAYOUT.pcie) {
        rect(ctx, p, 1.5);
        label(ctx, p.id.replace('pcie-', 'PCIEX16_'), p.u - p.w / 2, p.v - 7, 11);
      }
      rect(ctx, LAYOUT.m2, 1);
      label(ctx, 'M2_1  (2280)', LAYOUT.m2.u - 30, LAYOUT.m2.v + 16, 10);
      rect(ctx, LAYOUT.atx24, 1.5);
      label(ctx, 'ATX_PWR', LAYOUT.atx24.u - 12, LAYOUT.atx24.v + 33, 9);
      rect(ctx, LAYOUT.eps8, 1.5);
      label(ctx, 'CPU_PWR1', LAYOUT.eps8.u - 10, LAYOUT.eps8.v + 12, 9);
      label(ctx, 'CPU_FAN', LAYOUT.cpuFan.u - 8, LAYOUT.cpuFan.v + 8, 8);
      label(ctx, 'F_PANEL', LAYOUT.frontPanel.u - 10, LAYOUT.frontPanel.v - 5, 8);
      label(ctx, 'SATA6G_1', LAYOUT.sata[0]!.u - 22, LAYOUT.sata[0]!.v + 2, 8);
      label(ctx, 'SATA6G_2', LAYOUT.sata[1]!.u - 22, LAYOUT.sata[1]!.v + 2, 8);
      ['CPU', 'DRAM', 'VGA', 'BOOT'].forEach((n, i) =>
        label(ctx, n, LAYOUT.debugLeds.u - 19, LAYOUT.debugLeds.v + i * 9 + 2, 8),
      );
      label(ctx, 'VORTEX  B650-A PRO', 150, 296, 14);
      label(ctx, 'CLR_CMOS', LAYOUT.cmos.u - 10, LAYOUT.cmos.v + 16, 8);
      // Mounting hole rings
      for (const [u, v] of LAYOUT.mountHoles) {
        ctx.beginPath();
        ctx.arc(u * pxU, v * pxV, 4 * pxU, 0, Math.PI * 2);
        ctx.fillStyle = '#B9A26A';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(u * pxU, v * pxV, 2 * pxU, 0, Math.PI * 2);
        ctx.fillStyle = '#050505';
        ctx.fill();
      }
    });
    const normal = makeNormalFromHeight(
      this.scene,
      'mb-normal',
      size,
      (ctx) => {
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, size, size);
        drawTraces(ctx, '#8a8a8a', 11);
      },
      1.5,
    );
    return this.pbr('motherboard-pcb', {
      albedo: '#ffffff',
      albedoTexture: albedo,
      bumpTexture: normal,
      bumpLevel: 0.6,
      roughness: 0.55,
      metallic: 0.05,
      clearCoat: 0.25,
    });
  }

  /** A label/decal material from text (part stickers, power ratings). */
  sticker(name: string, lines: string[], bg = '#1b1c1f', fg = '#e8e8e8', accent = '#d63a3a'): PBRMaterial {
    const tex = makeCanvasTexture(
      this.scene,
      `sticker-${name}`,
      256,
      (ctx, s) => {
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, s, s);
        ctx.fillStyle = accent;
        ctx.fillRect(0, 0, s, 18);
        ctx.fillStyle = fg;
        ctx.font = 'bold 22px Arial';
        lines.forEach((l, i) => ctx.fillText(l, 14, 56 + i * 32));
        // Canvas textures are uploaded without a Y flip; flip V so text reads upright on plane UVs.
      },
      { vScale: -1 },
    );
    return this.pbr(`sticker-${name}`, { albedo: '#ffffff', albedoTexture: tex, roughness: 0.5 });
  }
}
