import type { HardwareConfig } from '../types/hardware';
import { type BuildState, cloneBuildState, createBuildState } from '../hardware/build-state';
import { STANDARD_ASSEMBLY } from '../hardware/catalog';
import { type BiosSettings, BIOS_DEFAULTS } from './bios';
import type { PostResult } from './post';

/**
 * The full authoritative state of one workstation.
 *
 *  - `build`   public physical state (what is where, what is visibly unseated)
 *  - `runtime` public power/firmware state (what the monitor and LEDs show)
 *  - `hidden`  server-only truth: part health, thermal paste, CMOS contents.
 *              Never sent to a competitive client; `toPlayerView` strips it.
 */
export interface Workstation {
  build: BuildState;
  runtime: RuntimeState;
  hidden: HiddenState;
  rules: CaseRules;
}

/**
 * dead     – part does not work at all (not detected / halts POST)
 * unstable – part is detected and works, but produces errors under load
 */
export type Health = 'ok' | 'dead' | 'unstable';

export interface HiddenState {
  /** componentId -> health. Missing = ok. */
  health: Record<string, Health>;
  /** Thermal compound on the CPU heat spreader. */
  paste: boolean;
  /** Saved CMOS settings. */
  bios: BiosSettings;
  /** Unsaved edits while in setup. */
  biosPending: BiosSettings | null;
}

export type DiagnosticTool = 'qled' | 'beeps' | 'bios' | 'memtest' | 'storage-test' | 'psu-tester';

export interface CaseRules {
  /** Diagnostic tools available in this case (expert cases remove some). */
  tools: DiagnosticTool[];
  /** What the customer ordered — checked by the burn-in. */
  spec: WorkOrderSpec;
}

export interface WorkOrderSpec {
  memoryGb: number;
  memoryMtps: number;
  dualChannel: boolean;
  gpuLinkWidth: 16;
}

export type Phase = 'off' | 'halted' | 'warning' | 'no-boot' | 'bios' | 'os' | 'crashed';

export interface RuntimeState {
  phase: Phase;
  /** Server clock when the current power cycle started. */
  poweredAtMs: number | null;
  /** Thermal protection will cut power at this time (server clock). */
  shutdownAtMs: number | null;
  /** The last POST the player saw. */
  lastPost: PostResult | null;
  /** True while the last boot passed the burn-in and nothing has changed since. */
  repaired: boolean;
  /** First time the PC passed the burn-in (server clock). */
  repairedAtMs: number | null;
  /** Burn-in finishes at this time (server clock); `repaired` becomes final then. */
  burnInEndsAtMs: number | null;
  /** Running BIOS self tests (server clock start). */
  diag: { memtest: number | null; storage: number | null };
  bootCount: number;
}

/** What a client receives. No health, no CMOS, no paste unless it is visible. */
export interface PlayerView {
  build: BuildState;
  runtime: RuntimeState;
  rules: CaseRules;
  /** Thermal paste is only visible with the cooler off. null = not visible. */
  pasteVisible: boolean | null;
  /** Standby LED on the board: PSU on and 24-pin seated. */
  standbyLed: boolean;
}

export const ALL_TOOLS: DiagnosticTool[] = ['qled', 'beeps', 'bios', 'memtest', 'storage-test', 'psu-tester'];

export function createRuntime(): RuntimeState {
  return {
    phase: 'off',
    poweredAtMs: null,
    shutdownAtMs: null,
    lastPost: null,
    repaired: false,
    repairedAtMs: null,
    burnInEndsAtMs: null,
    diag: { memtest: null, storage: null },
    bootCount: 0,
  };
}

export function specFromConfig(config: HardwareConfig, ramIds: string[] = ['ram-1', 'ram-2']): WorkOrderSpec {
  const sticks = config.components.filter((c) => c.kind === 'ram' && ramIds.includes(c.id));
  return {
    memoryGb: sticks.reduce((n, c) => n + (c.kind === 'ram' ? c.capacityGb : 0), 0),
    memoryMtps: Math.min(...sticks.map((c) => (c.kind === 'ram' ? c.speedMtps : 0))),
    dualChannel: sticks.length >= 2,
    gpuLinkWidth: 16,
  };
}

/** A healthy workstation with every part loose (sandbox) — no thermal paste yet. */
export function createWorkstation(config: HardwareConfig, opts: Partial<CaseRules> = {}): Workstation {
  return {
    build: createBuildState(config),
    runtime: createRuntime(),
    hidden: { health: {}, paste: false, bios: { ...BIOS_DEFAULTS }, biosPending: null },
    rules: { tools: opts.tools ?? [...ALL_TOOLS], spec: opts.spec ?? specFromConfig(config) },
  };
}

/** A healthy, fully assembled standard PC: side panel on, PSU on, profile enabled. */
export function createAssembledWorkstation(config: HardwareConfig): Workstation {
  const ws = createWorkstation(config);
  const b = ws.build;
  for (const [componentId, slotId] of STANDARD_ASSEMBLY) {
    if (!(componentId in b.location) || !(slotId in b.slots)) continue;
    b.occupancy[slotId] = componentId;
    b.location[componentId] = slotId;
  }
  b.psuSwitchOn = true;
  ws.hidden.paste = true;
  ws.hidden.bios = { ...BIOS_DEFAULTS, memoryProfile: 'expo' };
  return ws;
}

export function cloneWorkstation(ws: Workstation): Workstation {
  return {
    build: cloneBuildState(ws.build),
    runtime: { ...ws.runtime, diag: { ...ws.runtime.diag } },
    hidden: {
      health: { ...ws.hidden.health },
      paste: ws.hidden.paste,
      bios: { ...ws.hidden.bios },
      biosPending: ws.hidden.biosPending ? { ...ws.hidden.biosPending } : null,
    },
    rules: ws.rules,
  };
}

export function toPlayerView(ws: Workstation): PlayerView {
  const b = ws.build;
  const coolerMounted = b.occupancy['cooler-mount'] != null;
  const atx = b.occupancy['atx24'];
  return {
    build: b,
    runtime: ws.runtime,
    rules: ws.rules,
    pasteVisible: coolerMounted ? null : ws.hidden.paste,
    standbyLed: b.psuSwitchOn && atx != null && !b.partiallySeated[atx],
  };
}
