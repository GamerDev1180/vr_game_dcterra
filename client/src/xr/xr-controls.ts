import {
  Color3,
  type AbstractMesh,
  Matrix,
  type Mesh,
  PointerEventTypes,
  type Scene,
  Vector3,
  WebXRDefaultExperience,
  type WebXRAbstractMotionController,
  type WebXRInputSource,
  WebXRState,
} from '@babylonjs/core';
import type {
  InteractionController,
  HolderId,
  InteractionEvent,
} from '../interaction/interaction-controller';
import type { PartEntity, SlotAnchor } from '../hardware/pc-rig';

const GRAB_RADIUS = 0.06; // m from the grip to the part's bounding box
const SNAP_RADIUS = 0.07; // m from the part origin to a slot anchor
const NEAR_COLOR = new Color3(0.35, 0.75, 1);

interface Hand {
  holder: HolderId;
  source: WebXRInputSource;
  motion: WebXRAbstractMotionController | null;
  near: PartEntity | null;
}

/**
 * WebXR: teleport + snap-turn locomotion (comfort defaults), direct grab with the
 * squeeze/grip button on either hand, ray + trigger for buttons and switches,
 * haptics for grab / slot hover / snap / reject.
 */
export class XrControls {
  readonly hands = new Map<HolderId, Hand>();
  private readonly tmpLocal = new Vector3();
  private readonly tmpMatrix = new Matrix();
  private constructor(
    private readonly scene: Scene,
    readonly xr: WebXRDefaultExperience,
    private readonly ic: InteractionController,
  ) {}

  static async create(
    scene: Scene,
    ic: InteractionController,
    floor: Mesh,
    onStateChange: (inXr: boolean) => void,
  ): Promise<XrControls | null> {
    if (!navigator.xr) return null;
    let supported = false;
    try {
      supported = await navigator.xr.isSessionSupported('immersive-vr');
    } catch {
      supported = false;
    }
    if (!supported) return null;

    const xr = await WebXRDefaultExperience.CreateAsync(scene, {
      floorMeshes: [floor],
      uiOptions: { sessionMode: 'immersive-vr', referenceSpaceType: 'local-floor' },
      optionalFeatures: true,
      disableTeleportation: false,
    });
    const c = new XrControls(scene, xr, ic);
    xr.baseExperience.onStateChangedObservable.add((s) => {
      if (s === WebXRState.IN_XR) onStateChange(true);
      if (s === WebXRState.NOT_IN_XR) {
        for (const h of c.hands.keys()) void ic.cancel(h);
        onStateChange(false);
      }
    });
    xr.input.onControllerAddedObservable.add((src) => c.addController(src));
    xr.input.onControllerRemovedObservable.add((src) => {
      for (const [k, h] of c.hands) {
        if (h.source === src) {
          void ic.release(k);
          c.hands.delete(k);
        }
      }
    });
    ic.onEvent.add((e) => c.haptics(e));

    // Trigger on a button / switch / side panel via the XR pointer ray.
    scene.onPointerObservable.add((pi) => {
      if (xr.baseExperience.state !== WebXRState.IN_XR) return;
      if (pi.type !== PointerEventTypes.POINTERDOWN) return;
      const target = ic.rig.clickTargets.find((t) => t.mesh === pi.pickInfo?.pickedMesh);
      if (target) void ic.click(target);
    });
    scene.onBeforeRenderObservable.add(() => {
      if (xr.baseExperience.state === WebXRState.IN_XR) c.frame();
    });
    return c;
  }

  private addController(source: WebXRInputSource): void {
    const handedness = source.inputSource.handedness;
    if (handedness !== 'left' && handedness !== 'right') return;
    const hand: Hand = { holder: handedness, source, motion: null, near: null };
    this.hands.set(handedness, hand);
    source.onMotionControllerInitObservable.add((mc) => {
      hand.motion = mc;
      const squeeze = mc.getComponentOfType('squeeze');
      squeeze?.onButtonStateChangedObservable.add((comp) => {
        if (comp.changes.pressed) {
          if (comp.pressed) void this.onGrip(hand);
          else void this.ic.release(hand.holder);
        }
      });
    });
  }

