import {
  Matrix,
  Observable,
  type Observer,
  Quaternion,
  Ray,
  type Scene,
  type TransformNode,
  Vector3,
} from '@babylonjs/core';
import { type BuildState, type PostResult, type PsuReading, canInstall, getComponent } from '@itvr/shared';
import type { BenchKey } from '../hardware/models/bench-tools';
import type { Authority } from '../multiplayer/authority';
import type { ClickTarget, PartEntity, PcRig, SlotAnchor } from '../hardware/pc-rig';
import { type Tweens, easeInQuad, easeOutBack, easeOutCubic } from '../engine/tweens';
import type { Lab } from '../scene/lab';

export type HolderId = 'mouse' | 'left' | 'right';

export interface Feedback {
  kind: 'info' | 'success' | 'error';
  message: string;
}

export type InteractionEvent =
  | { type: 'grab' | 'drop' | 'snap' | 'reject' | 'click'; holder?: HolderId; at: Vector3; partKind?: string }
  | { type: 'hover'; holder: HolderId; ok: boolean; at: Vector3 };

interface Held {
  part: PartEntity;
  hover: SlotAnchor | null;
  hoverOk: boolean;
}

/**
 * Device-independent interaction logic shared by desktop mouse and VR
 * controllers. Input layers decide WHAT the player is pointing at; this class
 * asks the authority and presents the result. It never changes BuildState itself.
 */
export class InteractionController {
  readonly onFeedback = new Observable<Feedback>();
  readonly onEvent = new Observable<InteractionEvent>();
  readonly onPost = new Observable<PostResult>();
  readonly onPsuTest = new Observable<PsuReading>();
  /** Bench keyboard presses (desktop keys are routed here too). */
  readonly onKey = new Observable<BenchKey>();
  readonly held = new Map<HolderId, Held>();
  /** Show all compatible slots while holding (practice). Competitive mode turns this off. */
  showSlotHints = true;
  private readonly busy = new Set<string>();

  private stateObserver: Observer<BuildState> | null = null;
  rig!: PcRig;
  private authority!: Authority;

  constructor(
    private readonly scene: Scene,
    rig: PcRig,
    private readonly lab: Lab,
    authority: Authority,
    private readonly tweens: Tweens,
  ) {
    this.bind(rig, authority);
  }

  /** Switch to a new round's rig and authority (rematch, next case). Drops anything held. */
  bind(rig: PcRig, authority: Authority): void {
    if (this.stateObserver) this.authority.onState.remove(this.stateObserver);
    this.held.clear();
    this.busy.clear();
    this.rig = rig;
    this.authority = authority;
    this.stateObserver = authority.onState.add((s) => {
      // Re-render anything not currently in a hand.
      for (const part of rig.parts.values()) {
        if (this.isHeld(part) || this.busy.has(part.id) || this.tweens.isTweening(part.mesh)) continue;
        const slot = s.location[part.id];
        const anchor = slot ? rig.anchors.get(slot) : undefined;
        const partial = !!s.partiallySeated[part.id];
        if (anchor && (part.mesh.parent !== anchor.node || part.partial !== partial))
          rig.seat(part, anchor, partial);
      }
      rig.setSidePanel(s.sidePanelOpen);
    });
  }

  isHeld(part: PartEntity): boolean {
    for (const h of this.held.values()) if (h.part === part) return true;
    return false;
  }

  heldBy(holder: HolderId): PartEntity | null {
    return this.held.get(holder)?.part ?? null;
  }

  partFromMesh(mesh: { metadata?: unknown; parent?: unknown } | null): PartEntity | null {
    let node = mesh as { metadata?: { partId?: string }; parent?: unknown } | null;
    while (node) {
      const id = node.metadata?.partId;
      if (id) return this.rig.parts.get(id) ?? null;
      node = node.parent as typeof node;
    }
    return null;
  }

  /** Pick up a part. If it is installed the authority must approve the removal first. */
  async grab(holder: HolderId, part: PartEntity, attachTo: TransformNode | null): Promise<boolean> {
    if (this.busy.has(part.id)) return false;
    // Hand-to-hand transfer (two-handed inspection).
    for (const [other, h] of this.held) {
      if (h.part === part && other !== holder) {
        this.held.delete(other);
        this.attach(holder, part, attachTo);
        return true;
      }
    }
    if (this.held.has(holder)) return false;

    if (this.authority.state.location[part.id]) {
      this.busy.add(part.id);
      const r = await this.authority.submit({ type: 'remove', componentId: part.id });
      this.busy.delete(part.id);
      if (!r.ok) {
        this.reject(part, r.message, holder);
        return false;
      }
    }
    this.attach(holder, part, attachTo);
    this.onEvent.notifyObservers({
      type: 'grab',
      holder,
      at: part.mesh.getAbsolutePosition(),
      partKind: part.spec.kind,
    });
    return true;
  }

