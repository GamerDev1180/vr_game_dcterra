import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Socket, io } from 'socket.io-client';
import {
  type ActionAck,
  COUNTDOWN_MS,
  type ClientToServerEvents,
  type HelloResult,
  type InteractionAction,
  type MatchAck,
  type MatchEnd,
  type MatchSnapshot,
  type MatchStart,
  PROTOCOL_VERSION,
  type ServerToClientEvents,
} from '@itvr/shared';
import { attachSocketServer } from '../src/network/socket-server';

type Client = Socket<ServerToClientEvents, ClientToServerEvents>;

/**
 * End-to-end: real Socket.IO server, two real clients, a full 1v1 round.
 * The match clock is fake so the countdown and burn-in do not take real time.
 */
let clock = 1_000_000;
let url = '';
let net: ReturnType<typeof attachSocketServer>;
const http = createServer();

beforeAll(async () => {
  net = attachSocketServer(http, '*', {
    now: () => clock,
    seed: () => 'socket-e2e',
    disconnectGraceMs: 60_000,
  });
  await new Promise<void>((r) => http.listen(0, r));
  url = `http://localhost:${(http.address() as AddressInfo).port}`;
});
afterAll(() => {
  net.close();
  http.close();
});

const connect = (): Client => io(url, { transports: ['websocket'], forceNew: true });
const call = <T>(fn: (ack: (r: T) => void) => void): Promise<T> => new Promise((r) => fn(r));
const next = <E extends keyof ServerToClientEvents>(c: Client, e: E, timeout = 5000) =>
  new Promise<Parameters<ServerToClientEvents[E]>[0]>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout waiting for ${e}`)), timeout);
    (c.once as (ev: E, cb: (x: Parameters<ServerToClientEvents[E]>[0]) => void) => void)(e, (x) => {
      clearTimeout(t);
      resolve(x);
    });
  });
const hello = (c: Client, name: string, token?: string) =>
  call<HelloResult | { error: string }>((ack) =>
    c.emit('hello', { protocol: PROTOCOL_VERSION, name, ...(token ? { token } : {}) }, ack),
  ) as Promise<HelloResult>;

describe('match over Socket.IO', () => {
  it('private match: create, join by code, ready, play, winner, rematch vote; reconnect with token', async () => {
    const a = connect();
    const b = connect();
    const ha = await hello(a, 'Ada');
    const hb = await hello(b, 'Bob');
    const created = await call<MatchAck>((ack) =>
      a.emit('match:create', { settings: { difficulty: 'beginner' } }, ack),
    );
    expect(created.ok).toBe(true);
    const code = created.ok ? created.match.code! : '';
    const joined = await call<MatchAck>((ack) => b.emit('match:join', { code }, ack));
    expect(joined.ok && joined.match.players.map((p) => p.name)).toEqual(['Ada', 'Bob']);

    const startA = next(a, 'match:start');
    const startB = next(b, 'match:start');
    a.emit('match:ready', { ready: true });
    b.emit('match:ready', { ready: true });
    await new Promise((r) => setTimeout(r, 300));
    clock += COUNTDOWN_MS;
    const [sa, sb] = (await Promise.all([startA, startB])) as [MatchStart, MatchStart];
    expect(sa.caseId).toBe(sb.caseId);
    expect(JSON.stringify(sa.view)).not.toMatch(/"(dead|unstable)"/);

    // B drops and comes back with its token mid-round: same seat, same round.
    b.disconnect();
    await new Promise((r) => setTimeout(r, 200));
    const b2 = connect();
    const resumed = await hello(b2, 'Bob', hb.token);
    expect(resumed.playerId).toBe(hb.playerId);
    expect(resumed.start?.round).toBe(1);
    expect(resumed.match?.phase).toBe('running');

    // A plays the known solution through the socket (the server-side case is only read by the test).
    const actions = net.manager.matchOf(ha.playerId)!.activeCase!.solution.actions;
    for (const action of actions) {
      const ack = await call<ActionAck>((cb) =>
        a.emit('workstation:action', action as InteractionAction, cb),
      );
      expect(ack.ok, JSON.stringify(action)).toBe(true);
      clock += 1500;
    }
    const endA = next(a, 'match:end');
    const endB = next(b2, 'match:end');
    clock += 30_000;
    const [ea, eb] = (await Promise.all([endA, endB])) as [MatchEnd, MatchEnd];
    expect(ea.result.reason).toBe('repaired');
    expect(ea.result.winnerTeamId).toBe(sa.teamId);
    expect(eb.result).toEqual(ea.result);
    expect(ea.report?.repaired).toBe(true);
    expect(ea.report?.faults.length).toBeGreaterThan(0);

    // A forged "I won" style payload is rejected outright.
    const forged = await call<ActionAck>((cb) =>
      b2.emit('workstation:action', { type: 'repair-complete' } as unknown as InteractionAction, cb),
    );
    expect(forged.ok).toBe(false);

    const voted = next(b2, 'match:state');
    a.emit('match:rematch');
    const snap = (await voted) as MatchSnapshot;
    expect(snap.rematchVotes).toEqual([ha.playerId]);

    a.disconnect();
    b2.disconnect();
  }, 20_000);

  it('quick match pairs two players into one public lobby', async () => {
    const a = connect();
    const b = connect();
    await hello(a, 'Q1');
    await hello(b, 'Q2');
    const ra = await call<MatchAck>((ack) => a.emit('match:quick', { difficulty: 'intermediate' }, ack));
    const rb = await call<MatchAck>((ack) => b.emit('match:quick', { difficulty: 'intermediate' }, ack));
    expect(ra.ok && rb.ok && ra.match.id === rb.match.id).toBe(true);
    expect(rb.ok && rb.match.isPublic && rb.match.players.length).toBe(2);
    a.disconnect();
    b.disconnect();
  });

  it('match events require hello first', async () => {
    const c = connect();
    const r = await call<MatchAck>((ack) => c.emit('match:create', {}, ack));
    expect(r).toEqual({ ok: false, error: 'Say hello first.' });
    c.disconnect();
  });
});
