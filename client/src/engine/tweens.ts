import { Quaternion, type Scene, type TransformNode, Vector3 } from '@babylonjs/core';

interface Tween {
  node: TransformNode;
  fromPos: Vector3;
  toPos: Vector3;
  fromRot: Quaternion;
  toRot: Quaternion;
  t: number;
  duration: number;
  ease: (t: number) => number;
  done?: () => void;
}

export const easeOutCubic = (t: number): number => 1 - (1 - t) ** 3;
/** Small bounce at the end — reads as "it clicked into the slot". */
export const easeOutBack = (t: number): number => {
  const c1 = 1.4;
  const c3 = c1 + 1;
  return 1 + c3 * (t - 1) ** 3 + c1 * (t - 1) ** 2;
};
export const easeInQuad = (t: number): number => t * t;

/**
 * Minimal pooled tween runner for local-space transforms. One per scene.
 * Starting a tween on a node cancels its previous tween.
 */
export class Tweens {
  private readonly active: Tween[] = [];
  private readonly pool: Tween[] = [];

  constructor(scene: Scene) {
    scene.onBeforeRenderObservable.add(() => this.step(scene.getEngine().getDeltaTime() / 1000));
  }

  to(
    node: TransformNode,
    position: Vector3,
    rotation: Quaternion,
    duration: number,
    ease: (t: number) => number = easeOutCubic,
    done?: () => void,
  ): void {
    this.cancel(node);
    node.rotationQuaternion ??= Quaternion.FromEulerVector(node.rotation);
    const tw = this.pool.pop() ?? {
      node,
      fromPos: new Vector3(),
      toPos: new Vector3(),
      fromRot: new Quaternion(),
      toRot: new Quaternion(),
      t: 0,
      duration: 0,
      ease,
    };
    tw.node = node;
    tw.fromPos.copyFrom(node.position);
    tw.toPos.copyFrom(position);
    tw.fromRot.copyFrom(node.rotationQuaternion);
    tw.toRot.copyFrom(rotation);
    tw.t = 0;
    tw.duration = Math.max(0.001, duration);
    tw.ease = ease;
    tw.done = done;
    this.active.push(tw);
  }

  cancel(node: TransformNode): void {
    const i = this.active.findIndex((t) => t.node === node);
    if (i >= 0) this.pool.push(...this.active.splice(i, 1));
  }

  isTweening(node: TransformNode): boolean {
    return this.active.some((t) => t.node === node);
  }

  private step(dt: number): void {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const tw = this.active[i] as Tween;
      tw.t = Math.min(1, tw.t + dt / tw.duration);
      const k = tw.ease(tw.t);
      Vector3.LerpToRef(tw.fromPos, tw.toPos, k, tw.node.position);
      Quaternion.SlerpToRef(
        tw.fromRot,
        tw.toRot,
        Math.min(1, Math.max(0, k)),
        tw.node.rotationQuaternion as Quaternion,
      );
      if (tw.t >= 1) {
        this.active.splice(i, 1);
        this.pool.push(tw);
        tw.done?.();
      }
    }
  }
}
