import { describe, expect, it } from 'vitest';
import {
  type CaseHistoryEntry,
  DIFFICULTIES,
  DIFFICULTY_RANK,
  DIFFICULTY_RULES,
  FAULT_TEMPLATES,
  type GeneratedCase,
  Rng,
  applyWorkstationAction,
  buildRoundReport,
  faultTemplate,
  generateCase,
  planAndVerify,
  tick,
  toPlayerView,
  variantKey,
} from '../../shared/src/index';

/**
 * Procedural case generator test suite. Generates thousands of cases and proves
 * every one of them is fair and solvable using the same reducer players use.
 */

const CASES_PER_DIFFICULTY = 1500;

const casesByDifficulty = new Map<string, GeneratedCase[]>();
function casesFor(d: (typeof DIFFICULTIES)[number]): GeneratedCase[] {
  let list = casesByDifficulty.get(d);
  if (!list) {
    list = Array.from({ length: CASES_PER_DIFFICULTY }, (_, i) =>
      generateCase({ seed: `suite-${i}`, difficulty: d }),
    );
    casesByDifficulty.set(d, list);
  }
  return list;
}

describe.each(DIFFICULTIES)('%s cases', (difficulty) => {
  const rule = DIFFICULTY_RULES[difficulty];

  it(`${CASES_PER_DIFFICULTY} cases: every one solvable by its known solution`, () => {
    for (const c of casesFor(difficulty)) {
      const r = planAndVerify(c.initial, c.solution.goals);
      expect(r.ok, `${c.id}: ${r.error}`).toBe(true);
      expect(r.repaired, `${c.id} not repaired`).toBe(true);
      // Every fault has a valid repair and is resolved by it.
      for (const f of c.faults)
        expect(faultTemplate(f.templateId).isResolved(r.ws, f.params), `${c.id} ${f.uid}`).toBe(true);
    }
  });

  it('respects the difficulty rules', () => {
    for (const c of casesFor(difficulty)) {
      expect(c.faults.length).toBeGreaterThanOrEqual(rule.minFaults);
      expect(c.faults.length).toBeLessThanOrEqual(rule.maxFaults);
      for (const f of c.faults) expect(DIFFICULTY_RANK[f.difficulty]).toBeLessThanOrEqual(rule.maxRank);
      const hard = c.faults.filter((f) => DIFFICULTY_RANK[f.difficulty] >= rule.requireRank);
      expect(hard.length, c.id).toBeGreaterThanOrEqual(rule.requireCount);
      expect(c.initial.rules.tools).toEqual(rule.tools);
    }
  });

  it('never combines incompatible faults and never duplicates one', () => {
    for (const c of casesFor(difficulty)) {
      const uids = new Set(c.faults.map((f) => f.uid));
      expect(uids.size).toBe(c.faults.length);
      for (const t of new Set(c.faults.map((f) => f.templateId)))
        expect(c.faults.filter((f) => f.templateId === t).length, `${c.id} ${t}`).toBeLessThanOrEqual(
          faultTemplate(t).maxPerCase ?? 1,
        );
      const keys = new Set(c.faults.map((f) => variantKey(f.templateId, f.params)));
      expect(keys.size, c.id).toBe(c.faults.length);
      const touched = new Map<string, string>();
      const groups = new Map<string, string>();
      for (const f of c.faults) {
        const t = faultTemplate(f.templateId);
        for (const x of t.touches(f.params)) {
          expect(touched.has(x), `${c.id}: ${f.uid} and ${touched.get(x)} both touch ${x}`).toBe(false);
          touched.set(x, f.uid);
        }
        for (const g of t.groups ?? []) {
          expect(groups.has(g), `${c.id}: group ${g}`).toBe(false);
          groups.set(g, f.uid);
        }
      }
    }
  });

  it('required components exist and the starting state is physically consistent', () => {
    for (const c of casesFor(difficulty)) {
      const b = c.initial.build;
      const ids = new Set(c.config.components.map((x) => x.id));
      expect(ids.size).toBe(c.config.components.length);
      for (const f of c.faults)
        for (const x of faultTemplate(f.templateId).touches(f.params))
          if (!x.includes(':') && x !== 'paste' && x !== 'psu-switch')
            expect(ids.has(x), `${c.id} needs ${x}`).toBe(true);
      for (const [slot, occ] of Object.entries(b.occupancy)) if (occ) expect(b.location[occ]).toBe(slot);
      for (const [comp, loc] of Object.entries(b.location)) if (loc) expect(b.occupancy[loc]).toBe(comp);
      for (const slot of Object.values(b.slots))
        if (slot.hostComponentId && b.occupancy[slot.id])
          expect(b.location[slot.hostComponentId]).not.toBeNull();
      // Starting state is broken, and every fault actually has an effect.
      expect(planAndVerify(c.initial, []).repaired, c.id).toBe(false);
      for (const f of c.faults)
        expect(faultTemplate(f.templateId).isResolved(c.initial, f.params), f.uid).toBe(false);
      // Starts powered off with the side panel on.
      expect(c.initial.runtime.phase).toBe('off');
      expect(b.sidePanelOpen).toBe(false);
    }
  });
});

