import type { RamSpec } from '../../types/hardware';
import { analyseMemory } from '../../workstation/memory';
import type { Workstation } from '../../workstation/state';
import type { FaultTemplate, RepairGoal } from '../types';
import { has, modelOf, placeAt, seated, spareOf, standardSlot } from '../helpers';

const STICKS = ['ram-1', 'ram-2'] as const;

function ramKit(ws: Workstation): RamSpec | undefined {
  return ws.build.config.components.find((c): c is RamSpec => c.id === 'ram-1' && c.kind === 'ram');
}

function dualChannel(ws: Workstation): boolean {
  return analyseMemory(ws).channelMode === 'dual';
}

/** Memory meets the order: rated speed reached and stable. */
function memoryAtSpec(ws: Workstation): boolean {
  const m = analyseMemory(ws);
  return !m.trainingFails && m.stable && m.mtps >= ws.rules.spec.memoryMtps;
}

type LayoutParams = { layout: 'a1a2' | 'b1b2' };

export const ramWrongSlots: FaultTemplate<LayoutParams> = {
  id: 'ram-wrong-slots',
  category: 'memory',
  weight: 1,
  scoring: { points: 120 },
  variants: ({ config }) =>
    has(config, 'ram-1') && has(config, 'ram-2')
      ? [
          { params: { layout: 'a1a2' }, difficulty: 'intermediate' },
          { params: { layout: 'b1b2' }, difficulty: 'intermediate' },
        ]
      : [],
  touches: () => [...STICKS],
  apply: (ws, p) => {
    const [s1, s2] = p.layout === 'a1a2' ? ['dimm-a1', 'dimm-a2'] : ['dimm-b1', 'dimm-b2'];
    placeAt(ws.build, 'ram-1', null);
    placeAt(ws.build, 'ram-2', null);
    placeAt(ws.build, 'ram-1', s1);
    placeAt(ws.build, 'ram-2', s2);
  },
  isResolved: (ws) => dualChannel(ws),
  solution: () => [
    { kind: 'remove', componentId: 'ram-1' },
    { kind: 'remove', componentId: 'ram-2' },
    { kind: 'install', componentId: 'ram-1', slotId: 'dimm-a2' },
    { kind: 'install', componentId: 'ram-2', slotId: 'dimm-b2' },
  ],
  describe: (p) => ({
    title: 'Memory in the wrong slots (single channel)',
    symptoms: ['The PC works, but memory runs in single-channel mode — noticeably slower.'],
    evidence: [
      {
        source: 'visual',
        text: `Both modules sit in channel ${p.layout === 'a1a2' ? 'A (A1 + A2)' : 'B (B1 + B2)'}.`,
      },
      { source: 'bios', text: 'Setup reports "Single channel".' },
      { source: 'burn-in', text: 'Dual-channel check fails.' },
    ],
    explanation:
      'Each memory channel has two slots. Two modules in the same channel share one 64-bit bus; one module per channel doubles the bandwidth. The board manual recommends A2 + B2 for two modules.',
    method: 'Check the slot labels on the board (or the manual) and populate A2 and B2 first.',
  }),
};

type StickParams = { stick: string; spare: string };

function replaceGoals(p: StickParams): RepairGoal[] {
  return [
    { kind: 'remove', componentId: p.stick },
    { kind: 'install', componentId: p.spare, slotId: standardSlot(p.stick) },
  ];
}

export const ramDead: FaultTemplate<StickParams> = {
  id: 'ram-dead',
  category: 'memory',
  weight: 1,
  scoring: { points: 180 },
  variants: ({ config }) =>
    STICKS.filter((s) => has(config, s)).map((stick) => ({
      params: { stick, spare: `spare-${stick}` },
      difficulty: 'intermediate',
    })),
  touches: (p) => [p.stick, p.spare],
  spares: (p, { config }) => [spareOf(config, p.stick, p.spare)],
  apply: (ws, p) => {
    ws.hidden.health[p.stick] = 'dead';
  },
  isResolved: (ws, p) => ws.build.location[p.stick] == null,
  solution: replaceGoals,
  describe: (p, config) => ({
    title: `Faulty memory module (${modelOf(config, p.stick)})`,
    symptoms: [
      'Fans spin but there is no picture. The DRAM debug LED stays lit with 1 long + 2 short beeps.',
    ],
    evidence: [
      { source: 'qled', text: 'DRAM Q-LED, 1 long + 2 short beeps.' },
      { source: 'visual', text: 'Both modules look correctly installed.' },
    ],
    explanation:
      'One failed module stops memory training for the whole system, even when the other module is good. It looks exactly like a working stick.',
    method:
      'Reseat first. If the DRAM LED stays on, boot with one module at a time (in A2) to find the bad one, then replace it with the spare.',
  }),
};

