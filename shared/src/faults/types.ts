import type { ComponentSpec, HardwareConfig } from '../types/hardware';
import type { BiosKey } from '../workstation/bios';
import type { Workstation } from '../workstation/state';

export type FaultCategory =
  'memory' | 'cpu' | 'motherboard' | 'cables' | 'gpu' | 'storage' | 'cooling' | 'power' | 'os';

export type Difficulty = 'beginner' | 'intermediate' | 'advanced' | 'expert';

export const DIFFICULTIES: readonly Difficulty[] = ['beginner', 'intermediate', 'advanced', 'expert'];

export const DIFFICULTY_RANK: Record<Difficulty, number> = {
  beginner: 0,
  intermediate: 1,
  advanced: 2,
  expert: 3,
};

/** JSON-serialisable fault parameters (which stick, which cable, which BIOS value…). */
export type FaultParams = Record<string, string | number>;

/**
 * Declarative repair goals. The planner turns them into concrete actions and
 * proves the case can be solved; players are free to reach the same end state
 * any way they like — validation looks at the resulting state, not the steps.
 */
export type RepairGoal =
  /** Part seated in this slot (moves it there, temporarily lifting anything attached to it). */
  | { kind: 'install'; componentId: string; slotId: string }
  /** Part out of the PC (e.g. a faulty module). */
  | { kind: 'remove'; componentId: string }
  /** Remove and reinstall in the same slot. */
  | { kind: 'reseat'; componentId: string }
  | { kind: 'psu'; on: boolean }
  | { kind: 'paste' }
  | { kind: 'clear-cmos' }
  | { kind: 'bios'; key: BiosKey; value: string | number };

/** Where a fault leaves evidence. Used by post-round explanations and the tutorial. */
export type EvidenceSource =
  | 'visual'
  | 'qled'
  | 'beeps'
  | 'screen'
  | 'bios'
  | 'fan-sound'
  | 'memtest'
  | 'storage-test'
  | 'psu-tester'
  | 'burn-in';

export interface FaultDescription {
  title: string;
  /** What the player can observe. */
  symptoms: string[];
  evidence: { source: EvidenceSource; text: string }[];
  /** Why this happens (educational). */
  explanation: string;
  /** How a technician should troubleshoot it. */
  method: string;
}

export interface FaultVariant<P extends FaultParams = FaultParams> {
  params: P;
  difficulty: Difficulty;
  /** Multiplies the template weight (rare variants < 1). */
  weight?: number;
}

export interface TemplateContext {
  config: HardwareConfig;
  /** The healthy assembled workstation the fault will be applied to. */
  base: Workstation;
}

export interface FaultTemplate<P extends FaultParams = FaultParams> {
  /** Stable unique id, e.g. "ram-dead". */
  id: string;
  category: FaultCategory;
  /** Base selection weight. 1 = common. */
  weight: number;
  /** Mutually exclusive groups: at most one fault per group in a case. */
  groups?: string[];
  /** How many instances one case may contain (different parameters). Default 1. */
  maxPerCase?: number;
  scoring: { points: number };
  /** All variants valid for this hardware. Empty = template not applicable. */
  variants(ctx: TemplateContext): FaultVariant<P>[];
  /** Components / resources this instance changes. Overlapping instances never combine. */
  touches(p: P): string[];
  /** Replacement parts this instance puts on the bench. */
  spares?(p: P, ctx: TemplateContext): ComponentSpec[];
  /** Break the (already cloned) workstation. May only touch what `touches` declares. */
  apply(ws: Workstation, p: P): void;
  /** True once the specific problem no longer exists. */
  isResolved(ws: Workstation, p: P): boolean;
  /** Known correct repair. */
  solution(p: P): RepairGoal[];
  describe(p: P, config: HardwareConfig): FaultDescription;
}

/** One fault in a generated case. */
export interface FaultInstance {
  /** Unique inside a case: "<templateId>#<n>". */
  uid: string;
  templateId: string;
  category: FaultCategory;
  difficulty: Difficulty;
  params: FaultParams;
}
