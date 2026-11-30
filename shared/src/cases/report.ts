import { faultTemplate } from '../faults/registry';
import type { Difficulty, FaultCategory, FaultDescription } from '../faults/types';
import type { Workstation } from '../workstation/state';
import type { GeneratedCase } from './generator';

/**
 * Post-round explanation: which problems the PC had, which the player fixed,
 * and how a technician should have found each one. Built only after the round,
 * from the server's hidden truth.
 */
export interface RoundReportFault extends FaultDescription {
  uid: string;
  category: FaultCategory;
  difficulty: Difficulty;
  resolved: boolean;
  points: number;
}

export interface RoundReport {
  caseId: string;
  difficulty: Difficulty;
  workOrder: GeneratedCase['workOrder'];
  repaired: boolean;
  /** Validated time from round start to passed burn-in (ms), null if not repaired. */
  completionMs: number | null;
  faults: RoundReportFault[];
  /** Parts replaced although they were fine. */
  unnecessaryReplacements: string[];
  score: number;
}

export function buildRoundReport(c: GeneratedCase, final: Workstation, roundStartMs: number): RoundReport {
  const faults = c.faults.map((f): RoundReportFault => {
    const t = faultTemplate(f.templateId);
    return {
      uid: f.uid,
      category: f.category,
      difficulty: f.difficulty,
      resolved: t.isResolved(final, f.params),
      points: t.scoring.points,
      ...t.describe(f.params, c.config),
    };
  });
  // A healthy original part left out of the PC while its spare is installed.
  const spares = c.config.components.filter((x) => x.id.startsWith('spare-'));
  const replacedNeedlessly: string[] = [];
  for (const s of spares) {
    const originalId =
      s.id === 'spare-gpu' ? 'gpu' : s.id === 'spare-nvme' ? 'nvme' : s.id.replace(/^spare-/, '');
    const original = c.config.components.find((x) => x.id === originalId);
    const healthy = (c.initial.hidden.health[originalId] ?? 'ok') === 'ok';
    if (original && healthy && final.build.location[s.id] != null && final.build.location[originalId] == null)
      replacedNeedlessly.push(original.model);
  }
  const completionMs = final.runtime.repairedAtMs != null ? final.runtime.repairedAtMs - roundStartMs : null;
  const score =
    faults.reduce((n, f) => n + (f.resolved ? f.points : 0), 0) +
    (completionMs != null ? Math.max(0, 600 - Math.floor(completionMs / 1000)) : 0) -
    replacedNeedlessly.length * 75;
  return {
    caseId: c.id,
    difficulty: c.difficulty,
    workOrder: c.workOrder,
    repaired: final.runtime.repairedAtMs != null,
    completionMs,
    faults,
    unnecessaryReplacements: replacedNeedlessly,
    score: Math.max(0, score),
  };
}
