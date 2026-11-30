import { bootOrder } from '../../workstation/bios';
import type { FaultTemplate } from '../types';
import { has, modelOf, placeAt, seatedIn, spareOf } from '../helpers';

type None = Record<string, never>;

export const coolerNoPaste: FaultTemplate<None> = {
  id: 'cooler-no-paste',
  category: 'cooling',
  weight: 0.9,
  scoring: { points: 160 },
  variants: ({ config }) => (has(config, 'cooler') ? [{ params: {}, difficulty: 'intermediate' }] : []),
  touches: () => ['paste'],
  apply: (ws) => {
    ws.hidden.paste = false;
  },
  isResolved: (ws) => ws.hidden.paste,
  solution: () => [{ kind: 'paste' }],
  describe: () => ({
    title: 'No thermal paste between CPU and cooler',
    symptoms: ['Idle temperatures are high and the PC throttles or shuts down under load.'],
    evidence: [
      {
        source: 'bios',
        text: 'CPU temperature 60–70 °C while idle in setup, with the fan spinning normally.',
      },
      { source: 'burn-in', text: 'CPU load test overheats.' },
      { source: 'visual', text: 'With the cooler removed, the CPU heat spreader is bare metal.' },
    ],
    explanation:
      'Metal surfaces are never perfectly flat. Thermal paste fills the microscopic air gaps between the CPU and the cold plate; without it heat transfer is poor even with a good cooler.',
    method:
      'High temperature with a spinning fan points at contact: remove the cooler, clean, apply a pea-sized amount of paste and remount evenly.',
  }),
};

export const coolerFanWrongHeader: FaultTemplate<None> = {
  id: 'cooler-fan-wrong-header',
  category: 'cooling',
  weight: 0.9,
  scoring: { points: 120 },
  variants: ({ config }) => (has(config, 'cooler-fan') ? [{ params: {}, difficulty: 'intermediate' }] : []),
  touches: () => ['cooler-fan'],
  apply: (ws) => placeAt(ws.build, 'cooler-fan', 'sys-fan-1'),
  isResolved: (ws) => seatedIn(ws, 'cooler-fan', 'cpu-fan'),
  solution: () => [{ kind: 'install', componentId: 'cooler-fan', slotId: 'cpu-fan' }],
  describe: () => ({
    title: 'CPU cooler fan on the wrong header',
    symptoms: ['"CPU Fan Error!" at every start, although the cooler fan visibly spins.'],
    evidence: [
      { source: 'screen', text: 'CPU Fan Error! Press F1 to continue.' },
      { source: 'bios', text: 'CPU fan N/A, SYS_FAN1 shows ~1200 RPM.' },
      { source: 'visual', text: 'The cooler lead goes to SYS_FAN1 at the bottom of the board.' },
    ],
    explanation:
      'The board only monitors (and protects) the CPU through the CPU_FAN header. A cooler on a system-fan header runs on the case fan curve and the firmware cannot see it.',
    method: 'Trace the cooler lead to its header and compare with the silkscreen. Move it to CPU_FAN.',
  }),
};

export const coolerMissing: FaultTemplate<None> = {
  id: 'cooler-missing',
  category: 'cpu',
  weight: 0.7,
  scoring: { points: 90 },
  variants: ({ config }) =>
    has(config, 'cooler') && has(config, 'cooler-fan') ? [{ params: {}, difficulty: 'beginner' }] : [],
  touches: () => ['cooler', 'cooler-fan'],
  apply: (ws) => {
    placeAt(ws.build, 'cooler-fan', null);
    placeAt(ws.build, 'cooler', null);
  },
  isResolved: (ws) => seatedIn(ws, 'cooler', 'cooler-mount') && seatedIn(ws, 'cooler-fan', 'cpu-fan'),
  solution: () => [
    { kind: 'install', componentId: 'cooler', slotId: 'cooler-mount' },
    { kind: 'install', componentId: 'cooler-fan', slotId: 'cpu-fan' },
  ],
  describe: () => ({
    title: 'CPU cooler not installed',
    symptoms: ['The PC turns on and switches itself off again after a few seconds.'],
    evidence: [
      { source: 'visual', text: 'The CPU socket area is bare; the cooler is on the bench.' },
      { source: 'fan-sound', text: 'No cooler fan noise.' },
    ],
    explanation:
      'Without a heatsink a modern CPU reaches its thermal trip point within seconds and the board cuts power to protect it.',
    method:
      'A PC that powers off by itself a few seconds after start-up: check CPU cooling before anything else.',
  }),
};

