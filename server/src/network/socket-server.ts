import type { Server as HttpServer } from 'node:http';
import { type Socket, Server } from 'socket.io';
import {
  type ClientToServerEvents,
  DIFFICULTIES,
  type Difficulty,
  type JoinResult,
  PROTOCOL_VERSION,
  type ServerToClientEvents,
  createWorkbenchConfig,
  createWorkstation,
} from '@itvr/shared';
import { createCase } from '../case-generator/create-case';
import { WorkstationSession } from '../game-state/workstation-session';
import { MatchManager } from '../matchmaking/match-manager';

/** How often server-clocked events (countdowns, thermal trips, burn-in end, timers) are processed. */
const TICK_MS = 250;

type GameSocket = Socket<ClientToServerEvents, ServerToClientEvents>;

export interface SocketServerOptions {
  /** Fixed case seeds (tests). */
  seed?: () => string;
  disconnectGraceMs?: number;
  /** Match clock (tests drive it to skip countdowns and burn-ins). */
  now?: () => number;
}

/**
 * Network layer.
 *  - Practice / sandbox: each socket gets its own authoritative workstation.
 *  - Matches: players say `hello` (getting a resumable identity), then create /
 *    join / quick-match. The MatchManager owns rounds, timers and results; this
 *    layer only maps player ids to sockets.
 */
export function attachSocketServer(
  http: HttpServer,
  corsOrigin: string | string[],
  opts: SocketServerOptions = {},
): { io: Server; manager: MatchManager; close: () => void } {
  const io = new Server<ClientToServerEvents, ServerToClientEvents>(http, {
    cors: { origin: corsOrigin },
    maxHttpBufferSize: 16 * 1024,
  });
  const sockets = new Map<string, GameSocket>();
  const send = <E extends keyof ServerToClientEvents>(
    playerId: string,
    e: E,
    ...args: Parameters<ServerToClientEvents[E]>
  ) => {
    const s = sockets.get(playerId);
    if (s) (s.emit as (ev: E, ...a: Parameters<ServerToClientEvents[E]>) => void)(e, ...args);
  };
  const manager = new MatchManager({
    sink: {
      state: (id, snap) => send(id, 'match:state', snap),
      start: (id, start) => send(id, 'match:start', start),
      view: (id, view) => send(id, 'workstation:view', view),
      end: (id, end) => send(id, 'match:end', end),
    },
    ...(opts.seed ? { seed: opts.seed } : {}),
    ...(opts.now ? { now: opts.now } : {}),
    ...(opts.disconnectGraceMs != null ? { disconnectGraceMs: opts.disconnectGraceMs } : {}),
  });
  const loop = setInterval(() => manager.tick(), TICK_MS);

  io.on('connection', (socket: GameSocket) => {
    let session: WorkstationSession | null = null;
    let playerId: string | null = null;
    const timer = setInterval(() => {
      const view = session?.tick();
      if (view) socket.emit('workstation:view', view);
    }, TICK_MS);

    socket.on('disconnect', () => {
      clearInterval(timer);
      if (playerId && sockets.get(playerId) === socket) {
        sockets.delete(playerId);
        manager.disconnect(playerId);
      }
    });

    const checkProtocol = (protocol: unknown): boolean => {
      if (protocol === PROTOCOL_VERSION) return true;
      socket.emit('server:error', `Protocol mismatch: server ${PROTOCOL_VERSION}`);
      socket.disconnect(true);
      return false;
    };
    const joined = (s: WorkstationSession): JoinResult => ({
      view: s.view,
      workOrder: s.case?.workOrder ?? null,
      caseId: s.case?.id ?? null,
      serverTimeMs: Date.now(),
    });
    const needPlayer = <T>(ack: unknown, fail: T): string | null => {
      if (playerId) return playerId;
      if (typeof ack === 'function') (ack as (r: T) => void)(fail);
      return null;
    };

    // ---------------- identity & matchmaking
    socket.on('hello', (payload, ack) => {
      if (typeof ack !== 'function' || !checkProtocol(payload?.protocol)) return;
      const r = manager.hello(payload?.name, payload?.token);
      // A second tab with the same token takes over; the old socket loses the identity.
      const old = sockets.get(r.playerId);
      if (old && old !== socket) old.disconnect(true);
      playerId = r.playerId;
      sockets.set(r.playerId, socket);
      session = null;
      ack({ playerId: r.playerId, token: r.token, match: r.match, start: r.start });
    });
    socket.on('match:create', (payload, ack) => {
      const id = needPlayer(ack, { ok: false as const, error: 'Say hello first.' });
      if (id && typeof ack === 'function') ack(manager.create(id, payload?.settings));
    });
    socket.on('match:join', (payload, ack) => {
      const id = needPlayer(ack, { ok: false as const, error: 'Say hello first.' });
      if (id && typeof ack === 'function') ack(manager.joinByCode(id, payload?.code));
    });
    socket.on('match:quick', (payload, ack) => {
      const id = needPlayer(ack, { ok: false as const, error: 'Say hello first.' });
      if (!id || typeof ack !== 'function') return;
      const d = DIFFICULTIES.includes(payload?.difficulty) ? payload.difficulty : 'beginner';
      ack(manager.quick(id, d));
    });
    socket.on('match:ready', (payload) => {
      if (playerId) manager.matchOf(playerId)?.setReady(playerId, payload?.ready === true);
    });
    socket.on('match:settings', (payload) => {
      if (playerId) manager.matchOf(playerId)?.updateSettings(playerId, payload);
    });
    socket.on('match:rematch', () => {
      if (playerId) manager.matchOf(playerId)?.voteRematch(playerId);
    });
    socket.on('match:leave', () => {
      if (playerId) manager.leave(playerId);
    });

    // ---------------- practice / sandbox
    socket.on('sandbox:join', (payload, ack) => {
      if (typeof ack !== 'function' || !checkProtocol(payload?.protocol)) return;
      session = new WorkstationSession(createWorkstation(createWorkbenchConfig()));
      ack(joined(session));
    });
    socket.on('practice:join', (payload, ack) => {
      if (typeof ack !== 'function' || !checkProtocol(payload?.protocol)) return;
      const difficulty = payload?.difficulty;
      if (!DIFFICULTIES.includes(difficulty as Difficulty)) {
        ack({ error: 'Unknown difficulty.' });
        return;
      }
      const seed = typeof payload.seed === 'string' && payload.seed.length <= 32 ? payload.seed : undefined;
      const c = createCase(difficulty, seed);
      session = new WorkstationSession(c.initial, { case: c });
      ack(joined(session));
    });

    // ---------------- workstation actions (match first, then practice)
    socket.on('workstation:action', (action, ack) => {
      if (typeof ack !== 'function') return;
      const inMatch = playerId ? manager.matchOf(playerId) : null;
      if (playerId && inMatch?.phase === 'running') {
        ack(
          manager.action(playerId, action) ?? {
            ok: false,
            revision: -1,
            reason: 'no-session',
            message: 'No running round.',
          },
        );
        return;
      }
      if (!session) {
        ack({ ok: false, revision: -1, reason: 'no-session', message: 'Join a session first.' });
        return;
      }
      ack(session.handle(action));
    });
  });

  return {
    io,
    manager,
    close: () => {
      clearInterval(loop);
      void io.close();
    },
  };
}
