import { applyAction } from '../hardware/apply-action';
import { getComponent, isInstalled } from '../hardware/build-state';
import type { RejectReason } from '../hardware/compatibility';
import { type InteractionAction, isPhysicalAction } from '../protocol/actions';
import { BIOS_DEFAULTS, biosOption, validateBiosValue } from './bios';
import { type BiosView, type PsuReading, buildBiosView, testPsu } from './diagnostics';
import { type PostResult, analyseStorage, runPost } from './post';
import { type Phase, type Workstation, cloneWorkstation } from './state';

export type WorkstationRejectReason =
  RejectReason | 'wrong-phase' | 'invalid-setting' | 'setting-locked' | 'tool-unavailable' | 'precondition';

/** Extra information an action produces for the acting player only. */
export interface ActionOutput {
  post?: PostResult;
  bios?: BiosView;
  psu?: PsuReading;
  message?: string;
}

export type WorkstationResult =
  | { ok: true; ws: Workstation; output: ActionOutput }
  | { ok: false; ws: Workstation; reason: WorkstationRejectReason; message: string };

/** Seconds from pressing power to the desktop (POST + OS load) before burn-in starts. */
export const OS_LOAD_S = 6;

const reject = (ws: Workstation, reason: WorkstationRejectReason, message: string): WorkstationResult => ({
  ok: false,
  ws,
  reason,
  message,
});

function bump(ws: Workstation): void {
  ws.build.revision++;
}

function powerOff(ws: Workstation): void {
  const r = ws.runtime;
  r.phase = 'off';
  r.poweredAtMs = null;
  r.shutdownAtMs = null;
  r.burnInEndsAtMs = null;
  r.repaired = false;
  r.diag = { memtest: null, storage: null };
  ws.build.poweredOn = false;
  ws.hidden.biosPending = null;
}

/** Applies a POST result to the runtime state. Returns the (masked) result for the player. */
function startBoot(ws: Workstation, raw: PostResult, now: number, keepPowerTime: boolean): PostResult {
  const post = maskPost(ws, raw);
  const r = ws.runtime;
  r.lastPost = post;
  r.diag = { memtest: null, storage: null };
  r.repaired = false;
  r.burnInEndsAtMs = null;
  if (!post.powered) {
    powerOff(ws);
    r.lastPost = post;
    return post;
  }
  if (!keepPowerTime || r.poweredAtMs == null) r.poweredAtMs = now;
  r.bootCount++;
  ws.build.poweredOn = true;
  const phaseFor: Record<PostResult['stage'], Phase> = {
    'no-power': 'off',
    halt: 'halted',
    'thermal-trip': 'halted',
    warning: 'warning',
    'no-boot-device': 'no-boot',
    os: 'os',
  };
  r.phase = phaseFor[post.stage];
  r.shutdownAtMs = post.shutdownAfterS != null ? now + post.shutdownAfterS * 1000 : null;
  if (post.os) r.burnInEndsAtMs = now + (OS_LOAD_S + post.os.durationS) * 1000;
  return post;
}

/**
 * Advances server-clocked events: thermal shutdowns and burn-in completion.
 * Call before handling every action, and periodically on the server.
 */
export function tick(ws: Workstation, now: number): { ws: Workstation; changed: boolean } {
  const r = ws.runtime;
  const shutdownDue = r.shutdownAtMs != null && now >= r.shutdownAtMs;
  const burnInDue = r.burnInEndsAtMs != null && now >= r.burnInEndsAtMs;
  if (!shutdownDue && !burnInDue) return { ws, changed: false };
  const next = cloneWorkstation(ws);
  const nr = next.runtime;
  // Whatever happens first wins.
  if (shutdownDue && (!burnInDue || (r.shutdownAtMs as number) <= (r.burnInEndsAtMs as number))) {
    powerOff(next);
  } else {
    const os = nr.lastPost?.os;
    nr.burnInEndsAtMs = null;
    if (os?.outcome === 'crash') nr.phase = 'crashed';
    if (os?.repaired) {
      nr.repaired = true;
      // Completion time is the server's scheduled end of the burn-in, never the tick time.
      nr.repairedAtMs ??= r.burnInEndsAtMs;
    }
  }
  bump(next);
  return { ws: next, changed: true };
}

/**
 * The single authoritative transition for a workstation. Never mutates its input.
 * `now` is the authority's clock in milliseconds.
 */
