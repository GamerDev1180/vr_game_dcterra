import { describe, expect, it } from 'vitest';
import {
  type BuildState,
  type PhysicalAction,
  applyAction,
  canInstall,
  compatibleSlots,
  createBuildState,
  createWorkbenchConfig,
  isInteractionAction,
} from '../src/index';

const fresh = (): BuildState => ({ ...createBuildState(createWorkbenchConfig()), sidePanelOpen: true });

function run(state: BuildState, ...actions: PhysicalAction[]): BuildState {
  let s = state;
  for (const a of actions) {
    const r = applyAction(s, a);
    if (!r.ok) throw new Error(`Action ${JSON.stringify(a)} rejected: ${r.message}`);
    s = r.state;
  }
  return s;
}

const install = (componentId: string, slotId: string): PhysicalAction => ({
  type: 'install',
  componentId,
  slotId,
});

const FULL_BUILD: PhysicalAction[] = [
  install('cpu', 'cpu-socket'),
  install('cooler', 'cooler-mount'),
  install('cooler-fan', 'cpu-fan'),
  install('ram-1', 'dimm-a2'),
  install('ram-2', 'dimm-b2'),
  install('nvme', 'm2-1'),
  install('gpu', 'pcie-1'),
  install('cable-pcie8', 'gpu:pcie8-1'),
  install('cable-atx24', 'atx24'),
  install('cable-eps8', 'eps8'),
  install('cable-fpanel', 'f-panel'),
  { type: 'set-psu-switch', on: true },
];

describe('compatibility rules', () => {
  it('rejects a CPU with the wrong socket', () => {
    const r = canInstall(fresh(), 'cpu-intel', 'cpu-socket');
    expect(r).toMatchObject({ ok: false, reason: 'socket-mismatch' });
  });

  it('rejects DDR4 in DDR5 slots', () => {
    const r = canInstall(fresh(), 'ram-ddr4', 'dimm-a1');
    expect(r).toMatchObject({ ok: false, reason: 'memory-type-mismatch' });
  });

  it('rejects parts in the wrong slot kind', () => {
    expect(canInstall(fresh(), 'ram-1', 'pcie-1')).toMatchObject({ ok: false, reason: 'wrong-slot-kind' });
    expect(canInstall(fresh(), 'gpu', 'dimm-a1')).toMatchObject({ ok: false, reason: 'wrong-slot-kind' });
  });

  it('rejects cables in the wrong connector', () => {
    expect(canInstall(fresh(), 'cable-eps8', 'atx24')).toMatchObject({
      ok: false,
      reason: 'connector-mismatch',
    });
    expect(canInstall(fresh(), 'cable-pcie8', 'eps8')).toMatchObject({
      ok: false,
      reason: 'connector-mismatch',
    });
  });

  it('requires the CPU before the cooler', () => {
    expect(canInstall(fresh(), 'cooler', 'cooler-mount')).toMatchObject({
      ok: false,
      reason: 'requires-slot',
    });
    const s = run(fresh(), install('cpu', 'cpu-socket'));
    expect(canInstall(s, 'cooler', 'cooler-mount').ok).toBe(true);
  });

  it('GPU power input only exists while the GPU is installed', () => {
    expect(canInstall(fresh(), 'cable-pcie8', 'gpu:pcie8-1')).toMatchObject({
      ok: false,
      reason: 'host-not-installed',
    });
  });

  it('rejects occupied slots', () => {
    const s = run(fresh(), install('ram-1', 'dimm-a2'));
    expect(canInstall(s, 'ram-2', 'dimm-a2')).toMatchObject({ ok: false, reason: 'slot-occupied' });
  });

  it('blocks removal of a CPU under a cooler and a GPU with a cable attached', () => {
    const s = run(fresh(), ...FULL_BUILD.slice(0, 8));
    expect(applyAction(s, { type: 'remove', componentId: 'cpu' })).toMatchObject({
      ok: false,
      reason: 'blocked-by-dependent',
    });
    expect(applyAction(s, { type: 'remove', componentId: 'gpu' })).toMatchObject({
      ok: false,
      reason: 'blocked-by-dependent',
    });
    const s2 = run(s, { type: 'remove', componentId: 'cable-pcie8' }, { type: 'remove', componentId: 'gpu' });
    expect(s2.location['gpu']).toBeNull();
  });

  it('lists only compatible free slots for highlighting', () => {
    expect(compatibleSlots(fresh(), 'ram-1').sort()).toEqual(['dimm-a1', 'dimm-a2', 'dimm-b1', 'dimm-b2']);
    expect(compatibleSlots(fresh(), 'ram-ddr4')).toEqual([]);
    expect(compatibleSlots(fresh(), 'cable-atx24')).toEqual(['atx24']);
  });
});

