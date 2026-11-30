import type { FaultParams, FaultTemplate } from './types';
import { cableUnplugged, partiallySeated, psuSwitchOff } from './templates/power-cables';
import {
  memoryOverclockFailed,
  memoryProfileDisabled,
  memoryVoltageLow,
  ramDead,
  ramMissing,
  ramUnstable,
  ramWrongSlots,
} from './templates/memory';
import { ALL_COOLING_GPU_STORAGE } from './templates/cooling-gpu-storage';

/**
 * Every fault template the generator can use. Adding a fault = write a template
 * file and list it here; the generator, planner, validation and post-round
 * report pick it up without changes.
 */
export const FAULT_TEMPLATES: readonly FaultTemplate<FaultParams>[] = [
  psuSwitchOff,
  cableUnplugged,
  partiallySeated,
  ramWrongSlots,
  ramDead,
  ramUnstable,
  ramMissing,
  memoryProfileDisabled,
  memoryOverclockFailed,
  memoryVoltageLow,
  ...ALL_COOLING_GPU_STORAGE,
] as unknown as readonly FaultTemplate<FaultParams>[];

const BY_ID = new Map(FAULT_TEMPLATES.map((t) => [t.id, t]));
if (BY_ID.size !== FAULT_TEMPLATES.length) throw new Error('Duplicate fault template id');

export function faultTemplate(id: string): FaultTemplate<FaultParams> {
  const t = BY_ID.get(id);
  if (!t) throw new Error(`Unknown fault template "${id}"`);
  return t;
}
