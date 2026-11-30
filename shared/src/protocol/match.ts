import type { WorkOrder } from '../cases/generator';
import type { RoundReport } from '../cases/report';
import { DIFFICULTIES, type Difficulty } from '../faults/types';
import type { Phase, PlayerView } from '../workstation/state';

/**
 * Competitive match protocol. Everything here is public: snapshots go to every
 * player in a match, so they never contain hidden case information.
 */

export type MatchPhase = 'lobby' | 'countdown' | 'running' | 'finished';

export interface MatchSettings {
  difficulty: Difficulty;
  /** Players per team. 1 = 1v1; 2 = 2v2 (teammates share one workstation). */
  teamSize: 1 | 2;
  /** Number of teams (2 today; the model supports more). */
  teams: number;
  roundTimeLimitS: number;
  /** Show how many problems each team has fixed while the round runs. */
  revealFaultCount: boolean;
}

export const DEFAULT_TIME_LIMIT_S: Record<Difficulty, number> = {
  beginner: 8 * 60,
  intermediate: 12 * 60,
  advanced: 18 * 60,
  expert: 25 * 60,
};

export const COUNTDOWN_MS = 5000;

export function defaultMatchSettings(difficulty: Difficulty = 'beginner'): MatchSettings {
  return {
    difficulty,
    teamSize: 1,
    teams: 2,
    roundTimeLimitS: DEFAULT_TIME_LIMIT_S[difficulty],
    revealFaultCount: difficulty === 'beginner' || difficulty === 'intermediate',
  };
}

/** Accepts untrusted partial settings and returns a valid full set. */
export function sanitizeSettings(input: unknown, base: MatchSettings): MatchSettings {
  const v = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>;
  const difficulty = DIFFICULTIES.includes(v.difficulty as Difficulty)
    ? (v.difficulty as Difficulty)
    : base.difficulty;
  const teamSize = v.teamSize === 1 || v.teamSize === 2 ? v.teamSize : base.teamSize;
  const limit =
    typeof v.roundTimeLimitS === 'number' && Number.isFinite(v.roundTimeLimitS)
      ? Math.round(Math.min(60 * 60, Math.max(60, v.roundTimeLimitS)))
      : difficulty !== base.difficulty
        ? DEFAULT_TIME_LIMIT_S[difficulty]
        : base.roundTimeLimitS;
  const reveal =
    typeof v.revealFaultCount === 'boolean'
      ? v.revealFaultCount
      : difficulty !== base.difficulty
        ? defaultMatchSettings(difficulty).revealFaultCount
        : base.revealFaultCount;
  return { difficulty, teamSize, teams: base.teams, roundTimeLimitS: limit, revealFaultCount: reveal };
}

export interface MatchPlayerInfo {
  /** Public id (the reconnect token is never shared). */
  id: string;
  name: string;
  teamId: number;
  ready: boolean;
  connected: boolean;
  host: boolean;
}

export type TeamStatus = 'waiting' | Phase | 'burn-in' | 'finished' | 'forfeited';

export interface TeamProgress {
  teamId: number;
  status: TeamStatus;
  powerOn: boolean;
  /** How many times the team has powered the PC on this round. */
  bootCount: number;
  /** Only when settings.revealFaultCount (or after the round). */
  resolved: number | null;
  total: number | null;
  completionMs: number | null;
}

export interface RoundTeamResult {
  teamId: number;
  players: string[];
  finished: boolean;
  completionMs: number | null;
  resolved: number;
  total: number;
  score: number;
  forfeited: boolean;
  place: number;
}

export interface RoundResult {
  round: number;
  /** null = draw / no winner. */
  winnerTeamId: number | null;
  reason: 'repaired' | 'time-limit' | 'forfeit';
  teams: RoundTeamResult[];
}

export interface MatchSnapshot {
  id: string;
  /** Room code for private matches (null for quick-match rooms). */
  code: string | null;
  isPublic: boolean;
  phase: MatchPhase;
  settings: MatchSettings;
  players: MatchPlayerInfo[];
  round: number;
  countdownEndsAtMs: number | null;
  roundStartedAtMs: number | null;
  roundEndsAtMs: number | null;
  /** Server clock when the snapshot was made (client clock offset). */
  serverNowMs: number;
  progress: TeamProgress[];
  lastResult: RoundResult | null;
  rematchVotes: string[];
}

/** Sent to each team when a round starts. Contains that team's own view only. */
export interface MatchStart {
  matchId: string;
  round: number;
  teamId: number;
  caseId: string;
  workOrder: WorkOrder;
  view: PlayerView;
  roundStartedAtMs: number;
  roundEndsAtMs: number;
  serverNowMs: number;
}

export interface MatchEnd {
  result: RoundResult;
  /** The receiving team's own report (explanations of their case). */
  report: RoundReport | null;
}

export interface HelloResult {
  playerId: string;
  /** Keep this (sessionStorage) to resume after a disconnect. */
  token: string;
  match: MatchSnapshot | null;
  /** When resuming into a running round. */
  start: MatchStart | null;
}

export type MatchAck = { ok: true; match: MatchSnapshot } | { ok: false; error: string };
