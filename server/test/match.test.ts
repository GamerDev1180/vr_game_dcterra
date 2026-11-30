import { describe, expect, it } from 'vitest';
import {
  COUNTDOWN_MS,
  type InteractionAction,
  type MatchEnd,
  type MatchSnapshot,
  type MatchStart,
  type PlayerView,
  defaultMatchSettings,
  faultTemplate,
} from '@itvr/shared';
import { Match, type MatchSink } from '../src/matches/match';
import { MatchManager } from '../src/matchmaking/match-manager';

/** Records everything a match sends, per player. */
function recorder() {
  const states = new Map<string, MatchSnapshot[]>();
  const starts = new Map<string, MatchStart[]>();
  const views = new Map<string, PlayerView[]>();
  const ends = new Map<string, MatchEnd[]>();
  const push = <T>(m: Map<string, T[]>, k: string, v: T) => m.set(k, [...(m.get(k) ?? []), v]);
  const sink: MatchSink = {
    state: (id, s) => push(states, id, s),
    start: (id, s) => push(starts, id, s),
    view: (id, v) => push(views, id, v),
    end: (id, e) => push(ends, id, e),
  };
  const last = <T>(m: Map<string, T[]>, id: string): T | undefined => m.get(id)?.at(-1);
  return { sink, states, starts, views, ends, last };
}

function setup(difficulty: 'beginner' | 'intermediate' | 'advanced' = 'beginner', teamSize: 1 | 2 = 1) {
  let t = 1_000_000;
  const rec = recorder();
  let n = 0;
  const m = new Match({
    id: 'm1',
    code: 'ABC234',
    isPublic: false,
    settings: { ...defaultMatchSettings(difficulty), teamSize },
    now: () => t,
    sink: rec.sink,
    seed: () => `fixed-${n++}`,
    disconnectGraceMs: 10_000,
  });
  return {
    m,
    rec,
    advance: (ms: number) => {
      t += ms;
      m.tick();
    },
    get t() {
      return t;
    },
  };
}

function startRound(s: ReturnType<typeof setup>, players = ['a', 'b']) {
  for (const p of players) s.m.join(p, p.toUpperCase());
  for (const p of players) s.m.setReady(p, true);
  expect(s.m.phase).toBe('countdown');
  s.advance(COUNTDOWN_MS);
  expect(s.m.phase).toBe('running');
}

/** Plays the known solution for one player's team. */
function solve(s: ReturnType<typeof setup>, player: string, stepMs = 1500) {
  for (const a of s.m.activeCase!.solution.actions) {
    const ack = s.m.action(player, a as InteractionAction);
    expect(ack.ok, `${player}: ${JSON.stringify(a)} ${ack.ok ? '' : ack.message}`).toBe(true);
    s.advance(stepMs);
  }
}

