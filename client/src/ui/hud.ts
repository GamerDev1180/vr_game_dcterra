import type { RoundReport, WorkOrder } from '@itvr/shared';
import { type GraphicsSettings, PRESETS } from '../engine/settings';

const esc = (t: string) =>
  t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/**
 * Desktop HTML overlay. In VR this is invisible; the bench monitor carries the
 * information instead. Kept deliberately small: status, hint line, toasts,
 * controls help and the graphics settings menu.
 */
export class Hud {
  private readonly toasts: HTMLElement;
  private readonly hint: HTMLElement;
  private readonly status: HTMLElement;
  private readonly fps: HTMLElement;
  onSettings: (s: GraphicsSettings) => void = () => {};

  constructor(private settings: GraphicsSettings) {
    const root = document.getElementById('hud')!;
    root.innerHTML = `
      <div class="hud-top">
        <div class="brand"><span class="dot"></span>IT TROUBLESHOOTING <b>VR CHAMPIONSHIP</b></div>
        <div class="status" id="hud-status"></div>
      </div>
      <div class="hud-right">
        <span id="hud-fps" class="fps"></span>
        <select id="case-pick" title="Start a new case">
          <option value="">New case…</option>
          <option value="beginner">Practice · Beginner</option>
          <option value="intermediate">Practice · Intermediate</option>
          <option value="advanced">Practice · Advanced</option>
          <option value="expert">Practice · Expert</option>
          <option value="sandbox">Free build (sandbox)</option>
          <option value="menu">Main menu</option>
        </select>
        <button id="btn-help" title="Controls (H)">?</button>
        <button id="btn-settings" title="Settings">⚙</button>
      </div>
      <div id="workorder" class="panel wo hidden"></div>
      <div id="report" class="panel report hidden"></div>
      <div id="toasts"></div>
      <div id="hint"></div>
      <div id="help" class="panel hidden">
        <h3>Desktop controls</h3>
        <table>
          <tr><td>Left click</td><td>Pick up · install · press</td></tr>
          <tr><td>Right drag</td><td>Look around</td></tr>
          <tr><td>W A S D</td><td>Move · Space / C up / down</td></tr>
          <tr><td>Wheel</td><td>Hold distance (or move)</td></tr>
          <tr><td>Q / E · R / F</td><td>Rotate · tilt held part</td></tr>
          <tr><td>Esc</td><td>Put held part back</td></tr>
          <tr><td>Del · F1</td><td>Enter setup · continue after a POST warning</td></tr>
          <tr><td>Arrows · Enter · F10</td><td>Navigate setup · change · save &amp; exit</td></tr>
        </table>
        <h3>VR</h3>
        <table>
          <tr><td>Grip</td><td>Grab / release parts (either hand)</td></tr>
          <tr><td>Trigger</td><td>Press buttons, switches, panel</td></tr>
          <tr><td>Thumbstick</td><td>Teleport · snap turn</td></tr>
        </table>
        <p class="muted">Read the work order, power the PC on and watch what it does: fans, Q-LEDs, beeps, the screen. Inspect up close, use setup and the bench tools, then repair and power on again. The bench burn-in decides whether the repair is complete.</p>
      </div>
      <div id="settings" class="panel hidden">
        <h3>Graphics</h3>
        <label>Quality <select id="s-quality"><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label>
        <label>Shadows <select id="s-shadows"><option value="0">Off</option><option value="1024">1024</option><option value="2048">2048</option></select></label>
        <label>Render scale <input id="s-scale" type="range" min="0.6" max="1" step="0.05"></label>
        <label><input id="s-refl" type="checkbox"> Reflections</label>
        <h3>Gameplay</h3>
        <label><input id="s-hints" type="checkbox"> Highlight compatible slots (practice)</label>
        <label>Volume <input id="s-vol" type="range" min="0" max="1" step="0.05"></label>
      </div>`;
    this.toasts = document.getElementById('toasts')!;
    this.hint = document.getElementById('hint')!;
    this.status = document.getElementById('hud-status')!;
    this.fps = document.getElementById('hud-fps')!;
    const help = document.getElementById('help')!;
    const panel = document.getElementById('settings')!;
    document.getElementById('btn-help')!.onclick = () => help.classList.toggle('hidden');
    document.getElementById('btn-settings')!.onclick = () => panel.classList.toggle('hidden');
    window.addEventListener('keydown', (e) => {
      if (e.key.toLowerCase() === 'h') help.classList.toggle('hidden');
    });
    this.bindSettings();
    const pick = document.getElementById('case-pick') as HTMLSelectElement;
    pick.onchange = () => {
      if (!pick.value) return;
      if (pick.value === 'menu') {
        location.search = '';
        return;
      }
      const q = new URLSearchParams(location.search);
      q.delete('seed');
      if (pick.value === 'sandbox') {
        q.set('mode', 'sandbox');
        q.delete('difficulty');
      } else {
        q.delete('mode');
        q.set('difficulty', pick.value);
      }
      location.search = q.toString();
    };
  }

