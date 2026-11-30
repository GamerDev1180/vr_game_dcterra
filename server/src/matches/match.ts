import { randomBytes } from 'node:crypto';
import {
  type ActionAck,
  COUNTDOWN_MS,
  type CaseHistoryEntry,
  type GeneratedCase,
  type MatchEnd,
  type MatchPhase,
  type MatchPlayerInfo,
  type MatchSettings,
  type MatchSnapshot,
  type MatchStart,
  type PlayerView,
  type RoundResult,
  type RoundTeamResult,
  type TeamProgress,
  faultTemplate,
  generateCase,
  sanitizeSettings,
  variantKey,
} from '@itvr/shared';
import { WorkstationSession } from '../game-state/workstation-session';

/** Where a match sends things. The socket layer maps player ids to sockets. */
export interface MatchSink {
  state(playerId: string, snapshot: MatchSnapshot): void;
  start(playerId: string, start: MatchStart): void;
  view(playerId: string, view: PlayerView): void;
  end(playerId: string, end: MatchEnd): void;
}

export interface MatchOptions {
  id: string;
  code: string | null;
  isPublic: boolean;
  settings: MatchSettings;
  now: () => number;
  sink: MatchSink;
  /** Case seed source (CSPRNG by default; fixed in tests). */
  seed?: () => string;
  /** How long a disconnected player keeps their place. */
  disconnectGraceMs?: number;
}

interface Member {
  id: string;
  name: string;
  teamId: number;
  ready: boolean;
  connected: boolean;
  disconnectedAtMs: number | null;
  joinedAt: number;
}

interface Team {
  id: number;
  session: WorkstationSession | null;
  forfeited: boolean;
}

export type JoinError = 'full' | 'in-progress';

/**
 * One competitive match: lobby → countdown → running → finished (→ rematch).
 *
 * The match owns the clock-sensitive rules: when a round starts, the round
 * timer, completion and winner determination, disconnects and forfeits. Every
 * team gets its own authoritative WorkstationSession built from the SAME
 * generated case, so the repair requirements are identical.
 * Driven by `tick()` from the server loop — there are no timers inside, so it is
 * fully deterministic under test.
 */
export class Match {
  readonly id: string;
  readonly code: string | null;
  readonly isPublic: boolean;
  private settingsValue: MatchSettings;
  private phaseValue: MatchPhase = 'lobby';
  private readonly members = new Map<string, Member>();
  private hostId: string | null = null;
  private teams: Team[] = [];
  private round = 0;
  private countdownEndsAtMs: number | null = null;
  private roundStartedAtMs: number | null = null;
  private roundEndsAtMs: number | null = null;
  private currentCase: GeneratedCase | null = null;
  private lastResult: RoundResult | null = null;
  private readonly rematchVotes = new Set<string>();
  private readonly history: CaseHistoryEntry[] = [];
  private lastProgressKey = '';
  private readonly now: () => number;
  private readonly sink: MatchSink;
  private readonly seed: () => string;
  private readonly graceMs: number;
  private joinCounter = 0;

  constructor(o: MatchOptions) {
    this.id = o.id;
    this.code = o.code;
    this.isPublic = o.isPublic;
    this.settingsValue = o.settings;
    this.now = o.now;
    this.sink = o.sink;
    this.seed = o.seed ?? (() => randomBytes(6).toString('hex'));
    this.graceMs = o.disconnectGraceMs ?? 30_000;
    this.resetTeams();
  }

  get phase(): MatchPhase {
    return this.phaseValue;
  }

  get settings(): MatchSettings {
    return this.settingsValue;
  }

  get capacity(): number {
    return this.settingsValue.teams * this.settingsValue.teamSize;
  }

  get size(): number {
    return this.members.size;
  }

  get isEmpty(): boolean {
    return this.members.size === 0;
  }

  has(playerId: string): boolean {
    return this.members.has(playerId);
  }

  /** Server-only: the case being played (tests, debugging). */
  get activeCase(): GeneratedCase | null {
    return this.currentCase;
  }

  /** Server-only: a team's authoritative session. */
  sessionOf(playerId: string): WorkstationSession | null {
    const m = this.members.get(playerId);
    return m ? (this.teams[m.teamId]?.session ?? null) : null;
  }

  private resetTeams(): void {
    this.teams = Array.from({ length: this.settingsValue.teams }, (_, id) => ({
      id,
      session: null,
      forfeited: false,
    }));
  }

  // ------------------------------------------------------------ membership