describe('applyAction', () => {
  it('never mutates the input state', () => {
    const s = fresh();
    const snapshot = JSON.stringify(s);
    applyAction(s, install('cpu', 'cpu-socket'));
    applyAction(s, { type: 'set-psu-switch', on: true });
    expect(JSON.stringify(s)).toBe(snapshot);
  });

  it('increments revision only on accepted actions', () => {
    const s = fresh();
    const bad = applyAction(s, install('cpu-intel', 'cpu-socket'));
    expect(bad.ok).toBe(false);
    expect(bad.state.revision).toBe(0);
    const good = applyAction(s, install('cpu', 'cpu-socket'));
    expect(good.state.revision).toBe(1);
  });

  it('refuses hardware changes with the side panel closed', () => {
    const closed = createBuildState(createWorkbenchConfig());
    expect(canInstall(closed, 'cpu', 'cpu-socket')).toMatchObject({ ok: false, reason: 'case-closed' });
    const open = run(closed, { type: 'set-side-panel', open: true });
    expect(canInstall(open, 'cpu', 'cpu-socket').ok).toBe(true);
  });

  it('fan lead hangs off the cooler: needs the cooler mounted, and blocks its removal', () => {
    const s0 = run(fresh(), install('cpu', 'cpu-socket'));
    expect(canInstall(s0, 'cooler-fan', 'cpu-fan')).toMatchObject({
      ok: false,
      reason: 'host-not-installed',
    });
    const s1 = run(s0, install('cooler', 'cooler-mount'), install('cooler-fan', 'cpu-fan'));
    expect(applyAction(s1, { type: 'remove', componentId: 'cooler' })).toMatchObject({
      ok: false,
      reason: 'blocked-by-dependent',
    });
    expect(canInstall(s1, 'cable-eps8', 'cpu-fan')).toMatchObject({
      ok: false,
      reason: 'connector-mismatch',
    });
  });

  it('install clears partial seating (reseating)', () => {
    let s = run(fresh(), install('ram-1', 'dimm-a2'));
    s = { ...s, partiallySeated: { 'ram-1': true } };
    s = run(s, { type: 'remove', componentId: 'ram-1' }, install('ram-1', 'dimm-a2'));
    expect(s.partiallySeated['ram-1']).toBeUndefined();
  });
});

describe('action validation of untrusted input', () => {
  it('accepts well-formed actions and rejects junk', () => {
    expect(isInteractionAction({ type: 'install', componentId: 'cpu', slotId: 'cpu-socket' })).toBe(true);
    expect(isInteractionAction({ type: 'press-power' })).toBe(true);
    expect(isInteractionAction({ type: 'install', componentId: 'cpu' })).toBe(false);
    expect(isInteractionAction({ type: 'repair-complete' })).toBe(false);
    expect(isInteractionAction({ type: 'remove', componentId: 'x'.repeat(500) })).toBe(false);
    expect(isInteractionAction(null)).toBe(false);
  });
});

describe('random action sequences keep state consistent', () => {
  // Deterministic PRNG (mulberry32) so failures are reproducible.
  function rng(seed: number) {
    return () => {
      seed |= 0;
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  it('occupancy and location always agree over 2000 random sequences', () => {
    const base = fresh();
    const components = base.config.components.map((c) => c.id);
    const slots = Object.keys(base.slots);
    for (let seed = 1; seed <= 2000; seed++) {
      const rand = rng(seed);
      const pick = <T>(arr: T[]): T => arr[Math.floor(rand() * arr.length)] as T;
      let s = base;
      for (let step = 0; step < 40; step++) {
        const roll = rand();
        const action: PhysicalAction =
          roll < 0.55
            ? install(pick(components), pick(slots))
            : roll < 0.85
              ? { type: 'remove', componentId: pick(components) }
              : roll < 0.9
                ? { type: 'set-psu-switch', on: rand() < 0.5 }
                : { type: 'set-side-panel', open: rand() < 0.8 };
        s = applyAction(s, action).state;

        for (const [slotId, occ] of Object.entries(s.occupancy)) {
          if (occ != null) expect(s.location[occ], `seed ${seed}`).toBe(slotId);
        }
        for (const [compId, loc] of Object.entries(s.location)) {
          if (loc != null) expect(s.occupancy[loc], `seed ${seed}`).toBe(compId);
        }
        // Hosted slots are never occupied while their host is loose.
        for (const slot of Object.values(s.slots)) {
          if (slot.hostComponentId && s.occupancy[slot.id] != null)
            expect(s.location[slot.hostComponentId], `seed ${seed}`).not.toBeNull();
        }
        // Incompatible spares never get installed.
        expect(s.location['cpu-intel']).toBeNull();
        expect(s.location['ram-ddr4']).toBeNull();
      }
    }
  }, 30_000);
});
