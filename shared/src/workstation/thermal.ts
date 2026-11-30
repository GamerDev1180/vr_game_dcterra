import { seatedOccupant } from '../hardware/build-state';
import type { Workstation } from './state';

/**
 * CPU cooling model. Deliberately simple and deterministic: a first-order
 * approach to a steady-state temperature that depends on how well the CPU is
 * cooled. It is enough to make the BIOS hardware monitor, fan sounds and
 * burn-in results tell a consistent story.
 */
export type CoolingQuality = 'good' | 'poor-contact' | 'fan-stopped' | 'none';

export interface CoolingStatus {
  quality: CoolingQuality;
  /** Cooler fan is physically spinning. */
  fanSpins: boolean;
  /** Header the cooler fan lead is seated in. */
  fanHeader: 'cpu-fan' | 'sys-fan-1' | null;
  /** RPM reported on each header (null = no tach signal → "N/A"). */
  cpuFanRpm: number | null;
  sysFan1Rpm: number | null;
}

export const AMBIENT_C = 24;
export const TRIP_C = 105;
export const THROTTLE_C = 95;

const STEADY: Record<CoolingQuality, { idle: number; load: number; tau: number }> = {
  good: { idle: 38, load: 71, tau: 20 },
  'poor-contact': { idle: 66, load: 104, tau: 16 },
  'fan-stopped': { idle: 89, load: 118, tau: 35 },
  none: { idle: 130, load: 160, tau: 2 },
};

export function analyseCooling(ws: Workstation): CoolingStatus {
  const b = ws.build;
  const coolerId = b.occupancy['cooler-mount'];
  const leadId = b.config.components.find((c) => c.kind === 'cable' && c.hostComponentId === coolerId)?.id;
  let fanHeader: CoolingStatus['fanHeader'] = null;
  if (leadId) {
    if (seatedOccupant(b, 'cpu-fan') === leadId) fanHeader = 'cpu-fan';
    else if (seatedOccupant(b, 'sys-fan-1') === leadId) fanHeader = 'sys-fan-1';
  }
  const coolerOk = coolerId != null && (ws.hidden.health[coolerId] ?? 'ok') !== 'dead';
  const fanSpins = coolerId != null && coolerOk && fanHeader != null;
  let quality: CoolingQuality;
  if (coolerId == null) quality = 'none';
  else if (!fanSpins) quality = 'fan-stopped';
  else if (!ws.hidden.paste || b.partiallySeated[coolerId]) quality = 'poor-contact';
  else quality = 'good';
  const rpm = fanSpins ? 1180 : null;
  return {
    quality,
    fanSpins,
    fanHeader,
    cpuFanRpm: fanHeader === 'cpu-fan' ? rpm : null,
    sysFan1Rpm: fanHeader === 'sys-fan-1' ? rpm : null,
  };
}

export function steadyTemp(q: CoolingQuality, load: boolean): number {
  return load ? STEADY[q].load : STEADY[q].idle;
}

/** CPU temperature `seconds` after power-on. */
export function cpuTempAt(q: CoolingQuality, seconds: number, load = false): number {
  const s = STEADY[q];
  const ss = load ? s.load : s.idle;
  return AMBIENT_C + (ss - AMBIENT_C) * (1 - Math.exp(-Math.max(0, seconds) / s.tau));
}

/** Seconds until thermal protection cuts power, or null if it never trips. */
export function tripAfterS(q: CoolingQuality, load = false): number | null {
  const s = STEADY[q];
  const ss = load ? s.load : s.idle;
  if (ss <= TRIP_C) return null;
  return -s.tau * Math.log(1 - (TRIP_C - AMBIENT_C) / (ss - AMBIENT_C));
}