export const ramUnstable: FaultTemplate<StickParams> = {
  id: 'ram-unstable',
  category: 'memory',
  weight: 0.7,
  scoring: { points: 220 },
  variants: ({ config }) =>
    STICKS.filter((s) => has(config, s)).map((stick) => ({
      params: { stick, spare: `spare-${stick}` },
      difficulty: 'advanced',
    })),
  touches: (p) => [p.stick, p.spare],
  spares: (p, { config }) => [spareOf(config, p.stick, p.spare)],
  apply: (ws, p) => {
    ws.hidden.health[p.stick] = 'unstable';
  },
  isResolved: (ws, p) => ws.build.location[p.stick] == null,
  solution: replaceGoals,
  describe: () => ({
    title: 'Memory module with intermittent errors',
    symptoms: ['The PC boots, then crashes under load with MEMORY_MANAGEMENT.'],
    evidence: [
      { source: 'burn-in', text: 'Memory stress test crashes the system.' },
      { source: 'memtest', text: 'Memory test reports errors on one DIMM only.' },
    ],
    explanation:
      'Some failing modules pass POST and only corrupt data under load. Because the errors follow the module, a memory test that reports per-slot results identifies it.',
    method:
      'Run the firmware memory test. Errors on one DIMM = bad module; errors on every DIMM = settings (speed/voltage).',
  }),
};

type MissingParams = { sticks: string };

export const ramMissing: FaultTemplate<MissingParams> = {
  id: 'ram-missing',
  category: 'memory',
  weight: 0.9,
  scoring: { points: 70 },
  variants: ({ config }) =>
    has(config, 'ram-1') && has(config, 'ram-2')
      ? [
          { params: { sticks: 'ram-2' }, difficulty: 'beginner' },
          { params: { sticks: 'ram-1' }, difficulty: 'beginner' },
          { params: { sticks: 'ram-1,ram-2' }, difficulty: 'beginner' },
        ]
      : [],
  touches: (p) => p.sticks.split(','),
  apply: (ws, p) => {
    for (const s of p.sticks.split(',')) placeAt(ws.build, s, null);
  },
  isResolved: (ws, p) => p.sticks.split(',').every((s) => seated(ws, s)) && dualChannel(ws),
  solution: (p) =>
    p.sticks
      .split(',')
      .map((s) => ({ kind: 'install', componentId: s, slotId: standardSlot(s) }) as RepairGoal),
  describe: (p) => {
    const both = p.sticks.includes(',');
    return {
      title: both ? 'No memory installed' : 'Memory module missing',
      symptoms: [
        both
          ? 'Fans spin, no picture, DRAM LED and 1 long + 2 short beeps.'
          : 'The PC works but only has half the ordered memory, in single channel.',
      ],
      evidence: [
        { source: 'visual', text: 'Empty DIMM slot(s); the module is lying on the bench.' },
        {
          source: both ? 'qled' : 'bios',
          text: both ? 'DRAM Q-LED.' : 'Setup shows half the ordered capacity.',
        },
      ],
      explanation:
        'The system needs at least one module to POST, and one per channel for dual-channel bandwidth.',
      method: 'Compare installed capacity with the work order and install the modules in A2 + B2.',
    };
  },
};

