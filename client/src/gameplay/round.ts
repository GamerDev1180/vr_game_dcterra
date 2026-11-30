import type { Engine, Mesh, Scene, UniversalCamera } from '@babylonjs/core';
import { AdvancedDynamicTexture, Control, TextBlock } from '@babylonjs/gui';
import type { PsuReading } from '@itvr/shared';
import type { AudioSystem } from '../audio/audio-system';
import type { Tweens } from '../engine/tweens';
import type { AssetRegistry } from '../hardware/asset-registry';
import { PcRig } from '../hardware/pc-rig';
import type { Authority } from '../multiplayer/authority';
import type { Lab } from '../scene/lab';
import type { MaterialLibrary } from '../scene/materials';
import type { Hud } from '../ui/hud';
import type { MonitorUI } from '../ui/monitor-ui';
import { FirmwareUI } from './firmware';
import { PowerSequence } from './power-sequence';

/** Everything that lives for the whole session (built once). */
export interface World {
  engine: Engine;
  scene: Scene;
  canvas: HTMLCanvasElement;
  lab: Lab;
  mats: MaterialLibrary;
  camera: UniversalCamera;
  assets: AssetRegistry;
  audio: AudioSystem;
  tweens: Tweens;
  hud: Hud;
  monitor: MonitorUI;
}

/** Small GUI on the PSU tester's LCD. */
function psuTesterDisplay(mesh: Mesh): { show: (r: PsuReading | null) => void; dispose: () => void } {
  const tex = AdvancedDynamicTexture.CreateForMesh(mesh, 256, 184, false);
  tex.background = '#8fa38a';
  const t = new TextBlock('psu-lcd', '');
  t.fontFamily = 'Consolas, monospace';
  t.fontSize = 19;
  t.color = '#1d2a1b';
  t.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  t.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
  t.paddingLeft = '10px';
  t.paddingTop = '8px';
  tex.addControl(t);
  const show = (r: PsuReading | null) => {
    if (!r) {
      t.text = 'PSU TESTER\n\nPlug in 24-pin\nand press TEST';
      return;
    }
    t.text = [
      ...r.rails.map((x) => `${x.label.padEnd(6)}${x.volts.toFixed(2).padStart(7)}V`),
      `PG ${r.powerGoodMs != null ? `${r.powerGoodMs} ms` : '---'}`,
      r.verdict === 'within-spec' ? 'OK' : r.verdict === 'no-output' ? 'NO OUTPUT' : 'FAIL',
    ].join('\n');
  };
  show(null);
  return { show, dispose: () => tex.dispose() };
}

function ticketText(a: Authority): string | null {
  const wo = a.session.workOrder;
  if (!wo) return null;
  return [
    `TECHLAB SERVICE DESK          Ticket ${wo.ticket}`,
    '',
    `Customer : ${wo.customer}`,
    `Reported : "${wo.complaint}"`,
    '',
    `Ordered  : ${wo.spec.memoryGb} GB DDR5-${wo.spec.memoryMtps} (dual channel)`,
    `           Graphics on PCIe x${wo.spec.gpuLinkWidth}`,
    '',
    'Diagnose and repair. Power on to test — the bench',
    'burn-in closes the ticket when everything passes.',
  ].join('\n');
}

/**
 * One case on the player's bench: the PC rig built for that case's hardware,
 * its power/POST presentation, the UEFI setup UI and the PSU tester display.
 * A match builds a new Round for every round (rematch = new case, new parts).
 */
export class Round {
  private readonly disposers: (() => void)[] = [];

  private constructor(
    readonly authority: Authority,
    readonly rig: PcRig,
    readonly power: PowerSequence,
    readonly firmware: FirmwareUI,
    readonly showPsu: (r: PsuReading | null) => void,
  ) {}

  static async create(
    w: World,
    authority: Authority,
    notify: (m: string, k: 'info' | 'success' | 'error') => void,
  ): Promise<Round> {
    const rig = await PcRig.create(w.scene, w.mats, w.lab, authority.state, w.assets);
    for (const p of rig.parts.values()) p.mesh.computeWorldMatrix(true);
    const power = new PowerSequence(w.scene, rig, authority, w.audio, w.monitor);
    power.setTicket(ticketText(authority));
    power.onMessage = notify;
    const firmware = new FirmwareUI(authority, w.monitor);
    firmware.onMessage = notify;
    firmware.onPost = (p) => power.run(p);
    const psu = psuTesterDisplay(rig.psuTesterLcd);
    rig.applyView(authority.view);
    const round = new Round(authority, rig, power, firmware, psu.show);
    const viewObs = authority.onView.add((v) => {
      if (v.runtime.phase === 'bios') power.enterSetup();
      if (v.build.location['cable-atx24']) psu.show(null);
    });
    const frameObs = w.scene.onBeforeRenderObservable.add(() => {
      const dt = w.engine.getDeltaTime() / 1000;
      rig.update(dt);
      firmware.frame(dt);
    });
    round.disposers.push(
      () => authority.onView.remove(viewObs),
      () => w.scene.onBeforeRenderObservable.remove(frameObs),
      () => psu.dispose(),
      () => firmware.dispose(),
      () => power.dispose(),
      () => rig.dispose(),
      () => authority.dispose(),
    );
    return round;
  }

  dispose(): void {
    this.power.shutdown();
    for (const d of this.disposers) d();
  }
}
