/**
 * Firmware (UEFI setup) settings. Stored in CMOS on the motherboard, so they are
 * hidden state: the player only learns them by entering setup. "Clear CMOS"
 * restores `BIOS_DEFAULTS`.
 */

export type MemoryProfile = 'auto' | 'expo' | 'manual';
export type BootMode = 'uefi' | 'legacy';
/** Boot option classes. "drive" = the M.2 slot device, whatever drive is in it. */
export type BootEntry = 'drive' | 'network' | 'usb' | 'disabled';

export interface BiosSettings {
  memoryProfile: MemoryProfile;
  /** Used when memoryProfile = manual. */
  manualMtps: number;
  /** Used when memoryProfile = manual (volts). */
  dramVoltage: number;
  bootMode: BootMode;
  boot1: BootEntry;
  boot2: BootEntry;
  boot3: BootEntry;
}

export type BiosKey = keyof BiosSettings;

export const BIOS_DEFAULTS: Readonly<BiosSettings> = Object.freeze({
  memoryProfile: 'auto',
  manualMtps: 4800,
  dramVoltage: 1.1,
  bootMode: 'uefi',
  boot1: 'drive',
  boot2: 'usb',
  boot3: 'network',
});

const range = (from: number, to: number, step: number): number[] => {
  const out: number[] = [];
  for (let v = from; v <= to + 1e-9; v += step) out.push(Math.round(v * 100) / 100);
  return out;
};

export interface BiosOption {
  key: BiosKey;
  page: 'ai-tweaker' | 'boot';
  label: string;
  values: readonly (string | number)[];
  /** Display text for a value ("EXPO I", "1.35 V"…). */
  format: (v: string | number) => string;
  help: string;
  /** Only editable when another setting has a value (manual memory fields). */
  enabledWhen?: { key: BiosKey; equals: string | number };
}

const bootLabel = (v: string | number): string =>
  v === 'drive'
    ? 'M.2 NVMe (M2_1)'
    : v === 'network'
      ? 'UEFI PXE Network'
      : v === 'usb'
        ? 'USB device'
        : 'Disabled';

export const BIOS_OPTIONS: readonly BiosOption[] = [
  {
    key: 'memoryProfile',
    page: 'ai-tweaker',
    label: 'Memory profile',
    values: ['auto', 'expo', 'manual'],
    format: (v) => (v === 'auto' ? 'Auto (JEDEC)' : v === 'expo' ? 'EXPO I' : 'Manual'),
    help: 'Auto runs memory at the JEDEC default. EXPO loads the speed and voltage the kit is rated for.',
  },
  {
    key: 'manualMtps',
    page: 'ai-tweaker',
    label: 'DRAM frequency',
    values: range(4800, 7600, 200),
    format: (v) => `DDR5-${v}`,
    help: 'Manual memory transfer rate. Above the kit rating, training will usually fail.',
    enabledWhen: { key: 'memoryProfile', equals: 'manual' },
  },
  {
    key: 'dramVoltage',
    page: 'ai-tweaker',
    label: 'DRAM voltage',
    values: range(1.1, 1.45, 0.05),
    format: (v) => `${Number(v).toFixed(2)} V`,
    help: 'Manual VDD/VDDQ. Too low for the selected speed causes memory errors.',
    enabledWhen: { key: 'memoryProfile', equals: 'manual' },
  },
  {
    key: 'bootMode',
    page: 'boot',
    label: 'Boot mode',
    values: ['uefi', 'legacy'],
    format: (v) => (v === 'uefi' ? 'UEFI only' : 'Legacy (CSM)'),
    help: 'Modern operating systems on GPT disks boot in UEFI mode only.',
  },
  ...(['boot1', 'boot2', 'boot3'] as const).map((key, i): BiosOption => ({
    key,
    page: 'boot',
    label: `Boot option #${i + 1}`,
    values: ['drive', 'usb', 'network', 'disabled'],
    format: bootLabel,
    help: 'Order in which the firmware tries boot devices.',
  })),
];

export const BIOS_KEYS: readonly BiosKey[] = BIOS_OPTIONS.map((o) => o.key);

export function biosOption(key: BiosKey): BiosOption {
  const o = BIOS_OPTIONS.find((x) => x.key === key);
  if (!o) throw new Error(`Unknown BIOS key ${key}`);
  return o;
}

/** Validates an untrusted setting change. Returns the normalised value or null. */
export function validateBiosValue(key: string, value: unknown): string | number | null {
  const o = BIOS_OPTIONS.find((x) => x.key === key);
  if (!o) return null;
  for (const v of o.values) {
    if (typeof v === 'number' && typeof value === 'number' && Math.abs(v - value) < 1e-6) return v;
    if (v === value) return v;
  }
  return null;
}

export function bootOrder(b: BiosSettings): BootEntry[] {
  return [b.boot1, b.boot2, b.boot3].filter((e) => e !== 'disabled');
}
