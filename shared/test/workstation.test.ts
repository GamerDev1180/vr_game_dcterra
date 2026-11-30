import { describe, expect, it } from 'vitest';
import {
  type InteractionAction,
  type Workstation,
  applyWorkstationAction,
  createAssembledWorkstation,
  createStandardPc,
  createWorkbenchConfig,
  createWorkstation,
  MEMTEST_MS,
  OS_LOAD_S,
  BURN_IN_S,
  tick,
  toPlayerView,
} from '../src/index';

/** Test driver with a fake server clock. */
function bench(ws: Workstation) {
  let state = ws;
  let now = 1_000_000;
  const act = (a: InteractionAction) => {
    const r = applyWorkstationAction(state, a, now);
    if (r.ok) state = r.ws;
    now += 500;
    return r;
  };
  const must = (a: InteractionAction) => {
    const r = act(a);
    if (!r.ok) throw new Error(`${a.type} rejected: ${r.message}`);
    return r.output;
  };
  return {
    act,
    must,
    get ws() {
      return state;
    },
    edit(fn: (w: Workstation) => void) {
      fn(state);
    },
    advance(ms: number) {
      now += ms;
      state = tick(state, now).ws;
    },
    get now() {
      return now;
    },
  };
}

const assembled = () => bench(createAssembledWorkstation(createStandardPc()));

describe('workstation power and POST', () => {
  it('a healthy assembled PC boots, passes burn-in and records the server completion time', () => {
    const b = assembled();
    const out = b.must({ type: 'press-power' });
    expect(out.post).toMatchObject({ stage: 'os', booted: true, debugLed: null });
    expect(out.post?.os?.repaired).toBe(true);
    expect(b.ws.runtime.repaired).toBe(false); // not until the burn-in has actually run
    const pressedAt = b.now - 500;
    b.advance((OS_LOAD_S + BURN_IN_S) * 1000);
    expect(b.ws.runtime.repaired).toBe(true);
    expect(b.ws.runtime.repairedAtMs).toBe(pressedAt + (OS_LOAD_S + BURN_IN_S) * 1000);
  });

  it('front-panel cable missing: standby LED on, button ignored', () => {
    const b = assembled();
    b.must({ type: 'set-side-panel', open: true });
    b.must({ type: 'remove', componentId: 'cable-fpanel' });
    expect(toPlayerView(b.ws).standbyLed).toBe(true);
    expect(b.must({ type: 'press-power' }).post).toMatchObject({ powered: false });
    expect(b.ws.runtime.phase).toBe('off');
  });

  it('PSU switch off: no standby, no power', () => {
    const b = assembled();
    b.must({ type: 'set-psu-switch', on: false });
    expect(toPlayerView(b.ws).standbyLed).toBe(false);
    expect(b.must({ type: 'press-power' }).post?.powered).toBe(false);
  });

  it('a partially seated part behaves as if missing', () => {
    const b = assembled();
    b.edit((w) => (w.build.partiallySeated['gpu'] = true));
    expect(b.must({ type: 'press-power' }).post).toMatchObject({
      stage: 'halt',
      debugLed: 'VGA',
      beeps: '1 long, 3 short',
    });
  });

  it('one dead stick halts POST on DRAM even with a good second stick', () => {
    const b = assembled();
    b.edit((w) => (w.hidden.health['ram-2'] = 'dead'));
    expect(b.must({ type: 'press-power' }).post).toMatchObject({ debugLed: 'DRAM', screen: null });
    b.must({ type: 'press-power' });
    b.must({ type: 'set-side-panel', open: true });
    b.must({ type: 'remove', componentId: 'ram-2' });
    const post = b.must({ type: 'press-power' }).post!;
    expect(post.stage).toBe('os');
    const capacity = post.os!.checks.find((c) => c.id === 'memory-capacity');
    expect(capacity?.status).toBe('fail');
  });

  it('no cooler: thermal protection cuts power within seconds', () => {
    const b = assembled();
    b.must({ type: 'set-side-panel', open: true });
    b.must({ type: 'remove', componentId: 'cooler-fan' });
    b.must({ type: 'remove', componentId: 'cooler' });
    const post = b.must({ type: 'press-power' }).post!;
    expect(post.stage).toBe('thermal-trip');
    expect(post.shutdownAfterS).toBeLessThan(5);
    expect(b.ws.runtime.phase).toBe('halted');
    b.advance(5000);
    expect(b.ws.runtime.phase).toBe('off');
  });

  it('fan on SYS_FAN1: spins, but POST warns; F1 boots and the burn-in flags the skipped warning', () => {
    const b = assembled();
    b.must({ type: 'set-side-panel', open: true });
    b.must({ type: 'remove', componentId: 'cooler-fan' });
    b.must({ type: 'install', componentId: 'cooler-fan', slotId: 'sys-fan-1' });
    const post = b.must({ type: 'press-power' }).post!;
    expect(post).toMatchObject({ stage: 'warning', cpuFanSpins: true });
    expect(post.screen).toContain('CPU Fan Error');
    const cont = b.must({ type: 'post-key', key: 'F1' }).post!;
    expect(cont.os?.checks.find((c) => c.id === 'post')?.status).toBe('fail');
    expect(cont.os?.repaired).toBe(false);
  });

  it('missing paste: fine at idle, fails the load test', () => {
    const b = assembled();
    b.edit((w) => (w.hidden.paste = false));
    const post = b.must({ type: 'press-power' }).post!;
    expect(post.stage).toBe('os');
    const thermal = post.os!.checks.find((c) => c.id === 'thermal');
    expect(thermal?.status).toBe('fail');
  });

  it('a crash stops the burn-in: later checks are not run', () => {
    const b = assembled();
    b.edit((w) => (w.hidden.health['nvme'] = 'unstable'));
    const os = b.must({ type: 'press-power' }).post!.os!;
    expect(os).toMatchObject({ outcome: 'crash', stopCode: 'INACCESSIBLE_BOOT_DEVICE' });
    expect(os.checks.find((c) => c.id === 'memory-stability')?.status).toBe('not-run');
    b.advance(30_000);
    expect(b.ws.runtime.phase).toBe('crashed');
    expect(b.ws.runtime.repaired).toBe(false);
  });

  it('turning the PSU off while running powers the PC down', () => {
    const b = assembled();
    b.must({ type: 'press-power' });
    b.must({ type: 'set-psu-switch', on: false });
    expect(b.ws.runtime.phase).toBe('off');
    expect(b.ws.build.poweredOn).toBe(false);
  });
});