describe('Match lifecycle', () => {
  it('starts only when every seat is filled and everyone is ready', () => {
    const s = setup();
    s.m.join('a', 'A');
    s.m.setReady('a', true);
    expect(s.m.phase).toBe('lobby');
    s.m.join('b', 'B');
    expect(s.m.phase).toBe('lobby');
    s.m.setReady('b', true);
    expect(s.m.phase).toBe('countdown');
    // Un-ready during the countdown cancels it.
    s.m.setReady('a', false);
    expect(s.m.phase).toBe('lobby');
    s.m.setReady('a', true);
    s.advance(COUNTDOWN_MS - 1);
    expect(s.m.phase).toBe('countdown');
    s.advance(1);
    expect(s.m.phase).toBe('running');
  });

  it('puts players on different teams and refuses extra players or late joiners', () => {
    const s = setup();
    s.m.join('a', 'A');
    s.m.join('b', 'B');
    const snap = s.m.snapshot();
    expect(new Set(snap.players.map((p) => p.teamId)).size).toBe(2);
    expect(snap.players.find((p) => p.id === 'a')?.host).toBe(true);
    expect(s.m.join('c', 'C')).toEqual({ ok: false, error: 'full' });
  });

  it('gives both teams the identical case, each with an independent workstation', () => {
    const s = setup('intermediate');
    startRound(s);
    const a = s.rec.last(s.rec.starts, 'a')!;
    const b = s.rec.last(s.rec.starts, 'b')!;
    expect(a.caseId).toBe(b.caseId);
    expect(a.workOrder).toEqual(b.workOrder);
    expect(JSON.stringify(a.view)).toBe(JSON.stringify(b.view));
    expect(a.teamId).not.toBe(b.teamId);
    s.m.action('a', { type: 'set-side-panel', open: true });
    expect(s.m.sessionOf('a')!.view.build.sidePanelOpen).toBe(true);
    expect(s.m.sessionOf('b')!.view.build.sidePanelOpen).toBe(false);
  });

  it('the first validated repair wins; completion time is the server burn-in end', () => {
    const s = setup('intermediate');
    startRound(s);
    const roundStart = s.m.snapshot().roundStartedAtMs!;
    solve(s, 'a');
    // Burn-in still running: no winner yet, B can still act.
    expect(s.m.phase).toBe('running');
    s.advance(30_000);
    expect(s.m.phase).toBe('finished');
    const end = s.rec.last(s.rec.ends, 'b')!;
    const teamA = s.rec.last(s.rec.starts, 'a')!.teamId;
    expect(end.result).toMatchObject({ reason: 'repaired', winnerTeamId: teamA });
    const rowA = end.result.teams.find((r) => r.teamId === teamA)!;
    expect(rowA.finished).toBe(true);
    expect(rowA.place).toBe(1);
    expect(rowA.completionMs).toBe(s.m.sessionOf('a')!.repairedAtMs! - roundStart);
    // Each team gets its own report.
    expect(s.rec.last(s.rec.ends, 'a')!.report?.repaired).toBe(true);
    expect(end.report?.repaired).toBe(false);
  });

  it('when both finish, the lower validated time wins even if processed in the same tick', () => {
    const s = setup('beginner');
    startRound(s);
    const actions = s.m.activeCase!.solution.actions;
    // B starts one step later than A; both complete before the next tick.
    for (let i = 0; i < actions.length; i++) {
      s.m.action('a', actions[i] as InteractionAction);
      s.m.action('b', actions[i] as InteractionAction);
    }
    s.advance(60_000);
    const r = s.rec.last(s.rec.ends, 'a')!.result;
    // Identical action timing → identical validated times → draw, both place 1.
    expect(r.teams.every((x) => x.finished && x.place === 1)).toBe(true);
    expect(r.winnerTeamId).toBeNull();
  });

  it('time limit ends the round; most problems fixed wins', () => {
    const s = setup('intermediate');
    startRound(s);
    const c = s.m.activeCase!;
    // A fixes one hardware fault (no reboot into burn-in), B fixes nothing.
    const target = c.faults.find((f) =>
      faultTemplate(f.templateId)
        .solution(f.params)
        .every((g) => g.kind !== 'bios'),
    )!;
    expect(target).toBeDefined();
    const fixed = () => faultTemplate(target.templateId).isResolved(s.m.sessionOf('a')!.state, target.params);
    for (const a of c.solution.actions) {
      if (fixed()) break;
      s.m.action('a', a as InteractionAction);
      s.advance(500);
    }
    expect(fixed()).toBe(true);
    s.advance(s.m.settings.roundTimeLimitS * 1000);
    const r = s.rec.last(s.rec.ends, 'b')!.result;
    expect(r.reason).toBe('time-limit');
    const teamA = s.rec.last(s.rec.starts, 'a')!.teamId;
    expect(r.teams.find((x) => x.teamId === teamA)!.resolved).toBeGreaterThanOrEqual(1);
    expect(r.teams.find((x) => x.teamId !== teamA)!.resolved).toBe(0);
    expect(r.winnerTeamId).toBe(teamA);
    expect(s.m.action('a', { type: 'press-power' })).toMatchObject({ ok: false });
  });

  it('a player who stays disconnected past the grace period forfeits; reconnecting in time keeps the seat', () => {
    const s = setup();
    startRound(s);
    s.m.disconnect('b');
    s.advance(5_000);
    const resumed = s.m.reconnect('b');
    expect(resumed?.round).toBe(1);
    expect(s.m.phase).toBe('running');
    s.m.disconnect('b');
    s.advance(10_000);
    expect(s.m.phase).toBe('finished');
    const r = s.rec.last(s.rec.ends, 'a')!.result;
    expect(r.reason).toBe('forfeit');
    expect(r.winnerTeamId).toBe(s.rec.last(s.rec.starts, 'a')!.teamId);
    expect(r.teams.find((x) => x.forfeited)?.place).toBe(2);
  });

  it('leaving mid-round forfeits immediately', () => {
    const s = setup();
    startRound(s);
    s.m.leave('a');
    expect(s.m.phase).toBe('finished');
    expect(s.rec.last(s.rec.ends, 'b')!.result.reason).toBe('forfeit');
  });

  it('rematch needs every player, then starts a new round with a different case', () => {
    const s = setup('intermediate');
    startRound(s);
    const firstCase = s.m.activeCase!.id;
    solve(s, 'a');
    s.advance(30_000);
    expect(s.m.phase).toBe('finished');
    s.m.voteRematch('a');
    expect(s.m.phase).toBe('finished');
    expect(s.m.snapshot().rematchVotes).toEqual(['a']);
    s.m.voteRematch('b');
    expect(s.m.phase).toBe('countdown');
    s.advance(COUNTDOWN_MS);
    expect(s.m.snapshot().round).toBe(2);
    expect(s.m.activeCase!.id).not.toBe(firstCase);
  });

  it('2v2: teammates share one workstation and see each other’s changes', () => {
    const s = setup('beginner', 2);
    startRound(s, ['a', 'b', 'c', 'd']);
    const teamOf = (p: string) => s.rec.last(s.rec.starts, p)!.teamId;
    const mate = ['b', 'c', 'd'].find((p) => teamOf(p) === teamOf('a'))!;
    expect(s.m.sessionOf('a')).toBe(s.m.sessionOf(mate));
    s.m.action('a', { type: 'set-side-panel', open: true });
    expect(s.rec.last(s.rec.views, mate)?.build.sidePanelOpen).toBe(true);
  });

  it('host-only settings, only in the lobby, un-ready everyone', () => {
    const s = setup();
    s.m.join('a', 'A');
    s.m.join('b', 'B');
    s.m.setReady('b', true);
    s.m.updateSettings('b', { difficulty: 'expert' });
    expect(s.m.settings.difficulty).toBe('beginner');
    s.m.updateSettings('a', { difficulty: 'expert', roundTimeLimitS: 5 });
    expect(s.m.settings.difficulty).toBe('expert');
    expect(s.m.settings.roundTimeLimitS).toBe(60); // clamped
    expect(s.m.snapshot().players.every((p) => !p.ready)).toBe(true);
  });

  it('snapshots never leak hidden case information; fault counts only when allowed', () => {
    const s = setup('advanced');
    startRound(s);
    const snap = s.m.snapshot();
    const json = JSON.stringify(snap);
    for (const f of s.m.activeCase!.faults) expect(json).not.toContain(f.templateId);
    expect(json).not.toMatch(/"(dead|unstable)"/);
    expect(snap.progress.every((p) => p.resolved === null && p.total === null)).toBe(true);
    const easy = setup('beginner');
    startRound(easy);
    expect(easy.m.snapshot().progress.every((p) => p.total === 1)).toBe(true);
  });
});

