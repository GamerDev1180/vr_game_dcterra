import { Color3, type Mesh, type PBRMaterial, type Scene } from '@babylonjs/core';
import {
  type BuildState,
  type DebugLed,
  OS_LOAD_S,
  type PlayerView,
  type PostResult,
  getComponent,
} from '@itvr/shared';
import type { AudioSystem } from '../audio/audio-system';
import type { PcRig } from '../hardware/pc-rig';
import type { Authority } from '../multiplayer/authority';
import type { MonitorUI, ScreenLine } from '../ui/monitor-ui';

const LED_ON: Record<DebugLed, string> = { CPU: '#ff2a1a', DRAM: '#ffb000', VGA: '#f4f4f4', BOOT: '#2ecc71' };
const LED_ORDER: DebugLed[] = ['CPU', 'DRAM', 'VGA', 'BOOT'];
const LED_STEP = 0.45;

interface Scheduled {
  at: number;
  run: () => void;
}

/**
 * Presents a PostResult the way real hardware does: fans spin up, RGB wakes,
 * the Q-LEDs step through CPU → DRAM → VGA → BOOT and stop on the failing stage,
 * the speaker beeps and the monitor shows POST, OS and the bench burn-in.
 * It only presents; the authority computed the result.
 */
export class PowerSequence {
  private t = 0;
  private queue: Scheduled[] = [];
  private fanTarget = 0; // rad/s
  private fanSpeed = 0;
  private coolerTarget = 0;
  private coolerSpeed = 0;
  private gpuTarget = 0;
  private gpuSpeed = 0;
  private rgbOn = false;
  private hue = 0;
  private ticket: string | null = null;
  onMessage: (text: string, kind: 'info' | 'success' | 'error') => void = () => {};
  /** Fired when the bench burn-in verifies the repair. */
  onRepaired: () => void = () => {};

  constructor(
    scene: Scene,
    private readonly rig: PcRig,
    private readonly authority: Authority,
    private readonly audio: AudioSystem,
    private readonly monitor: MonitorUI,
  ) {
    const frameObs = scene.onBeforeRenderObservable.add(() =>
      this.frame(scene.getEngine().getDeltaTime() / 1000),
    );
    const viewObs = authority.onView.add((v) => this.onView(v));
    this.disposers.push(
      () => scene.onBeforeRenderObservable.remove(frameObs),
      () => authority.onView.remove(viewObs),
    );
    this.onView(authority.view);
  }

  private readonly disposers: (() => void)[] = [];

  dispose(): void {
    this.disposers.forEach((d) => d());
    this.queue = [];
    this.audio.setFan('case-fans', this.rig.caseMesh.getAbsolutePosition(), 0);
    this.audio.setFan('cpu-fan', this.rig.caseMesh.getAbsolutePosition(), 0);
    this.audio.setFan('gpu-fans', this.rig.caseMesh.getAbsolutePosition(), 0, 90);
  }

  /** Text the bench ticket terminal shows while the PC is off. */
  setTicket(text: string | null): void {
    this.ticket = text;
    if (this.authority.view.runtime.phase === 'off') this.idleScreen();
  }

  private idleScreen(): void {
    if (this.ticket) this.monitor.setMode('ticket', this.ticket);
    else this.monitor.setMode('off');
  }

  private onView(v: PlayerView): void {
    const s = v.build;
    const rocker = this.rig.clickTargets.find((c) => c.action === 'psu-switch')?.mesh;
    if (rocker) rocker.rotation.z = s.psuSwitchOn ? -0.28 : 0.28;
    this.rig.applyView(v);
    if (v.runtime.phase === 'off' && (this.fanTarget > 0 || this.rgbOn)) {
      const tripped = v.runtime.lastPost?.shutdownAfterS != null;
      this.shutdown();
      if (tripped) this.onMessage('The PC switched itself off.', 'error');
    }
  }

  private setLed(led: DebugLed | null): void {
    for (const name of LED_ORDER) {
      const mat = this.rig.leds[name].material as PBRMaterial;
      mat.emissiveColor = Color3.FromHexString(name === led ? LED_ON[name] : '#200606');
      mat.emissiveIntensity = name === led ? 3 : 1;
    }
  }

