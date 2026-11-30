import { BIOS_KEYS, type BiosKey } from '../workstation/bios';

/**
 * Interaction actions: the ONLY thing a client may send about its workstation.
 * Clients never send "I repaired it" or new state — the authority (server, or the
 * local practice authority) applies these and decides what happens.
 */

/** Actions that move hardware or flip physical switches (no firmware involved). */
export type PhysicalAction =
  | { type: 'install'; componentId: string; slotId: string }
  | { type: 'remove'; componentId: string }
  | { type: 'set-psu-switch'; on: boolean }
  | { type: 'set-side-panel'; open: boolean };

export type DiagnosticAction = 'memtest' | 'storage-test';

export type InteractionAction =
  | PhysicalAction
  | { type: 'press-power' }
  /** Keys that matter during POST: F1 = continue after a warning, DEL = enter setup. */
  | { type: 'post-key'; key: 'F1' | 'DEL' }
  | { type: 'bios-set'; key: BiosKey; value: string | number }
  | { type: 'bios-exit'; save: boolean }
  /** Read-only: fresh hardware-monitor readings while in setup. */
  | { type: 'bios-refresh' }
  | { type: 'run-diagnostic'; tool: DiagnosticAction }
  | { type: 'apply-thermal-paste' }
  | { type: 'clear-cmos' }
  /** Bench PSU tester on the loose 24-pin plug. */
  | { type: 'psu-test' };

export type InteractionActionType = InteractionAction['type'];

const PHYSICAL = new Set<InteractionActionType>(['install', 'remove', 'set-psu-switch', 'set-side-panel']);

export function isPhysicalAction(a: InteractionAction): a is PhysicalAction {
  return PHYSICAL.has(a.type);
}

/** Runtime guard for untrusted input (socket payloads). Values are checked again by the reducer. */
export function isInteractionAction(value: unknown): value is InteractionAction {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  const str = (x: unknown): x is string => typeof x === 'string' && x.length > 0 && x.length <= 64;
  switch (v.type) {
    case 'install':
      return str(v.componentId) && str(v.slotId);
    case 'remove':
      return str(v.componentId);
    case 'set-psu-switch':
      return typeof v.on === 'boolean';
    case 'set-side-panel':
      return typeof v.open === 'boolean';
    case 'post-key':
      return v.key === 'F1' || v.key === 'DEL';
    case 'bios-set':
      return (
        typeof v.key === 'string' &&
        (BIOS_KEYS as readonly string[]).includes(v.key) &&
        ((typeof v.value === 'number' && Number.isFinite(v.value)) || str(v.value))
      );
    case 'bios-exit':
      return typeof v.save === 'boolean';
    case 'run-diagnostic':
      return v.tool === 'memtest' || v.tool === 'storage-test';
    case 'press-power':
    case 'bios-refresh':
    case 'apply-thermal-paste':
    case 'clear-cmos':
    case 'psu-test':
      return true;
    default:
      return false;
  }
}
