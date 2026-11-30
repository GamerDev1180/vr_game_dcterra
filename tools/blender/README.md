# Blender asset pipeline

The game ships with procedural PBR models (see `client/src/hardware/models/`) so it is
always playable. Blender models replace them one part at a time.

## Export rules (must match the procedural models, or parts will not seat)

| Rule      | Value                                                              |
| --------- | ------------------------------------------------------------------ |
| Units     | Metres, real-world size (ATX board = 0.305 × 0.244 m)              |
| Format    | glTF 2.0 binary (`.glb`), Y-up, `+Y Up` export option on           |
| Materials | Principled BSDF only (exports as glTF PBR metallic-roughness)      |
| Textures  | ≤ 1024² per part (2048² for the motherboard), KTX2 later           |
| Triangles | CPU/RAM/NVMe ≤ 3k · GPU/cooler ≤ 15k · board ≤ 25k · case ≤ 20k    |
| Names     | One object per part; moving sub-parts (fan rotors) named `*-rotor` |

## Origins and axes (Babylon is left-handed; check in the viewer after export)

- `-Z` points **out of the motherboard** (toward the player when installed), `+Y` up, `+X` toward the case front.
- **CPU** – origin at the centre of the underside (land pads).
- **Cooler** – origin at the centre of the cold plate contact face.
- **RAM** – origin at the centre of the gold contact edge; stick extends along `-Z`, length along `Y`.
- **GPU** – origin at the centre of the PCIe edge fingers' tip; PCB horizontal, fans facing `-Y`.
- **NVMe** – origin at the PCB centre, lying flat, connector toward `-X`.
- **Cable plugs** – origin at the centre of the mating face; housing extends along `-Z`.
- **Motherboard** – origin at the PCB centre on the component side. Slot positions must match `client/src/hardware/layout.ts`.

## Registering a model

1. Export to `client/public/models/<file>.glb`.
2. Add it to `client/public/models/manifest.json`:
   ```json
   { "models": [{ "key": "gpu", "file": "gpu_nova_rx7700.glb" }] }
   ```
   Keys: `cpu`, `cooler`, `ram`, `gpu`, `nvme` (component overrides are live today);
   `case`, `motherboard`, `psu` are reserved for the static hardware.
3. Reload. Unlisted parts keep their procedural model.

Only use models you made or that carry a licence allowing redistribution in this
project; record the source and licence next to the file.