export const gpuWrongSlot: FaultTemplate<None> = {
  id: 'gpu-wrong-slot',
  category: 'gpu',
  weight: 0.8,
  scoring: { points: 130 },
  variants: ({ config }) => (has(config, 'gpu') ? [{ params: {}, difficulty: 'intermediate' }] : []),
  touches: () => ['gpu'],
  apply: (ws) => {
    // The power cable stays attached to the card; only the slot changes.
    const b = ws.build;
    b.occupancy['pcie-1'] = null;
    b.occupancy['pcie-2'] = 'gpu';
    b.location['gpu'] = 'pcie-2';
  },
  isResolved: (ws) => seatedIn(ws, 'gpu', 'pcie-1'),
  solution: () => [{ kind: 'install', componentId: 'gpu', slotId: 'pcie-1' }],
  describe: () => ({
    title: 'Graphics card in the secondary x16 slot',
    symptoms: ['Everything works, but graphics performance is far lower than it should be.'],
    evidence: [
      { source: 'visual', text: 'The card sits in PCIEX16_2 (the lower slot).' },
      { source: 'burn-in', text: 'Graphics link reports PCIe x4.' },
    ],
    explanation:
      'Only the top x16 slot is wired to the CPU with 16 lanes. The lower full-length slot is electrically x4 from the chipset.',
    method: 'Check the manual for slot lane wiring; install the GPU in the primary slot closest to the CPU.',
  }),
};

type SpareParams = { spare: string };

export const gpuDead: FaultTemplate<SpareParams> = {
  id: 'gpu-dead',
  category: 'gpu',
  weight: 0.6,
  scoring: { points: 220 },
  variants: ({ config }) =>
    has(config, 'gpu') ? [{ params: { spare: 'spare-gpu' }, difficulty: 'advanced' }] : [],
  touches: (p) => ['gpu', 'cable-pcie8', p.spare],
  spares: (p, { config }) => [spareOf(config, 'gpu', p.spare)],
  apply: (ws) => {
    ws.hidden.health['gpu'] = 'dead';
  },
  isResolved: (ws) => ws.build.location['gpu'] == null,
  solution: (p) => [
    { kind: 'remove', componentId: 'gpu' },
    { kind: 'install', componentId: p.spare, slotId: 'pcie-1' },
    { kind: 'install', componentId: 'cable-pcie8', slotId: `${p.spare}:pcie8-1` },
  ],
  describe: () => ({
    title: 'Failed graphics card',
    symptoms: [
      'No picture: VGA debug LED and 1 long + 3 short beeps, although the card is seated and powered.',
    ],
    evidence: [
      { source: 'qled', text: 'VGA Q-LED.' },
      { source: 'fan-sound', text: 'The GPU fans never start.' },
      { source: 'visual', text: 'Card seated, power cable latched.' },
    ],
    explanation:
      'When seating and power are verified and the board still reports VGA, the card itself is the suspect.',
    method: 'Rule out seating and power first, then swap in a known-good card.',
  }),
};

type DriveParams = { spare: string };

const driveDesc = {
  dead: {
    title: 'Failed system SSD',
    symptoms: ['POST completes but the PC cannot find a boot device.'],
    evidence: [
      { source: 'bios' as const, text: 'Setup lists no storage device on M2_1.' },
      { source: 'qled' as const, text: 'BOOT Q-LED, "Reboot and Select proper Boot device".' },
    ],
    explanation:
      'A drive that is seated but does not appear in setup at all has failed (or is not making contact).',
    method: 'Check seating and the M.2 screw, confirm in setup, then replace with the cloned spare drive.',
  },
  unstable: {
    title: 'System SSD with media errors',
    symptoms: ['Windows starts, then crashes with INACCESSIBLE_BOOT_DEVICE.'],
    evidence: [
      { source: 'storage-test' as const, text: 'SMART: critical warning, media errors.' },
      { source: 'burn-in' as const, text: 'Storage test fails.' },
    ],
    explanation:
      'A failing SSD can still be detected but returns read errors. SMART data records the media errors.',
    method:
      'Run the drive self-test / read SMART. A critical warning means replace the drive and restore from backup.',
  },
};

function driveFault(
  id: string,
  health: 'dead' | 'unstable',
  difficulty: 'advanced' | 'expert',
  weight: number,
): FaultTemplate<DriveParams> {
  return {
    id,
    category: 'storage',
    weight,
    scoring: { points: health === 'dead' ? 170 : 230 },
    variants: ({ config }) => (has(config, 'nvme') ? [{ params: { spare: 'spare-nvme' }, difficulty }] : []),
    touches: (p) => ['nvme', p.spare],
    spares: (p, { config }) => [spareOf(config, 'nvme', p.spare)],
    apply: (ws) => {
      ws.hidden.health['nvme'] = health;
    },
    isResolved: (ws) => ws.build.location['nvme'] == null,
    solution: (p) => [
      { kind: 'remove', componentId: 'nvme' },
      { kind: 'install', componentId: p.spare, slotId: 'm2-1' },
    ],
    describe: () => driveDesc[health],
  };
}

