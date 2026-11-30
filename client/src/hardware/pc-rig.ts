import {
  Color3,
  type Mesh,
  MeshBuilder,
  PBRMaterial,
  Quaternion,
  type Scene,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import {
  type BuildState,
  type CableSpec,
  type ComponentSpec,
  type DebugLed,
  type PlayerView,
  type SlotSpec,
  SLOT_KIND_FOR,
} from '@itvr/shared';
import type { MaterialLibrary } from '../scene/materials';
import type { Lab } from '../scene/lab';
import { BENCH } from '../scene/lab';
import type { AssetRegistry } from './asset-registry';
import { LAYOUT, boardX, boardY, mm } from './layout';
import { CASE, buildCase, buildPsu } from './models/case-psu';
import { type BenchKey, buildKeyboard, buildPasteSyringe, buildPsuTester } from './models/bench-tools';
import { CableTube, type PlugModel, buildPlug } from './models/cables';
import { GPU_POWER_SOCKET, buildCooler, buildCpu, buildGpu, buildNvme, buildRam } from './models/components';
import { ANCHOR_Z, buildMotherboard } from './models/motherboard';

export interface Pose {
  parent: TransformNode;
  position: Vector3;
  rotation: Quaternion;
}

export interface PartEntity {
  id: string;
  spec: ComponentSpec;
  mesh: Mesh;
  rotors: Mesh[];
  home: Pose;
  /** Height of the part's origin above a surface when lying in its home orientation (m). */
  restHeight: number;
  cable?: { tube: CableTube; plug: PlugModel; port: TransformNode; maxLength: number };
  /** Currently rendered as partially seated. */
  partial?: boolean;
}

export interface SlotAnchor {
  id: string;
  spec: SlotSpec;
  node: TransformNode;
  zone: Mesh;
}

export type ClickAction =
  'side-panel' | 'psu-switch' | 'power-button' | 'clear-cmos' | 'thermal-paste' | 'psu-tester' | 'key';

export interface ClickTarget {
  mesh: Mesh;
  action: ClickAction;
  /** Hover hint. */
  label: string;
  key?: BenchKey;
}

const Q = (x: number, y: number, z: number): Quaternion => Quaternion.FromEulerAngles(x, y, z);
const HALF_PI = Math.PI / 2;

/** Zone box size (m) and its offset along -Z so it covers where the part sits. */
function zoneSize(slot: SlotSpec): [number, number, number] {
  switch (slot.kind) {
    case 'cpu-socket':
      return [0.05, 0.05, 0.03];
    case 'cooler-mount':
      return [0.11, 0.13, 0.08];
    case 'dimm':
      return [0.009, 0.14, 0.045];
    case 'pcie-x16':
      return [0.1, 0.03, 0.05];
    case 'm2':
      return [0.085, 0.028, 0.02];
    case 'connector':
      if (slot.connector === 'atx24') return [0.03, 0.07, 0.04];
      if (slot.connector === 'fan4' || slot.connector === 'front-panel') return [0.03, 0.025, 0.03];
      return [0.04, 0.03, 0.04];
  }
}

/** How a partially seated part sits: offset out of the slot (m) and a small tilt. */
function partialPose(kind: ComponentSpec['kind']): { z: number; rot: Quaternion } {
  switch (kind) {
    case 'ram':
      return { z: -0.003, rot: Q(0.045, 0, 0) };
    case 'gpu':
      return { z: -0.003, rot: Q(0, 0.035, 0) };
    case 'nvme':
      return { z: -0.006, rot: Q(0, -0.16, 0) };
    case 'cooler':
      return { z: -0.003, rot: Q(0.025, 0.02, 0) };
    default:
      return { z: -0.004, rot: Q(0.08, 0, 0) };
  }
}

/**
 * The player's PC on the workbench: static case/board/PSU, every component as
 * a separate grabbable mesh, one anchor + snap zone per slot.
 * The rig renders whatever BuildState the authority hands it; it never decides
 * by itself whether something is installed.
 */
export class PcRig {
  readonly root: TransformNode;
  readonly caseMesh: Mesh;
  readonly sidePanel: Mesh;
  readonly boardMesh: Mesh;
  readonly psuMesh: Mesh;
  readonly leds: Record<DebugLed, Mesh>;
  readonly powerLed: Mesh;
  readonly caseRotors: Mesh[];
  readonly psuRotors: Mesh[];
  readonly rgb: Mesh[];
  readonly parts = new Map<string, PartEntity>();
  readonly anchors = new Map<string, SlotAnchor>();
  readonly clickTargets: ClickTarget[] = [];
  readonly zoneMaterials: { idle: PBRMaterial; good: PBRMaterial; bad: PBRMaterial };
  /** Green standby LED next to the 24-pin (board has standby power). */
  readonly standbyLed: Mesh;
  /** Bench PSU tester LCD (hosts a GUI texture). */
  readonly psuTesterLcd: Mesh;
  /** Thermal paste layer drawn on the CPU heat spreader. */
  private pasteLayer: Mesh | null = null;
  private readonly sidePanelClosed: { position: Vector3 };

  private constructor(
    private readonly scene: Scene,
    private readonly mats: MaterialLibrary,
    lab: Lab,
  ) {
    this.root = new TransformNode('pc-rig', scene);
    this.root.parent = lab.player.root;

    const pcCase = buildCase(scene, mats);
    this.caseMesh = pcCase.mesh;
    this.caseMesh.parent = this.root;
    this.caseMesh.position.set(-0.66, BENCH.topY + 0.01, 0.45);
    this.sidePanel = pcCase.sidePanel;
    this.sidePanelClosed = { position: this.sidePanel.position.clone() };
    this.powerLed = pcCase.powerLed;
    this.caseRotors = pcCase.rotors;
    this.rgb = pcCase.rgb;
    this.clickTargets.push(
      { mesh: this.sidePanel, action: 'side-panel', label: 'Side panel — click to remove / refit' },
      { mesh: pcCase.powerButton, action: 'power-button', label: 'Power button' },
    );

    const board = buildMotherboard(scene, mats);
    this.boardMesh = board.mesh;
    this.boardMesh.parent = this.caseMesh;
    this.boardMesh.position.set(mm(CASE.boardCentre.x), mm(CASE.boardCentre.y), mm(CASE.boardZ));
    this.leds = board.leds;
    // Standby LED (separate mesh so it can light up) and the CLR_CMOS jumper.
    const at = (u: number, v: number, z: number) => new Vector3(boardX(u), boardY(v), mm(z));
    this.standbyLed = MeshBuilder.CreateBox(
      'standby-led',
      { width: 0.003, height: 0.002, depth: 0.0012 },
      scene,
    );
    this.standbyLed.parent = this.boardMesh;
    this.standbyLed.position.copyFrom(at(LAYOUT.atx24.u - 9, LAYOUT.atx24.v + 30, -0.6));
    this.standbyLed.material = mats.emissive('standby-led', '#06200a');
    this.standbyLed.isPickable = false;
    const jumper = MeshBuilder.CreateBox('clr-cmos', { width: 0.0052, height: 0.0026, depth: 0.0065 }, scene);
    jumper.parent = this.boardMesh;
    jumper.position.copyFrom(at(LAYOUT.cmos.u + 18, LAYOUT.cmos.v - 4, -3.3));
    jumper.material = mats.pbr('jumper-cap', { albedo: '#1f4fa8', roughness: 0.45 });
    this.clickTargets.push({
      mesh: jumper,
      action: 'clear-cmos',
      label: 'CLR_CMOS jumper — click to clear CMOS (PC must be off)',
    });

    const psu = buildPsu(scene, mats);
    this.psuMesh = psu.mesh;
    this.psuMesh.parent = this.caseMesh;
    this.psuMesh.position.set(mm(CASE.psu.x), mm(CASE.psu.y), mm(CASE.psu.z));
    this.psuRotors = psu.rotors;
    this.clickTargets.push({
      mesh: psu.rockerSwitch,
      action: 'psu-switch',
      label: 'PSU rocker switch (I / O)',
    });
    this.portNodes = {} as Record<string, TransformNode>;
    for (const [k, p] of Object.entries(psu.ports)) {
      const n = new TransformNode(`psu-port-${k}`, scene);
      n.parent = this.psuMesh;
      n.position.set(mm(p.x), mm(p.y), mm(p.z));
      this.portNodes[k] = n;
    }
    // Front-panel wiring loom leaves the front I/O and drops down inside the case.
    const fio = new TransformNode('case-port-front-io', scene);
    fio.parent = this.caseMesh;
    fio.position.set(mm(CASE.depth / 2 - 30), mm(70), mm(30));
    fio.rotation.set(0, Math.PI, 0);
    this.portNodes['case:front-io'] = fio;

    // ---- Bench tools ----
    const kb = buildKeyboard(scene, mats, 'bench-keyboard');
    kb.mesh.parent = this.root;
    kb.mesh.position.set(0.6, BENCH.topY, 0.16);
    const keyHelp: Record<BenchKey, string> = {
      Esc: 'Esc — leave setup page',
      F1: 'F1 — continue after a POST warning',
      F10: 'F10 — save & exit setup',
      Del: 'DEL — enter UEFI setup during POST',
      Left: '◀ — previous setup page',
      Right: '▶ — next setup page',
      Up: '▲ — previous item',
      Down: '▼ — next item',
      Enter: 'Enter — change value / run',
    };
    for (const [k, m] of Object.entries(kb.keys) as [BenchKey, Mesh][])
      this.clickTargets.push({ mesh: m, action: 'key', key: k, label: `Keyboard: ${keyHelp[k]}` });

    const tester = buildPsuTester(scene, mats, 'psu-tester');
    tester.mesh.parent = this.root;
    tester.mesh.position.set(-0.13, BENCH.topY, 0.53);
    tester.mesh.rotation.y = 0.25;
    this.psuTesterLcd = tester.lcd;
    this.clickTargets.push({
      mesh: tester.button,
      action: 'psu-tester',
      label: 'PSU tester — plug the loose 24-pin in and press TEST',
    });
    const syringe = buildPasteSyringe(scene, mats, 'paste-syringe');
    syringe.parent = this.root;
    syringe.position.set(0.04, BENCH.topY, 0.3);
    syringe.rotation.y = -0.4;
    this.clickTargets.push({
      mesh: syringe,
      action: 'thermal-paste',
      label: 'Thermal paste — click to apply to the installed CPU (cooler off)',
    });
    for (const m of [kb.mesh, tester.mesh, syringe]) m.receiveShadows = true;

    const mk = (name: string, c: string, a: number) => {
      const m = new PBRMaterial(`zone-${name}`, scene);
      m.albedoColor = Color3.Black();
      m.emissiveColor = Color3.FromHexString(c);
      m.alpha = a;
      m.disableLighting = true;
      m.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
      return m;
    };
    this.zoneMaterials = {
      idle: mk('idle', '#3aa0ff', 0.12),
      good: mk('good', '#2ecc71', 0.35),
      bad: mk('bad', '#e74c3c', 0.4),
    };
  }

  private readonly portNodes: Record<string, TransformNode>;

  static async create(
    scene: Scene,
    mats: MaterialLibrary,
    lab: Lab,
    state: BuildState,
    assets: AssetRegistry,
  ): Promise<PcRig> {
    const rig = new PcRig(scene, mats, lab);
    for (const slot of Object.values(state.slots))
      if (!slot.hostComponentId) rig.createAnchor(slot, rig.boardMesh);
    // Leads that hang off another part (cooler fan) are created after their host.
    const hosted = (c: ComponentSpec) => c.kind === 'cable' && c.hostComponentId != null;
    for (const spec of state.config.components) if (!hosted(spec)) await rig.createPart(spec, assets);
    for (const spec of state.config.components) if (hosted(spec)) await rig.createPart(spec, assets);
    // Hosted slots (GPU power input) are created after their host part exists.
    for (const slot of Object.values(state.slots)) {
      if (!slot.hostComponentId) continue;
      const host = rig.parts.get(slot.hostComponentId);
      if (host) rig.createAnchor(slot, host.mesh);
    }
    for (const m of [rig.caseMesh, rig.boardMesh, rig.psuMesh]) {
      lab.addShadowCaster(m);
      m.receiveShadows = true;
    }
    for (const p of rig.parts.values()) lab.addShadowCaster(p.mesh);
    rig.applyState(state, false);
    return rig;
  }

  // ---------------- construction ----------------

  private anchorLocal(slot: SlotSpec): Vector3 {
    const L = LAYOUT;
    const at = (u: number, v: number, z: number) => new Vector3(boardX(u), boardY(v), mm(z));
    if (slot.hostComponentId)
      return new Vector3(mm(GPU_POWER_SOCKET.x), mm(GPU_POWER_SOCKET.y), mm(GPU_POWER_SOCKET.z + 8));
    switch (slot.kind) {
      case 'cpu-socket':
        return at(L.socket.u, L.socket.v, ANCHOR_Z.cpuSocket);
      case 'cooler-mount':
        return at(L.socket.u, L.socket.v, ANCHOR_Z.coolerMount);
      case 'dimm': {
        const d = L.dimm.find((x) => x.id === slot.id);
        if (!d) throw new Error(`No layout for ${slot.id}`);
        return at(d.u, d.v, ANCHOR_Z.dimm);
      }
      case 'pcie-x16': {
        const p = L.pcie.find((x) => x.id === slot.id);
        if (!p) throw new Error(`No layout for ${slot.id}`);
        return at(p.u, p.v, ANCHOR_Z.pcie);
      }
      case 'm2':
        return at(L.m2.u, L.m2.v, ANCHOR_Z.m2);
      case 'connector':
        if (slot.connector === 'atx24') return at(L.atx24.u, L.atx24.v, ANCHOR_Z.atx24);
        if (slot.connector === 'eps8') return at(L.eps8.u, L.eps8.v, ANCHOR_Z.eps8);
        if (slot.id === 'cpu-fan') return at(L.cpuFan.u, L.cpuFan.v, -2.6);
        if (slot.id === 'sys-fan-1') return at(L.sysFans[0]!.u, L.sysFans[0]!.v, -2.6);
        if (slot.id === 'f-panel') return at(L.frontPanel.u, L.frontPanel.v, -2.6);
        throw new Error(`No layout for connector ${slot.id}`);
    }
  }

  private createAnchor(slot: SlotSpec, parent: TransformNode): void {
    const node = new TransformNode(`anchor-${slot.id}`, this.scene);
    node.parent = parent;
    node.position.copyFrom(this.anchorLocal(slot));
    node.rotationQuaternion = Quaternion.Identity();
    const [w, h, d] = zoneSize(slot);
    const zone = MeshBuilder.CreateBox(`zone-${slot.id}`, { width: w, height: h, depth: d }, this.scene);
    zone.parent = node;
    zone.position.z = -d / 2 + 0.004;
    if (slot.kind === 'pcie-x16') zone.position.y = -0.012;
    zone.material = this.zoneMaterials.idle;
    zone.isVisible = false;
    zone.isPickable = false;
    zone.metadata = { slotId: slot.id };
    this.anchors.set(slot.id, { id: slot.id, spec: slot, node, zone });
  }

  private async createPart(spec: ComponentSpec, assets: AssetRegistry): Promise<void> {
    const { scene, mats } = this;
    let model: { mesh: Mesh; rotors: Mesh[] };
    let plug: PlugModel | undefined;
    switch (spec.kind) {
      case 'cpu':
        model = buildCpu(scene, mats, spec);
        break;
      case 'cooler':
        model = buildCooler(scene, mats, spec);
        break;
      case 'ram':
        model = buildRam(scene, mats, spec);
        break;
      case 'gpu':
        model = buildGpu(scene, mats, spec);
        break;
      case 'nvme':
      case 'sata-ssd':
      case 'hdd':
        model = buildNvme(scene, mats, spec);
        break;
      case 'cable':
        plug = buildPlug(scene, mats, spec);
        model = { mesh: plug.mesh, rotors: [] };
        break;
    }
    const override = spec.kind !== 'cable' ? await assets.load(spec.kind, spec.id) : null;
    if (override) {
      model.mesh.dispose();
      model = { mesh: override, rotors: [] };
    }
    const mesh = model.mesh;
    mesh.metadata = { partId: spec.id };
    mesh.rotationQuaternion = Quaternion.Identity();
    mesh.isPickable = true;
    for (const child of mesh.getChildMeshes()) {
      child.isPickable = true;
      child.metadata = { partId: spec.id };
    }

    const home = this.homePose(spec);
    const entity: PartEntity = {
      id: spec.id,
      spec,
      mesh,
      rotors: model.rotors,
      home: home.pose,
      restHeight: home.rest,
    };
    if (plug) {
      const s = spec as CableSpec;
      const tube = new CableTube(scene, `${spec.id}-tube`, mats, plug.radius);
      let port: TransformNode | undefined;
      let maxLength = 0.75;
      if (s.hostComponentId) {
        // Lead exits the bottom of the cooler fan.
        const host = this.parts.get(s.hostComponentId);
        if (!host) throw new Error(`Host ${s.hostComponentId} for ${s.id} not built yet`);
        port = new TransformNode(`${s.id}-port`, scene);
        port.parent = host.mesh;
        port.position.set(0.04, -0.06, -0.05);
        port.rotation.set(0, 0, -HALF_PI);
        maxLength = 0.32;
        tube.mesh.material = mats.plasticBlack;
      } else if (s.origin.startsWith('psu:')) {
        port = this.portNodes[s.connector];
      } else {
        port = this.portNodes[s.origin];
        maxLength = 0.55;
      }
      if (!port) throw new Error(`No cable origin for ${s.id} (${s.origin})`);
      entity.cable = { tube, plug, port, maxLength };
    }
    this.parts.set(spec.id, entity);
  }

  /** Where each part waits on the ESD mat, lying in a natural orientation. */
  private homePose(spec: ComponentSpec): { pose: Pose; rest: number } {
    // Leads attached to something rest beside their origin, not on the mat.
    if (spec.kind === 'cable' && spec.hostComponentId) {
      const host = this.parts.get(spec.hostComponentId);
      if (host)
        return {
          pose: { parent: host.mesh, position: new Vector3(0.05, -0.075, -0.035), rotation: Q(0, 0, 0) },
          rest: 0,
        };
    }
    if (spec.kind === 'cable' && spec.origin === 'case:front-io') {
      return {
        pose: {
          parent: this.caseMesh,
          position: new Vector3(mm(CASE.depth / 2 - 45), mm(120), mm(25)),
          rotation: Q(0, HALF_PI, 0),
        },
        rest: 0,
      };
    }
    const y = BENCH.topY + 0.003;
    const flat = Q(HALF_PI, 0, 0); // part's -Z (out of board) points up
    const pose = (x: number, z: number, rot: Quaternion, rest: number) => ({
      pose: { parent: this.root, position: new Vector3(x, y + rest, z), rotation: rot },
      rest,
    });
    const ramSide = Q(0, 0, -HALF_PI);
    switch (spec.id) {
      case 'cpu':
        return pose(-0.3, 0.2, flat, 0);
      case 'cpu-intel':
        return pose(0.42, 0.57, flat, 0);
      case 'cooler':
        return pose(0.58, 0.48, flat, 0);
      case 'ram-1':
        return pose(-0.15, 0.14, ramSide, 0.0025);
      case 'ram-2':
        return pose(-0.15, 0.2, ramSide, 0.0025);
      case 'ram-ddr4':
        return pose(0.2, 0.56, ramSide, 0.0013);
      case 'gpu':
        return pose(0.12, 0.42, Quaternion.Identity(), 0.0365);
      case 'nvme':
        return pose(-0.32, 0.32, flat, 0);
      case 'cable-atx24':
        return pose(-0.38, 0.12, Q(HALF_PI, 0, 0), 0.006);
      case 'cable-eps8':
        return pose(-0.3, 0.08, Q(HALF_PI, 0, 0), 0.005);
      case 'cable-pcie8':
        return pose(-0.22, 0.12, Q(HALF_PI, 0, 0), 0.005);
      // Replacement parts tray (right of the mat)
      case 'spare-ram-1':
        return pose(0.02, 0.14, ramSide, 0.0025);
      case 'spare-ram-2':
        return pose(0.02, 0.2, ramSide, 0.0025);
      case 'spare-gpu':
        return pose(0.3, 0.24, Quaternion.Identity(), 0.0365);
      case 'spare-nvme':
        return pose(-0.32, 0.39, flat, 0);
      default:
        return pose(0.3, 0.1, flat, 0.01);
    }
  }

  // ---------------- state presentation ----------------

  /** Moves every part to match the authoritative state. Loose parts keep their current spot. */
  applyState(state: BuildState, _animate = true): void {
    for (const part of this.parts.values()) {
      const slotId = state.location[part.id];
      if (slotId) {
        const anchor = this.anchors.get(slotId);
        const partial = !!state.partiallySeated[part.id];
        if (anchor && (part.mesh.parent !== anchor.node || part.partial !== partial))
          this.seat(part, anchor, partial);
      } else if (part.mesh.parent == null || this.isAnchor(part.mesh.parent as TransformNode)) {
        this.sendHome(part);
      }
    }
    this.setSidePanel(state.sidePanelOpen);
    this.updateCables();
  }

  private isAnchor(node: TransformNode | null): boolean {
    if (!node) return false;
    for (const a of this.anchors.values()) if (a.node === node) return true;
    return false;
  }

  seat(part: PartEntity, anchor: SlotAnchor, partial = false): void {
    part.mesh.setParent(anchor.node);
    part.partial = partial;
    if (partial) {
      const p = partialPose(part.spec.kind);
      part.mesh.position.set(0, 0, p.z);
      part.mesh.rotationQuaternion = p.rot.clone();
    } else {
      part.mesh.position.setAll(0);
      part.mesh.rotationQuaternion = Quaternion.Identity();
    }
  }

  /** Visible condition that is not slot occupancy: standby LED and paste on the CPU. */
  applyView(view: PlayerView): void {
    const led = this.standbyLed.material as PBRMaterial;
    led.emissiveColor = Color3.FromHexString(view.standbyLed ? '#2ecc71' : '#06200a');
    led.emissiveIntensity = view.standbyLed ? 2.5 : 1;
    const cpu = this.parts.get('cpu');
    if (!cpu) return;
    if (!this.pasteLayer) {
      this.pasteLayer = MeshBuilder.CreateCylinder(
        'cpu-paste',
        { diameter: 0.024, height: 0.0006, tessellation: 24 },
        this.scene,
      );
      this.pasteLayer.rotation.x = HALF_PI;
      this.pasteLayer.parent = cpu.mesh;
      this.pasteLayer.position.set(0, 0, -0.0063);
      this.pasteLayer.material = this.mats.pbr('thermal-paste', {
        albedo: '#9a9fa6',
        metallic: 0.2,
        roughness: 0.55,
      });
      this.pasteLayer.isPickable = false;
    }
    this.pasteLayer.setEnabled(view.pasteVisible === true);
  }

  sendHome(part: PartEntity): void {
    part.mesh.setParent(part.home.parent);
    part.mesh.position.copyFrom(part.home.position);
    part.mesh.rotationQuaternion = part.home.rotation.clone();
  }

  /** Slots a part could physically try (same slot kind) — used for proximity snapping. */
  anchorsForPart(part: PartEntity): SlotAnchor[] {
    const kind = SLOT_KIND_FOR[part.spec.kind];
    const out: SlotAnchor[] = [];
    for (const a of this.anchors.values()) {
      if (a.spec.kind !== kind) continue;
      if (a.spec.hostComponentId === part.id) continue;
      out.push(a);
    }
    return out;
  }

  private sidePanelOpen = false;
  /** Panel animation waypoints (case-local). Empty = idle. */
  private panelPath: Vector3[] = [];

  setSidePanel(open: boolean): void {
    if (open === this.sidePanelOpen) return;
    this.sidePanelOpen = open;
    const closed = this.sidePanelClosed.position;
    // Slide straight out, lift, then lean it behind the case (between case and pegboard).
    const out = new Vector3(closed.x, closed.y, mm(-CASE.width / 2 - 70));
    const lifted = new Vector3(closed.x, closed.y + 0.06, out.z);
    const behind = new Vector3(closed.x, closed.y + 0.02, mm(CASE.width / 2 + 45));
    const besideBehind = new Vector3(closed.x, closed.y + 0.06, behind.z);
    this.panelPath = open ? [out, lifted, besideBehind, behind] : [besideBehind, lifted, out, closed.clone()];
    // The removed panel is parked out of sight-lines; hide it from picking while moving.
    this.sidePanel.isPickable = false;
  }

  /** Per-frame: panel animation + cable tubes. Allocation-free on the hot path. */
  update(dt: number): void {
    const target = this.panelPath[0];
    if (target) {
      const p = this.sidePanel.position;
      const step = dt * 1.6; // m/s
      const d = Vector3.Distance(p, target);
      if (d <= step) {
        p.copyFrom(target);
        this.panelPath.shift();
        if (this.panelPath.length === 0) this.sidePanel.isPickable = true;
      } else {
        target.subtractToRef(p, this.tmpA).scaleInPlace(step / d);
        p.addInPlace(this.tmpA);
      }
    }
    this.updateCables();
  }

  private readonly tmpA = new Vector3();
  private readonly tmpB = new Vector3();
  private readonly tmpADir = new Vector3();
  private readonly tmpBDir = new Vector3();
  private static readonly RIGHT = new Vector3(1, 0, 0);
  private static readonly FORWARD = new Vector3(0, 0, 1);

  updateCables(): void {
    for (const part of this.parts.values()) {
      const c = part.cable;
      if (!c) continue;
      c.port.computeWorldMatrix(true);
      part.mesh.computeWorldMatrix(true);
      this.tmpA.copyFrom(c.port.getAbsolutePosition());
      Vector3.TransformNormalToRef(PcRig.RIGHT, c.port.getWorldMatrix(), this.tmpADir);
      this.tmpADir.normalize().addInPlaceFromFloats(0, 1.2, 0).normalize();
      Vector3.TransformCoordinatesToRef(c.plug.wireExit, part.mesh.getWorldMatrix(), this.tmpB);
      Vector3.TransformNormalToRef(PcRig.FORWARD, part.mesh.getWorldMatrix(), this.tmpBDir);
      this.tmpBDir.normalize();
      c.tube.update(this.tmpA, this.tmpADir, this.tmpB, this.tmpBDir, this.scene);
    }
  }

  /** Clamp a held plug so the cable is never stretched past its length. */
  clampToCable(part: PartEntity, worldPos: Vector3): void {
    const c = part.cable;
    if (!c) return;
    const port = c.port.getAbsolutePosition();
    const d = Vector3.Distance(port, worldPos);
    if (d > c.maxLength) {
      worldPos
        .subtractInPlace(port)
        .scaleInPlace(c.maxLength / d)
        .addInPlace(port);
    }
  }

  /** Removes everything this rig created (next round builds a fresh rig for its case). */
  dispose(): void {
    for (const p of this.parts.values()) {
      p.cable?.tube.mesh.dispose();
      p.mesh.dispose(false, false);
    }
    this.parts.clear();
    this.anchors.clear();
    this.root.dispose(false, false);
    for (const m of Object.values(this.zoneMaterials)) m.dispose();
    this.clickTargets.length = 0;
  }

  allRotors(state: BuildState): Mesh[] {
    const out = [...this.caseRotors, ...this.psuRotors];
    for (const p of this.parts.values()) if (state.location[p.id] && p.rotors.length) out.push(...p.rotors);
    return out;
  }
}
