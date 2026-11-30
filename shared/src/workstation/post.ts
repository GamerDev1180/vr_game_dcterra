import { getComponent, seatedOccupant } from '../hardware/build-state';
import { bootOrder } from './bios';
import { type MemoryStatus, analyseMemory } from './memory';
import type { Workstation } from './state';
import { type CoolingStatus, THROTTLE_C, analyseCooling, steadyTemp, tripAfterS } from './thermal';

/**
 * Power-on self test + boot + OS burn-in.
 *
 * Output is what real hardware shows — debug LEDs, beeps, fan behaviour and
 * screen text — never a list of "what is wrong". The player has to interpret it.
 */
export type DebugLed = 'CPU' | 'DRAM' | 'VGA' | 'BOOT';

export type PostStage = 'no-power' | 'halt' | 'thermal-trip' | 'warning' | 'no-boot-device' | 'os';

export interface PostResult {
  /** Main power came up (PSU + board + power switch). */
  powered: boolean;
  fansSpin: boolean;
  cpuFanSpins: boolean;
  gpuFansSpin: boolean;
  /** Q-LED that stays lit when POST stops. null = passed, no power, or Q-LEDs unavailable. */
  debugLed: DebugLed | null;
  /** POST beep pattern, e.g. "1 short" for success. Empty = silent. */
  beeps: string;
  /** Monitor text, if the GPU produces a picture. */
  screen: string | null;
  stage: PostStage;
  /** Non-fatal POST messages that require F1 to continue. */
  warnings: string[];
  /** Thermal protection cuts power this many seconds after power-on. */
  shutdownAfterS: number | null;
  os: OsResult | null;
  /** Kept for older presentation code: OS started loading. */
  booted: boolean;
}

export interface BurnInCheck {
  id:
    | 'post'
    | 'storage'
    | 'memory-capacity'
    | 'memory-speed'
    | 'memory-channels'
    | 'gpu-link'
    | 'memory-stability'
    | 'thermal';
  label: string;
  status: 'pass' | 'fail' | 'not-run';
  detail: string;
  /** Seconds into the (compressed) burn-in when this check finishes. */
  atS: number;
}

export interface OsResult {
  outcome: 'stable' | 'crash' | 'thermal-shutdown';
  stopCode: string | null;
  /** Seconds after the desktop appears that the failure happens. */
  failAtS: number | null;
  checks: BurnInCheck[];
  /** Every burn-in check passed: the repair is complete. */
  repaired: boolean;
  /** Total burn-in length (s). */
  durationS: number;
}

const NO_POWER: PostResult = {
  powered: false,
  fansSpin: false,
  cpuFanSpins: false,
  gpuFansSpin: false,
  debugLed: null,
  beeps: '',
  screen: null,
  stage: 'no-power',
  warnings: [],
  shutdownAfterS: null,
  os: null,
  booted: false,
};

export const BURN_IN_S = 12;

export interface GpuStatus {
  componentId: string | null;
  slotId: string | null;
  /** Card detected and powered: it produces video. */
  working: boolean;
  linkWidth: 16 | 4 | 0;
}

export function analyseGpu(ws: Workstation): GpuStatus {
  const b = ws.build;
  for (const slotId of ['pcie-1', 'pcie-2']) {
    const id = seatedOccupant(b, slotId);
    if (!id) continue;
    const dead = (ws.hidden.health[id] ?? 'ok') === 'dead';
    const inputs = Object.values(b.slots).filter((s) => s.hostComponentId === id);
    const powered = inputs.every((s) => seatedOccupant(b, s.id) != null);
    return {
      componentId: id,
      slotId,
      working: !dead && powered,
      linkWidth: !dead && powered ? (slotId === 'pcie-1' ? 16 : 4) : 0,
    };
  }
  return { componentId: null, slotId: null, working: false, linkWidth: 0 };
}

export interface StorageStatus {
  componentId: string | null;
  detected: boolean;
  bootable: boolean;
  unstable: boolean;
  model: string | null;
}

export function analyseStorage(ws: Workstation): StorageStatus {
  const b = ws.build;
  const id = seatedOccupant(b, 'm2-1');
  const spec = id ? getComponent(b, id) : undefined;
  const health = id ? (ws.hidden.health[id] ?? 'ok') : 'ok';
  const detected = id != null && health !== 'dead';
  return {
    componentId: id,
    detected,
    bootable: detected && spec != null && 'bootable' in spec && spec.bootable,
    unstable: detected && health === 'unstable',
    model: detected ? (spec?.model ?? null) : null,
  };
}

