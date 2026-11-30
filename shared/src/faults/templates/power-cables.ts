import type { FaultTemplate, FaultVariant } from '../types';
import { has, modelOf, placeAt, seated, seatedIn, standardSlot } from '../helpers';

type CableParams = { cable: string };

const CABLE_INFO: Record<
  string,
  {
    difficulty: FaultVariant['difficulty'];
    symptom: string;
    explanation: string;
    method: string;
    evidence: string;
  }
> = {
  'cable-atx24': {
    difficulty: 'beginner',
    symptom: 'Pressing the power button does nothing. No fans, no lights, no board standby LED.',
    explanation:
      'The 24-pin ATX connector carries every main rail (+12 V, +5 V, +3.3 V) and the PS_ON signal to the motherboard. Without it the board cannot ask the PSU to switch on.',
    method:
      'Start from the wall: PSU switch, then the 24-pin and its latch. A board with no standby LED has no power at all; a PSU tester on the 24-pin proves the PSU itself is fine.',
    evidence: 'Standby LED on the board is off even with the PSU switched on.',
  },
  'cable-eps8': {
    difficulty: 'beginner',
    symptom: 'Fans spin, but there is no picture. The CPU debug LED stays lit.',
    explanation:
      'The CPU is powered from the 8-pin EPS12V connector through the VRMs at the top of the board. Without it the CPU never starts executing firmware.',
    method: 'A lit CPU Q-LED means: check EPS power at the top-left of the board, then CPU seating.',
    evidence: 'CPU Q-LED stays on; no beeps (the CPU never runs).',
  },
  'cable-pcie8': {
    difficulty: 'beginner',
    symptom: 'Fans spin, no picture, VGA debug LED lit and 1 long + 3 short beeps.',
    explanation:
      'A graphics card that draws more than 75 W needs its auxiliary PCIe power connectors. Without them the card refuses to initialise, and this CPU has no integrated graphics to fall back on.',
    method:
      'VGA LED + "1 long 3 short": check GPU power connectors, then GPU seating, then try a known-good card.',
    evidence: 'VGA Q-LED, 1 long + 3 short beeps.',
  },
  'cooler-fan': {
    difficulty: 'beginner',
    symptom: '"CPU Fan Error!" at POST, the cooler fan does not spin and the CPU runs very hot.',
    explanation:
      'The cooler fan lead must be plugged into a fan header to get power. Without airflow through the fins, the heatsink saturates and the CPU climbs toward its thermal limit.',
    method:
      'Look at the cooler fan with the PC on. In setup, the hardware monitor shows CPU fan N/A and a rising CPU temperature.',
    evidence: 'Cooler fan still; BIOS hardware monitor: CPU fan N/A.',
  },
  'cable-fpanel': {
    difficulty: 'intermediate',
    symptom: 'Nothing happens when the power button is pressed, but the board standby LED is on.',
    explanation:
      'The case power button is wired to the PWR_SW pins of the F_PANEL header. If that connector is missing, the board has standby power but never receives the "switch on" signal.',
    method:
      'Standby LED on + no response = the problem is between the button and the board. Check the F_PANEL header pinout (or briefly short PWR_SW with a screwdriver to prove it).',
    evidence: 'Board standby LED lit, PSU tester shows a healthy PSU, power button ignored.',
  },
};

export const cableUnplugged: FaultTemplate<CableParams> = {
  id: 'cable-unplugged',
  category: 'cables',
  weight: 1,
  maxPerCase: 2,
  scoring: { points: 100 },
  variants: ({ config }) =>
    Object.entries(CABLE_INFO)
      .filter(([cable]) => has(config, cable))
      .map(([cable, info]) => ({ params: { cable }, difficulty: info.difficulty })),
  touches: (p) => [p.cable],
  apply: (ws, p) => placeAt(ws.build, p.cable, null),
  isResolved: (ws, p) => seatedIn(ws, p.cable, standardSlot(p.cable)),
  solution: (p) => [{ kind: 'install', componentId: p.cable, slotId: standardSlot(p.cable) }],
  describe: (p, config) => {
    const info = CABLE_INFO[p.cable]!;
    return {
      title: `${modelOf(config, p.cable)} disconnected`,
      symptoms: [info.symptom],
      evidence: [
        { source: 'visual', text: 'The plug is hanging loose next to its header.' },
        { source: 'qled', text: info.evidence },
      ],
      explanation: info.explanation,
      method: info.method,
    };
  },
};

