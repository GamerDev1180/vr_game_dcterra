import {
  type ActionAck,
  type GeneratedCase,
  type PlayerView,
  type RoundReport,
  type Workstation,
  applyWorkstationAction,
  buildRoundReport,
  isInteractionAction,
  tick,
  toPlayerView,
} from '@itvr/shared';

export interface SessionOptions {
  /** Max actions accepted per window (anti-spam / anti-bruteforce of slot ids). */
  maxActionsPerWindow?: number;
  windowMs?: number;
  now?: () => number;
  /** The generated case this workstation is running (absent for the sandbox). */
  case?: GeneratedCase;
}

/**
 * One authoritative workstation. Holds the only trusted copy of the state,
 * including hidden faults. Input is untrusted: every payload is shape-checked,
 * rate limited and run through the shared reducer. Clients only ever receive
 * `PlayerView` projections.
 */
export class WorkstationSession {
  private ws: Workstation;
  private readonly maxActions: number;
  private readonly windowMs: number;
  private readonly now: () => number;
  private windowStart = 0;
  private windowCount = 0;
  readonly startedAtMs: number;
  readonly case: GeneratedCase | null;

  constructor(initial: Workstation, opts: SessionOptions = {}) {
    this.ws = initial;
    this.maxActions = opts.maxActionsPerWindow ?? 20;
    this.windowMs = opts.windowMs ?? 1000;
    this.now = opts.now ?? Date.now;
    this.case = opts.case ?? null;
    this.startedAtMs = this.now();
  }

  /** Server-only full state (tests, reports). Never send this to a client. */
  get state(): Workstation {
    return this.ws;
  }

  get view(): PlayerView {
    return toPlayerView(this.ws);
  }

  /** Validated completion time (server clock), or null. */
  get repairedAtMs(): number | null {
    return this.ws.runtime.repairedAtMs;
  }

  /** Advance server-clocked events. Returns the new view if anything changed. */
  tick(): PlayerView | null {
    const r = tick(this.ws, this.now());
    if (!r.changed) return null;
    this.ws = r.ws;
    return this.view;
  }

  handle(payload: unknown): ActionAck {
    const t = this.now();
    if (t - this.windowStart >= this.windowMs) {
      this.windowStart = t;
      this.windowCount = 0;
    }
    const revision = this.ws.build.revision;
    if (++this.windowCount > this.maxActions) {
      return { ok: false, revision, reason: 'rate-limited', message: 'Too many actions.' };
    }
    if (!isInteractionAction(payload)) {
      return { ok: false, revision, reason: 'invalid-action', message: 'Malformed action.' };
    }
    const result = applyWorkstationAction(this.ws, payload, t);
    // Server-clocked events that fired before this action are kept even if it is rejected.
    this.ws = result.ws;
    if (!result.ok) {
      return { ok: false, revision: this.ws.build.revision, reason: result.reason, message: result.message };
    }
    return { ok: true, revision: this.ws.build.revision, view: this.view, output: result.output };
  }

  report(): RoundReport | null {
    return this.case ? buildRoundReport(this.case, this.ws, this.startedAtMs) : null;
  }
}
