import type { ComponentSpec, HardwareConfig } from '../types/hardware';
import {
  GPU_MODELS,
  type HardwareVariant,
  NVME_MODELS,
  RAM_KITS,
  createStandardPc,
} from '../hardware/catalog';
import type { InteractionAction } from '../protocol/actions';
import { FAULT_TEMPLATES } from '../faults/registry';
import {
  DIFFICULTY_RANK,
  type Difficulty,
  type FaultInstance,
  type FaultParams,
  type FaultTemplate,
  type FaultVariant,
  type RepairGoal,
  type TemplateContext,
} from '../faults/types';
import type { PostResult } from '../workstation/post';
import {
  ALL_TOOLS,
  type DiagnosticTool,
  type WorkOrderSpec,
  type Workstation,
  cloneWorkstation,
  createAssembledWorkstation,
} from '../workstation/state';
import { planAndVerify } from './planner';
import { Rng } from './rng';

export interface DifficultyRule {
  minFaults: number;
  maxFaults: number;
  /** Highest fault tier allowed. */
  maxRank: number;
  /** At least `requireCount` faults of at least this tier. */
  requireRank: number;
  requireCount: number;
  tools: DiagnosticTool[];
}

export const DIFFICULTY_RULES: Record<Difficulty, DifficultyRule> = {
  beginner: {
    minFaults: 1,
    maxFaults: 1,
    maxRank: 0,
    requireRank: 0,
    requireCount: 1,
    tools: [...ALL_TOOLS],
  },
  intermediate: {
    minFaults: 2,
    maxFaults: 3,
    maxRank: 1,
    requireRank: 1,
    requireCount: 1,
    tools: [...ALL_TOOLS],
  },
  advanced: {
    minFaults: 3,
    maxFaults: 5,
    maxRank: 2,
    requireRank: 2,
    requireCount: 1,
    tools: [...ALL_TOOLS],
  },
  // Expert benches have a board without Q-LEDs and no firmware memory tester.
  expert: {
    minFaults: 4,
    maxFaults: 5,
    maxRank: 3,
    requireRank: 2,
    requireCount: 2,
    tools: ['beeps', 'bios', 'storage-test', 'psu-tester'],
  },
};

/** One previously played case, as remembered by the anti-repetition system (most recent first). */
export interface CaseHistoryEntry {
  faults: { templateId: string; variantKey: string }[];
  variant?: HardwareVariant;
}

export interface CaseRequest {
  seed: string | number;
  difficulty: Difficulty;
  /** Recent cases for this player/match, most recent first. */
  history?: readonly CaseHistoryEntry[];
  /** Override the template pool (tests). */
  templates?: readonly FaultTemplate<FaultParams>[];
}

export interface WorkOrder {
  ticket: string;
  customer: string;
  complaint: string;
  spec: WorkOrderSpec;
}

export interface GeneratedCase {
  id: string;
  seed: string;
  difficulty: Difficulty;
  /** Generation attempt that produced a valid case (for debugging). */
  attempt: number;
  variant: HardwareVariant;
  config: HardwareConfig;
  faults: FaultInstance[];
  workOrder: WorkOrder;
  /** Authoritative starting state. Contains hidden information — server only. */
  initial: Workstation;
  solution: { goals: RepairGoal[]; actions: InteractionAction[] };
}

export class CaseGenerationError extends Error {}

const MAX_ATTEMPTS = 60;

export function variantKey(templateId: string, params: FaultParams): string {
  const keys = Object.keys(params).sort();
  return `${templateId}(${keys.map((k) => `${k}=${params[k]}`).join(',')})`;
}

interface Candidate {
  template: FaultTemplate<FaultParams>;
  variant: FaultVariant<FaultParams>;
  key: string;
  rank: number;
  touches: string[];
  /** Selection weight before history: template weight shared across its variants. */
  baseWeight: number;
}

/** Recently seen faults get much less likely; the exact same variant even less. */
function historyFactor(c: Candidate, history: readonly CaseHistoryEntry[]): number {
  let f = 1;
  history.slice(0, 8).forEach((h, age) => {
    const recency = 1 - age / 8;
    for (const x of h.faults) {
      if (x.variantKey === c.key) f *= 1 - 0.85 * recency;
      else if (x.templateId === c.template.id) f *= 1 - 0.45 * recency;
    }
  });
  return Math.max(0.02, f);
}

function pickVariant(rng: Rng, history: readonly CaseHistoryEntry[]): HardwareVariant {
  const last = history[0]?.variant;
  const pickNot = <T extends { key: string }>(items: readonly T[], avoid?: string): T['key'] =>
    rng.weighted(items, (i) => (i.key === avoid ? 0.35 : 1))!.key;
  return {
    ramKit: pickNot(RAM_KITS, last?.ramKit),
    gpu: pickNot(GPU_MODELS, last?.gpu),
    nvme: pickNot(NVME_MODELS, last?.nvme),
  };
}