describe('fairness invariant: a PC that passes the burn-in has no remaining faults', () => {
  it('holds under random partial repairs (3000 trials)', () => {
    const rng = new Rng('partial');
    let repairedWithSubset = 0;
    for (let i = 0; i < 3000; i++) {
      const c = generateCase({ seed: `partial-${i}`, difficulty: rng.pick(DIFFICULTIES) });
      const subset = c.faults.filter(() => rng.next() < 0.6);
      const goals = rng.shuffle(subset).flatMap((f) => faultTemplate(f.templateId).solution(f.params));
      const r = planAndVerify(c.initial, goals);
      if (!r.repaired) continue;
      repairedWithSubset++;
      for (const f of c.faults)
        expect(
          faultTemplate(f.templateId).isResolved(r.ws, f.params),
          `${c.id}: passed with ${f.uid} unresolved`,
        ).toBe(true);
    }
    // Sanity: some partial subsets are full solutions (or co-fix), so the branch is exercised.
    expect(repairedWithSubset).toBeGreaterThan(100);
  });

  it('holds when the solution is applied in a random order', () => {
    const rng = new Rng('order');
    for (let i = 0; i < 1000; i++) {
      const c = generateCase({ seed: `order-${i}`, difficulty: rng.pick(DIFFICULTIES) });
      const goals = rng.shuffle(c.faults).flatMap((f) => faultTemplate(f.templateId).solution(f.params));
      const r = planAndVerify(c.initial, goals);
      expect(r.repaired, `${c.id}: ${r.error ?? 'not repaired'}`).toBe(true);
    }
  });

  it('random junk actions on top of a case never yield a pass while faults remain', () => {
    const rng = new Rng('junk');
    for (let i = 0; i < 400; i++) {
      const c = generateCase({ seed: `junk-${i}`, difficulty: rng.pick(DIFFICULTIES) });
      let ws = c.initial;
      let now = 0;
      const comps = c.config.components.map((x) => x.id);
      const slots = Object.keys(ws.build.slots);
      for (let step = 0; step < 120; step++) {
        const roll = rng.next();
        const a =
          roll < 0.35
            ? { type: 'install' as const, componentId: rng.pick(comps), slotId: rng.pick(slots) }
            : roll < 0.6
              ? { type: 'remove' as const, componentId: rng.pick(comps) }
              : roll < 0.7
                ? { type: 'set-side-panel' as const, open: rng.next() < 0.8 }
                : roll < 0.8
                  ? { type: 'press-power' as const }
                  : roll < 0.85
                    ? { type: 'post-key' as const, key: rng.pick(['F1', 'DEL'] as const) }
                    : roll < 0.9
                      ? { type: 'apply-thermal-paste' as const }
                      : roll < 0.93
                        ? { type: 'clear-cmos' as const }
                        : { type: 'bios-exit' as const, save: true };
        const r = applyWorkstationAction(ws, a, now);
        ws = r.ws;
        now += rng.int(200, 9000);
        ws = tick(ws, now).ws;
        if (ws.runtime.repaired)
          for (const f of c.faults)
            expect(faultTemplate(f.templateId).isResolved(ws, f.params), `${c.id} ${f.uid}`).toBe(true);
      }
    }
  });
});