  setWorkOrder(wo: WorkOrder | null, caseLabel: string): void {
    const el = document.getElementById('workorder')!;
    if (!wo) {
      el.classList.add('hidden');
      return;
    }
    el.classList.remove('hidden');
    el.innerHTML = `
      <h3>Work order ${esc(wo.ticket)}</h3>
      <p class="quote">“${esc(wo.complaint)}”<br><span class="muted">— ${esc(wo.customer)}</span></p>
      <table>
        <tr><td>Ordered memory</td><td>${wo.spec.memoryGb} GB DDR5-${wo.spec.memoryMtps}, dual channel</td></tr>
        <tr><td>Graphics</td><td>PCIe x${wo.spec.gpuLinkWidth}</td></tr>
      </table>
      <p class="muted">${esc(caseLabel)}</p>`;
  }

  showReport(r: RoundReport, allowNext = true): void {
    const el = document.getElementById('report')!;
    const t =
      r.completionMs != null
        ? `${Math.floor(r.completionMs / 60000)}:${String(Math.floor((r.completionMs / 1000) % 60)).padStart(2, '0')}`
        : '—';
    el.innerHTML = `
      <h3>${r.repaired ? 'Repair verified' : 'Round report'} · ${esc(r.caseId)}</h3>
      <p>Time <b>${t}</b> · Score <b>${r.score}</b> · ${r.faults.filter((f) => f.resolved).length}/${r.faults.length} problems fixed</p>
      ${r.unnecessaryReplacements.length ? `<p class="bad">Replaced although healthy: ${r.unnecessaryReplacements.map(esc).join(', ')}</p>` : ''}
      ${r.faults
        .map(
          (
            f,
          ) => `<details ${r.faults.length < 3 ? 'open' : ''}><summary class="${f.resolved ? 'ok' : 'bad'}">${f.resolved ? '✔' : '✖'} ${esc(f.title)} <span class="muted">· ${f.category} · ${f.difficulty}</span></summary>
          <p>${esc(f.symptoms.join(' '))}</p>
          <ul>${f.evidence.map((e) => `<li><b>${e.source}</b>: ${esc(e.text)}</li>`).join('')}</ul>
          <p><b>Why:</b> ${esc(f.explanation)}</p>
          <p><b>Method:</b> ${esc(f.method)}</p></details>`,
        )
        .join('')}
      <p><button id="report-close">Close</button>${allowNext ? ' <button id="report-next">Next case</button>' : ''}</p>`;
    el.classList.remove('hidden');
    document.getElementById('report-close')!.onclick = () => el.classList.add('hidden');
    const next = document.getElementById('report-next');
    if (next)
      next.onclick = () => {
        const q = new URLSearchParams(location.search);
        q.delete('seed');
        location.search = q.toString();
      };
  }

  private bindSettings(): void {
    const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
    const q = $<HTMLSelectElement>('s-quality');
    const sh = $<HTMLSelectElement>('s-shadows');
    const sc = $<HTMLInputElement>('s-scale');
    const rf = $<HTMLInputElement>('s-refl');
    const hi = $<HTMLInputElement>('s-hints');
    const vo = $<HTMLInputElement>('s-vol');
    const sync = () => {
      q.value = this.settings.quality;
      sh.value = String(this.settings.shadows);
      sc.value = String(this.settings.renderScale);
      rf.checked = this.settings.reflections;
      hi.checked = this.settings.slotHints;
      vo.value = String(this.settings.volume);
    };
    sync();
    const emit = () => this.onSettings({ ...this.settings });
    q.onchange = () => {
      const quality = q.value as GraphicsSettings['quality'];
      this.settings = { ...this.settings, quality, ...PRESETS[quality] };
      sync();
      emit();
    };
    sh.onchange = () => ((this.settings.shadows = Number(sh.value) as GraphicsSettings['shadows']), emit());
    sc.oninput = () => ((this.settings.renderScale = Number(sc.value)), emit());
    rf.onchange = () => ((this.settings.reflections = rf.checked), emit());
    hi.onchange = () => ((this.settings.slotHints = hi.checked), emit());
    vo.oninput = () => ((this.settings.volume = Number(vo.value)), emit());
  }

  setStatus(html: string): void {
    this.status.innerHTML = html;
  }

  setHint(text: string | null): void {
    this.hint.textContent = text ?? '';
    this.hint.style.opacity = text ? '1' : '0';
  }

  setFps(fps: number): void {
    this.fps.textContent = `${fps.toFixed(0)} fps`;
  }

  toast(message: string, kind: 'info' | 'success' | 'error'): void {
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.textContent = message;
    this.toasts.prepend(el);
    while (this.toasts.children.length > 4) this.toasts.lastElementChild?.remove();
    setTimeout(() => el.classList.add('fade'), 3200);
    setTimeout(() => el.remove(), 3800);
  }

  setVisible(v: boolean): void {
    document.getElementById('hud')!.style.display = v ? '' : 'none';
  }
}
