import { LoadAssetContainerAsync, Mesh, type Scene } from '@babylonjs/core';
import '@babylonjs/loaders/glTF';
import type { ComponentKind } from '@itvr/shared';

/**
 * GLB override pipeline. Blender-authored models are listed in
 * `public/models/manifest.json`:
 *
 *   { "models": [{ "key": "gpu", "file": "gpu_nova_rx7700.glb" }] }
 *
 * Keys are component kinds or fixed props ("case", "motherboard", "psu").
 * A listed model replaces the procedural fallback. Models MUST follow the
 * origin/axis convention in tools/blender/README.md so they seat on the same
 * slot anchors. Unlisted parts keep their procedural model, so the game is
 * always playable while art is in progress.
 */
export type ModelKey = ComponentKind | 'case' | 'motherboard' | 'psu';

interface Manifest {
  models: { key: ModelKey; file: string }[];
}

export class AssetRegistry {
  private manifest: Manifest = { models: [] };

  constructor(private readonly scene: Scene) {}

  async init(): Promise<void> {
    try {
      const res = await fetch(`${import.meta.env.BASE_URL}models/manifest.json`, { cache: 'no-cache' });
      if (res.ok) this.manifest = (await res.json()) as Manifest;
    } catch {
      // No manifest = procedural models only.
    }
  }

  has(key: ModelKey): boolean {
    return this.manifest.models.some((m) => m.key === key);
  }

  /** Loads and merges a listed GLB into one mesh, or returns null. */
  async load(key: ModelKey, name: string): Promise<Mesh | null> {
    const entry = this.manifest.models.find((m) => m.key === key);
    if (!entry) return null;
    try {
      const container = await LoadAssetContainerAsync(
        `${import.meta.env.BASE_URL}models/${entry.file}`,
        this.scene,
      );
      container.addAllToScene();
      const meshes = container.meshes.filter((m): m is Mesh => m instanceof Mesh && m.getTotalVertices() > 0);
      const merged = Mesh.MergeMeshes(meshes, true, true, undefined, false, true);
      container.meshes
        .filter((m) => !m.isDisposed() && m.getTotalVertices() === 0)
        .forEach((m) => m.dispose());
      if (merged) merged.name = name;
      return merged;
    } catch (err) {
      console.warn(`[assets] failed to load ${entry.file}, using procedural model`, err);
      return null;
    }
  }
}
