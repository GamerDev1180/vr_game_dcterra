import { getComponent, seatedOccupant } from '../hardware/build-state';
import type { BiosSettings } from './bios';
import { analyseMemory } from './memory';
import { analyseStorage } from './post';
import type { Workstation } from './state';
import { analyseCooling, cpuTempAt } from './thermal';

/**
 * Diagnostic tools. They report measurements, never conclusions: the player
 * reads "CPU 89 °C, CPU fan N/A" and has to work out why.
 */

export const MEMTEST_MS = 8000;
export const STORAGE_TEST_MS = 5000;

export interface TestProgress<T> {
  status: 'idle' | 'running' | 'done';
  /** 0..1 */
  progress: number;
  result: T | null;
}

export interface MemtestResult {
  dimms: { label: string; errors: number }[];
  passed: boolean;
}

export interface StorageTestResult {
  model: string;
  smart: 'ok' | 'warning';
  mediaErrors: number;
  passed: boolean;
}

export interface BiosView {
  firmware: string;
  /** Pending settings (what the setup screen currently shows). */
  settings: BiosSettings;
  dirty: boolean;
  cpu: { model: string; tempC: number };
  fans: { cpuFanRpm: number | null; sysFan1Rpm: number | null };
  voltages: { v12: number; v5: number; v3_3: number; vcore: number };
  memory: {
    totalGb: number;
    mtps: number;
    voltage: number;
    channelMode: string;
    dimms: { label: string; sizeGb: number | null }[];
  };
  storage: { port: string; model: string }[];
  gpu: string | null;
  memtest: TestProgress<MemtestResult> | null;
  storageTest: TestProgress<StorageTestResult> | null;
}

/** Small, deterministic sensor jitter so readings look alive but replay identically. */
function jitter(seed: number, amp: number): number {
  const x = Math.sin(seed * 12.9898) * 43758.5453;
  return (x - Math.floor(x) - 0.5) * 2 * amp;
}

export function buildBiosView(ws: Workstation, now: number): BiosView {
  const b = ws.build;
  const settings = ws.hidden.biosPending ?? ws.hidden.bios;
  // Readings reflect the saved (running) configuration, not unsaved edits.
  const mem = analyseMemory(ws, ws.hidden.bios);
  const cooling = analyseCooling(ws);
  const t = ws.runtime.poweredAtMs != null ? (now - ws.runtime.poweredAtMs) / 1000 : 0;
  const tick = Math.floor(now / 1000);
  const cpuId = b.occupancy['cpu-socket'];
  const storage = analyseStorage(ws);
  const gpuId = seatedOccupant(b, 'pcie-1') ?? seatedOccupant(b, 'pcie-2');
  const fanRpm = (rpm: number | null) => (rpm == null ? null : Math.round(rpm + jitter(tick, 25)));

  return {
    firmware: 'Vortex UEFI v2.17',
    settings: { ...settings },
    dirty:
      ws.hidden.biosPending != null &&
      JSON.stringify(ws.hidden.biosPending) !== JSON.stringify(ws.hidden.bios),
    cpu: {
      model: cpuId ? (getComponent(b, cpuId)?.model ?? '—') : '—',
      tempC: Math.round((cpuTempAt(cooling.quality, t) + jitter(tick + 3, 0.6)) * 10) / 10,
    },
    fans: { cpuFanRpm: fanRpm(cooling.cpuFanRpm), sysFan1Rpm: fanRpm(cooling.sysFan1Rpm) },
    voltages: {
      v12: Math.round((12.07 + jitter(tick + 7, 0.02)) * 1000) / 1000,
      v5: Math.round((5.04 + jitter(tick + 11, 0.01)) * 1000) / 1000,
      v3_3: Math.round((3.34 + jitter(tick + 13, 0.01)) * 1000) / 1000,
      vcore: Math.round((1.12 + jitter(tick + 17, 0.01)) * 1000) / 1000,
    },
    memory: {
      totalGb: mem.totalGb,
      mtps: mem.mtps,
      voltage: mem.voltage,
      channelMode:
        mem.channelMode === 'dual' ? 'Dual channel' : mem.channelMode === 'single' ? 'Single channel' : '—',
      dimms: mem.dimms.map((d) => ({ label: d.label, sizeGb: d.sizeGb })),
    },
    storage: storage.detected ? [{ port: 'M2_1', model: storage.model ?? 'NVMe' }] : [],
    gpu: gpuId ? (getComponent(b, gpuId)?.model ?? null) : null,
    memtest: memtestProgress(ws, now),
    storageTest: storageTestProgress(ws, now),
  };
}

function progressOf(
  startedAt: number | null,
  now: number,
  ms: number,
): { status: 'running' | 'done'; progress: number } | null {
  if (startedAt == null) return null;
  const p = Math.min(1, (now - startedAt) / ms);
  return { status: p >= 1 ? 'done' : 'running', progress: p };
}

export function memtestProgress(ws: Workstation, now: number): TestProgress<MemtestResult> | null {
  const p = progressOf(ws.runtime.diag.memtest, now, MEMTEST_MS);
  if (!p) return null;
  if (p.status === 'running') return { ...p, result: null };
  const mem = analyseMemory(ws);
  const dimms = mem.dimms
    .filter((d) => d.detected)
    .map((d, i) => ({ label: d.label, errors: mem.errorSlots.includes(d.slotId) ? 37 + i * 211 : 0 }));
  return { ...p, result: { dimms, passed: dimms.every((d) => d.errors === 0) } };
}

export function storageTestProgress(ws: Workstation, now: number): TestProgress<StorageTestResult> | null {
  const p = progressOf(ws.runtime.diag.storage, now, STORAGE_TEST_MS);
  if (!p) return null;
  if (p.status === 'running') return { ...p, result: null };
  const s = analyseStorage(ws);
  if (!s.detected) return { ...p, result: null };
  return {
    ...p,
    result: {
      model: s.model ?? 'NVMe',
      smart: s.unstable ? 'warning' : 'ok',
      mediaErrors: s.unstable ? 1482 : 0,
      passed: !s.unstable,
    },
  };
}

export interface PsuReading {
  rails: { label: string; volts: number; nominal: number }[];
  powerGoodMs: number | null;
  verdict: 'within-spec' | 'out-of-spec' | 'no-output';
}

/** Bench PSU tester on the 24-pin (cable must be unplugged from the board). */
export function testPsu(ws: Workstation): PsuReading {
  const dead = (ws.hidden.health[ws.build.config.psu.id] ?? 'ok') === 'dead';
  if (!ws.build.psuSwitchOn || dead) {
    return {
      rails: [
        { label: '+12V', volts: 0, nominal: 12 },
        { label: '+5V', volts: 0, nominal: 5 },
        { label: '+3.3V', volts: 0, nominal: 3.3 },
        { label: '-12V', volts: 0, nominal: -12 },
        { label: '+5VSB', volts: dead ? 0 : 0, nominal: 5 },
      ],
      powerGoodMs: null,
      verdict: 'no-output',
    };
  }
  return {
    rails: [
      { label: '+12V', volts: 12.08, nominal: 12 },
      { label: '+5V', volts: 5.03, nominal: 5 },
      { label: '+3.3V', volts: 3.35, nominal: 3.3 },
      { label: '-12V', volts: -11.94, nominal: -12 },
      { label: '+5VSB', volts: 5.06, nominal: 5 },
    ],
    powerGoodMs: 310,
    verdict: 'within-spec',
  };
}
