import type { Difficulty } from '../faults/types';
import type { WorkOrder } from '../cases/generator';
import type { WorkstationRejectReason, ActionOutput } from '../workstation/reducer';
import type { PlayerView } from '../workstation/state';
import type { InteractionAction } from './actions';
import type { HelloResult, MatchAck, MatchEnd, MatchSettings, MatchSnapshot, MatchStart } from './match';

export const PROTOCOL_VERSION = 3;

/** Acknowledgement for one action, sent by the authority. */
export type ActionAck =
  | { ok: true; revision: number; view: PlayerView; output: ActionOutput }
  | {
      ok: false;
      revision: number;
      reason: WorkstationRejectReason | 'invalid-action' | 'rate-limited' | 'no-session';
      message: string;
    };

/** What a client learns when it joins a workstation. Never contains hidden state. */
export interface JoinResult {
  view: PlayerView;
  /** Present for troubleshooting cases; absent in the free-build sandbox. */
  workOrder: WorkOrder | null;
  caseId: string | null;
  /** Server clock at join, so the client can show server-relative timers. */
  serverTimeMs: number;
}

export interface PracticeJoin {
  protocol: number;
  difficulty: Difficulty;
  /** Optional fixed seed to replay a case. */
  seed?: string;
}

export interface ClientToServerEvents {
  /** Identify (and optionally resume with a previous token). Required before match events. */
  hello: (
    payload: { protocol: number; name: string; token?: string },
    ack: (r: HelloResult | { error: string }) => void,
  ) => void;
  'match:create': (payload: { settings?: Partial<MatchSettings> }, ack: (r: MatchAck) => void) => void;
  'match:join': (payload: { code: string }, ack: (r: MatchAck) => void) => void;
  'match:quick': (payload: { difficulty: Difficulty }, ack: (r: MatchAck) => void) => void;
  'match:ready': (payload: { ready: boolean }) => void;
  /** Host only, in the lobby. */
  'match:settings': (payload: Partial<MatchSettings>) => void;
  'match:rematch': () => void;
  'match:leave': () => void;
  'sandbox:join': (payload: { protocol: number }, ack: (r: JoinResult) => void) => void;
  'practice:join': (payload: PracticeJoin, ack: (r: JoinResult | { error: string }) => void) => void;
  'workstation:action': (action: InteractionAction, ack: (result: ActionAck) => void) => void;
}

export interface ServerToClientEvents {
  'match:state': (snapshot: MatchSnapshot) => void;
  'match:start': (start: MatchStart) => void;
  'match:end': (end: MatchEnd) => void;
  /** Pushed when server-clocked events change the view (thermal shutdown, burn-in end). */
  'workstation:view': (view: PlayerView) => void;
  'server:error': (message: string) => void;
}
