import type { BuildState } from '../hardware/build-state';
import { getComponent, isSeated, seatedOccupant } from '../hardware/build-state';
import { STANDARD_ASSEMBLY } from '../hardware/catalog';
import type { ComponentSpec, HardwareConfig } from '../types/hardware';
import type { Workstation } from '../workstation/state';

/**
 * Generation-time helpers. They edit a freshly cloned workstation directly
 * (bypassing the player rules) to put it into a faulty starting state that is
 * still physically possible.
 */

export function standardSlot(componentId: string): string {
  const e = STANDARD_ASSEMBLY.find(([c]) => c === componentId);
  if (!e) throw new Error(`No standard slot for ${componentId}`);
  return e[1];
}

export function placeAt(b: BuildState, componentId: string, slotId: string | null): void {
  const prev = b.location[componentId];
  if (prev) b.occupancy[prev] = null;
  if (slotId) {
    const occupant = b.occupancy[slotId];
    if (occupant && occupant !== componentId) throw new Error(`${slotId} already holds ${occupant}`);
    b.occupancy[slotId] = componentId;
  }
  b.location[componentId] = slotId;
  delete b.partiallySeated[componentId];
}

export function seatedIn(ws: Workstation, componentId: string, slotId: string): boolean {
  return seatedOccupant(ws.build, slotId) === componentId;
}

export function seated(ws: Workstation, componentId: string): boolean {
  return isSeated(ws.build, componentId);
}

export function modelOf(config: HardwareConfig, componentId: string): string {
  return config.components.find((c) => c.id === componentId)?.model ?? componentId;
}

export function slotLabel(config: HardwareConfig, slotId: string): string {
  return config.motherboard.slots.find((s) => s.id === slotId)?.label ?? slotId;
}

export function has(config: HardwareConfig, componentId: string): boolean {
  return config.components.some((c) => c.id === componentId);
}

/** A replacement part: same spec as the original, new id. */
export function spareOf(config: HardwareConfig, componentId: string, spareId: string): ComponentSpec {
  const original = config.components.find((c) => c.id === componentId);
  if (!original) throw new Error(`Cannot make a spare of missing ${componentId}`);
  const spare = { ...original, id: spareId, model: original.model };
  if (spare.kind === 'nvme' || spare.kind === 'sata-ssd' || spare.kind === 'hdd') spare.bootable = true;
  return spare;
}

export function hostedSlotOf(b: BuildState, hostId: string): string | undefined {
  return Object.values(b.slots).find((s) => s.hostComponentId === hostId)?.id;
}

export function componentModel(b: BuildState, id: string): string {
  return getComponent(b, id)?.model ?? id;
}