describe('determinism and replayability', () => {
  it('same seed + difficulty → identical case (so both players get the same repair)', () => {
    for (const d of DIFFICULTIES) {
      for (let i = 0; i < 50; i++) {
        const a = generateCase({ seed: `det-${i}`, difficulty: d });
        const b = generateCase({ seed: `det-${i}`, difficulty: d });
        expect(JSON.stringify(b)).toBe(JSON.stringify(a));
      }
    }
  });

  it('different seeds give varied cases', () => {
    const cases = casesFor('advanced');
    const signatures = new Set(
      cases.map(
        (c) =>
          c.faults
            .map((f) => variantKey(f.templateId, f.params))
            .sort()
            .join('|') + JSON.stringify(c.variant),
      ),
    );
    expect(signatures.size / cases.length).toBeGreaterThan(0.9);
    const templatesUsed = new Set(cases.flatMap((c) => c.faults.map((f) => f.templateId)));
    // Almost the whole catalog appears at advanced difficulty.
    expect(templatesUsed.size).toBeGreaterThanOrEqual(FAULT_TEMPLATES.length - 2);
  });

  it('every fault template appears somewhere across difficulties', () => {
    const used = new Set(
      DIFFICULTIES.flatMap((d) => casesFor(d).flatMap((c) => c.faults.map((f) => f.templateId))),
    );
    for (const t of FAULT_TEMPLATES) expect(used.has(t.id), t.id).toBe(true);
  });
});

describe('anti-repetition', () => {
  it('a player history makes recently seen faults much rarer', () => {
    const rounds = 600;
    let repeatsWithout = 0;
    let repeatsWith = 0;
    let previous: GeneratedCase | null = null;
    let history: CaseHistoryEntry[] = [];
    for (let i = 0; i < rounds; i++) {
      const plain = generateCase({ seed: `rep-${i}`, difficulty: 'intermediate' });
      const prevPlain = i > 0 ? generateCase({ seed: `rep-${i - 1}`, difficulty: 'intermediate' }) : null;
      if (prevPlain && plain.faults.some((f) => prevPlain.faults.some((p) => p.templateId === f.templateId)))
        repeatsWithout++;

      const withHistory = generateCase({ seed: `rep-${i}`, difficulty: 'intermediate', history });
      if (
        previous &&
        withHistory.faults.some((f) => previous!.faults.some((p) => p.templateId === f.templateId))
      )
        repeatsWith++;
      previous = withHistory;
      history = [
        {
          faults: withHistory.faults.map((f) => ({
            templateId: f.templateId,
            variantKey: variantKey(f.templateId, f.params),
          })),
          variant: withHistory.variant,
        },
        ...history,
      ].slice(0, 8);
    }
    expect(repeatsWith).toBeLessThan(repeatsWithout * 0.6);
  });
});

describe('information hiding and reports', () => {
  it('the generated starting view hides every fault', () => {
    for (const c of casesFor('expert').slice(0, 200)) {
      const json = JSON.stringify(toPlayerView(c.initial));
      expect(json).not.toMatch(/"(dead|unstable)"/);
      expect(json).not.toContain('memoryProfile');
      expect(json).not.toContain(c.faults[0]!.templateId);
    }
  });

  it('work order complaint and spec are always present', () => {
    for (const d of DIFFICULTIES)
      for (const c of casesFor(d).slice(0, 300)) {
        expect(c.workOrder.complaint.length).toBeGreaterThan(10);
        expect(c.workOrder.spec.memoryGb).toBeGreaterThan(0);
      }
  });

  it('round report marks resolved faults and scores a full repair', () => {
    const c = generateCase({ seed: 'report', difficulty: 'advanced' });
    const unrepaired = buildRoundReport(c, c.initial, 0);
    expect(unrepaired.repaired).toBe(false);
    expect(unrepaired.faults.every((f) => !f.resolved)).toBe(true);
    const r = planAndVerify(c.initial, c.solution.goals, 0);
    const report = buildRoundReport(c, r.ws, 0);
    expect(report.repaired).toBe(true);
    expect(report.faults.every((f) => f.resolved && f.explanation.length > 20 && f.method.length > 20)).toBe(
      true,
    );
    expect(report.completionMs).toBeGreaterThan(0);
    expect(report.score).toBeGreaterThan(0);
  });
});