  join(playerId: string, name: string): { ok: true } | { ok: false; error: JoinError } {
    if (this.members.has(playerId)) return { ok: true };
    if (this.phaseValue !== 'lobby') return { ok: false, error: 'in-progress' };
    if (this.members.size >= this.capacity) return { ok: false, error: 'full' };
    const teamId = this.smallestTeam();
    this.members.set(playerId, {
      id: playerId,
      name,
      teamId,
      ready: false,
      connected: true,
      disconnectedAtMs: null,
      joinedAt: this.joinCounter++,
    });
    this.hostId ??= playerId;
    this.broadcast();
    return { ok: true };
  }

  private smallestTeam(): number {
    const counts = this.teams.map((t) => [...this.members.values()].filter((m) => m.teamId === t.id).length);
    let best = 0;
    for (let i = 1; i < counts.length; i++) if (counts[i]! < counts[best]!) best = i;
    return best;
  }

  leave(playerId: string): void {
    const m = this.members.get(playerId);
    if (!m) return;
    this.members.delete(playerId);
    this.rematchVotes.delete(playerId);
    if (this.hostId === playerId) {
      const next = [...this.members.values()].sort((a, b) => a.joinedAt - b.joinedAt)[0];
      this.hostId = next?.id ?? null;
    }
    if (this.phaseValue === 'countdown') this.cancelCountdown();
    if (this.phaseValue === 'running') this.forfeitEmptyTeams();
    if (this.phaseValue === 'finished' || this.phaseValue === 'lobby') this.rebalance();
    this.broadcast();
    if (this.phaseValue === 'running') this.checkRoundEnd();
  }

  /** Keeps teams balanced in the lobby after someone leaves. */
  private rebalance(): void {
    for (const m of [...this.members.values()].sort((a, b) => a.joinedAt - b.joinedAt)) {
      const counts = this.teams.map(
        (t) => [...this.members.values()].filter((x) => x.teamId === t.id).length,
      );
      const mine = counts[m.teamId]!;
      const min = Math.min(...counts);
      if (mine - min >= 2) m.teamId = counts.indexOf(min);
    }
  }

  disconnect(playerId: string): void {
    const m = this.members.get(playerId);
    if (!m || !m.connected) return;
    m.connected = false;
    m.disconnectedAtMs = this.now();
    m.ready = false;
    this.rematchVotes.delete(playerId);
    if (this.phaseValue === 'countdown') this.cancelCountdown();
    this.broadcast();
  }

  /** Player came back within the grace period. Returns their round start when a round is running. */
  reconnect(playerId: string): MatchStart | null {
    const m = this.members.get(playerId);
    if (!m) return null;
    m.connected = true;
    m.disconnectedAtMs = null;
    this.broadcast();
    return this.phaseValue === 'running' ? this.startFor(m) : null;
  }

  setReady(playerId: string, ready: boolean): void {
    const m = this.members.get(playerId);
    if (!m || (this.phaseValue !== 'lobby' && this.phaseValue !== 'countdown')) return;
    m.ready = ready;
    if (!ready && this.phaseValue === 'countdown') this.cancelCountdown();
    this.broadcast();
    this.maybeStartCountdown();
  }

  updateSettings(playerId: string, partial: unknown): void {
    if (playerId !== this.hostId || this.phaseValue !== 'lobby') return;
    const next = sanitizeSettings(partial, this.settingsValue);
    const resize = next.teamSize !== this.settingsValue.teamSize;
    if (resize && this.members.size > next.teams * next.teamSize) return;
    this.settingsValue = next;
    // Changing the rules un-readies everyone so nobody starts on settings they did not see.
    for (const m of this.members.values()) m.ready = false;
    if (resize) {
      this.resetTeams();
      this.rebalance();
    }
    this.broadcast();
  }

  voteRematch(playerId: string): void {
    if (this.phaseValue !== 'finished' || !this.members.has(playerId)) return;
    this.rematchVotes.add(playerId);
    const connected = [...this.members.values()].filter((m) => m.connected);
    if (connected.length === this.capacity && connected.every((m) => this.rematchVotes.has(m.id))) {
      for (const m of this.members.values()) m.ready = true;
      this.phaseValue = 'lobby';
      this.rematchVotes.clear();
      this.resetTeams();
      this.maybeStartCountdown();
    }
    this.broadcast();
  }

  // ------------------------------------------------------------ round flow

  private maybeStartCountdown(): void {
    if (this.phaseValue !== 'lobby') return;
    if (this.members.size !== this.capacity) return;
    const all = [...this.members.values()];
    if (!all.every((m) => m.ready && m.connected)) return;
    this.phaseValue = 'countdown';
    this.countdownEndsAtMs = this.now() + COUNTDOWN_MS;
    this.broadcast();
  }

  private cancelCountdown(): void {
    this.phaseValue = 'lobby';
    this.countdownEndsAtMs = null;
  }