  private setPowerLed(on: boolean): void {
    const m = this.rig.powerLed.material as PBRMaterial;
    m.emissiveColor = on ? new Color3(0.85, 0.92, 1) : Color3.Black();
    m.emissiveIntensity = on ? 2.5 : 0;
  }

  private schedule(delay: number, run: () => void): void {
    this.queue.push({ at: this.t + delay, run });
  }

  shutdown(): void {
    this.queue = [];
    this.fanTarget = this.coolerTarget = this.gpuTarget = 0;
    this.rgbOn = false;
    this.setLed(null);
    this.setPowerLed(false);
    this.idleScreen();
    for (const m of this.rig.rgb) (m.material as PBRMaterial).emissiveColor = Color3.Black();
  }

  /** Setup took over the screen: stop the scripted POST/OS presentation, keep the PC running. */
  enterSetup(): void {
    this.queue = [];
    this.setLed(null);
  }

  run(post: PostResult): void {
    const state = this.authority.state;
    const caseAt = this.rig.caseMesh.getAbsolutePosition();
    if (!post.powered) {
      this.shutdown();
      this.onMessage(
        this.authority.view.standbyLed
          ? 'Nothing happens.'
          : 'Nothing happens — not even the board standby LED is lit.',
        'info',
      );
      return;
    }
    this.queue = [];
    this.setPowerLed(true);
    this.fanTarget = 55;
    this.coolerTarget = post.cpuFanSpins ? 60 : 0;
    this.gpuTarget = post.gpuFansSpin ? 40 : 0;
    this.rgbOn = true;
    this.monitor.setMode('off');

    // Q-LED walk: stops (and stays lit) on the failing stage.
    const stop = post.debugLed ?? (post.stage === 'halt' || post.stage === 'thermal-trip' ? null : undefined);
    const stages = stop === null ? [] : stop ? LED_ORDER.slice(0, LED_ORDER.indexOf(stop) + 1) : LED_ORDER;
    stages.forEach((led, i) => this.schedule(0.35 + i * LED_STEP, () => this.setLed(led)));
    const after = 0.35 + Math.max(stages.length, 2) * LED_STEP;

    switch (post.stage) {
      case 'halt':
      case 'thermal-trip':
        this.schedule(after, () => {
          if (post.beeps) this.audio.beeps(caseAt, post.beeps);
          this.monitor.setMode('no-signal');
        });
        return;
      case 'warning':
      case 'no-boot-device':
        this.schedule(after, () => {
          if (post.stage === 'warning') this.setLed(null);
          if (post.beeps) this.audio.beeps(caseAt, post.beeps);
          this.monitor.setMode('post', post.screen ?? '');
        });
        return;
      default:
        break;
    }

    // POST passed → BIOS splash → OS → burn-in.
    this.schedule(after, () => {
      this.setLed(null);
      if (post.beeps) this.audio.beeps(caseAt, post.beeps);
      this.monitor.setMode('post', this.biosSplash(state));
    });
    this.schedule(after + 1.8, () =>
      this.monitor.setMode('os', '\n\n\n          Starting operating system…\n\n          ◌'),
    );
    const os = post.os;
    if (!os) return;
    const t0 = OS_LOAD_S;
    const visible = (n: number) => os.checks.filter((c) => c.atS <= n);
    const draw = (elapsed: number, final: boolean) => {
      const lines: ScreenLine[] = [
        { text: 'TECHLAB BENCH ACCEPTANCE TEST', color: '#ffffff', bg: '#0f4c81', bold: true },
        {
          text: `Ticket burn-in · ${Math.min(elapsed, os.durationS).toFixed(0)} / ${os.durationS} s`,
          color: '#9fc5ff',
        },
        { text: '' },
      ];
      for (const c of visible(elapsed)) {
        const mark = c.status === 'pass' ? '✔' : c.status === 'fail' ? '✖' : '–';
        const color = c.status === 'pass' ? '#7bed9f' : c.status === 'fail' ? '#ff6b6b' : '#888';
        const row = `${mark} ${c.label.padEnd(34)} ${c.detail}`;
        lines.push({
          text: row.length > 76 ? `${row.slice(0, 75)}…` : row,
          color,
          bold: c.status === 'fail',
        });
      }
      if (final)
        lines.push(
          { text: '' },
          os.repaired
            ? {
                text: '  REPAIR VERIFIED — ticket can be closed  ',
                color: '#0b3d1a',
                bg: '#7bed9f',
                bold: true,
              }
            : { text: '  ACCEPTANCE TEST FAILED  ', color: '#ffffff', bg: '#c0392b', bold: true },
        );
      this.monitor.setLines(lines.slice(0, 17), '#0b1f33');
    };
    const end = os.failAtS != null && os.outcome !== 'stable' ? os.failAtS : os.durationS;
    for (let s = 0; s <= Math.ceil(end); s++) this.schedule(t0 + s, () => draw(s, false));

    if (os.outcome === 'crash') {
      this.schedule(t0 + end + 0.6, () => {
        this.audio.reject(caseAt);
        this.monitor.setMode(
          'bsod',
          `\n  :(\n\n  Your PC ran into a problem and needs to restart.\n\n\n  Stop code: ${os.stopCode ?? 'UNKNOWN'}`,
        );
        this.onMessage(`Blue screen: ${os.stopCode}`, 'error');
      });
      return;
    }
    if (os.outcome === 'thermal-shutdown') return; // the authority cuts power
    this.schedule(t0 + os.durationS + 0.3, () => {
      draw(os.durationS, true);
      if (os.repaired) {
        this.audio.bootChime(caseAt);
        this.onMessage('Burn-in passed — repair verified!', 'success');
        this.onRepaired();
      } else this.onMessage('Burn-in finished with failures.', 'error');
    });
  }