function chooseFaults(
  rng: Rng,
  candidates: Candidate[],
  rule: DifficultyRule,
  history: readonly CaseHistoryEntry[],
): Candidate[] | null {
  const count = rng.int(rule.minFaults, rule.maxFaults);
  const chosen: Candidate[] = [];
  const touched = new Set<string>();
  const groups = new Set<string>();
  const perTemplate = new Map<string, number>();
  const compatible = (c: Candidate) =>
    !c.touches.some((t) => touched.has(t)) &&
    !(c.template.groups ?? []).some((g) => groups.has(g)) &&
    (perTemplate.get(c.template.id) ?? 0) < (c.template.maxPerCase ?? 1);
  const take = (c: Candidate) => {
    chosen.push(c);
    c.touches.forEach((t) => touched.add(t));
    (c.template.groups ?? []).forEach((g) => groups.add(g));
    perTemplate.set(c.template.id, (perTemplate.get(c.template.id) ?? 0) + 1);
  };
  const weight = (c: Candidate) => c.baseWeight * historyFactor(c, history);

  // Guarantee the difficulty: the required number of hard faults first.
  for (let i = 0; i < rule.requireCount; i++) {
    const anchor = rng.weighted(
      candidates.filter((c) => c.rank >= rule.requireRank && compatible(c)),
      weight,
    );
    if (!anchor) return null;
    take(anchor);
  }
  while (chosen.length < count) {
    // Harder cases lean toward harder faults, but keep some simple ones as red herrings.
    const next = rng.weighted(
      candidates.filter(compatible),
      (c) => weight(c) * (c.rank === rule.maxRank ? 1.6 : 1),
    );
    if (!next) return null;
    take(next);
  }
  return chosen;
}

/** Ordered by how a customer would describe the first thing that goes wrong. */
function complaintFor(post: PostResult | null, rng: Rng): string {
  const say = (...options: string[]) => rng.pick(options);
  if (!post || !post.powered)
    return say(
      'Nothing happens when I press the power button.',
      'It is completely dead — no lights, no fans.',
    );
  switch (post.stage) {
    case 'halt':
      return say(
        'The fans come on but the screen stays black.',
        'It powers on, but there is never a picture.',
      );
    case 'thermal-trip':
      return say(
        'It starts up and then switches itself off after a few seconds.',
        'It turns off on its own right after I switch it on.',
      );
    case 'warning':
      return say(
        'Every time it starts it shows an error message and wants me to press F1.',
        'It complains about a fan at every start-up.',
      );
    case 'no-boot-device':
      return say(
        'It says "Reboot and Select proper Boot device".',
        'It never gets to Windows — just a boot device message.',
      );
    default:
      break;
  }
  const os = post.os;
  const failed = os?.checks.find((c) => c.status === 'fail');
  switch (failed?.id) {
    case 'storage':
      return 'It shows a blue screen saying INACCESSIBLE_BOOT_DEVICE shortly after starting.';
    case 'memory-stability':
      return say(
        'It crashes with a blue screen when I play games.',
        'Random blue screens (MEMORY_MANAGEMENT) under load.',
      );
    case 'thermal':
      return say(
        'It shuts down or slows to a crawl when I start anything demanding.',
        'It gets very hot and loud, then switches off in games.',
      );
    case 'memory-capacity':
      return 'Task Manager shows less memory than I paid for.';
    case 'memory-speed':
    case 'memory-channels':
      return say(
        'Benchmarks are much lower than reviews of the same parts.',
        'It feels slower than it should with this hardware.',
      );
    case 'gpu-link':
      return 'Games run far worse than they should with this graphics card.';
    case 'post':
      return 'It shows an error at start-up; I just press F1 every time.';
    default:
      return 'It does not work properly. Please check it over.';
  }
}

const CUSTOMERS = [
  'A. Moreau',
  'J. Okafor',
  'L. Haddad',
  'S. Lindqvist',
  'R. Takahashi',
  'M. Novak',
  'D. Achterberg',
  'P. Ferreira',
];