  private startRound(): void {
    const s = this.settingsValue;
    const c = generateCase({ seed: this.seed(), difficulty: s.difficulty, history: this.history });
    this.currentCase = c;
    this.round++;
    this.resetTeams();
    const now = this.now();
    for (const t of this.teams) {
      const members = this.teamMembers(t.id).length;
      // Same generated case for every team; each gets an independent copy.
      t.session = new WorkstationSession(structuredClone(c.initial), {
        case: c,
        now: this.now,
        maxActionsPerWindow: 20 * Math.max(1, members),
      });
    }
    this.history.unshift({
      faults: c.faults.map((f) => ({
        templateId: f.templateId,
        variantKey: variantKey(f.templateId, f.params),
      })),
      variant: c.variant,
    });
    this.history.length = Math.min(this.history.length, 8);
    this.phaseValue = 'running';
    this.countdownEndsAtMs = null;
    this.roundStartedAtMs = now;
    this.roundEndsAtMs = now + s.roundTimeLimitS * 1000;
    this.lastResult = null;
    for (const m of this.members.values()) this.sink.start(m.id, this.startFor(m));
    this.lastProgressKey = '';
    this.broadcast();
  }

  private startFor(m: Member): MatchStart {
    const t = this.teams[m.teamId]!;
    const c = this.currentCase!;
    return {
      matchId: this.id,
      round: this.round,
      teamId: m.teamId,
      caseId: c.id,
      workOrder: c.workOrder,
      view: t.session!.view,
      roundStartedAtMs: this.roundStartedAtMs!,
      roundEndsAtMs: this.roundEndsAtMs!,
      serverNowMs: this.now(),
    };
  }

  private teamMembers(teamId: number): Member[] {
    return [...this.members.values()].filter((m) => m.teamId === teamId);
  }

  /** A player's interaction with their team's workstation. Never trusted beyond what the session allows. */
  action(playerId: string, payload: unknown): ActionAck {
    const m = this.members.get(playerId);
    const team = m ? this.teams[m.teamId] : undefined;
    if (!m || this.phaseValue !== 'running' || !team?.session || team.forfeited) {
      return { ok: false, revision: -1, reason: 'no-session', message: 'No running round.' };
    }
    // A round past its time limit accepts nothing more, even before the next tick.
    if (this.now() >= (this.roundEndsAtMs ?? Infinity)) {
      this.tick();
      return { ok: false, revision: -1, reason: 'no-session', message: 'Time is up.' };
    }
    const ack = team.session.handle(payload);
    if (ack.ok)
      for (const mate of this.teamMembers(team.id))
        if (mate.id !== playerId) this.sink.view(mate.id, ack.view);
    this.emitProgressIfChanged();
    this.checkRoundEnd();
    return ack;
  }

  tick(): void {
    const now = this.now();
    // Disconnect grace.
    for (const m of [...this.members.values()]) {
      if (m.connected || m.disconnectedAtMs == null || now - m.disconnectedAtMs < this.graceMs) continue;
      if (this.phaseValue === 'running') {
        m.disconnectedAtMs = null; // keep the seat for the result screen, but stop re-checking
        this.forfeitEmptyTeams();
      } else this.leave(m.id);
    }
    if (this.phaseValue === 'countdown' && this.countdownEndsAtMs != null && now >= this.countdownEndsAtMs) {
      this.startRound();
      return;
    }
    if (this.phaseValue !== 'running') return;
    for (const t of this.teams) {
      const view = t.session?.tick();
      if (view) for (const m of this.teamMembers(t.id)) this.sink.view(m.id, view);
    }
    this.emitProgressIfChanged();
    this.checkRoundEnd();
  }

  private forfeitEmptyTeams(): void {
    for (const t of this.teams) {
      if (t.forfeited) continue;
      const present = this.teamMembers(t.id).filter(
        (m) => m.connected || (m.disconnectedAtMs != null && this.now() - m.disconnectedAtMs < this.graceMs),
      );
      if (present.length === 0) t.forfeited = true;
    }
  }

  private checkRoundEnd(): void {
    if (this.phaseValue !== 'running') return;
    const finished = this.teams.filter((t) => !t.forfeited && t.session?.repairedAtMs != null);
    if (finished.length > 0) return this.endRound('repaired');
    if (this.now() >= this.roundEndsAtMs!) return this.endRound('time-limit');
    const active = this.teams.filter((t) => !t.forfeited);
    if (this.teams.length > 1 && active.length <= 1) return this.endRound('forfeit');
  }