/** Front-panel power switch reaches the board and the board has standby power. */
export function canPowerOn(ws: Workstation): boolean {
  const b = ws.build;
  if (!b.psuSwitchOn) return false;
  if ((ws.hidden.health[b.config.psu.id] ?? 'ok') === 'dead') return false;
  const atx = seatedOccupant(b, 'atx24');
  if (!atx) return false;
  const panel = seatedOccupant(b, 'f-panel');
  return panel != null;
}

export interface PostOptions {
  /** F1 was pressed on the warning screen. */
  continueAfterWarnings?: boolean;
}

export function runPost(ws: Workstation, opts: PostOptions = {}): PostResult {
  if (!canPowerOn(ws)) return NO_POWER;
  const b = ws.build;
  const qled = ws.rules.tools.includes('qled');
  const led = (l: DebugLed): DebugLed | null => (qled ? l : null);
  const cooling = analyseCooling(ws);
  const gpu = analyseGpu(ws);
  const base = {
    powered: true,
    fansSpin: true,
    cpuFanSpins: cooling.fanSpins,
    gpuFansSpin: gpu.working,
    warnings: [] as string[],
    shutdownAfterS: null as number | null,
    os: null,
    booted: false,
  };

  // CPU stage: CPU present and alive, EPS12V seated.
  const cpuId = seatedOccupant(b, 'cpu-socket');
  const cpuOk = cpuId != null && (ws.hidden.health[cpuId] ?? 'ok') !== 'dead';
  if (!cpuOk || !seatedOccupant(b, 'eps8')) {
    return { ...base, debugLed: led('CPU'), beeps: '', screen: null, stage: 'halt' };
  }

  // No heatsink: the CPU trips thermal protection within seconds.
  const trip = tripAfterS(cooling.quality, false);
  if (trip != null && trip < 8) {
    return {
      ...base,
      debugLed: led('DRAM'),
      beeps: '',
      screen: null,
      stage: 'thermal-trip',
      shutdownAfterS: Math.round(trip * 10) / 10,
    };
  }

  const memory = analyseMemory(ws);
  if (memory.trainingFails) {
    return { ...base, debugLed: led('DRAM'), beeps: '1 long, 2 short', screen: null, stage: 'halt' };
  }

  if (!gpu.working) {
    return { ...base, debugLed: led('VGA'), beeps: '1 long, 3 short', screen: null, stage: 'halt' };
  }

  // From here the GPU produces a picture.
  const warnings: string[] = [];
  if (cooling.cpuFanRpm == null) warnings.push('CPU Fan Error!');
  const header = 'VORTEX UEFI BIOS v2.17   (C) TechLab Firmware';
  if (warnings.length && !opts.continueAfterWarnings) {
    return {
      ...base,
      warnings,
      debugLed: null,
      beeps: '1 short',
      screen: [header, '', ...warnings, '', 'Press F1 to continue, DEL to enter SETUP'].join('\n'),
      stage: 'warning',
    };
  }

  // Boot device selection.
  const storage = analyseStorage(ws);
  const bios = ws.hidden.bios;
  const lines: string[] = [];
  let booted = false;
  for (const entry of bootOrder(bios)) {
    if (entry === 'drive') {
      if (storage.bootable && bios.bootMode === 'uefi') {
        booted = true;
        break;
      }
    } else if (entry === 'network') {
      lines.push('>>Start PXE over IPv4.', 'PXE-E18: Server response timeout.');
    }
  }
  if (!booted) {
    return {
      ...base,
      warnings,
      debugLed: led('BOOT'),
      beeps: '1 short',
      screen: [
        ...lines,
        ...(lines.length ? [''] : []),
        'Reboot and Select proper Boot device',
        'or Insert Boot Media in selected Boot device and press a key',
      ].join('\n'),
      stage: 'no-boot-device',
    };
  }

  const os = runBurnIn(ws, { memory, cooling, gpu, storage, warningsBypassed: warnings.length > 0 });
  const shutdownAfterS = os.outcome === 'thermal-shutdown' && os.failAtS != null ? 6 + os.failAtS : null;
  return {
    ...base,
    warnings,
    debugLed: null,
    beeps: '1 short',
    screen: 'Starting operating system…',
    stage: 'os',
    shutdownAfterS,
    os,
    booted: true,
  };
}

interface BurnInInputs {
  memory: MemoryStatus;
  cooling: CoolingStatus;
  gpu: GpuStatus;
  storage: StorageStatus;
  warningsBypassed: boolean;
}