describe('firmware setup', () => {
  it('memory overclock beyond the kit halts training; clear CMOS restores defaults', () => {
    const b = assembled();
    b.edit((w) => Object.assign(w.hidden.bios, { memoryProfile: 'manual', manualMtps: 7400 }));
    expect(b.must({ type: 'press-power' }).post?.debugLed).toBe('DRAM');
    // No picture → setup cannot be reached.
    expect(b.act({ type: 'post-key', key: 'DEL' })).toMatchObject({ ok: false, reason: 'wrong-phase' });
    b.must({ type: 'press-power' });
    expect(b.act({ type: 'clear-cmos' })).toMatchObject({ ok: false, reason: 'case-closed' });
    b.must({ type: 'set-side-panel', open: true });
    b.must({ type: 'clear-cmos' });
    const post = b.must({ type: 'press-power' }).post!;
    expect(post.stage).toBe('os');
    // Defaults = JEDEC speed, which fails the ordered spec.
    expect(post.os!.checks.find((c) => c.id === 'memory-speed')?.status).toBe('fail');
  });

  it('enter setup, change settings, save → reboot with new settings', () => {
    const b = assembled();
    b.edit((w) => (w.hidden.bios.memoryProfile = 'auto'));
    b.must({ type: 'press-power' });
    const view = b.must({ type: 'post-key', key: 'DEL' }).bios!;
    expect(view.memory.mtps).toBe(4800);
    expect(view.memory.channelMode).toBe('Dual channel');
    // Manual fields are locked unless the profile is manual.
    expect(b.act({ type: 'bios-set', key: 'manualMtps', value: 6000 })).toMatchObject({
      ok: false,
      reason: 'setting-locked',
    });
    expect(b.act({ type: 'bios-set', key: 'memoryProfile', value: 'turbo' })).toMatchObject({
      ok: false,
      reason: 'invalid-setting',
    });
    expect(b.must({ type: 'bios-set', key: 'memoryProfile', value: 'expo' }).bios?.dirty).toBe(true);
    const post = b.must({ type: 'bios-exit', save: true }).post!;
    expect(post.os?.repaired).toBe(true);
  });

  it('exit without saving discards changes', () => {
    const b = assembled();
    b.must({ type: 'press-power' });
    b.must({ type: 'post-key', key: 'DEL' });
    b.must({ type: 'bios-set', key: 'bootMode', value: 'legacy' });
    b.must({ type: 'bios-exit', save: false });
    expect(b.ws.hidden.bios.bootMode).toBe('uefi');
  });

  it('boot order without the drive and legacy mode both prevent booting', () => {
    for (const edit of [
      (w: Workstation) => Object.assign(w.hidden.bios, { boot1: 'network', boot2: 'usb', boot3: 'disabled' }),
      (w: Workstation) => (w.hidden.bios.bootMode = 'legacy'),
    ]) {
      const b = assembled();
      b.edit(edit);
      const post = b.must({ type: 'press-power' }).post!;
      expect(post.stage).toBe('no-boot-device');
      expect(post.screen).toContain('Reboot and Select proper Boot device');
      expect(b.act({ type: 'post-key', key: 'DEL' }).ok).toBe(true);
    }
  });

  it('memory test needs real time on the server clock and pinpoints the bad DIMM', () => {
    const b = assembled();
    b.edit((w) => (w.hidden.health['ram-1'] = 'unstable'));
    b.must({ type: 'press-power' });
    b.must({ type: 'post-key', key: 'DEL' });
    b.must({ type: 'run-diagnostic', tool: 'memtest' });
    const running = b.must({ type: 'bios-refresh' }).bios!.memtest!;
    expect(running.status).toBe('running');
    expect(running.result).toBeNull();
    b.advance(MEMTEST_MS);
    const done = b.must({ type: 'bios-refresh' }).bios!.memtest!;
    expect(done.status).toBe('done');
    expect(done.result!.dimms).toEqual([
      { label: 'DDR5_A2', errors: expect.any(Number) },
      { label: 'DDR5_B2', errors: 0 },
    ]);
    expect(done.result!.dimms[0]!.errors).toBeGreaterThan(0);
  });

  it('hardware monitor shows the fan problem as N/A and a high idle temperature', () => {
    const b = assembled();
    b.must({ type: 'set-side-panel', open: true });
    b.must({ type: 'remove', componentId: 'cooler-fan' });
    b.must({ type: 'press-power' });
    b.must({ type: 'post-key', key: 'DEL' });
    b.advance(120_000);
    const view = b.must({ type: 'bios-refresh' }).bios!;
    expect(view.fans.cpuFanRpm).toBeNull();
    expect(view.cpu.tempC).toBeGreaterThan(80);
  });

  it('expert benches hide Q-LEDs and refuse the memory tester', () => {
    const ws = createAssembledWorkstation(createStandardPc());
    ws.rules = { ...ws.rules, tools: ['beeps', 'bios', 'storage-test', 'psu-tester'] };
    ws.hidden.health['ram-1'] = 'dead';
    const b = bench(ws);
    const post = b.must({ type: 'press-power' }).post!;
    expect(post.debugLed).toBeNull();
    expect(post.beeps).toBe('1 long, 2 short');
  });
});