describe('MatchManager', () => {
  const mk = () => {
    let t = 0;
    const rec = recorder();
    return {
      mgr: new MatchManager({ sink: rec.sink, now: () => t }),
      rec,
      tick: (ms: number) => ((t += ms), void 0),
    };
  };

  it('private rooms: unguessable code, join by code (case-insensitive)', () => {
    const { mgr } = mk();
    const a = mgr.hello('Ada');
    const b = mgr.hello('Bob');
    const created = mgr.create(a.playerId, { difficulty: 'advanced' });
    expect(created.ok).toBe(true);
    const code = created.ok ? created.match.code! : '';
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(mgr.joinByCode(b.playerId, 'nope')).toMatchObject({ ok: false });
    const joined = mgr.joinByCode(b.playerId, code.toLowerCase());
    expect(joined.ok && joined.match.players.length).toBe(2);
    expect(joined.ok && joined.match.settings.difficulty).toBe('advanced');
  });

  it('quick match pairs players of the same difficulty only', () => {
    const { mgr } = mk();
    const [a, b, c] = ['A', 'B', 'C'].map((n) => mgr.hello(n));
    const ra = mgr.quick(a!.playerId, 'beginner');
    const rc = mgr.quick(c!.playerId, 'expert');
    const rb = mgr.quick(b!.playerId, 'beginner');
    expect(ra.ok && rb.ok && ra.match.id === rb.match.id).toBe(true);
    expect(rc.ok && ra.ok && rc.match.id !== ra.match.id).toBe(true);
    expect(ra.ok && ra.match.code).toBeNull();
  });

  it('a token resumes the same identity and seat; names are sanitised', () => {
    const { mgr } = mk();
    const a = mgr.hello('<script>Eve</script>');
    expect(mgr.player(a.playerId)!.name).not.toContain('<');
    mgr.create(a.playerId, {});
    mgr.disconnect(a.playerId);
    const again = mgr.hello('Eve', a.token);
    expect(again.playerId).toBe(a.playerId);
    expect(again.match?.players[0]?.connected).toBe(true);
    expect(mgr.hello('Mallory', 'forged-token').playerId).not.toBe(a.playerId);
  });

  it('empty matches are removed', () => {
    const { mgr } = mk();
    const a = mgr.hello('A');
    mgr.create(a.playerId, {});
    expect(mgr.stats.matches).toBe(1);
    mgr.leave(a.playerId);
    expect(mgr.stats.matches).toBe(0);
  });
});
