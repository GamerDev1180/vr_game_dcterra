import {
  DIFFICULTIES,
  type Difficulty,
  type MatchEnd,
  type MatchSettings,
  type MatchSnapshot,
  type TeamProgress,
} from '@itvr/shared';

export interface MenuActions {
  practice(d: Difficulty): void;
  sandbox(): void;
  quick(name: string, d: Difficulty): void;
  create(name: string, s: Partial<MatchSettings>): void;
  join(name: string, code: string): void;
  ready(ready: boolean): void;
  settings(s: Partial<MatchSettings>): void;
  rematch(): void;
  leave(): void;
  openSettings(): void;
  showReport(): void;
}

const esc = (t: string) =>
  t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);
const NAME_KEY = 'itvr.name';

export function formatClock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Elapsed times (completion) round down, like a stopwatch. */
export function formatElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function statusText(p: TeamProgress | undefined): string {
  if (!p) return '—';
  const count = p.total != null ? ` · ${p.resolved}/${p.total} fixed` : '';
  const label: Record<string, string> = {
    waiting: 'Waiting',
    off: p.bootCount ? 'Diagnosing (PC off)' : 'Inspecting',
    halted: 'POST stopped',
    warning: 'POST warning',
    'no-boot': 'No boot device',
    bios: 'In UEFI setup',
    os: 'OS running',
    crashed: 'Crashed (BSOD)',
    'burn-in': 'Burn-in running…',
    finished: 'Repair verified ✔',
    forfeited: 'Forfeited',
  };
  return `${label[p.status] ?? p.status}${count}`;
}

/**
 * HTML menus (non-VR, per the design): main menu, lobby, countdown, the
 * in-match bar and the result screen. Pure presentation: every decision is
 * made by the server and arrives as a MatchSnapshot.
 */
export class MenuUI {
  private readonly root: HTMLElement;
  private readonly bar: HTMLElement;
  private readonly countdown: HTMLElement;
  private readonly result: HTMLElement;
  private snap: MatchSnapshot | null = null;
  private me = '';

  constructor(private readonly a: MenuActions) {
    this.root = this.el('div', 'menu');
    this.bar = this.el('div', 'match-bar');
    this.countdown = this.el('div', 'countdown');
    this.result = this.el('div', 'match-result');
    for (const e of [this.root, this.bar, this.countdown, this.result]) {
      e.classList.add('hidden');
      document.body.appendChild(e);
    }
  }

  private el(tag: string, id: string): HTMLElement {
    const e = document.createElement(tag);
    e.id = id;
    return e;
  }

  private get name(): string {
    const v = (document.getElementById('m-name') as HTMLInputElement | null)?.value.trim() ?? '';
    try {
      if (v) localStorage.setItem(NAME_KEY, v);
    } catch {
      /* ignore */
    }
    return v;
  }

  private savedName(): string {
    try {
      return localStorage.getItem(NAME_KEY) ?? '';
    } catch {
      return '';
    }
  }

  hideAll(): void {
    for (const e of [this.root, this.bar, this.countdown, this.result]) e.classList.add('hidden');
  }

  showMain(error?: string): void {
    this.hideAll();
    const opts = DIFFICULTIES.map((d) => `<option value="${d}">${cap(d)}</option>`).join('');
    this.root.innerHTML = `
      <div class="menu-card">
        <div class="menu-title">IT TROUBLESHOOTING<b>VR CHAMPIONSHIP</b></div>
        ${error ? `<p class="menu-error">${esc(error)}</p>` : ''}
        <label class="menu-name">Your name <input id="m-name" maxlength="20" placeholder="Technician" value="${esc(this.savedName())}"></label>
        <section>
          <h3>Compete</h3>
          <div class="row"><select id="m-quick-d">${opts}</select><button id="m-quick" class="primary">Quick match</button></div>
          <div class="row"><select id="m-create-d">${opts}</select><button id="m-create">Create private match</button></div>
          <div class="row"><input id="m-code" maxlength="6" placeholder="ROOM CODE" autocomplete="off"><button id="m-join">Join</button></div>
        </section>
        <section>
          <h3>Practice</h3>
          <div class="row">${DIFFICULTIES.map((d) => `<button data-practice="${d}">${cap(d)}</button>`).join('')}</div>
          <div class="row"><button id="m-sandbox">Hardware training (free build)</button></div>
        </section>
        <div class="row foot"><button id="m-settings">Settings</button><button id="m-credits">Credits</button></div>
        <p id="m-credits-text" class="muted hidden">Babylon.js · WebXR · Socket.IO. Procedural hardware models; all brands fictional. Built for IT students.</p>
      </div>`;
    this.root.classList.remove('hidden');
    const $ = (id: string) => document.getElementById(id)!;
    const val = (id: string) => ($(id) as HTMLSelectElement).value as Difficulty;
    $('m-quick').onclick = () => this.a.quick(this.name, val('m-quick-d'));
    $('m-create').onclick = () => this.a.create(this.name, { difficulty: val('m-create-d') });
    $('m-join').onclick = () => this.a.join(this.name, ($('m-code') as HTMLInputElement).value);
    $('m-sandbox').onclick = () => this.a.sandbox();
    $('m-settings').onclick = () => this.a.openSettings();
    $('m-credits').onclick = () => $('m-credits-text').classList.toggle('hidden');
    this.root.querySelectorAll<HTMLButtonElement>('[data-practice]').forEach((b) => {
      b.onclick = () => this.a.practice(b.dataset.practice as Difficulty);
    });
  }

