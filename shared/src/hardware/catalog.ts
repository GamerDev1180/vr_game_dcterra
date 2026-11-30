import type {
  CableSpec,
  ComponentSpec,
  CoolerSpec,
  CpuSpec,
  GpuSpec,
  HardwareConfig,
  MotherboardSpec,
  PsuSpec,
  RamSpec,
  SlotSpec,
  StorageSpec,
} from '../types/hardware';

/**
 * Part catalog. Brands are fictional on purpose (no trademarks in assets or text).
 *
 * Two kinds of configuration are built from it:
 *  - `createWorkbenchConfig()`: the build-from-scratch sandbox (every part loose).
 *  - `createStandardPc(variant)`: an assembled AM5 PC that the case generator
 *    breaks in controlled ways. The variant picks RAM kit, GPU and SSD models so
 *    rounds do not always show the same parts.
 */

export function createAm5Motherboard(id = 'mb'): MotherboardSpec {
  const slots: SlotSpec[] = [
    { id: 'cpu-socket', kind: 'cpu-socket', label: 'SOCKET AM5', socket: 'AM5' },
    {
      id: 'cooler-mount',
      kind: 'cooler-mount',
      label: 'CPU COOLER MOUNT',
      socket: 'AM5',
      requiresSlotOccupied: 'cpu-socket',
    },
    { id: 'dimm-a1', kind: 'dimm', label: 'DDR5_A1', memoryType: 'DDR5' },
    { id: 'dimm-a2', kind: 'dimm', label: 'DDR5_A2', memoryType: 'DDR5' },
    { id: 'dimm-b1', kind: 'dimm', label: 'DDR5_B1', memoryType: 'DDR5' },
    { id: 'dimm-b2', kind: 'dimm', label: 'DDR5_B2', memoryType: 'DDR5' },
    { id: 'pcie-1', kind: 'pcie-x16', label: 'PCIEX16_1' },
    { id: 'pcie-2', kind: 'pcie-x16', label: 'PCIEX16_2' },
    { id: 'm2-1', kind: 'm2', label: 'M2_1' },
    { id: 'atx24', kind: 'connector', label: 'ATX_PWR', connector: 'atx24' },
    { id: 'eps8', kind: 'connector', label: 'CPU_PWR1', connector: 'eps8' },
    { id: 'cpu-fan', kind: 'connector', label: 'CPU_FAN', connector: 'fan4' },
    { id: 'sys-fan-1', kind: 'connector', label: 'SYS_FAN1', connector: 'fan4' },
    { id: 'f-panel', kind: 'connector', label: 'F_PANEL', connector: 'front-panel' },
  ];
  return {
    id,
    model: 'Vortex B650-A Pro',
    formFactor: 'ATX',
    socket: 'AM5',
    memoryType: 'DDR5',
    slots,
  };
}

/** Memory channel of each DIMM slot. A2 + B2 is the recommended two-stick layout. */
export const DIMM_CHANNEL: Record<string, 'A' | 'B'> = {
  'dimm-a1': 'A',
  'dimm-a2': 'A',
  'dimm-b1': 'B',
  'dimm-b2': 'B',
};

export const RAM_KITS = [
  { key: 'k6000', model: 'Kestrel 16 GB DDR5-6000 CL30', capacityGb: 16, speedMtps: 6000, voltage: 1.35 },
  {
    key: 'k5600',
    model: 'Kestrel Blue 16 GB DDR5-5600 CL36',
    capacityGb: 16,
    speedMtps: 5600,
    voltage: 1.25,
  },
  {
    key: 'k6400',
    model: 'Kestrel Ultra 24 GB DDR5-6400 CL32',
    capacityGb: 24,
    speedMtps: 6400,
    voltage: 1.4,
  },
] as const;

export const GPU_MODELS = [
  { key: 'rx7700', model: 'Nova RX 7700 12 GB', lengthMm: 300, tdpW: 245 },
  { key: 'rx7600', model: 'Nova RX 7600 8 GB', lengthMm: 270, tdpW: 165 },
] as const;

export const NVME_MODELS = [
  { key: 'sb1', model: 'Swiftbyte 1 TB NVMe', capacityGb: 1000 },
  { key: 'sb2', model: 'Swiftbyte Pro 2 TB NVMe', capacityGb: 2000 },
] as const;

export type RamKitKey = (typeof RAM_KITS)[number]['key'];
export type GpuKey = (typeof GPU_MODELS)[number]['key'];
export type NvmeKey = (typeof NVME_MODELS)[number]['key'];

