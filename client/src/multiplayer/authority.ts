import { Observable } from '@babylonjs/core';
import {
  type ActionAck,
  type ActionOutput,
  type BuildState,
  type ClientToServerEvents,
  type Difficulty,
  type GeneratedCase,
  type InteractionAction,
  type JoinResult,
  PROTOCOL_VERSION,
  type PlayerView,
  type RoundReport,
  type ServerToClientEvents,
  type WorkOrder,
  type Workstation,
  applyWorkstationAction,
  buildRoundReport,
  tick,
  toPlayerView,
} from '@itvr/shared';
import { type Socket, io } from 'socket.io-client';

export type AuthorityResult =
  | { ok: true; view: PlayerView; state: BuildState; output: ActionOutput }
  | { ok: false; reason: string; message: string };

export interface SessionInfo {
  mode: 'sandbox' | 'practice' | 'match';
  difficulty: Difficulty | null;
  caseId: string | null;
  workOrder: WorkOrder | null;
}

/**
 * The client asks an authority to apply every interaction and renders whatever
 * comes back. In competitive play the authority is the server; in practice and
 * offline mode it is a local instance of the very same shared reducer.
 * Either way the client only ever holds a `PlayerView` — never hidden state.
 */
export interface Authority {
  readonly kind: 'local' | 'server';
  readonly session: SessionInfo;
  readonly view: PlayerView;
  /** Shorthand for view.build. */
  readonly state: BuildState;
  readonly onView: Observable<PlayerView>;
  /** Fires with view.build on every view change (rig / interaction layers). */
  readonly onState: Observable<BuildState>;
  submit(action: InteractionAction): Promise<AuthorityResult>;
  /** Post-round report; only the local practice authority knows the truth to build it. */
  report(): RoundReport | null;
  /** Stop listening (round over). */
  dispose(): void;
}

abstract class BaseAuthority {
  readonly onView = new Observable<PlayerView>();
  readonly onState = new Observable<BuildState>();
  protected _view!: PlayerView;

  get view(): PlayerView {
    return this._view;
  }

  get state(): BuildState {
    return this._view.build;
  }

  protected publish(v: PlayerView): void {
    if (this._view && v.build.revision < this._view.build.revision) return; // stale
    this._view = v;
    this.onView.notifyObservers(v);
    this.onState.notifyObservers(v.build);
  }
}

export class LocalAuthority extends BaseAuthority implements Authority {
  readonly kind = 'local' as const;
  private ws: Workstation;
  private readonly startedAt = Date.now();

  constructor(
    initial: Workstation,
    readonly session: SessionInfo,
    private readonly generated: GeneratedCase | null = null,
  ) {
    super();
    this.ws = initial;
    this._view = toPlayerView(initial);
    // Server-clocked events (thermal trips, burn-in end) run on the local clock in practice.
    this.timer = setInterval(() => {
      const r = tick(this.ws, Date.now());
      if (!r.changed) return;
      this.ws = r.ws;
      this.publish(toPlayerView(r.ws));
    }, 250);
  }

  async submit(action: InteractionAction): Promise<AuthorityResult> {
    const r = applyWorkstationAction(this.ws, action, Date.now());
    this.ws = r.ws;
    if (!r.ok) return { ok: false, reason: r.reason, message: r.message };
    const v = toPlayerView(r.ws);
    this.publish(v);
    return { ok: true, view: v, state: v.build, output: r.output };
  }

  report(): RoundReport | null {
    return this.generated ? buildRoundReport(this.generated, this.ws, this.startedAt) : null;
  }

  private readonly timer: ReturnType<typeof setInterval>;

  dispose(): void {
    clearInterval(this.timer);
    this.onView.clear();
    this.onState.clear();
  }
}

export interface JoinRequest {
  mode: 'sandbox' | 'practice';
  difficulty?: Difficulty;
  seed?: string;
}

export class NetworkAuthority extends BaseAuthority implements Authority {
  readonly kind = 'server' as const;
  session: SessionInfo = { mode: 'sandbox', difficulty: null, caseId: null, workOrder: null };

  private readonly onPushedView = (v: PlayerView) => this.publish(v);

  private constructor(private readonly socket: Socket<ServerToClientEvents, ClientToServerEvents>) {
    super();
    socket.on('workstation:view', this.onPushedView);
  }

  /** A match round on an already identified socket. */
  static forRound(
    socket: Socket<ServerToClientEvents, ClientToServerEvents>,
    view: PlayerView,
    session: SessionInfo,
  ): NetworkAuthority {
    const a = new NetworkAuthority(socket);
    a._view = view;
    a.session = session;
    return a;
  }

  dispose(): void {
    this.socket.off('workstation:view', this.onPushedView);
    this.onView.clear();
    this.onState.clear();
  }

  static connect(url: string, req: JoinRequest, timeoutMs = 5000): Promise<NetworkAuthority> {
    const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io(url, { transports: ['websocket'] });
    const auth = new NetworkAuthority(socket);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`No response from ${url}`)), timeoutMs);
      socket.on('server:error', (m) => console.error('[server]', m));
      socket.on('connect_error', (e) => {
        clearTimeout(timer);
        socket.close();
        reject(e);
      });
      const done = (r: JoinResult) => {
        clearTimeout(timer);
        auth._view = r.view;
        auth.session = {
          mode: req.mode,
          difficulty: req.difficulty ?? null,
          caseId: r.caseId,
          workOrder: r.workOrder,
        };
        resolve(auth);
      };
      if (req.mode === 'sandbox') socket.emit('sandbox:join', { protocol: PROTOCOL_VERSION }, done);
      else
        socket.emit(
          'practice:join',
          {
            protocol: PROTOCOL_VERSION,
            difficulty: req.difficulty ?? 'beginner',
            ...(req.seed ? { seed: req.seed } : {}),
          },
          (r) => {
            if ('error' in r) {
              clearTimeout(timer);
              reject(new Error(r.error));
            } else done(r);
          },
        );
    });
  }

  submit(action: InteractionAction): Promise<AuthorityResult> {
    return new Promise((resolve) => {
      this.socket.timeout(4000).emit('workstation:action', action, (err: Error | null, ack: ActionAck) => {
        if (err) return resolve({ ok: false, reason: 'timeout', message: 'Server did not respond.' });
        if (!ack.ok) return resolve({ ok: false, reason: ack.reason, message: ack.message });
        this.publish(ack.view);
        resolve({ ok: true, view: ack.view, state: ack.view.build, output: ack.output });
      });
    });
  }

  report(): RoundReport | null {
    return null; // Phase 5: the server sends the report at round end.
  }
}