  private biosSplash(state: BuildState): string {
    const cpu = state.occupancy['cpu-socket']
      ? getComponent(state, state.occupancy['cpu-socket']!)
      : undefined;
    return [
      'VORTEX UEFI BIOS  v2.17   (C) TechLab Firmware',
      '',
      `CPU     : ${cpu?.model ?? '—'}`,
      'Memory  : training complete',
      '',
      'Press DEL to enter SETUP',
    ].join('\n');
  }

  private frame(dt: number): void {
    this.t += dt;
    for (let i = this.queue.length - 1; i >= 0; i--) {
      const q = this.queue[i] as Scheduled;
      if (q.at <= this.t) {
        this.queue.splice(i, 1);
        q.run();
      }
    }
    const k = Math.min(1, dt * 1.4);
    this.fanSpeed += (this.fanTarget - this.fanSpeed) * k;
    this.coolerSpeed += (this.coolerTarget - this.coolerSpeed) * k;
    this.gpuSpeed += (this.gpuTarget - this.gpuSpeed) * k;
    const spin = (meshes: Mesh[], speed: number) => {
      if (speed < 0.01) return;
      for (const r of meshes) r.rotation.z += speed * dt;
    };
    spin(this.rig.caseRotors, this.fanSpeed);
    spin(this.rig.psuRotors, this.fanSpeed);
    const state = this.authority.state;
    for (const p of this.rig.parts.values()) {
      if (!state.location[p.id] || p.rotors.length === 0) continue;
      spin(p.rotors, p.spec.kind === 'cooler' ? this.coolerSpeed : this.gpuSpeed);
    }
    const caseAt = this.rig.caseMesh.getAbsolutePosition();
    this.audio.setFan('case-fans', caseAt, this.fanSpeed * 25);
    this.audio.setFan('cpu-fan', caseAt, this.coolerSpeed * 28);
    this.audio.setFan('gpu-fans', caseAt, this.gpuSpeed * 30, 90);

    if (this.rgbOn && this.rig.rgb.length) {
      this.hue = (this.hue + dt * 0.08) % 1;
      const c = Color3.FromHSV(this.hue * 360, 0.85, 1);
      for (const m of this.rig.rgb) (m.material as PBRMaterial).emissiveColor = c;
    }
  }
}