  showMessage(text: string): void {
    this.hideAll();
    this.root.innerHTML = `<div class="menu-card"><p>${esc(text)}</p></div>`;
    this.root.classList.remove('hidden');
  }

  /** Called on every snapshot. Chooses lobby / countdown / bar / result from the match phase. */
  update(snap: MatchSnapshot, me: string): void {
    this.snap = snap;
    this.me = me;
    if (snap.phase === 'lobby') {
      this.result.classList.add('hidden');
      this.bar.classList.add('hidden');
      this.countdown.classList.add('hidden');
      this.renderLobby();
    } else if (snap.phase === 'countdown') {
      this.root.classList.add('hidden');
      this.result.classList.add('hidden');
      this.countdown.classList.remove('hidden');
    } else if (snap.phase === 'running') {
      this.root.classList.add('hidden');
      this.countdown.classList.add('hidden');
      this.result.classList.add('hidden');
      this.bar.classList.remove('hidden');
    } else {
      this.root.classList.add('hidden');
      this.countdown.classList.add('hidden');
      // Resumed into a finished round (reload): rebuild the result screen from the snapshot.
      if (this.result.classList.contains('hidden') && snap.lastResult) {
        const team = snap.players.find((p) => p.id === me)?.teamId ?? null;
        this.showResult({ result: snap.lastResult, report: null }, team);
      }
      this.renderResultVotes();
    }
  }