export const PARTS = {
  cpuAm5: (id = 'cpu'): CpuSpec => ({
    id,
    kind: 'cpu',
    model: 'Arion R7 7700F',
    socket: 'AM5',
    cores: 8,
    baseClockMhz: 3800,
    tdpW: 65,
    memoryType: 'DDR5',
    integratedGraphics: false,
  }),
  cpuLga1700: (id = 'cpu-intel'): CpuSpec => ({
    id,
    kind: 'cpu',
    model: 'Corex i5-13400F',
    socket: 'LGA1700',
    cores: 10,
    baseClockMhz: 2500,
    tdpW: 65,
    memoryType: 'DDR5',
    integratedGraphics: false,
  }),
  towerCooler: (id = 'cooler'): CoolerSpec => ({
    id,
    kind: 'cooler',
    model: 'FrostPeak 120 Tower',
    style: 'tower',
    sockets: ['AM5', 'AM4', 'LGA1700'],
    heightMm: 155,
    maxTdpW: 180,
  }),
  ram: (id: string, kit: RamKitKey = 'k6000'): RamSpec => {
    const k = RAM_KITS.find((x) => x.key === kit) ?? RAM_KITS[0];
    return {
      id,
      kind: 'ram',
      model: k.model,
      memoryType: 'DDR5',
      capacityGb: k.capacityGb,
      speedMtps: k.speedMtps,
      voltage: k.voltage,
      jedecMtps: 4800,
    };
  },
  ddr5: (id: string): RamSpec => PARTS.ram(id, 'k6000'),
  ddr4: (id: string): RamSpec => ({
    id,
    kind: 'ram',
    model: 'Kestrel 8 GB DDR4-3200',
    memoryType: 'DDR4',
    capacityGb: 8,
    speedMtps: 3200,
    voltage: 1.35,
    jedecMtps: 2133,
  }),
  gpu: (id = 'gpu', key: GpuKey = 'rx7700'): GpuSpec => {
    const g = GPU_MODELS.find((x) => x.key === key) ?? GPU_MODELS[0];
    return {
      id,
      kind: 'gpu',
      model: g.model,
      lengthMm: g.lengthMm,
      slotWidth: 2.5,
      powerConnectors: 1,
      tdpW: g.tdpW,
    };
  },
  nvme: (id = 'nvme', key: NvmeKey = 'sb1'): StorageSpec => {
    const n = NVME_MODELS.find((x) => x.key === key) ?? NVME_MODELS[0];
    return { id, kind: 'nvme', model: n.model, capacityGb: n.capacityGb, bootable: true };
  },
  cable: (id: string, connector: CableSpec['connector'], model: string): CableSpec => ({
    id,
    kind: 'cable',
    connector,
    model,
    origin: `psu:${connector}`,
  }),
  coolerFanLead: (coolerId = 'cooler', id = 'cooler-fan'): CableSpec => ({
    id,
    kind: 'cable',
    connector: 'fan4',
    model: 'Cooler fan lead (4-pin PWM)',
    origin: `${coolerId}:fan`,
    hostComponentId: coolerId,
  }),
  frontPanel: (id = 'cable-fpanel'): CableSpec => ({
    id,
    kind: 'cable',
    connector: 'front-panel',
    model: 'Front-panel connector (PWR SW · RESET · LEDs)',
    origin: 'case:front-io',
  }),
} as const;

export function createPsu(id = 'psu'): PsuSpec {
  return { id, model: 'Voltis 750 W Gold Modular', wattage: 750, modular: true };
}

/** Slots carried by a component rather than the board (GPU power inputs). */
export function slotsHostedBy(component: ComponentSpec): SlotSpec[] {
  if (component.kind === 'gpu') {
    return Array.from({ length: component.powerConnectors }, (_, i) => ({
      id: `${component.id}:pcie8-${i + 1}`,
      kind: 'connector' as const,
      label: `PCIe 8-pin #${i + 1}`,
      hostComponentId: component.id,
      connector: 'pcie8' as const,
    }));
  }
  return [];
}

const PSU_CABLES = (): CableSpec[] => [
  PARTS.cable('cable-atx24', 'atx24', '24-pin ATX cable'),
  PARTS.cable('cable-eps8', 'eps8', '8-pin EPS CPU cable'),
  PARTS.cable('cable-pcie8', 'pcie8', '8-pin PCIe GPU cable'),
];

/** Sandbox workbench: a disassembled AM5 PC plus spare (partly incompatible) parts. */
export function createWorkbenchConfig(): HardwareConfig {
  return {
    motherboard: createAm5Motherboard(),
    psu: createPsu(),
    components: [
      PARTS.cpuAm5('cpu'),
      PARTS.towerCooler('cooler'),
      PARTS.coolerFanLead('cooler'),
      PARTS.ddr5('ram-1'),
      PARTS.ddr5('ram-2'),
      PARTS.gpu('gpu'),
      PARTS.nvme('nvme'),
      ...PSU_CABLES(),
      PARTS.frontPanel(),
      // Spare shelf parts that must be rejected by the compatibility rules.
      PARTS.ddr4('ram-ddr4'),
      PARTS.cpuLga1700('cpu-intel'),
    ],
  };
}

export interface HardwareVariant {
  ramKit: RamKitKey;
  gpu: GpuKey;
  nvme: NvmeKey;
}

export const DEFAULT_VARIANT: HardwareVariant = { ramKit: 'k6000', gpu: 'rx7700', nvme: 'sb1' };

/** The assembled competition PC (before faults). Spares are appended by the case generator. */
export function createStandardPc(variant: HardwareVariant = DEFAULT_VARIANT): HardwareConfig {
  return {
    motherboard: createAm5Motherboard(),
    psu: createPsu(),
    components: [
      PARTS.cpuAm5('cpu'),
      PARTS.towerCooler('cooler'),
      PARTS.coolerFanLead('cooler'),
      PARTS.ram('ram-1', variant.ramKit),
      PARTS.ram('ram-2', variant.ramKit),
      PARTS.gpu('gpu', variant.gpu),
      PARTS.nvme('nvme', variant.nvme),
      ...PSU_CABLES(),
      PARTS.frontPanel(),
    ],
  };
}

/**
 * Where every part of the standard PC goes when it is correctly assembled, in a
 * valid install order (CPU before cooler, GPU before its power cable…).
 */
export const STANDARD_ASSEMBLY: ReadonlyArray<readonly [componentId: string, slotId: string]> = [
  ['cpu', 'cpu-socket'],
  ['cooler', 'cooler-mount'],
  ['cooler-fan', 'cpu-fan'],
  ['ram-1', 'dimm-a2'],
  ['ram-2', 'dimm-b2'],
  ['nvme', 'm2-1'],
  ['gpu', 'pcie-1'],
  ['cable-pcie8', 'gpu:pcie8-1'],
  ['cable-atx24', 'atx24'],
  ['cable-eps8', 'eps8'],
  ['cable-fpanel', 'f-panel'],
];
