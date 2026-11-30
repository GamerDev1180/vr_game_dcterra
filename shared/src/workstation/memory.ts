import type { RamSpec } from '../types/hardware';
import { DIMM_CHANNEL } from '../hardware/catalog';
import { getComponent } from '../hardware/build-state';
import type { BiosSettings } from './bios';
import type { Workstation } from './state';

export interface DimmReport {
  slotId: string;
  label: string;
  /** Installed module (seated or not). */
  componentId: string | null;
  /** Detected by the memory controller: seated and not dead. */
  detected: boolean;
  sizeGb: number | null;
}

export interface MemoryStatus {
  dimms: DimmReport[];
  totalGb: number;
  channelMode: 'dual' | 'single' | 'none';
  /** POST memory training fails → DRAM LED. */
  trainingFails: boolean;
  /** Effective transfer rate and voltage after BIOS settings. */
  mtps: number;
  voltage: number;
  /** Lowest rated speed among detected sticks (what the kit is sold as). */
  ratedMtps: number;
  /** Slots that produce errors under test (unstable stick or insufficient voltage). */
  errorSlots: string[];
  stable: boolean;
}

function requiredVoltage(mtps: number, kit: RamSpec): number {
  if (mtps <= kit.jedecMtps) return 1.1;
  const span = Math.max(1, kit.speedMtps - kit.jedecMtps);
  const k = Math.min(1, (mtps - kit.jedecMtps) / span);
  return 1.1 + (kit.voltage - 1.1) * k;
}

export function analyseMemory(ws: Workstation, bios: BiosSettings = ws.hidden.bios): MemoryStatus {
  const b = ws.build;
  const dimms: DimmReport[] = [];
  const detected: { slotId: string; spec: RamSpec }[] = [];
  let deadSeated = false;
  for (const slot of Object.values(b.slots)) {
    if (slot.kind !== 'dimm') continue;
    const id = b.occupancy[slot.id] ?? null;
    const spec = id ? getComponent(b, id) : undefined;
    const seated = id != null && !b.partiallySeated[id];
    const health = id ? (ws.hidden.health[id] ?? 'ok') : 'ok';
    if (seated && health === 'dead') deadSeated = true;
    const ok = seated && health !== 'dead' && spec?.kind === 'ram';
    if (ok) detected.push({ slotId: slot.id, spec: spec as RamSpec });
    dimms.push({
      slotId: slot.id,
      label: slot.label,
      componentId: id,
      detected: ok,
      sizeGb: ok ? (spec as RamSpec).capacityGb : null,
    });
  }
  const channels = new Set(detected.map((d) => DIMM_CHANNEL[d.slotId]));
  const channelMode = detected.length === 0 ? 'none' : channels.size >= 2 ? 'dual' : 'single';
  const totalGb = detected.reduce((n, d) => n + d.spec.capacityGb, 0);

  if (detected.length === 0 || deadSeated) {
    return {
      dimms,
      totalGb,
      channelMode,
      trainingFails: true,
      mtps: 0,
      voltage: 0,
      ratedMtps: 0,
      errorSlots: [],
      stable: false,
    };
  }

  // The slowest stick sets the kit rating.
  const kit = detected.reduce((a, d) => (d.spec.speedMtps < a.speedMtps ? d.spec : a), detected[0]!.spec);
  let mtps = kit.jedecMtps;
  let voltage = 1.1;
  if (bios.memoryProfile === 'expo') {
    mtps = kit.speedMtps;
    voltage = kit.voltage;
  } else if (bios.memoryProfile === 'manual') {
    mtps = bios.manualMtps;
    voltage = bios.dramVoltage;
  }
  // Far beyond the rating, training never completes.
  const trainingFails = mtps > kit.speedMtps + 200;
  const overRated = mtps > kit.speedMtps;
  const underVolted = voltage + 1e-6 < requiredVoltage(mtps, kit);
  const errorSlots =
    overRated || underVolted
      ? detected.map((d) => d.slotId)
      : detected.filter((d) => (ws.hidden.health[d.spec.id] ?? 'ok') === 'unstable').map((d) => d.slotId);
  return {
    dimms,
    totalGb,
    channelMode,
    trainingFails,
    mtps,
    voltage,
    ratedMtps: kit.speedMtps,
    errorSlots,
    stable: errorSlots.length === 0,
  };
}