export function generateCase(req: CaseRequest): GeneratedCase {
  const rule = DIFFICULTY_RULES[req.difficulty];
  const history = req.history ?? [];
  const templates = req.templates ?? FAULT_TEMPLATES;
  const seed = String(req.seed);
  let lastError = 'no attempt';

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const rng = new Rng(`${seed}|${req.difficulty}|${attempt}`);
    const variant = pickVariant(rng.fork('hardware'), history);
    const baseConfig = createStandardPc(variant);
    const base = createAssembledWorkstation(baseConfig);
    const ctx: TemplateContext = { config: baseConfig, base };

    const candidates: Candidate[] = [];
    for (const t of templates) {
      const variants = t.variants(ctx).filter((v) => DIFFICULTY_RANK[v.difficulty] <= rule.maxRank);
      // A template's weight is shared by its variants (so "8 possible MT/s values" is not 8x as likely);
      // real fault families get a modest bonus for their breadth.
      const total = variants.reduce((n, v) => n + (v.weight ?? 1), 0);
      const breadth = Math.min(2, Math.sqrt(variants.length));
      for (const v of variants) {
        candidates.push({
          template: t,
          variant: v,
          key: variantKey(t.id, v.params),
          rank: DIFFICULTY_RANK[v.difficulty],
          touches: t.touches(v.params),
          baseWeight: (t.weight * breadth * (v.weight ?? 1)) / total,
        });
      }
    }
    const chosen = chooseFaults(rng.fork('faults'), candidates, rule, history);
    if (!chosen) {
      lastError = 'not enough compatible faults';
      continue;
    }

    // Final hardware: standard PC + replacement parts the faults need on the bench.
    const spares: ComponentSpec[] = chosen.flatMap((c) => c.template.spares?.(c.variant.params, ctx) ?? []);
    const config: HardwareConfig = {
      ...baseConfig,
      components: [...baseConfig.components, ...rng.fork('spares').shuffle(spares)],
    };
    const initial = createAssembledWorkstation(config);
    initial.rules = { ...initial.rules, tools: [...rule.tools] };

    const faults: FaultInstance[] = chosen.map((c, i) => ({
      uid: `${c.template.id}#${i + 1}`,
      templateId: c.template.id,
      category: c.template.category,
      difficulty: c.variant.difficulty,
      params: { ...c.variant.params },
    }));
    try {
      for (const c of chosen) c.template.apply(initial, c.variant.params);
    } catch (e) {
      lastError = `apply failed: ${(e as Error).message}`;
      continue;
    }

    const verdict = validate(initial, chosen);
    if (!verdict.ok) {
      lastError = verdict.error;
      continue;
    }

    const goals = chosen.flatMap((c) => c.template.solution(c.variant.params));
    const symptomRun = planAndVerify(initial, []);
    return {
      id: `${req.difficulty.slice(0, 3)}-${seed}`,
      seed,
      difficulty: req.difficulty,
      attempt,
      variant,
      config,
      faults,
      workOrder: {
        ticket: `TL-${String(rng.fork('ticket').int(10000, 99999))}`,
        customer: rng.fork('customer').pick(CUSTOMERS),
        complaint: complaintFor(symptomRun.ws.runtime.lastPost, rng.fork('complaint')),
        spec: initial.rules.spec,
      },
      initial,
      solution: { goals, actions: verdict.actions },
    };
  }
  throw new CaseGenerationError(`Could not generate a ${req.difficulty} case for seed ${seed}: ${lastError}`);
}

type Verdict = { ok: true; actions: InteractionAction[] } | { ok: false; error: string };
const bad = (error: string): Verdict => ({ ok: false, error });

/** Proves the case is fair: every fault matters, and the known solution works. */
function validate(initial: Workstation, chosen: Candidate[]): Verdict {
  for (const c of chosen)
    if (c.template.isResolved(initial, c.variant.params)) return bad(`${c.key} has no effect`);

  // Untouched, the PC must not pass.
  if (planAndVerify(cloneWorkstation(initial), []).repaired) return bad('broken PC passes burn-in');

  // The combined known solution must pass and resolve every fault.
  const goals = chosen.flatMap((c) => c.template.solution(c.variant.params));
  const full = planAndVerify(initial, goals);
  if (!full.ok) return bad(`solution not executable: ${full.error}`);
  if (!full.repaired) return bad('solution does not repair the PC');
  for (const c of chosen)
    if (!c.template.isResolved(full.ws, c.variant.params)) return bad(`${c.key} unresolved after solution`);

  // A PC that passes must never still contain a fault (no silent faults).
  if (chosen.length > 1) {
    for (let i = 0; i < chosen.length; i++) {
      const partial = chosen.filter((_, j) => j !== i).flatMap((c) => c.template.solution(c.variant.params));
      const r = planAndVerify(initial, partial);
      const skipped = chosen[i]!;
      if (r.repaired && !skipped.template.isResolved(r.ws, skipped.variant.params))
        return bad(`${skipped.key} is silent: PC passes while it remains`);
    }
  }
  return { ok: true, actions: full.actions };
}