  private renderLobby(): void {
    const s = this.snap!;
    const mine = s.players.find((p) => p.id === this.me);
    const host = !!mine?.host;
    const teams = Array.from({ length: s.settings.teams }, (_, t) => {
      const ps = s.players.filter((p) => p.teamId === t);
      const seats = Array.from({ length: s.settings.teamSize }, (_, i) => {
        const p = ps[i];
        return p
          ? `<li class="${p.ready ? 'ok' : ''}">${esc(p.name)}${p.id === this.me ? ' (you)' : ''}${p.host ? ' ★' : ''}<span>${p.connected ? (p.ready ? 'Ready' : 'Not ready') : 'Reconnecting…'}</span></li>`
          : '<li class="empty">Waiting for player…<span></span></li>';
      }).join('');
      return `<div class="team"><h4>Workstation ${t + 1}</h4><ul>${seats}</ul></div>`;
    }).join('');
    const sel = (
      id: string,
      values: (string | number)[],
      cur: string | number,
      fmt: (v: string | number) => string,
    ) =>
      `<select id="${id}" ${host ? '' : 'disabled'}>${values.map((v) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${fmt(v)}</option>`).join('')}</select>`;
    this.root.innerHTML = `
      <div class="menu-card lobby">
        <div class="menu-title">${s.isPublic ? 'QUICK MATCH' : 'PRIVATE MATCH'}<b>LOBBY</b></div>
        ${s.code ? `<p class="code">Room code <b id="l-code">${s.code}</b> <button id="l-copy">Copy</button></p>` : '<p class="muted">Waiting for an opponent with the same difficulty…</p>'}
        <div class="teams">${teams}</div>
        <div class="settings-grid">
          <label>Difficulty ${sel('l-diff', [...DIFFICULTIES], s.settings.difficulty, (v) => cap(String(v)))}</label>
          <label>Round time ${sel('l-time', [300, 480, 600, 720, 900, 1080, 1500, 1800], s.settings.roundTimeLimitS, (v) => `${Number(v) / 60} min`)}</label>
          <label>Format ${sel('l-size', [1, 2], s.settings.teamSize, (v) => (v === 1 ? '1 v 1' : '2 v 2'))}</label>
          <label>Show fix count ${sel('l-reveal', ['yes', 'no'], s.settings.revealFaultCount ? 'yes' : 'no', (v) => cap(String(v)))}</label>
        </div>
        ${host ? '' : '<p class="muted">Only the host (★) can change settings.</p>'}
        <div class="row">
          <button id="l-ready" class="primary">${mine?.ready ? 'Not ready' : 'Ready'}</button>
          <button id="l-leave">Leave</button>
        </div>
      </div>`;
    this.root.classList.remove('hidden');
    const $ = (id: string) => document.getElementById(id);
    $('l-ready')!.onclick = () => this.a.ready(!mine?.ready);
    $('l-leave')!.onclick = () => this.a.leave();
    const copy = $('l-copy');
    if (copy) copy.onclick = () => void navigator.clipboard?.writeText(s.code ?? '');
    if (host) {
      const on = (id: string, f: (v: string) => Partial<MatchSettings>) => {
        ($(id) as HTMLSelectElement).onchange = (e) =>
          this.a.settings(f((e.target as HTMLSelectElement).value));
      };
      on('l-diff', (v) => ({ difficulty: v as Difficulty }));
      on('l-time', (v) => ({ roundTimeLimitS: Number(v) }));
      on('l-size', (v) => ({ teamSize: Number(v) as 1 | 2 }));
      on('l-reveal', (v) => ({ revealFaultCount: v === 'yes' }));
    }
  }

  /** Per-frame: countdown number and match bar timer. */
  tick(serverNow: number, myTeam: number | null): void {
    const s = this.snap;
    if (!s) return;
    if (s.phase === 'countdown' && s.countdownEndsAtMs) {
      const n = Math.max(1, Math.ceil((s.countdownEndsAtMs - serverNow) / 1000));
      this.countdown.innerHTML = `<div>${s.round > 0 ? `Round ${s.round + 1}` : 'Get ready'}</div><b>${n}</b>`;
    }
    if (s.phase === 'running' && s.roundEndsAtMs) {
      const left = s.roundEndsAtMs - serverNow;
      const mine = s.progress.find((p) => p.teamId === myTeam);
      const others = s.progress.filter((p) => p.teamId !== myTeam);
      const teamName = (t: number) =>
        s.players
          .filter((p) => p.teamId === t)
          .map((p) => esc(p.name))
          .join(' & ') || `Workstation ${t + 1}`;
      this.bar.innerHTML = `
        <div class="clock ${left < 60_000 ? 'low' : ''}">${formatClock(left)}</div>
        <div class="who">
          <div class="me">You · ${esc(statusText(mine))}</div>
          ${others.map((o) => `<div class="them">${teamName(o.teamId)} · ${esc(statusText(o))}</div>`).join('')}
        </div>
        <div class="meta">${cap(s.settings.difficulty)} · round ${s.round}</div>`;
    }
  }

  showResult(end: MatchEnd, myTeam: number | null): void {
    const r = end.result;
    const s = this.snap;
    const won = r.winnerTeamId != null && r.winnerTeamId === myTeam;
    const headline = r.winnerTeamId == null ? 'Draw' : won ? 'You win!' : 'You lose';
    const why =
      r.reason === 'repaired'
        ? 'First validated repair'
        : r.reason === 'time-limit'
          ? 'Time limit reached'
          : 'Opponent forfeited';
    this.result.innerHTML = `
      <div class="menu-card">
        <div class="menu-title">ROUND ${r.round}<b class="${won ? 'win' : r.winnerTeamId == null ? '' : 'lose'}">${headline}</b></div>
        <p class="muted">${why}</p>
        <table class="standings">
          <tr><th>#</th><th>Team</th><th>Result</th><th>Fixed</th><th>Score</th></tr>
          ${r.teams
            .map(
              (
                t,
              ) => `<tr class="${t.teamId === myTeam ? 'mine' : ''}"><td>${t.place}</td><td>${t.players.map(esc).join(' & ') || '—'}</td>
              <td>${t.forfeited ? 'Forfeit' : t.finished ? formatElapsed(t.completionMs ?? 0) : 'Not repaired'}</td>
              <td>${t.resolved}/${t.total}</td><td>${t.score}</td></tr>`,
            )
            .join('')}
        </table>
        <div class="row">
          <button id="r-report">What was wrong?</button>
          <button id="r-rematch" class="primary">Rematch</button>
          <button id="r-leave">Leave</button>
        </div>
        <p id="r-votes" class="muted"></p>
      </div>`;
    this.result.classList.remove('hidden');
    this.bar.classList.add('hidden');
    document.getElementById('r-report')!.onclick = () => this.a.showReport();
    document.getElementById('r-rematch')!.onclick = () => this.a.rematch();
    document.getElementById('r-leave')!.onclick = () => this.a.leave();
    if (s) this.renderResultVotes();
  }

  private renderResultVotes(): void {
    const s = this.snap;
    const el = document.getElementById('r-votes');
    if (!s || !el) return;
    const total = s.players.filter((p) => p.connected).length;
    el.textContent = s.rematchVotes.length
      ? `Rematch votes: ${s.rematchVotes.length}/${total}${s.rematchVotes.includes(this.me) ? ' — waiting for the others' : ''}`
      : '';
  }
}