export function applyWorkstationAction(
  input: Workstation,
  action: InteractionAction,
  now: number,
): WorkstationResult {
  const ws0 = tick(input, now).ws;

  if (isPhysicalAction(action)) {
    const r = applyAction(ws0.build, action);
    if (!r.ok) return reject(ws0, r.reason, r.message);
    if (r.state === ws0.build) return { ok: true, ws: ws0, output: {} };
    const ws = cloneWorkstation(ws0);
    ws.build = r.state;
    if (action.type === 'set-psu-switch' && !action.on && ws0.runtime.phase !== 'off') {
      powerOff(ws);
      ws.build.revision++;
    }
    ws.runtime.repaired = false;
    return { ok: true, ws, output: {} };
  }

  const phase = ws0.runtime.phase;
  const ws = cloneWorkstation(ws0);
  const inBios = () =>
    phase === 'bios' ? null : reject(ws0, 'wrong-phase', 'Enter UEFI setup first (DEL during POST).');

  switch (action.type) {
    case 'press-power': {
      if (phase !== 'off') {
        powerOff(ws);
        bump(ws);
        return { ok: true, ws, output: { message: 'Powered off.' } };
      }
      const post = startBoot(ws, runPost(ws), now, false);
      bump(ws);
      return { ok: true, ws, output: { post } };
    }

    case 'post-key': {
      const video =
        ws0.runtime.lastPost?.screen != null &&
        (phase === 'warning' || phase === 'no-boot' || phase === 'os' || phase === 'crashed');
      if (action.key === 'F1') {
        if (phase !== 'warning') return reject(ws0, 'wrong-phase', 'Nothing is waiting for F1.');
        const post = startBoot(ws, runPost(ws, { continueAfterWarnings: true }), now, true);
        bump(ws);
        return { ok: true, ws, output: { post } };
      }
      if (!video) return reject(ws0, 'wrong-phase', 'There is no picture — the firmware never got that far.');
      if (!ws.rules.tools.includes('bios'))
        return reject(ws0, 'tool-unavailable', 'Setup is locked on this bench.');
      ws.runtime.phase = 'bios';
      ws.runtime.burnInEndsAtMs = null;
      ws.runtime.repaired = false;
      ws.hidden.biosPending = { ...ws.hidden.bios };
      bump(ws);
      return { ok: true, ws, output: { bios: buildBiosView(ws, now) } };
    }

    case 'bios-refresh': {
      const bad = inBios();
      if (bad) return bad;
      return { ok: true, ws: ws0, output: { bios: buildBiosView(ws0, now) } };
    }

    case 'bios-set': {
      const bad = inBios();
      if (bad) return bad;
      const value = validateBiosValue(action.key, action.value);
      if (value == null) return reject(ws0, 'invalid-setting', 'That value is not available.');
      const pending = ws.hidden.biosPending ?? { ...ws.hidden.bios };
      const opt = biosOption(action.key);
      if (opt.enabledWhen && pending[opt.enabledWhen.key] !== opt.enabledWhen.equals)
        return reject(ws0, 'setting-locked', `${opt.label} is controlled automatically with this profile.`);
      (pending as unknown as Record<string, string | number>)[action.key] = value;
      ws.hidden.biosPending = pending;
      return { ok: true, ws, output: { bios: buildBiosView(ws, now) } };
    }

    case 'run-diagnostic': {
      const bad = inBios();
      if (bad) return bad;
      if (!ws.rules.tools.includes(action.tool))
        return reject(ws0, 'tool-unavailable', 'That test is not available on this bench.');
      if (action.tool === 'storage-test') {
        if (!analyseStorage(ws).detected)
          return reject(ws0, 'precondition', 'No storage device detected to test.');
        ws.runtime.diag = { ...ws.runtime.diag, storage: now };
      } else {
        ws.runtime.diag = { ...ws.runtime.diag, memtest: now };
      }
      bump(ws);
      return { ok: true, ws, output: { bios: buildBiosView(ws, now) } };
    }

    case 'bios-exit': {
      const bad = inBios();
      if (bad) return bad;
      if (action.save && ws.hidden.biosPending) ws.hidden.bios = ws.hidden.biosPending;
      ws.hidden.biosPending = null;
      // Exiting setup resets the system and runs POST again with the saved settings.
      const post = startBoot(ws, runPost(ws), now, false);
      bump(ws);
      return {
        ok: true,
        ws,
        output: {
          post,
          message: action.save ? 'Settings saved. Rebooting…' : 'Changes discarded. Rebooting…',
        },
      };
    }

    case 'clear-cmos': {
      if (phase !== 'off') return reject(ws0, 'system-powered', 'Power the PC off before clearing CMOS.');
      if (!ws.build.sidePanelOpen)
        return reject(ws0, 'case-closed', 'Open the side panel to reach the CLR_CMOS jumper.');
      ws.hidden.bios = { ...BIOS_DEFAULTS };
      ws.hidden.biosPending = null;
      bump(ws);
      return { ok: true, ws, output: { message: 'CMOS cleared — firmware settings restored to defaults.' } };
    }

    case 'apply-thermal-paste': {
      if (phase !== 'off') return reject(ws0, 'system-powered', 'Power the PC off first.');
      if (!ws.build.sidePanelOpen) return reject(ws0, 'case-closed', 'Open the side panel first.');
      const cpu = ws.build.occupancy['cpu-socket'];
      if (!cpu)
        return reject(ws0, 'precondition', 'Install the CPU first, then apply paste to its heat spreader.');
      if (ws.build.occupancy['cooler-mount'] != null)
        return reject(
          ws0,
          'precondition',
          'Remove the cooler first — the paste goes between CPU and cooler.',
        );
      ws.hidden.paste = true;
      bump(ws);
      return {
        ok: true,
        ws,
        output: { message: `Thermal paste applied to the ${getComponent(ws.build, cpu)?.model ?? 'CPU'}.` },
      };
    }

    case 'psu-test': {
      if (!ws.rules.tools.includes('psu-tester'))
        return reject(ws0, 'tool-unavailable', 'No PSU tester on this bench.');
      if (phase !== 'off') return reject(ws0, 'system-powered', 'Power the PC off first.');
      const atxCable = ws.build.config.components.find((c) => c.kind === 'cable' && c.connector === 'atx24');
      if (atxCable && isInstalled(ws.build, atxCable.id))
        return reject(
          ws0,
          'precondition',
          'Unplug the 24-pin from the motherboard and connect it to the tester.',
        );
      return { ok: true, ws: ws0, output: { psu: testPsu(ws0) } };
    }
  }
}

/** Removes information the player's bench cannot show (Q-LEDs on expert benches). */
function maskPost(ws: Workstation, post: PostResult): PostResult {
  let p = post;
  if (!ws.rules.tools.includes('qled')) p = { ...p, debugLed: null };
  if (!ws.rules.tools.includes('beeps')) p = { ...p, beeps: '' };
  return p;
}
