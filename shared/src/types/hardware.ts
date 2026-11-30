/**
 * Shared hardware vocabulary. Used by the client (rendering + interaction),
 * the server (authoritative validation) and the case generator (later phases).
 *
 * Units: millimetres for physical dimensions, watts for power.
 */

export type CpuSocket = 'AM5' | 'AM4' | 'LGA1700' | 'LGA1851';
export type MemoryType = 'DDR4' | 'DDR5';
export type FormFactor = 'ATX' | 'mATX' | 'ITX';

/** Physical connector families. A plug only mates with a receptacle of the same family. */
export type ConnectorType =
  | 'atx24' // 24-pin ATX main power
  | 'eps8' // 8-pin EPS12V CPU power
  | 'pcie8' // 8-pin PCIe GPU power
  | 'sata-power'
  | 'sata-data'
  | 'fan4' // 4-pin PWM fan header
  | 'front-panel';

export type ComponentKind = 'cpu' | 'cooler' | 'ram' | 'gpu' | 'nvme' | 'sata-ssd' | 'hdd' | 'cable';

export type SlotKind = 'cpu-socket' | 'cooler-mount' | 'dimm' | 'pcie-x16' | 'm2' | 'connector'; // any cable receptacle, refined by `connector`

interface ComponentBase {
  /** Instance id, unique inside one build (e.g. "ram-1"). */
  id: string;
  kind: ComponentKind;
  /** Display name shown to the player ("Corsair-style 16 GB DDR5-6000"). Fictional brands only. */
  model: string;
}

export interface CpuSpec extends ComponentBase {
  kind: 'cpu';
  socket: CpuSocket;
  cores: number;
  baseClockMhz: number;
  tdpW: number;
  memoryType: MemoryType;
  /** False for CPUs without integrated graphics: no GPU = no video at all. */
  integratedGraphics: boolean;
}

export interface CoolerSpec extends ComponentBase {
  kind: 'cooler';
  style: 'tower' | 'aio';
  sockets: CpuSocket[];
  heightMm: number;
  maxTdpW: number;
}

export interface RamSpec extends ComponentBase {
  kind: 'ram';
  memoryType: MemoryType;
  capacityGb: number;
  /** Rated (EXPO/XMP profile) speed. */
  speedMtps: number;
  /** Profile voltage the kit needs to be stable at its rated speed. */
  voltage: number;
  /** JEDEC fallback speed used when no profile is enabled. */
  jedecMtps: number;
}

export interface GpuSpec extends ComponentBase {
  kind: 'gpu';
  lengthMm: number;
  slotWidth: number;
  powerConnectors: number; // number of 8-pin PCIe inputs
  tdpW: number;
}

export interface StorageSpec extends ComponentBase {
  kind: 'nvme' | 'sata-ssd' | 'hdd';
  capacityGb: number;
  /** Whether this drive holds a bootable OS image. */
  bootable: boolean;
}

export interface CableSpec extends ComponentBase {
  kind: 'cable';
  connector: ConnectorType;
  /** Where the fixed end of the cable lives: "psu:atx24", "case:front-io", "cooler:fan". */
  origin: string;
  /**
   * Component the fixed end is attached to (the cooler's fan lead). The plug can only
   * reach a header while that component is installed, and the component cannot be
   * removed while its lead is still plugged in. Omitted = PSU or case.
   */
  hostComponentId?: string;
}

export type ComponentSpec = CpuSpec | CoolerSpec | RamSpec | GpuSpec | StorageSpec | CableSpec;

export interface SlotSpec {
  /** Unique slot id inside one build, e.g. "dimm-a2", "gpu-1:pcie8-1". */
  id: string;
  kind: SlotKind;
  /** Human label as silkscreened on the board ("DDR5_A2", "PCIEX16_1", "ATX_PWR"). */
  label: string;
  /** Component that physically carries this slot. Omitted = motherboard. */
  hostComponentId?: string;
  /** Slot that must be occupied before this one can be used (cooler mount needs a CPU). */
  requiresSlotOccupied?: string;
  socket?: CpuSocket;
  memoryType?: MemoryType;
  connector?: ConnectorType;
}

export interface MotherboardSpec {
  id: string;
  model: string;
  formFactor: FormFactor;
  socket: CpuSocket;
  memoryType: MemoryType;
  slots: SlotSpec[];
}

export interface PsuSpec {
  id: string;
  model: string;
  wattage: number;
  modular: boolean;
}

/** The full static description of one workstation PC (what parts exist). */
export interface HardwareConfig {
  motherboard: MotherboardSpec;
  psu: PsuSpec;
  components: ComponentSpec[];
}
