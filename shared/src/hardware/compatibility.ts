import type { ComponentSpec, SlotSpec } from '../types/hardware';
import { type BuildState, SLOT_KIND_FOR, getComponent, isInstalled, isSlotAvailable } from './build-state';

export type RejectReason =
  | 'unknown-component'
  | 'unknown-slot'
  | 'already-installed'
  | 'not-installed'
  | 'slot-occupied'
  | 'wrong-slot-kind'
  | 'socket-mismatch'
  | 'memory-type-mismatch'
  | 'connector-mismatch'
  | 'host-not-installed'
  | 'requires-slot'
  | 'blocked-by-dependent'
  | 'system-powered'
  | 'case-closed';

export type Check = { ok: true } | { ok: false; reason: RejectReason; message: string };

const OK: Check = { ok: true };
const fail = (reason: RejectReason, message: string): Check => ({ ok: false, reason, message });

/**
 * Pure physical compatibility between a part and a slot, ignoring occupancy.
 * This is what decides whether a snap preview is shown green or red.
 */
export function physicalFit(component: ComponentSpec, slot: SlotSpec): Check {
  const wanted = SLOT_KIND_FOR[component.kind];
  if (slot.kind !== wanted) {
    return fail('wrong-slot-kind', `${component.model} does not fit in ${slot.label}.`);
  }
  switch (component.kind) {
    case 'cpu':
      if (slot.socket && slot.socket !== component.socket)
        return fail(
          'socket-mismatch',
          `${component.model} is a ${component.socket} CPU; this board has a ${slot.socket} socket.`,
        );
      return OK;
    case 'cooler':
      if (slot.socket && !component.sockets.includes(slot.socket))
        return fail('socket-mismatch', `${component.model} has no mounting kit for ${slot.socket}.`);
      return OK;
    case 'ram':
      if (slot.memoryType && slot.memoryType !== component.memoryType)
        return fail(
          'memory-type-mismatch',
          `${component.memoryType} modules are keyed differently from ${slot.memoryType} slots — the notch does not line up.`,
        );
      return OK;
    case 'cable':
      if (slot.connector !== component.connector)
        return fail(
          'connector-mismatch',
          `The ${component.model} plug does not mate with the ${slot.label} connector.`,
        );
      return OK;
    default:
      return OK;
  }
}

/** Slots reachable without opening the case (none yet; rear I/O and front ports come later). */
function isOutsideCase(_slot: SlotSpec): boolean {
  return false;
}

/** Full rule check for installing `componentId` into `slotId` in the current state. */
export function canInstall(state: BuildState, componentId: string, slotId: string): Check {
  const component = getComponent(state, componentId);
  if (!component) return fail('unknown-component', `Unknown component "${componentId}".`);
  const slot = state.slots[slotId];
  if (!slot) return fail('unknown-slot', `Unknown slot "${slotId}".`);
  if (state.poweredOn) return fail('system-powered', 'Power the PC off before changing hardware.');
  if (!state.sidePanelOpen && !isOutsideCase(slot)) return fail('case-closed', 'Open the side panel first.');
  if (isInstalled(state, componentId))
    return fail('already-installed', `${component.model} is already installed.`);
  if (slot.hostComponentId === componentId)
    return fail('wrong-slot-kind', 'A component cannot be installed into itself.');

  const fit = physicalFit(component, slot);
  if (!fit.ok) return fit;

  if (!isSlotAvailable(state, slotId))
    return fail('host-not-installed', `Install the part that carries ${slot.label} first.`);
  if (
    component.kind === 'cable' &&
    component.hostComponentId &&
    !isInstalled(state, component.hostComponentId)
  ) {
    const host = getComponent(state, component.hostComponentId);
    return fail(
      'host-not-installed',
      `The ${component.model} is attached to the ${host?.model ?? 'cooler'} — mount that first so the lead can reach.`,
    );
  }
  if (state.occupancy[slotId] != null) return fail('slot-occupied', `${slot.label} is already in use.`);
  if (slot.requiresSlotOccupied && state.occupancy[slot.requiresSlotOccupied] == null) {
    const req = state.slots[slot.requiresSlotOccupied];
    return fail('requires-slot', `Install a part in ${req?.label ?? slot.requiresSlotOccupied} first.`);
  }
  return OK;
}

/** Slots whose occupancy physically depends on this component staying in place. */
export function dependentsOf(state: BuildState, componentId: string): string[] {
  const at = state.location[componentId];
  const out: string[] = [];
  for (const slot of Object.values(state.slots)) {
    const occupant = state.occupancy[slot.id];
    if (occupant == null) continue;
    if (slot.hostComponentId === componentId) out.push(occupant);
    else if (at && slot.requiresSlotOccupied === at) out.push(occupant);
  }
  // Leads that hang off this component (cooler fan lead) and are plugged in somewhere.
  for (const c of state.config.components) {
    if (c.kind === 'cable' && c.hostComponentId === componentId && isInstalled(state, c.id)) out.push(c.id);
  }
  return out;
}

export function canRemove(state: BuildState, componentId: string): Check {
  const component = getComponent(state, componentId);
  if (!component) return fail('unknown-component', `Unknown component "${componentId}".`);
  if (state.poweredOn) return fail('system-powered', 'Power the PC off before changing hardware.');
  if (!isInstalled(state, componentId)) return fail('not-installed', `${component.model} is not installed.`);
  if (!state.sidePanelOpen) return fail('case-closed', 'Open the side panel first.');
  const blockers = dependentsOf(state, componentId);
  if (blockers.length > 0) {
    const names = blockers.map((id) => getComponent(state, id)?.model ?? id).join(', ');
    return fail('blocked-by-dependent', `Remove ${names} first.`);
  }
  return OK;
}

/** Every slot the component could go into right now (used for highlighting). */
export function compatibleSlots(state: BuildState, componentId: string): string[] {
  return Object.keys(state.slots).filter((slotId) => canInstall(state, componentId, slotId).ok);
}