  private attach(holder: HolderId, part: PartEntity, attachTo: TransformNode | null): void {
    this.tweens.cancel(part.mesh);
    part.mesh.setParent(attachTo);
    this.held.set(holder, { part, hover: null, hoverOk: false });
    this.showZones(part, true);
  }

  /** Update which slot the held part is being offered to. Returns the predicted fit. */
  hover(holder: HolderId, anchor: SlotAnchor | null): { ok: boolean; message: string } {
    const h = this.held.get(holder);
    if (!h) return { ok: false, message: '' };
    let ok = false;
    let message = '';
    if (anchor) {
      // Client-side prediction for feedback only. The authority re-checks on release.
      const check = canInstall(this.authority.state, h.part.id, anchor.id);
      ok = check.ok;
      message = check.ok ? `${anchor.spec.label}` : check.message;
    }
    if (anchor !== h.hover || ok !== h.hoverOk) {
      if (h.hover) this.paintZone(h.part, h.hover);
      h.hover = anchor;
      h.hoverOk = ok;
      if (anchor) {
        anchor.zone.isVisible = true;
        anchor.zone.material = ok ? this.rig.zoneMaterials.good : this.rig.zoneMaterials.bad;
        this.onEvent.notifyObservers({ type: 'hover', holder, ok, at: anchor.node.getAbsolutePosition() });
      }
    }
    return { ok, message };
  }

  hoverOf(holder: HolderId): { anchor: SlotAnchor | null; ok: boolean } {
    const h = this.held.get(holder);
    return { anchor: h?.hover ?? null, ok: h?.hoverOk ?? false };
  }

  /** Let go. Into a slot → ask the authority; otherwise the part drops onto the nearest surface. */
  async release(holder: HolderId): Promise<void> {
    const h = this.held.get(holder);
    if (!h) return;
    this.held.delete(holder);
    this.showZones(h.part, false);
    const { part, hover } = h;
    if (!hover) {
      this.drop(part);
      return;
    }
    this.busy.add(part.id);
    const r = await this.authority.submit({ type: 'install', componentId: part.id, slotId: hover.id });
    this.busy.delete(part.id);
    if (!r.ok) {
      this.reject(part, r.message, holder);
      this.drop(part);
      return;
    }
    part.mesh.setParent(hover.node);
    // Approach from slightly above the slot along the insertion axis, then seat.
    this.tweens.to(part.mesh, Vector3.Zero(), Quaternion.Identity(), 0.2, easeOutBack, () => {
      part.mesh.position.setAll(0);
    });
    this.onEvent.notifyObservers({
      type: 'snap',
      holder,
      at: hover.node.getAbsolutePosition(),
      partKind: part.spec.kind,
    });
    this.onFeedback.notifyObservers({ kind: 'success', message: `${part.spec.model} → ${hover.spec.label}` });
  }

  /** Put a held part back where it started (Esc on desktop). */
  async cancel(holder: HolderId): Promise<void> {
    const h = this.held.get(holder);
    if (!h) return;
    this.held.delete(holder);
    this.showZones(h.part, false);
    this.returnHome(h.part);
  }

  private reject(part: PartEntity, message: string, holder?: HolderId): void {
    this.onFeedback.notifyObservers({ kind: 'error', message });
    this.onEvent.notifyObservers(
      holder
        ? { type: 'reject', holder, at: part.mesh.getAbsolutePosition() }
        : { type: 'reject', at: part.mesh.getAbsolutePosition() },
    );
  }

  private readonly downRay = new Ray(Vector3.Zero(), new Vector3(0, -1, 0), 3);