  private gripNode(hand: Hand) {
    return hand.source.grip ?? hand.source.pointer;
  }

  /** Distance from a world point to a mesh's oriented bounding box. */
  private distanceToPart(point: Vector3, part: PartEntity): number {
    const mesh = part.mesh;
    const bb = mesh.getBoundingInfo().boundingBox;
    mesh.getWorldMatrix().invertToRef(this.tmpMatrix);
    Vector3.TransformCoordinatesToRef(point, this.tmpMatrix, this.tmpLocal);
    Vector3.ClampToRef(this.tmpLocal, bb.minimum, bb.maximum, this.tmpLocal);
    Vector3.TransformCoordinatesToRef(this.tmpLocal, mesh.getWorldMatrix(), this.tmpLocal);
    return Vector3.Distance(point, this.tmpLocal);
  }

  private nearestPart(point: Vector3): PartEntity | null {
    let best: PartEntity | null = null;
    let bestD = GRAB_RADIUS;
    for (const part of this.ic.rig.parts.values()) {
      const d = this.distanceToPart(point, part);
      if (d < bestD) {
        bestD = d;
        best = part;
      }
    }
    return best;
  }

  private async onGrip(hand: Hand): Promise<void> {
    const grip = this.gripNode(hand);
    const part = this.nearestPart(grip.absolutePosition);
    if (part) await this.ic.grab(hand.holder, part, grip);
  }

  private nearestAnchor(part: PartEntity): SlotAnchor | null {
    const p = part.mesh.getAbsolutePosition();
    let best: SlotAnchor | null = null;
    let bestD = SNAP_RADIUS;
    for (const a of this.ic.rig.anchorsForPart(part)) {
      const d = Vector3.Distance(p, a.node.getAbsolutePosition());
      if (d < bestD) {
        bestD = d;
        best = a;
      }
    }
    return best;
  }

  private frame(): void {
    for (const hand of this.hands.values()) {
      const held = this.ic.heldBy(hand.holder);
      if (held) {
        if (
          held.cable &&
          Vector3.Distance(held.cable.port.getAbsolutePosition(), held.mesh.getAbsolutePosition()) >
            held.cable.maxLength + 0.08
        ) {
          // Over-stretched cable slips out of the hand instead of stretching.
          void this.ic.release(hand.holder);
          continue;
        }
        this.ic.hover(hand.holder, this.nearestAnchor(held));
        this.setNear(hand, null);
      } else {
        this.setNear(hand, this.nearestPart(this.gripNode(hand).absolutePosition));
      }
    }
  }

  private setNear(hand: Hand, part: PartEntity | null): void {
    if (hand.near === part) return;
    const prev: AbstractMesh | undefined = hand.near?.mesh;
    if (prev) prev.renderOverlay = false;
    hand.near = part;
    if (part) {
      part.mesh.renderOverlay = true;
      part.mesh.overlayColor = NEAR_COLOR;
      part.mesh.overlayAlpha = 0.2;
      void hand.motion?.pulse(0.15, 15);
    }
  }

  private haptics(e: InteractionEvent): void {
    if (!('holder' in e) || !e.holder || e.holder === 'mouse') return;
    const mc = this.hands.get(e.holder)?.motion;
    if (!mc) return;
    switch (e.type) {
      case 'grab':
        void mc.pulse(0.4, 30);
        break;
      case 'hover':
        void mc.pulse(e.ok ? 0.25 : 0.6, e.ok ? 20 : 45);
        break;
      case 'snap':
        void mc.pulse(0.9, 60);
        break;
      case 'reject':
        void mc.pulse(1, 120);
        break;
    }
  }
}
