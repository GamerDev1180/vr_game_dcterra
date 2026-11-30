import {
  Color3,
  type AbstractMesh,
  KeyboardEventTypes,
  Matrix,
  PointerEventTypes,
  Quaternion,
  Ray,
  type Scene,
  type UniversalCamera,
  Vector3,
} from '@babylonjs/core';
import type { BenchKey } from '../hardware/models/bench-tools';
import type { ClickTarget, PartEntity, SlotAnchor } from '../hardware/pc-rig';
import type { InteractionController } from './interaction-controller';

const HOVER_COLOR = new Color3(0.35, 0.75, 1);

/**
 * Desktop development mode: play the full interaction loop without a headset.
 *   Left click  – grab / install / drop, press buttons and switches
 *   Right drag  – look around          WASD – move, Space / C – up / down
 *   Wheel       – hold distance        Q/E – rotate held part, R/F – tilt
 *   Esc         – put the held part back
 *   Arrows, Enter, Esc, F1, F10, Del – bench keyboard (UEFI setup, POST keys)
 */
export class DesktopInput {
  enabled = true;
  private holdDistance = 0.4;
  private readonly heldRot = new Quaternion();
  private readonly ray = new Ray(Vector3.Zero(), Vector3.Forward(), 4);
  private looking = false;
  private lastX = 0;
  private lastY = 0;
  private hovered: AbstractMesh | null = null;
  private readonly keys = new Set<string>();
  private readonly tmp = new Vector3();
  private readonly identity = Matrix.Identity();
  onHint: (text: string | null) => void = () => {};

  constructor(
    private readonly scene: Scene,
    private readonly camera: UniversalCamera,
    private readonly ic: InteractionController,
  ) {
    camera.inputs.removeByType('FreeCameraMouseInput');
    camera.keysUp = [87];
    camera.keysDown = [83];
    camera.keysLeft = [65];
    camera.keysRight = [68];
    camera.keysUpward = [32];
    camera.keysDownward = [67];
    camera.speed = 0.04;
    camera.inertia = 0.75;
    camera.minZ = 0.01;
    camera.fov = 1.0;

    scene.onPointerObservable.add((pi) => {
      if (!this.enabled) return;
      const ev = pi.event as PointerEvent | WheelEvent;
      switch (pi.type) {
        case PointerEventTypes.POINTERDOWN:
          if ((ev as PointerEvent).button === 2) {
            this.looking = true;
            this.lastX = (ev as PointerEvent).clientX;
            this.lastY = (ev as PointerEvent).clientY;
          } else if ((ev as PointerEvent).button === 0) void this.onPrimary();
          break;
        case PointerEventTypes.POINTERUP:
          if ((ev as PointerEvent).button === 2) this.looking = false;
          break;
        case PointerEventTypes.POINTERMOVE:
          if (this.looking) {
            const e = ev as PointerEvent;
            camera.rotation.y += (e.clientX - this.lastX) * 0.0035;
            camera.rotation.x = Math.max(
              -1.35,
              Math.min(1.35, camera.rotation.x + (e.clientY - this.lastY) * 0.0035),
            );
            this.lastX = e.clientX;
            this.lastY = e.clientY;
          }
          break;
        case PointerEventTypes.POINTERWHEEL: {
          const dy = (ev as WheelEvent).deltaY;
          if (this.ic.heldBy('mouse'))
            this.holdDistance = Math.max(0.18, Math.min(0.9, this.holdDistance - dy * 0.0006));
          else {
            camera.getDirectionToRef(Vector3.Forward(), this.tmp);
            camera.position.addInPlace(this.tmp.scaleInPlace(-dy * 0.0008));
          }
          break;
        }
      }
    });
    scene
      .getEngine()
      .getRenderingCanvas()
      ?.addEventListener('contextmenu', (e) => e.preventDefault());

    scene.onKeyboardObservable.add((ki) => {
      if (!this.enabled) return;
      const k = ki.event.key.toLowerCase();
      if (ki.type === KeyboardEventTypes.KEYDOWN) {
        this.keys.add(k);
        const held = this.ic.heldBy('mouse');
        if (k === 'escape' && held) {
          void this.ic.cancel('mouse');
          return;
        }
        // Physical keyboard mirrors the bench keyboard (firmware keys).
        const map: Record<string, BenchKey> = {
          escape: 'Esc',
          f1: 'F1',
          f10: 'F10',
          delete: 'Del',
          arrowleft: 'Left',
          arrowright: 'Right',
          arrowup: 'Up',
          arrowdown: 'Down',
          enter: 'Enter',
        };
        const bench = map[k];
        if (bench) {
          ki.event.preventDefault();
          this.ic.onKey.notifyObservers(bench);
        }
      } else this.keys.delete(k);
    });

    scene.onBeforeRenderObservable.add(() => {
      if (this.enabled) this.frame(scene.getEngine().getDeltaTime() / 1000);
    });
  }