  /** Cheap "gravity": cast straight down and settle on the first surface. No physics engine. */
  drop(part: PartEntity): void {
    // Cables spring back to where they hang from; they never lie loose on the bench.
    if (part.cable && part.home.parent !== this.rig.root) {
      this.returnHome(part);
      return;
    }
    const start = part.mesh.getAbsolutePosition().clone();
    this.downRay.origin.copyFrom(start).addInPlaceFromFloats(0, 0.02, 0);
    const surfaces = this.lab.surfaces;
    const hit = this.scene.pickWithRay(this.downRay, (m) => surfaces.includes(m as never));
    if (!hit?.hit || !hit.pickedPoint) {
      this.returnHome(part);
      return;
    }
    const root = this.rig.root;
    part.mesh.setParent(root);
    const inv = Matrix.Invert(root.getWorldMatrix());
    const world = new Vector3(start.x, hit.pickedPoint.y + part.restHeight + 0.001, start.z);
    // A part dropped onto the floor is "returned" to the bench to keep the round playable.
    if (hit.pickedMesh === this.lab.floor) {
      this.returnHome(part);
      return;
    }
    const local = Vector3.TransformCoordinates(world, inv);
    const fall = Math.max(0.12, Math.sqrt(Math.max(0, start.y - world.y) / 4.9));
    this.tweens.to(part.mesh, local, part.home.rotation, Math.min(0.45, fall), easeInQuad, () =>
      this.onEvent.notifyObservers({
        type: 'drop',
        at: part.mesh.getAbsolutePosition(),
        partKind: part.spec.kind,
      }),
    );
  }

  returnHome(part: PartEntity): void {
    part.mesh.setParent(part.home.parent);
    this.tweens.to(part.mesh, part.home.position, part.home.rotation, 0.5, easeOutCubic);
  }

  /** Show candidate slots of the right kind while a part is held. */
  private showZones(part: PartEntity, on: boolean): void {
    for (const a of this.rig.anchorsForPart(part)) {
      a.zone.isPickable = on;
      if (!on) {
        a.zone.isVisible = false;
        continue;
      }
      this.paintZone(part, a);
    }
  }

  private paintZone(part: PartEntity, a: SlotAnchor): void {
    const fits = canInstall(this.authority.state, part.id, a.id).ok;
    a.zone.isVisible = this.showSlotHints;
    a.zone.material = fits ? this.rig.zoneMaterials.idle : this.rig.zoneMaterials.bad;
    if (!fits) a.zone.isVisible = false;
  }

  // ---------------- buttons, switches, panel ----------------

  async click(target: ClickTarget): Promise<void> {
    const s = this.authority.state;
    const at = target.mesh.getAbsolutePosition();
    this.onEvent.notifyObservers({ type: 'click', at });
    const info = (message: string) => this.onFeedback.notifyObservers({ kind: 'info', message });
    const error = (message: string) => {
      this.onFeedback.notifyObservers({ kind: 'error', message });
      this.onEvent.notifyObservers({ type: 'reject', at });
    };
    switch (target.action) {
      case 'key':
        if (target.key) this.onKey.notifyObservers(target.key);
        return;
      case 'side-panel': {
        const r = await this.authority.submit({ type: 'set-side-panel', open: !s.sidePanelOpen });
        if (r.ok) info(r.state.sidePanelOpen ? 'Side panel removed.' : 'Side panel installed.');
        return;
      }
      case 'psu-switch': {
        const r = await this.authority.submit({ type: 'set-psu-switch', on: !s.psuSwitchOn });
        if (r.ok) info(`PSU switch ${r.state.psuSwitchOn ? 'I (on)' : 'O (off)'}.`);
        return;
      }
      case 'clear-cmos':
      case 'thermal-paste':
      case 'psu-tester': {
        const type =
          target.action === 'clear-cmos'
            ? 'clear-cmos'
            : target.action === 'thermal-paste'
              ? 'apply-thermal-paste'
              : 'psu-test';
        const r = await this.authority.submit({ type });
        if (!r.ok) return error(r.message);
        if (r.output.message) this.onFeedback.notifyObservers({ kind: 'success', message: r.output.message });
        if (r.output.psu) this.onPsuTest.notifyObservers(r.output.psu);
        return;
      }
      case 'power-button': {
        const r = await this.authority.submit({ type: 'press-power' });
        if (!r.ok) return error(r.message);
        if (r.output.post) this.onPost.notifyObservers(r.output.post);
        else if (r.output.message) info(r.output.message);
        return;
      }
    }
  }

  describe(partId: string): string {
    return getComponent(this.authority.state, partId)?.model ?? partId;
  }
}