  private endRound(reason: RoundResult['reason']): void {
    const startedAt = this.roundStartedAtMs!;
    const reports = new Map(this.teams.map((t) => [t.id, t.session?.report() ?? null]));
    const rows: RoundTeamResult[] = this.teams.map((t) => {
      const report = reports.get(t.id)!;
      const repairedAt = t.session?.repairedAtMs ?? null;
      return {
        teamId: t.id,
        players: this.teamMembers(t.id).map((m) => m.name),
        finished: repairedAt != null && !t.forfeited,
        completionMs: repairedAt != null ? repairedAt - startedAt : null,
        resolved: report?.faults.filter((f) => f.resolved).length ?? 0,
        total: report?.faults.length ?? 0,
        score: t.forfeited ? 0 : (report?.score ?? 0),
        forfeited: t.forfeited,
        place: 0,
      };
    });
    // Ranking: finished by validated time, then most problems fixed, then score; forfeits last.
    const key = (r: RoundTeamResult): number[] => [
      r.forfeited ? 1 : 0,
      r.finished ? 0 : 1,
      r.finished ? r.completionMs! : 0,
      -r.resolved,
      -r.score,
    ];
    const cmp = (a: RoundTeamResult, b: RoundTeamResult) => {
      const ka = key(a);
      const kb = key(b);
      for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i]! - kb[i]!;
      return 0;
    };
    rows.sort(cmp);
    rows.forEach((r, i) => (r.place = i > 0 && cmp(rows[i - 1]!, r) === 0 ? rows[i - 1]!.place : i + 1));
    const top = rows[0];
    const winnerTeamId =
      top && rows.filter((r) => r.place === 1).length === 1 && !top.forfeited ? top.teamId : null;
    const result: RoundResult = { round: this.round, winnerTeamId, reason, teams: rows };
    this.lastResult = result;
    this.phaseValue = 'finished';
    this.rematchVotes.clear();
    for (const m of this.members.values()) m.ready = false;
    for (const m of this.members.values())
      this.sink.end(m.id, { result, report: reports.get(m.teamId) ?? null });
    this.broadcast();
  }

  // ------------------------------------------------------------ snapshots

  private progress(): TeamProgress[] {
    const revealNow = this.settingsValue.revealFaultCount || this.phaseValue === 'finished';
    const c = this.currentCase;
    return this.teams.map((t): TeamProgress => {
      const s = t.session;
      if (!s || !c)
        return {
          teamId: t.id,
          status: 'waiting',
          powerOn: false,
          bootCount: 0,
          resolved: null,
          total: null,
          completionMs: null,
        };
      const ws = s.state;
      const resolved = revealNow
        ? c.faults.filter((f) => faultTemplate(f.templateId).isResolved(ws, f.params)).length
        : null;
      const status: TeamProgress['status'] = t.forfeited
        ? 'forfeited'
        : s.repairedAtMs != null
          ? 'finished'
          : ws.runtime.phase === 'os' && ws.runtime.burnInEndsAtMs != null
            ? 'burn-in'
            : ws.runtime.phase;
      return {
        teamId: t.id,
        status,
        powerOn: ws.runtime.phase !== 'off',
        bootCount: ws.runtime.bootCount,
        resolved,
        total: revealNow ? c.faults.length : null,
        completionMs:
          s.repairedAtMs != null && this.roundStartedAtMs != null
            ? s.repairedAtMs - this.roundStartedAtMs
            : null,
      };
    });
  }

  private emitProgressIfChanged(): void {
    const key = JSON.stringify(this.progress());
    if (key === this.lastProgressKey) return;
    this.lastProgressKey = key;
    this.broadcast();
  }

  snapshot(): MatchSnapshot {
    const players: MatchPlayerInfo[] = [...this.members.values()]
      .sort((a, b) => a.joinedAt - b.joinedAt)
      .map((m) => ({
        id: m.id,
        name: m.name,
        teamId: m.teamId,
        ready: m.ready,
        connected: m.connected,
        host: m.id === this.hostId,
      }));
    return {
      id: this.id,
      code: this.code,
      isPublic: this.isPublic,
      phase: this.phaseValue,
      settings: this.settingsValue,
      players,
      round: this.round,
      countdownEndsAtMs: this.countdownEndsAtMs,
      roundStartedAtMs:
        this.phaseValue === 'lobby' || this.phaseValue === 'countdown' ? null : this.roundStartedAtMs,
      roundEndsAtMs: this.phaseValue === 'running' ? this.roundEndsAtMs : null,
      serverNowMs: this.now(),
      progress: this.progress(),
      lastResult: this.lastResult,
      rematchVotes: [...this.rematchVotes],
    };
  }

  private broadcast(): void {
    const snap = this.snapshot();
    for (const m of this.members.values()) if (m.connected) this.sink.state(m.id, snap);
  }
}
