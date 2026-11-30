import { type Camera, type Scene, Vector3 } from '@babylonjs/core';

/**
 * Positional audio on raw WebAudio (HRTF panners). All sounds are synthesised
 * so the build has no audio asset dependency; recorded samples can replace any
 * voice later through `playBuffer`. Audio is diagnostic: a running CPU fan, a
 * missing one and a GPU fan all sound different.
 */
export class AudioSystem {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private noise!: AudioBuffer;
  private readonly loops = new Map<
    string,
    { gain: GainNode; panner: PannerNode; src: AudioBufferSourceNode }
  >();
  private volume = 0.8;
  private readonly fwd = new Vector3();
  private readonly up = new Vector3();

  constructor(scene: Scene) {
    const unlock = () => this.ensure();
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });
    scene.onBeforeRenderObservable.add(() => {
      const cam = scene.activeCamera;
      if (cam && this.ctx) this.updateListener(cam);
    });
  }

  /** Existing context only — never creates one (browsers require a user gesture). */
  private live(): AudioContext | null {
    if (this.ctx?.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  private ensure(): AudioContext | null {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return this.ctx;
    }
    try {
      this.ctx = new AudioContext();
    } catch {
      return null;
    }
    this.master = this.ctx.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(this.ctx.destination);
    // 2 s of white noise, reused by every noise-based voice
    this.noise = this.ctx.createBuffer(1, this.ctx.sampleRate * 2, this.ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.startAmbience();
    return this.ctx;
  }

  setVolume(v: number): void {
    this.volume = v;
    if (this.ctx) this.master.gain.value = v;
  }

  private updateListener(cam: Camera): void {
    const l = this.ctx!.listener;
    const p = cam.globalPosition;
    cam.getDirectionToRef(Vector3.Forward(), this.fwd);
    cam.getDirectionToRef(Vector3.Up(), this.up);
    if (l.positionX) {
      const t = this.ctx!.currentTime;
      l.positionX.setTargetAtTime(p.x, t, 0.02);
      l.positionY.setTargetAtTime(p.y, t, 0.02);
      // WebAudio is right-handed; Babylon is left-handed → flip Z.
      l.positionZ.setTargetAtTime(-p.z, t, 0.02);
      l.forwardX.setTargetAtTime(this.fwd.x, t, 0.02);
      l.forwardY.setTargetAtTime(this.fwd.y, t, 0.02);
      l.forwardZ.setTargetAtTime(-this.fwd.z, t, 0.02);
      l.upX.setTargetAtTime(this.up.x, t, 0.02);
      l.upY.setTargetAtTime(this.up.y, t, 0.02);
      l.upZ.setTargetAtTime(-this.up.z, t, 0.02);
    }
  }

  private panner(at: Vector3): PannerNode {
    const p = this.ctx!.createPanner();
    p.panningModel = 'HRTF';
    p.distanceModel = 'inverse';
    p.refDistance = 0.4;
    p.rolloffFactor = 1.2;
    p.positionX.value = at.x;
    p.positionY.value = at.y;
    p.positionZ.value = -at.z;
    p.connect(this.master);
    return p;
  }

  private env(g: GainNode, t: number, attack: number, peak: number, decay: number): void {
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }

  private tone(at: Vector3, freq: number, type: OscillatorType, dur: number, peak: number, delay = 0): void {
    const ctx = this.live();
    if (!ctx) return;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    const g = ctx.createGain();
    this.env(g, t, 0.004, peak, dur);
    o.connect(g).connect(this.panner(at));
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  private burst(
    at: Vector3,
    filterFreq: number,
    q: number,
    dur: number,
    peak: number,
    delay = 0,
    type: BiquadFilterType = 'bandpass',
  ): void {
    const ctx = this.live();
    if (!ctx) return;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = filterFreq;
    f.Q.value = q;
    const g = ctx.createGain();
    this.env(g, t, 0.002, peak, dur);
    src.connect(f).connect(g).connect(this.panner(at));
    src.start(t, Math.random());
    src.stop(t + dur + 0.05);
  }

  // ---------- one-shots ----------
  grab(at: Vector3): void {
    this.burst(at, 900, 0.7, 0.12, 0.25);
  }
  snap(at: Vector3, kind?: string): void {
    // RAM latches give a double click, connectors a single firm click.
    this.burst(at, 3800, 6, 0.05, 0.9);
    this.tone(at, 2400, 'triangle', 0.04, 0.25);
    if (kind === 'ram') this.burst(at, 4200, 6, 0.05, 0.7, 0.07);
    if (kind === 'gpu') this.burst(at, 1600, 3, 0.09, 0.8, 0.03);
  }
  drop(at: Vector3): void {
    this.burst(at, 500, 1.2, 0.09, 0.45);
  }
  reject(at: Vector3): void {
    this.tone(at, 140, 'square', 0.18, 0.18);
    this.tone(at, 110, 'square', 0.22, 0.15, 0.12);
    this.burst(at, 700, 2, 0.08, 0.3);
  }
  click(at: Vector3): void {
    this.burst(at, 2800, 4, 0.03, 0.7);
  }
  /** POST speaker beep pattern like "1 long, 2 short". */
  beeps(at: Vector3, pattern: string): void {
    let t = 0;
    for (const part of pattern.split(',')) {
      const m = part.trim().match(/(\d+)\s+(long|short)/);
      if (!m) continue;
      const n = Number(m[1]);
      const long = m[2] === 'long';
      for (let i = 0; i < n; i++) {
        this.tone(at, 880, 'square', long ? 0.55 : 0.14, 0.12, t);
        t += long ? 0.75 : 0.3;
      }
      t += 0.25;
    }
  }
  bootChime(at: Vector3): void {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.tone(at, f, 'sine', 0.9, 0.12, i * 0.12));
  }

  // ---------- loops ----------
  /** Fan noise: band-passed noise; pitch/level follow RPM. A missing fan is simply silent. */
  setFan(id: string, at: Vector3, rpm: number, sizeMm = 120): void {
    const ctx = this.live();
    if (!ctx) return;
    let loop = this.loops.get(id);
    if (!loop && rpm > 0) {
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      src.loop = true;
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = (rpm / 60) * 7 * (120 / sizeMm) * 2;
      f.Q.value = 0.9;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      const panner = this.panner(at);
      src.connect(f).connect(gain).connect(panner);
      src.start();
      loop = { gain, panner, src };
      this.loops.set(id, loop);
    }
    if (loop) {
      const t = ctx.currentTime;
      loop.gain.gain.setTargetAtTime(rpm > 0 ? Math.min(0.12, rpm / 18000) : 0, t, rpm > 0 ? 0.8 : 0.5);
      loop.panner.positionX.value = at.x;
      loop.panner.positionY.value = at.y;
      loop.panner.positionZ.value = -at.z;
    }
  }

  private startAmbience(): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 220;
    const g = ctx.createGain();
    g.gain.value = 0.035;
    src
      .connect(f)
      .connect(g)
      .connect(this.panner(new Vector3(5.2, 1.2, -2.2))); // server rack corner
    src.start();
  }
}