describe('bench tools', () => {
  it('thermal paste needs the cooler off and the CPU in the socket', () => {
    const b = assembled();
    b.must({ type: 'set-side-panel', open: true });
    expect(b.act({ type: 'apply-thermal-paste' })).toMatchObject({ ok: false, reason: 'precondition' });
    b.must({ type: 'remove', componentId: 'cooler-fan' });
    b.must({ type: 'remove', componentId: 'cooler' });
    b.edit((w) => (w.hidden.paste = false));
    expect(toPlayerView(b.ws).pasteVisible).toBe(false);
    b.must({ type: 'apply-thermal-paste' });
    expect(toPlayerView(b.ws).pasteVisible).toBe(true);
  });

  it('PSU tester only works on the loose 24-pin', () => {
    const b = assembled();
    expect(b.act({ type: 'psu-test' })).toMatchObject({ ok: false, reason: 'precondition' });
    b.must({ type: 'set-side-panel', open: true });
    b.must({ type: 'remove', componentId: 'cable-atx24' });
    expect(b.must({ type: 'psu-test' }).psu?.verdict).toBe('within-spec');
  });
});

describe('hidden information', () => {
  it('the player view never contains health, CMOS or covered paste', () => {
    const ws = createAssembledWorkstation(createStandardPc());
    ws.hidden.health['ram-1'] = 'dead';
    ws.hidden.paste = false;
    const json = JSON.stringify(toPlayerView(ws));
    expect(json).not.toContain('dead');
    expect(json).not.toContain('memoryProfile');
    expect(json).not.toContain('"hidden"');
    expect(toPlayerView(ws).pasteVisible).toBeNull();
  });

  it('the sandbox build-from-scratch still works end to end', () => {
    const b = bench(createWorkstation(createWorkbenchConfig()));
    const steps: InteractionAction[] = [
      { type: 'set-side-panel', open: true },
      { type: 'install', componentId: 'cpu', slotId: 'cpu-socket' },
      { type: 'apply-thermal-paste' },
      { type: 'install', componentId: 'cooler', slotId: 'cooler-mount' },
      { type: 'install', componentId: 'cooler-fan', slotId: 'cpu-fan' },
      { type: 'install', componentId: 'ram-1', slotId: 'dimm-a2' },
      { type: 'install', componentId: 'ram-2', slotId: 'dimm-b2' },
      { type: 'install', componentId: 'nvme', slotId: 'm2-1' },
      { type: 'install', componentId: 'gpu', slotId: 'pcie-1' },
      { type: 'install', componentId: 'cable-pcie8', slotId: 'gpu:pcie8-1' },
      { type: 'install', componentId: 'cable-atx24', slotId: 'atx24' },
      { type: 'install', componentId: 'cable-eps8', slotId: 'eps8' },
      { type: 'install', componentId: 'cable-fpanel', slotId: 'f-panel' },
      { type: 'set-psu-switch', on: true },
    ];
    for (const s of steps) b.must(s);
    const post = b.must({ type: 'press-power' }).post!;
    expect(post.stage).toBe('os');
    // Sandbox ships with BIOS defaults: the build works, but EXPO is off.
    expect(post.os!.checks.filter((c) => c.status !== 'pass').map((c) => c.id)).toEqual(['memory-speed']);
  });
});
