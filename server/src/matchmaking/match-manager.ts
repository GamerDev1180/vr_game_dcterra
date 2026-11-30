import { randomBytes, randomInt } from 'node:crypto';
import {
  type ActionAck,
  type Difficulty,
  type HelloResult,
  type MatchAck,
  type MatchSettings,
  defaultMatchSettings,
  sanitizeSettings,
} from '@itvr/shared';
import { Match, type MatchSink } from '../matches/match';

export interface PlayerRecord {
  id: string;
  /** Secret: proves identity when reconnecting. Never broadcast. */
  token: string;
  name: string;
  matchId: string | null;
  connected: boolean;
  lastSeenMs: number;
}

export interface ManagerOptions {
  now?: () => number;
  sink: MatchSink;
  seed?: () => string;
  disconnectGraceMs?: number;
}

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O/1/I/L
const CODE_LENGTH = 6;

export function cleanName(raw: unknown): string {
  const s =
    typeof raw === 'string'
      ? [...raw]
          .filter((ch) => ch.charCodeAt(0) >= 32 && ch !== '<' && ch !== '>')
          .join('')
          .trim()
          .slice(0, 20)
      : '';
  return s || `Tech-${randomInt(100, 999)}`;
}

/**
 * Matchmaking: player identities, private rooms (join by code) and quick match
 * (first open public lobby of the same difficulty, else a new one).
 */
export class MatchManager {
  private readonly players = new Map<string, PlayerRecord>();
  private readonly byToken = new Map<string, PlayerRecord>();
  private readonly matches = new Map<string, Match>();
  private readonly byCode = new Map<string, Match>();
  private readonly now: () => number;

  constructor(private readonly o: ManagerOptions) {
    this.now = o.now ?? Date.now;
  }

  /** Identify a connection. A valid token resumes the same player (and their match seat). */
  hello(name: unknown, token?: unknown): HelloResult & { record: PlayerRecord } {
    const existing = typeof token === 'string' ? this.byToken.get(token) : undefined;
    if (existing) {
      existing.connected = true;
      existing.lastSeenMs = this.now();
      if (typeof name === 'string' && name.trim()) existing.name = cleanName(name);
      const match = existing.matchId ? this.matches.get(existing.matchId) : undefined;
      if (match?.has(existing.id)) {
        const start = match.reconnect(existing.id);
        return {
          record: existing,
          playerId: existing.id,
          token: existing.token,
          match: match.snapshot(),
          start,
        };
      }
      existing.matchId = null;
      return { record: existing, playerId: existing.id, token: existing.token, match: null, start: null };
    }
    const rec: PlayerRecord = {
      id: randomBytes(6).toString('hex'),
      token: randomBytes(18).toString('base64url'),
      name: cleanName(name),
      matchId: null,
      connected: true,
      lastSeenMs: this.now(),
    };
    this.players.set(rec.id, rec);
    this.byToken.set(rec.token, rec);
    return { record: rec, playerId: rec.id, token: rec.token, match: null, start: null };
  }

  player(id: string): PlayerRecord | undefined {
    return this.players.get(id);
  }

  matchOf(playerId: string): Match | null {
    const p = this.players.get(playerId);
    const m = p?.matchId ? this.matches.get(p.matchId) : undefined;
    if (m?.has(playerId)) return m;
    if (p) p.matchId = null; // removed by the match (e.g. lobby disconnect grace)
    return null;
  }

  private newMatch(settings: MatchSettings, isPublic: boolean): Match {
    let code: string | null = null;
    if (!isPublic) {
      do {
        code = Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join(
          '',
        );
      } while (this.byCode.has(code));
    }
    const m = new Match({
      id: randomBytes(6).toString('hex'),
      code,
      isPublic,
      settings,
      now: this.now,
      sink: this.o.sink,
      ...(this.o.seed ? { seed: this.o.seed } : {}),
      ...(this.o.disconnectGraceMs != null ? { disconnectGraceMs: this.o.disconnectGraceMs } : {}),
    });
    this.matches.set(m.id, m);
    if (code) this.byCode.set(code, m);
    return m;
  }

  private enter(p: PlayerRecord, m: Match): MatchAck {
    this.leave(p.id);
    const r = m.join(p.id, p.name);
    if (!r.ok)
      return {
        ok: false,
        error: r.error === 'full' ? 'That match is full.' : 'That match has already started.',
      };
    p.matchId = m.id;
    return { ok: true, match: m.snapshot() };
  }

  create(playerId: string, settings: unknown): MatchAck {
    const p = this.players.get(playerId);
    if (!p) return { ok: false, error: 'Say hello first.' };
    const s = sanitizeSettings(settings, defaultMatchSettings());
    return this.enter(p, this.newMatch(s, false));
  }

  joinByCode(playerId: string, code: unknown): MatchAck {
    const p = this.players.get(playerId);
    if (!p) return { ok: false, error: 'Say hello first.' };
    const m = typeof code === 'string' ? this.byCode.get(code.trim().toUpperCase()) : undefined;
    if (!m) return { ok: false, error: 'No match with that code.' };
    return this.enter(p, m);
  }

  quick(playerId: string, difficulty: Difficulty): MatchAck {
    const p = this.players.get(playerId);
    if (!p) return { ok: false, error: 'Say hello first.' };
    const current = this.matchOf(playerId);
    if (current?.isPublic && current.phase === 'lobby' && current.settings.difficulty === difficulty)
      return { ok: true, match: current.snapshot() };
    const open = [...this.matches.values()].find(
      (m) =>
        m.isPublic &&
        m.phase === 'lobby' &&
        m.settings.difficulty === difficulty &&
        m.size < m.capacity &&
        !m.has(playerId),
    );
    return this.enter(p, open ?? this.newMatch(defaultMatchSettings(difficulty), true));
  }

  leave(playerId: string): void {
    const p = this.players.get(playerId);
    const m = this.matchOf(playerId);
    if (p) p.matchId = null;
    if (!m) return;
    m.leave(playerId);
    if (m.isEmpty) this.drop(m);
  }

  disconnect(playerId: string): void {
    const p = this.players.get(playerId);
    if (!p) return;
    p.connected = false;
    p.lastSeenMs = this.now();
    this.matchOf(playerId)?.disconnect(playerId);
  }

  action(playerId: string, payload: unknown): ActionAck | null {
    return this.matchOf(playerId)?.action(playerId, payload) ?? null;
  }

  private drop(m: Match): void {
    this.matches.delete(m.id);
    if (m.code) this.byCode.delete(m.code);
  }

  /** Server loop: advance every match; forget players gone for a long time. */
  tick(): void {
    for (const m of [...this.matches.values()]) {
      m.tick();
      if (m.isEmpty) this.drop(m);
    }
    const now = this.now();
    for (const p of [...this.players.values()]) {
      if (p.connected || now - p.lastSeenMs < 10 * 60_000) continue;
      this.leave(p.id);
      this.players.delete(p.id);
      this.byToken.delete(p.token);
    }
  }

  get stats(): { players: number; matches: number } {
    return { players: this.players.size, matches: this.matches.size };
  }
}