export const memoryProfileDisabled: FaultTemplate<Record<string, never>> = {
  id: 'memory-profile-disabled',
  category: 'memory',
  weight: 0.9,
  groups: ['bios-memory'],
  scoring: { points: 110 },
  variants: () => [{ params: {}, difficulty: 'intermediate' }],
  touches: () => ['bios:memory'],
  apply: (ws) => {
    ws.hidden.bios.memoryProfile = 'auto';
  },
  isResolved: memoryAtSpec,
  solution: () => [{ kind: 'bios', key: 'memoryProfile', value: 'expo' }],
  describe: (_p, config) => ({
    title: 'Memory profile (EXPO) not enabled',
    symptoms: ['Everything works, but memory runs at the slow DDR5-4800 default instead of its rated speed.'],
    evidence: [
      { source: 'bios', text: 'Setup shows DDR5-4800 with Memory profile: Auto.' },
      { source: 'burn-in', text: 'Memory speed check fails.' },
    ],
    explanation: `Memory boots at the JEDEC standard speed until a profile is enabled. The ${modelOf(config, 'ram-1')} kit is only rated for its advertised speed with EXPO.`,
    method: 'Enter setup and enable the EXPO profile; verify the reported speed after saving.',
  }),
};

type OcParams = { mtps: number };

export const memoryOverclockFailed: FaultTemplate<OcParams> = {
  id: 'memory-oc-failed',
  category: 'memory',
  weight: 0.7,
  groups: ['bios-memory'],
  scoring: { points: 200 },
  variants: ({ base }) => {
    const kit = ramKit(base);
    if (!kit) return [];
    const out = [];
    for (let m = kit.speedMtps + 400; m <= 7600; m += 200)
      out.push({ params: { mtps: m }, difficulty: 'advanced' as const });
    return out;
  },
  touches: () => ['bios:memory'],
  apply: (ws, p) => {
    const kit = ramKit(ws);
    ws.hidden.bios.memoryProfile = 'manual';
    ws.hidden.bios.manualMtps = p.mtps;
    ws.hidden.bios.dramVoltage = kit?.voltage ?? 1.35;
  },
  isResolved: memoryAtSpec,
  solution: () => [{ kind: 'clear-cmos' }, { kind: 'bios', key: 'memoryProfile', value: 'expo' }],
  describe: (p) => ({
    title: 'Failed memory overclock in CMOS',
    symptoms: ['Fans spin, no picture, DRAM LED — even with known-good memory.'],
    evidence: [
      { source: 'qled', text: 'DRAM Q-LED with every module, in every slot.' },
      { source: 'visual', text: 'Modules are correctly installed.' },
    ],
    explanation: `Someone set DDR5-${p.mtps} manually. That is beyond what the kit can train at, so POST stops at memory training and setup cannot be reached.`,
    method:
      'When memory checks out but DRAM training still fails, suspect settings: clear CMOS (jumper or battery) to restore defaults, then re-enable the correct profile.',
  }),
};

type VoltParams = { voltage: number };

export const memoryVoltageLow: FaultTemplate<VoltParams> = {
  id: 'memory-voltage-low',
  category: 'memory',
  weight: 0.6,
  groups: ['bios-memory'],
  scoring: { points: 240 },
  variants: ({ base }) => {
    const kit = ramKit(base);
    if (!kit) return [];
    return [1.1, 1.15]
      .filter((v) => v < kit.voltage - 0.1)
      .map((voltage) => ({ params: { voltage }, difficulty: 'expert' as const }));
  },
  touches: () => ['bios:memory'],
  apply: (ws, p) => {
    const kit = ramKit(ws);
    ws.hidden.bios.memoryProfile = 'manual';
    ws.hidden.bios.manualMtps = kit?.speedMtps ?? 6000;
    ws.hidden.bios.dramVoltage = p.voltage;
  },
  isResolved: memoryAtSpec,
  solution: () => [{ kind: 'bios', key: 'memoryProfile', value: 'expo' }],
  describe: (p) => ({
    title: 'DRAM voltage too low for the configured speed',
    symptoms: ['Boots normally, then crashes with MEMORY_MANAGEMENT under load.'],
    evidence: [
      { source: 'bios', text: `Manual DDR5 speed at ${p.voltage.toFixed(2)} V.` },
      { source: 'memtest', text: 'Errors on every DIMM, not just one.' },
    ],
    explanation:
      'High memory speeds need the profile voltage. Under-volted memory passes training but corrupts data under load. Errors on all modules point to a setting, not a bad stick.',
    method:
      'Compare the configured speed/voltage with the kit label; load the EXPO profile instead of manual values.',
  }),
};