  private pointerRay(): Ray {
    this.scene.createPickingRayToRef(
      this.scene.pointerX,
      this.scene.pointerY,
      this.identity,
      this.ray,
      this.camera,
    );
    return this.ray;
  }

  private clickTargetFor(mesh: AbstractMesh | null | undefined): ClickTarget | undefined {
    return mesh ? this.ic.rig.clickTargets.find((c) => c.mesh === mesh) : undefined;
  }

  private async onPrimary(): Promise<void> {
    if (this.ic.heldBy('mouse')) {
      await this.ic.release('mouse');
      return;
    }
    const pick = this.scene.pickWithRay(
      this.pointerRay(),
      (m) => m.isPickable && m.isEnabled() && m.isVisible,
    );
    const mesh = pick?.pickedMesh;
    const target = this.clickTargetFor(mesh);
    if (target) {
      await this.ic.click(target);
      return;
    }
    const part = this.ic.partFromMesh(mesh ?? null);
    if (!part) return;
    const grabbed = await this.ic.grab('mouse', part, null);
    if (grabbed) {
      this.heldRot.copyFrom(part.mesh.rotationQuaternion ?? Quaternion.Identity());
      if (pick?.distance) this.holdDistance = Math.max(0.25, Math.min(0.6, pick.distance * 0.8));
    }
  }

  private frame(dt: number): void {
    const part = this.ic.heldBy('mouse');
    if (part) this.updateHeld(part, dt);
    else this.updateHover();
  }

  private updateHeld(part: PartEntity, dt: number): void {
    const ray = this.pointerRay();
    const anchors = this.ic.rig.anchorsForPart(part);
    const pick = this.scene.pickWithRay(ray, (m) => m.isPickable && anchors.some((a) => a.zone === m));
    const anchor: SlotAnchor | null = pick?.hit
      ? (anchors.find((a) => a.zone === pick.pickedMesh) ?? null)
      : null;
    const { ok, message } = this.ic.hover('mouse', anchor);
    this.onHint(
      anchor
        ? ok
          ? `Click to install → ${message}`
          : message
        : `Holding ${part.spec.model} — click to drop, Esc to put back`,
    );

    // Rotate held part for inspection
    const rot = 2.2 * dt;
    if (this.keys.has('q')) this.heldRot.multiplyInPlace(Quaternion.RotationAxis(Vector3.Up(), rot));
    if (this.keys.has('e')) this.heldRot.multiplyInPlace(Quaternion.RotationAxis(Vector3.Up(), -rot));
    if (this.keys.has('r')) this.heldRot.multiplyInPlace(Quaternion.RotationAxis(Vector3.Right(), rot));
    if (this.keys.has('f')) this.heldRot.multiplyInPlace(Quaternion.RotationAxis(Vector3.Right(), -rot));

    const mesh = part.mesh;
    mesh.rotationQuaternion ??= new Quaternion();
    if (anchor && ok) {
      // Preview: show the part exactly where it would seat.
      anchor.node.computeWorldMatrix(true);
      mesh.position.copyFrom(anchor.node.absolutePosition);
      mesh.rotationQuaternion.copyFrom(anchor.node.absoluteRotationQuaternion);
      mesh.position.addInPlace(this.insertionOffset(anchor));
    } else {
      ray.origin.addToRef(ray.direction.scale(this.holdDistance), this.tmp);
      this.ic.rig.clampToCable(part, this.tmp);
      Vector3.LerpToRef(mesh.position, this.tmp, Math.min(1, dt * 25), mesh.position);
      Quaternion.SlerpToRef(
        mesh.rotationQuaternion,
        this.heldRot,
        Math.min(1, dt * 20),
        mesh.rotationQuaternion,
      );
    }
  }

  /** Preview hovers a little above the slot along the insertion axis (-Z of the anchor). */
  private insertionOffset(anchor: SlotAnchor): Vector3 {
    const back = Vector3.TransformNormal(new Vector3(0, 0, -0.012), anchor.node.getWorldMatrix());
    return back;
  }

  private updateHover(): void {
    const pick = this.scene.pickWithRay(
      this.pointerRay(),
      (m) => m.isPickable && m.isEnabled() && m.isVisible,
    );
    const mesh = pick?.pickedMesh ?? null;
    const part = this.ic.partFromMesh(mesh);
    const target = this.clickTargetFor(mesh);
    const highlight = part?.mesh ?? target?.mesh ?? null;
    if (highlight !== this.hovered) {
      if (this.hovered) this.hovered.renderOverlay = false;
      this.hovered = highlight;
      if (highlight) {
        highlight.renderOverlay = true;
        highlight.overlayColor = HOVER_COLOR;
        highlight.overlayAlpha = 0.18;
      }
    }
    if (part) this.onHint(`${part.spec.model} — click to pick up`);
    else if (target) this.onHint(target.label);
    else this.onHint(null);
  }

  clearHover(): void {
    if (this.hovered) this.hovered.renderOverlay = false;
    this.hovered = null;
  }
}