type SeatParams = { component: string };

const SEAT_VARIANTS: Record<
  string,
  { difficulty: FaultVariant['difficulty']; weight?: number; text: string }
> = {
  'ram-1': {
    difficulty: 'intermediate',
    text: 'One latch of the module is open and the stick sits slightly raised.',
  },
  'ram-2': {
    difficulty: 'intermediate',
    text: 'One latch of the module is open and the stick sits slightly raised.',
  },
  gpu: { difficulty: 'intermediate', text: 'The card is tilted; the PCIe retention clip is not engaged.' },
  nvme: {
    difficulty: 'intermediate',
    text: 'The M.2 drive is angled up from the slot — its screw is missing.',
  },
  'cable-pcie8': {
    difficulty: 'intermediate',
    text: 'The PCIe plug is not latched; a gap is visible at the connector.',
  },
  'cooler-fan': { difficulty: 'intermediate', text: 'The fan plug is only half on the header pins.' },
  cooler: {
    difficulty: 'advanced',
    weight: 0.7,
    text: 'The cooler mounting screws are loose; the cold plate is not pressed onto the CPU.',
  },
  'cable-atx24': { difficulty: 'advanced', weight: 0.7, text: 'The 24-pin latch is not clicked in.' },
  'cable-eps8': { difficulty: 'advanced', weight: 0.7, text: 'The EPS plug is not latched.' },
  'cable-fpanel': {
    difficulty: 'expert',
    weight: 0.8,
    text: 'The front-panel block is offset by one pin row.',
  },
};

export const partiallySeated: FaultTemplate<SeatParams> = {
  id: 'partially-seated',
  category: 'motherboard',
  weight: 1,
  maxPerCase: 2,
  scoring: { points: 140 },
  variants: ({ config }) =>
    Object.entries(SEAT_VARIANTS)
      .filter(([c]) => has(config, c))
      .map(([component, v]) => ({ params: { component }, difficulty: v.difficulty, weight: v.weight ?? 1 })),
  touches: (p) => [p.component],
  apply: (ws, p) => {
    if (ws.build.location[p.component] == null) throw new Error(`${p.component} is not installed`);
    ws.build.partiallySeated[p.component] = true;
  },
  isResolved: (ws, p) => seated(ws, p.component),
  solution: (p) => [{ kind: 'reseat', componentId: p.component }],
  describe: (p, config) => ({
    title: `${modelOf(config, p.component)} not fully seated`,
    symptoms: [
      'The part is installed but makes poor or no electrical contact, so it behaves as if it were missing or failing.',
    ],
    evidence: [{ source: 'visual', text: SEAT_VARIANTS[p.component]!.text }],
    explanation:
      'Connectors and slots only make contact when the part is pushed fully home and latched. A part that "looks installed" from a distance can still be disconnected.',
    method:
      'Inspect every part up close before replacing anything. Reseat: remove the part and install it again until the latch clicks.',
  }),
};

export const psuSwitchOff: FaultTemplate<Record<string, never>> = {
  id: 'psu-switch-off',
  category: 'power',
  weight: 0.8,
  scoring: { points: 60 },
  variants: () => [{ params: {}, difficulty: 'beginner' }],
  touches: () => ['psu-switch'],
  apply: (ws) => {
    ws.build.psuSwitchOn = false;
  },
  isResolved: (ws) => ws.build.psuSwitchOn,
  solution: () => [{ kind: 'psu', on: true }],
  describe: () => ({
    title: 'PSU switch turned off',
    symptoms: ['Pressing the power button does nothing at all.'],
    evidence: [
      { source: 'visual', text: 'The rocker on the back of the PSU is at "O".' },
      { source: 'qled', text: 'No standby LED on the board.' },
    ],
    explanation:
      'The rocker switch disconnects the PSU from mains. With it off there is not even standby power for the board.',
    method: 'Always check the simplest things first: mains, PSU switch, 24-pin.',
  }),
};
