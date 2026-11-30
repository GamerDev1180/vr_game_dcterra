import type { PhysicalAction } from '../protocol/actions';
import { type BuildState, cloneBuildState } from './build-state';
import { type RejectReason, canInstall, canRemove } from './compatibility';

export type ActionResult =
  { ok: true; state: BuildState } | { ok: false; state: BuildState; reason: RejectReason; message: string };

/**
 * Physical state transition (hardware moves and switches). Never mutates its input.
 * Power, firmware and diagnostics live in `applyWorkstationAction`, which calls this.
 */
export function applyAction(state: BuildState, action: PhysicalAction): ActionResult {
  switch (action.type) {
    case 'install': {
      const check = canInstall(state, action.componentId, action.slotId);
      if (!check.ok) return { ok: false, state, reason: check.reason, message: check.message };
      const next = cloneBuildState(state);
      next.occupancy[action.slotId] = action.componentId;
      next.location[action.componentId] = action.slotId;
      // A fresh install is pushed fully home.
      delete next.partiallySeated[action.componentId];
      next.revision++;
      return { ok: true, state: next };
    }
    case 'remove': {
      const check = canRemove(state, action.componentId);
      if (!check.ok) return { ok: false, state, reason: check.reason, message: check.message };
      const next = cloneBuildState(state);
      const slotId = next.location[action.componentId];
      if (slotId) next.occupancy[slotId] = null;
      next.location[action.componentId] = null;
      delete next.partiallySeated[action.componentId];
      next.revision++;
      return { ok: true, state: next };
    }
    case 'set-psu-switch': {
      if (state.psuSwitchOn === action.on) return { ok: true, state };
      const next = cloneBuildState(state);
      next.psuSwitchOn = action.on;
      if (!action.on) next.poweredOn = false;
      next.revision++;
      return { ok: true, state: next };
    }
    case 'set-side-panel': {
      if (state.sidePanelOpen === action.open) return { ok: true, state };
      const next = cloneBuildState(state);
      next.sidePanelOpen = action.open;
      next.revision++;
      return { ok: true, state: next };
    }
  }
}