export const nvmeDead = driveFault('nvme-dead', 'dead', 'advanced', 0.6);
export const nvmeUnstable = driveFault('nvme-unstable', 'unstable', 'expert', 0.5);

export const nvmeMissing: FaultTemplate<None> = {
  id: 'nvme-missing',
  category: 'storage',
  weight: 0.7,
  scoring: { points: 70 },
  variants: ({ config }) => (has(config, 'nvme') ? [{ params: {}, difficulty: 'beginner' }] : []),
  touches: () => ['nvme'],
  apply: (ws) => placeAt(ws.build, 'nvme', null),
  isResolved: (ws) => seatedIn(ws, 'nvme', 'm2-1'),
  solution: () => [{ kind: 'install', componentId: 'nvme', slotId: 'm2-1' }],
  describe: (_p, config) => ({
    title: 'System drive not installed',
    symptoms: ['"Reboot and Select proper Boot device" after POST.'],
    evidence: [
      { source: 'visual', text: `The M2_1 slot is empty; the ${modelOf(config, 'nvme')} is on the bench.` },
      { source: 'bios', text: 'No storage device listed.' },
    ],
    explanation:
      'POST does not need storage, so the PC gets all the way to the boot stage and then finds nothing to boot.',
    method:
      'BOOT LED / boot device message: check the drive is installed and detected before touching boot settings.',
  }),
};

type OrderParams = { first: 'network' | 'usb' };

export const bootOrderWrong: FaultTemplate<OrderParams> = {
  id: 'boot-order-wrong',
  category: 'os',
  weight: 0.9,
  groups: ['bios-boot'],
  scoring: { points: 110 },
  variants: () => [
    { params: { first: 'network' }, difficulty: 'intermediate' },
    { params: { first: 'usb' }, difficulty: 'intermediate' },
  ],
  touches: () => ['bios:boot-order'],
  apply: (ws, p) => {
    const b = ws.hidden.bios;
    b.boot1 = p.first;
    b.boot2 = p.first === 'network' ? 'usb' : 'network';
    b.boot3 = 'disabled';
  },
  isResolved: (ws) => bootOrder(ws.hidden.bios).includes('drive'),
  solution: () => [{ kind: 'bios', key: 'boot1', value: 'drive' }],
  describe: () => ({
    title: 'System drive removed from the boot order',
    symptoms: ['The drive is detected, but the PC tries the network/USB and then reports no boot device.'],
    evidence: [
      { source: 'screen', text: 'PXE messages or "Reboot and Select proper Boot device".' },
      { source: 'bios', text: 'The drive is listed under storage but not in any boot option.' },
    ],
    explanation:
      'The firmware only tries the devices listed in the boot order. A detected drive that is not listed is never booted.',
    method: 'If setup sees the drive, check the boot order and put the system drive first.',
  }),
};

export const legacyBootMode: FaultTemplate<None> = {
  id: 'legacy-boot-mode',
  category: 'os',
  weight: 0.7,
  groups: ['bios-boot'],
  scoring: { points: 170 },
  variants: () => [{ params: {}, difficulty: 'advanced' }],
  touches: () => ['bios:boot-mode'],
  apply: (ws) => {
    ws.hidden.bios.bootMode = 'legacy';
  },
  isResolved: (ws) => ws.hidden.bios.bootMode === 'uefi',
  solution: () => [{ kind: 'bios', key: 'bootMode', value: 'uefi' }],
  describe: () => ({
    title: 'Firmware set to Legacy (CSM) boot',
    symptoms: ['The drive is detected and first in the boot order, yet the PC reports no boot device.'],
    evidence: [{ source: 'bios', text: 'Boot mode: Legacy (CSM).' }],
    explanation:
      'The operating system was installed in UEFI mode on a GPT disk. In Legacy/CSM mode the firmware looks for an MBR boot sector that does not exist.',
    method: 'Drive detected + correct order + still no boot: check the boot mode (UEFI vs CSM).',
  }),
};

export const ALL_COOLING_GPU_STORAGE = [
  coolerNoPaste,
  coolerFanWrongHeader,
  coolerMissing,
  gpuWrongSlot,
  gpuDead,
  nvmeDead,
  nvmeUnstable,
  nvmeMissing,
  bootOrderWrong,
  legacyBootMode,
];
