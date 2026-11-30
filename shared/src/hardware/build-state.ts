import type { ComponentKind, ComponentSpec, HardwareConfig, SlotKind, SlotSpec } from '../types/hardware';
import { slotsHostedBy } from './catalog';

/**
 * Authoritative-capable state of one workstation PC.
 * Pure data: serialisable, cloneable, identical on client (practice/offline)
 * and server (competitive). Mutations only through `applyAction`.
 */
export interface BuildState {
  config: HardwareConfig;
  /** All slots: motherboard slots plus slots hosted by components (GPU power inputs). */
  slots: Record<string, SlotSpec>;
  /** slotId -> componentId currently installed (null = empty). */
  occupancy: Record<string, string | null>;
  /** componentId -> slotId (null = loose on the bench). */
  location: Record<string, string | null>;
  /**
   * Installed parts that are not fully pushed home (RAM latch open, GPU tilted,
   * plug not clicked in). Visible on close inspection, so it is public. Any
   * install clears it: reseating = remove + install.
   */
  partiallySeated: Record<string, boolean>;
  psuSwitchOn: boolean;
  /** Side panel removed — hardware is only reachable with the case open. */
  sidePanelOpen: boolean;
  poweredOn: boolean;
  /** Incremented on every accepted action. Lets clients discard stale updates. */
  revision: number;
}

export const SLOT_KIND_FOR: Record<ComponentKind, SlotKind> = {
  cpu: 'cpu-socket',
  cooler: 'cooler-mount',
  ram: 'dimm',
  gpu: 'pcie-x16',
  nvme: 'm2',
  'sata-ssd': 'connector',
  hdd: 'connector',
  cable: 'connector',
};

export function createBuildState(config: HardwareConfig): BuildState {
  const slots: Record<string, SlotSpec> = {};
  const add = (s: SlotSpec): void => {
    if (slots[s.id]) throw new Error(`Duplicate slot id "${s.id}"`);
    slots[s.id] = s;
  };
  config.motherboard.slots.forEach(add);
  const location: Record<string, string | null> = {};
  for (const c of config.components) {
    if (c.id in location) throw new Error(`Duplicate component id "${c.id}"`);
    location[c.id] = null;
    slotsHostedBy(c).forEach(add);
  }
  const occupancy: Record<string, string | null> = {};
  for (const id of Object.keys(slots)) occupancy[id] = null;
  return {
    config,
    slots,
    occupancy,
    location,
    partiallySeated: {},
    psuSwitchOn: false,
    sidePanelOpen: false,
    poweredOn: false,
    revision: 0,
  };
}

export function getComponent(state: BuildState, id: string): ComponentSpec | undefined {
  return state.config.components.find((c) => c.id === id);
}

export function cloneBuildState(state: BuildState): BuildState {
  return {
    ...state,
    occupancy: { ...state.occupancy },
    location: { ...state.location },
    partiallySeated: { ...state.partiallySeated },
  };
}

/** True if a component sits (directly) in a slot, seated or not. */
export function isInstalled(state: BuildState, componentId: string): boolean {
  return state.location[componentId] != null;
}

/** A slot is usable only if its host component (if any) is installed. */
export function isSlotAvailable(state: BuildState, slotId: string): boolean {
  const slot = state.slots[slotId];
  if (!slot) return false;
  if (slot.hostComponentId && !isInstalled(state, slot.hostComponentId)) return false;
  return true;
}

/** Installed and fully seated: the part makes electrical contact. */
export function isSeated(state: BuildState, componentId: string): boolean {
  return state.location[componentId] != null && !state.partiallySeated[componentId];
}

/** Component in a slot, if it is fully seated. */
export function seatedOccupant(state: BuildState, slotId: string): string | null {
  const id = state.occupancy[slotId];
  return id != null && !state.partiallySeated[id] ? id : null;
}
