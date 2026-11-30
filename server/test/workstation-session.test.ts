import { describe, expect, it } from 'vitest';
import { createWorkbenchConfig, createWorkstation, generateCase } from '@itvr/shared';
import { WorkstationSession } from '../src/game-state/workstation-session';
import { createCase } from '../src/case-generator/create-case';

const sandbox = (opts = {}) => new WorkstationSession(createWorkstation(createWorkbenchConfig()), opts);

describe('WorkstationSession (authoritative)', () => {
  it('applies valid actions and returns the new revision', () => {
    const s = sandbox();
    s.handle({ type: 'set-side-panel', open: true });
    const ack = s.handle({ type: 'install', componentId: 'cpu', slotId: 'cpu-socket' });
    expect(ack).toMatchObject({ ok: true, revision: 2 });
    expect(s.view.build.occupancy['cpu-socket']).toBe('cpu');
  });

  it('rejects malformed and forged payloads without changing state', () => {
    const s = sandbox();
    for (const bad of [
      null,
      42,
      { type: 'repair-complete' },
      { type: 'install', componentId: 'cpu' },
      { type: 'bios-set', key: '__proto__', value: 1 },
    ]) {
      expect(s.handle(bad)).toMatchObject({ ok: false, reason: 'invalid-action' });
    }
    // Extra fields (e.g. a forged `state` or `repaired`) are ignored; only the action itself is applied.
    s.handle({ type: 'set-side-panel', open: true });
    expect(s.handle({ type: 'install', componentId: 'cpu', slotId: 'cpu-socket', repaired: true }).ok).toBe(
      true,
    );
    expect(s.state.runtime.repaired).toBe(false);
    expect(s.view.build.revision).toBe(2);
  });

  it('rate limits action floods', () => {
    let t = 0;
    const s = sandbox({ maxActionsPerWindow: 5, now: () => t });
    for (let i = 0; i < 5; i++) s.handle({ type: 'set-side-panel', open: i % 2 === 0 });
    expect(s.handle({ type: 'press-power' })).toMatchObject({ ok: false, reason: 'rate-limited' });
    t = 1500;
    expect(s.handle({ type: 'press-power' }).ok).toBe(true);
  });

  it('never sends hidden case information to the client', () => {
    const c = generateCase({ seed: 'leak', difficulty: 'expert' });
    const s = new WorkstationSession(c.initial, { case: c });
    const acks = [s.handle({ type: 'set-side-panel', open: true }), s.handle({ type: 'press-power' })];
    for (const json of [JSON.stringify(s.view), ...acks.map((a) => JSON.stringify(a))]) {
      expect(json).not.toMatch(/"(dead|unstable)"/);
      expect(json).not.toContain('"hidden"');
      for (const f of c.faults) expect(json).not.toContain(f.templateId);
    }
  });

  it('solves a generated case through the session; completion time comes from the server clock', () => {
    let t = 10_000;
    const c = createCase('advanced', 'session-e2e');
    const s = new WorkstationSession(c.initial, { case: c, now: () => t, maxActionsPerWindow: 1000 });
    for (const a of c.solution.actions) {
      const ack = s.handle(a);
      expect(ack.ok, JSON.stringify(a)).toBe(true);
      t += 2000;
    }
    expect(s.repairedAtMs).toBeNull();
    t += 30_000;
    expect(s.tick()?.runtime.repaired).toBe(true);
    expect(s.repairedAtMs).toBeGreaterThan(10_000);
    expect(s.repairedAtMs).toBeLessThanOrEqual(t);
    const report = s.report()!;
    expect(report.repaired).toBe(true);
    expect(report.faults.every((f) => f.resolved)).toBe(true);
  });

  it('server-generated seeds are unpredictable but replayable', () => {
    const a = createCase('intermediate');
    const b = createCase('intermediate');
    expect(a.seed).not.toBe(b.seed);
    expect(JSON.stringify(createCase('intermediate', a.seed))).toBe(JSON.stringify(a));
  });
});
