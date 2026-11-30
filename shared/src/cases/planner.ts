import { dependentsOf } from '../hardware/compatibility';
import { seatedOccupant } from '../hardware/build-state';
import type { InteractionAction } from '../protocol/actions';
import type { RepairGoal } from '../faults/types';
import { applyWorkstationAction, tick } from '../workstation/reducer';
import type { Workstation } from '../workstation/state';

/**
 * Turns declarative repair goals into concrete player actions and executes them
 * through the real reducer. If the PC passes the burn-in at the end, the case is
 * provably solvable — with exactly the rules a player has.
 */

export interface PlanResult {
  ok: boolean;
  repaired: boolean;
  actions: InteractionAction[];
  ws: Workstation;
  error?: string;
  /** Server-clock time the burn-in passed, relative to the plan start. */
  repairedAtMs: number | null;
}

class PlanError extends Error {}

class Executor {
  readonly actions: InteractionAction[] = [];
  constructor(
    public ws: Workstation,
    public now: number,
  ) {}

  run(a: InteractionAction): void {
    const r = applyWorkstationAction(this.ws, a, this.now);
    if (!r.ok) throw new PlanError(`${JSON.stringify(a)} rejected: ${r.message}`);
    this.ws = r.ws;
    this.actions.push(a);
    this.now += 1500; // a player needs a moment per action
  }

  attempt(a: InteractionAction): boolean {
    const r = applyWorkstationAction(this.ws, a, this.now);
    if (!r.ok) return false;
    this.ws = r.ws;
    this.actions.push(a);
    this.now += 1500;
    return true;
  }

  get b() {
    return this.ws.build;
  }

  /** Removes a part and everything that depends on it. Returns [id, slot] in removal order. */
  removeTree(id: string): [string, string][] {
    const removed: [string, string][] = [];
    for (const dep of dependentsOf(this.b, id)) removed.push(...this.removeTree(dep));
    const slot = this.b.location[id];
    if (slot == null) return removed;
    this.run({ type: 'remove', componentId: id });
    removed.push([id, slot]);
    return removed;
  }

  restore(list: [string, string][]): void {
    for (let i = list.length - 1; i >= 0; i--) {
      const [c, s] = list[i]!;
      if (this.b.location[c] == null && this.b.occupancy[s] == null)
        this.attempt({ type: 'install', componentId: c, slotId: s });
    }
  }

  goal(g: RepairGoal): void {
    switch (g.kind) {
      case 'install': {
        if (seatedOccupant(this.b, g.slotId) === g.componentId) return;
        let lifted: [string, string][] = [];
        if (this.b.location[g.componentId] != null)
          lifted = this.removeTree(g.componentId).filter(([c]) => c !== g.componentId);
        const occupant = this.b.occupancy[g.slotId];
        if (occupant != null && occupant !== g.componentId) this.removeTree(occupant);
        this.run({ type: 'install', componentId: g.componentId, slotId: g.slotId });
        this.restore(lifted);
        return;
      }
      case 'remove': {
        if (this.b.location[g.componentId] == null) return;
        const list = this.removeTree(g.componentId);
        this.restore(list.filter(([c]) => c !== g.componentId));
        return;
      }
      case 'reseat': {
        if (this.b.location[g.componentId] == null) throw new PlanError(`${g.componentId} is not installed`);
        this.restore(this.removeTree(g.componentId));
        return;
      }
      case 'paste': {
        const cooler = this.b.occupancy['cooler-mount'];
        const lifted = cooler ? this.removeTree(cooler) : [];
        this.run({ type: 'apply-thermal-paste' });
        this.restore(lifted);
        return;
      }
      case 'clear-cmos':
        this.run({ type: 'clear-cmos' });
        return;
      case 'psu':
        this.run({ type: 'set-psu-switch', on: g.on });
        return;
      case 'bios':
        this.run({ type: 'bios-set', key: g.key, value: g.value });
        return;
    }
  }
}

const HARDWARE = new Set<RepairGoal['kind']>(['install', 'remove', 'reseat', 'paste', 'clear-cmos']);

export function planAndVerify(initial: Workstation, goals: readonly RepairGoal[], startMs = 0): PlanResult {
  const ex = new Executor(initial, startMs);
  try {
    if (ex.ws.runtime.phase !== 'off') ex.run({ type: 'press-power' });
    const hw = goals.filter((g) => HARDWARE.has(g.kind));
    const bios = goals.filter((g) => g.kind === 'bios');
    if (hw.length) {
      ex.run({ type: 'set-side-panel', open: true });
      for (const g of hw) ex.goal(g);
      ex.run({ type: 'set-side-panel', open: false });
    }
    for (const g of goals) if (g.kind === 'psu') ex.goal(g);
    ex.run({ type: 'press-power' });
    if (bios.length) {
      const phase = ex.ws.runtime.phase;
      if (phase !== 'warning' && phase !== 'no-boot' && phase !== 'os' && phase !== 'crashed')
        throw new PlanError(`Cannot reach setup: phase is ${phase}`);
      ex.run({ type: 'post-key', key: 'DEL' });
      for (const g of bios) ex.goal(g);
      ex.run({ type: 'bios-exit', save: true });
    }
    const done = tick(ex.ws, ex.now + 120_000).ws;
    return {
      ok: true,
      repaired: done.runtime.repaired,
      actions: ex.actions,
      ws: done,
      repairedAtMs: done.runtime.repairedAtMs != null ? done.runtime.repairedAtMs - startMs : null,
    };
  } catch (e) {
    if (!(e instanceof PlanError)) throw e;
    return {
      ok: false,
      repaired: false,
      actions: ex.actions,
      ws: ex.ws,
      error: e.message,
      repairedAtMs: null,
    };
  }
}
