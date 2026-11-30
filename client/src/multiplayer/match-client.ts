import { Observable } from '@babylonjs/core';
import {
  type ClientToServerEvents,
  type Difficulty,
  type HelloResult,
  type MatchAck,
  type MatchEnd,
  type MatchSettings,
  type MatchSnapshot,
  type MatchStart,
  PROTOCOL_VERSION,
  type ServerToClientEvents,
} from '@itvr/shared';
import { type Socket, io } from 'socket.io-client';

const TOKEN_KEY = 'itvr.matchToken';

function readToken(): string | undefined {
  try {
    return sessionStorage.getItem(TOKEN_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

function writeToken(t: string): void {
  try {
    sessionStorage.setItem(TOKEN_KEY, t);
  } catch {
    /* private mode: reconnect only works within this page */
  }
}

/**
 * Client side of matchmaking. Owns the socket, the player identity (a token kept
 * in sessionStorage so a reload or network drop resumes the same seat) and the
 * server clock offset used for countdowns and the round timer.
 */
export class MatchClient {
  readonly onState = new Observable<MatchSnapshot>();
  readonly onStart = new Observable<MatchStart>();
  readonly onEnd = new Observable<MatchEnd>();
  readonly onConnection = new Observable<boolean>();
  snapshot: MatchSnapshot | null = null;
  playerId = '';
  /** serverNow ≈ Date.now() + offset */
  private offset = 0;
  private token: string | undefined;

  private constructor(
    readonly socket: Socket<ServerToClientEvents, ClientToServerEvents>,
    private name: string,
  ) {
    this.token = readToken();
    socket.on('match:state', (s) => this.accept(s));
    socket.on('match:start', (s) => {
      this.sync(s.serverNowMs);
      this.onStart.notifyObservers(s);
    });
    socket.on('match:end', (e) => this.onEnd.notifyObservers(e));
    socket.on('disconnect', () => this.onConnection.notifyObservers(false));
    // Socket.IO reconnects by itself; identify again so the server restores our seat.
    socket.io.on('reconnect', () => {
      void this.hello().then((r) => {
        this.onConnection.notifyObservers(true);
        if (r.start) this.onStart.notifyObservers(r.start);
      });
    });
  }

  static async connect(url: string, name: string): Promise<{ client: MatchClient; resumed: HelloResult }> {
    const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io(url, { transports: ['websocket'] });
    const client = new MatchClient(socket, name);
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`No response from ${url}`)), 5000);
      socket.once('connect', () => {
        clearTimeout(t);
        resolve();
      });
      socket.once('connect_error', (e) => {
        clearTimeout(t);
        socket.close();
        reject(e);
      });
    });
    const resumed = await client.hello();
    return { client, resumed };
  }

  private hello(): Promise<HelloResult> {
    return new Promise((resolve, reject) => {
      this.socket.emit(
        'hello',
        { protocol: PROTOCOL_VERSION, name: this.name, ...(this.token ? { token: this.token } : {}) },
        (r) => {
          if ('error' in r) return reject(new Error(r.error));
          this.playerId = r.playerId;
          this.token = r.token;
          writeToken(r.token);
          if (r.match) this.accept(r.match);
          else this.snapshot = null;
          if (r.start) this.sync(r.start.serverNowMs);
          resolve(r);
        },
      );
    });
  }

  private sync(serverNowMs: number): void {
    this.offset = serverNowMs - Date.now();
  }

  private accept(s: MatchSnapshot): void {
    this.sync(s.serverNowMs);
    this.snapshot = s;
    this.onState.notifyObservers(s);
  }

  serverNow(): number {
    return Date.now() + this.offset;
  }

  get me() {
    return this.snapshot?.players.find((p) => p.id === this.playerId) ?? null;
  }

  private ack(fn: (cb: (r: MatchAck) => void) => void): Promise<MatchAck> {
    return new Promise((resolve) =>
      fn((r) => {
        if (r.ok) this.accept(r.match);
        resolve(r);
      }),
    );
  }

  create(settings: Partial<MatchSettings>): Promise<MatchAck> {
    return this.ack((cb) => this.socket.emit('match:create', { settings }, cb));
  }

  join(code: string): Promise<MatchAck> {
    return this.ack((cb) => this.socket.emit('match:join', { code }, cb));
  }

  quick(difficulty: Difficulty): Promise<MatchAck> {
    return this.ack((cb) => this.socket.emit('match:quick', { difficulty }, cb));
  }

  ready(ready: boolean): void {
    this.socket.emit('match:ready', { ready });
  }

  settings(s: Partial<MatchSettings>): void {
    this.socket.emit('match:settings', s);
  }

  rematch(): void {
    this.socket.emit('match:rematch');
  }

  leave(): void {
    this.socket.emit('match:leave');
    this.snapshot = null;
  }
}