/**
 * The bench "acceptance test": system information first (instant), then storage,
 * memory and thermal stress. The first crash stops the run, so later checks show
 * "not run" — the player never gets a full list of remaining problems for free.
 */
export function runBurnIn(ws: Workstation, x: BurnInInputs): OsResult {
  const spec = ws.rules.spec;
  const checks: BurnInCheck[] = [];
  const add = (c: Omit<BurnInCheck, 'status'> & { pass: boolean }) =>
    checks.push({ id: c.id, label: c.label, status: c.pass ? 'pass' : 'fail', detail: c.detail, atS: c.atS });

  add({
    id: 'post',
    label: 'POST without warnings',
    pass: !x.warningsBypassed,
    detail: x.warningsBypassed ? 'POST reported a warning that was skipped with F1.' : 'Clean POST.',
    atS: 0.5,
  });
  add({
    id: 'memory-capacity',
    label: `Memory capacity (${spec.memoryGb} GB ordered)`,
    pass: x.memory.totalGb >= spec.memoryGb,
    detail: `${x.memory.totalGb} GB usable.`,
    atS: 1,
  });
  add({
    id: 'memory-speed',
    label: `Memory speed (DDR5-${spec.memoryMtps} kit)`,
    pass: x.memory.mtps >= spec.memoryMtps,
    detail: `Running at ${x.memory.mtps} MT/s, ${x.memory.voltage.toFixed(2)} V.`,
    atS: 1.5,
  });
  add({
    id: 'memory-channels',
    label: 'Dual-channel memory',
    pass: !spec.dualChannel || x.memory.channelMode === 'dual',
    detail: `Channel mode: ${x.memory.channelMode}.`,
    atS: 2,
  });
  add({
    id: 'gpu-link',
    label: 'Graphics link width',
    pass: x.gpu.linkWidth >= spec.gpuLinkWidth,
    detail: `PCIe x${x.gpu.linkWidth} (${x.gpu.slotId === 'pcie-1' ? 'PCIEX16_1' : 'PCIEX16_2'}).`,
    atS: 2.5,
  });

  let outcome: OsResult['outcome'] = 'stable';
  let stopCode: string | null = null;
  let failAtS: number | null = null;
  const stress: {
    id: BurnInCheck['id'];
    label: string;
    atS: number;
    run: () => { pass: boolean; detail: string };
  }[] = [
    {
      id: 'storage',
      label: 'Storage read/write test',
      atS: 4,
      run: () =>
        x.storage.unstable
          ? {
              pass: false,
              detail: 'Read errors on the system drive. Windows stopped: INACCESSIBLE_BOOT_DEVICE.',
            }
          : { pass: true, detail: `${x.storage.model ?? 'Drive'} OK.` },
    },
    {
      id: 'memory-stability',
      label: 'Memory stress test',
      atS: 7,
      run: () =>
        x.memory.stable
          ? { pass: true, detail: 'No memory errors.' }
          : { pass: false, detail: 'System crashed during memory stress: MEMORY_MANAGEMENT.' },
    },
    {
      id: 'thermal',
      label: 'CPU load test',
      atS: 10,
      run: () => {
        const t = steadyTemp(x.cooling.quality, true);
        return t >= THROTTLE_C
          ? {
              pass: false,
              detail:
                t >= 105
                  ? `CPU package reached ${Math.round(Math.min(t, 105))} °C — thermal protection powered the PC off.`
                  : `CPU package reached ${Math.round(t)} °C and throttled hard.`,
            }
          : { pass: true, detail: `CPU package peaked at ${Math.round(t)} °C.` };
      },
    },
  ];
  for (const s of stress) {
    if (outcome !== 'stable') {
      checks.push({
        id: s.id,
        label: s.label,
        status: 'not-run',
        detail: 'Not run — the system had already failed.',
        atS: s.atS,
      });
      continue;
    }
    const r = s.run();
    checks.push({ id: s.id, label: s.label, status: r.pass ? 'pass' : 'fail', detail: r.detail, atS: s.atS });
    if (r.pass) continue;
    failAtS = s.atS;
    if (s.id === 'thermal') {
      // Hard throttling (below trip point) is a failed check but the PC stays on.
      if (steadyTemp(x.cooling.quality, true) >= 105) outcome = 'thermal-shutdown';
    } else {
      outcome = 'crash';
      stopCode = s.id === 'storage' ? 'INACCESSIBLE_BOOT_DEVICE' : 'MEMORY_MANAGEMENT';
    }
  }
  return {
    outcome,
    stopCode,
    failAtS,
    checks,
    repaired: checks.every((c) => c.status === 'pass'),
    durationS: BURN_IN_S,
  };
}
