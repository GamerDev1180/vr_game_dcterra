import { BIOS_OPTIONS, type BiosKey, type BiosOption, type BiosView, type PostResult } from '@itvr/shared';
import type { BenchKey } from '../hardware/models/bench-tools';
import type { Authority } from '../multiplayer/authority';
import type { MonitorUI, ScreenLine } from '../ui/monitor-ui';

type Row =
  | { kind: 'info'; text: string; color?: string }
  | { kind: 'option'; option: BiosOption }
  | { kind: 'action'; text: string; run: () => Promise<void> };

const PAGES = ['Main', 'Ai Tweaker', 'Monitor', 'Boot', 'Tools', 'Exit'] as const;
const WIDTH = 74;

const pad = (l: string, r: string) => {
  const space = Math.max(1, WIDTH - l.length - r.length);
  return l + ' '.repeat(space) + r;
};

/**
 * Client side of UEFI setup. The authority owns the settings and every reading;
 * this class only keeps the cursor, renders the setup screen on the bench
 * monitor and turns key presses into `bios-*` / `post-key` actions.
 */
export class FirmwareUI {
  private view: BiosView | null = null;
  private page = 0;
  private row = 0;
  private refreshTimer = 0;
  private busy = false;
  onPost: (post: PostResult) => void = () => {};
  onMessage: (text: string, kind: 'info' | 'success' | 'error') => void = () => {};

  constructor(
    private readonly authority: Authority,
    private readonly monitor: MonitorUI,
  ) {
    const obs = authority.onView.add((v) => {
      if (v.runtime.phase !== 'bios') this.view = null;
    });
    this.dispose = () => authority.onView.remove(obs);
  }

  readonly dispose: () => void;

  get active(): boolean {
    return this.authority.view.runtime.phase === 'bios' && this.view != null;
  }

  open(view: BiosView): void {
    this.view = view;
    this.page = 0;
    this.row = 0;
    this.render();
  }

  private update(view: BiosView | undefined): void {
    if (!view) return;
    this.view = view;
    this.render();
  }

  /** Called every frame; keeps the hardware monitor live while in setup. */
  frame(dt: number): void {
    if (!this.active) return;
    this.refreshTimer += dt;
    if (this.refreshTimer < 1) return;
    this.refreshTimer = 0;
    void this.authority.submit({ type: 'bios-refresh' }).then((r) => {
      if (r.ok && this.active) this.update(r.output.bios);
    });
  }

  async key(k: BenchKey): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.handle(k);
    } finally {
      this.busy = false;
    }
  }

  private async handle(k: BenchKey): Promise<void> {
    const phase = this.authority.view.runtime.phase;
    if (phase !== 'bios' || !this.view) {
      if (k === 'Del' || k === 'F1') {
        const r = await this.authority.submit({ type: 'post-key', key: k === 'Del' ? 'DEL' : 'F1' });
        if (!r.ok) {
          if (phase !== 'off') this.onMessage(r.message, 'error');
          return;
        }
        if (r.output.bios) this.open(r.output.bios);
        if (r.output.post) this.onPost(r.output.post);
      }
      return;
    }
    const rows = this.rows();
    const selectable = rows.map((r, i) => (r.kind === 'info' ? -1 : i)).filter((i) => i >= 0);
    switch (k) {
      case 'Left':
      case 'Right':
        this.page = (this.page + (k === 'Right' ? 1 : PAGES.length - 1)) % PAGES.length;
        this.row = 0;
        break;
      case 'Up':
      case 'Down': {
        if (!selectable.length) break;
        const at = Math.max(0, selectable.indexOf(this.currentRow(selectable)));
        const next = (at + (k === 'Down' ? 1 : selectable.length - 1)) % selectable.length;
        this.row = selectable[next]!;
        break;
      }
      case 'Enter': {
        const r = rows[this.currentRow(selectable)];
        if (r?.kind === 'option') await this.cycle(r.option);
        else if (r?.kind === 'action') await r.run();
        break;
      }
      case 'F10':
        await this.exit(true);
        return;
      case 'Esc':
        this.page = PAGES.indexOf('Exit');
        this.row = 0;
        break;
      case 'F1': {
        const r = rows[this.currentRow(selectable)];
        if (r?.kind === 'option') this.onMessage(r.option.help, 'info');
        break;
      }
      case 'Del':
        break;
    }
    this.render();
  }

  private currentRow(selectable: number[]): number {
    return selectable.includes(this.row) ? this.row : (selectable[0] ?? 0);
  }

  private async cycle(o: BiosOption): Promise<void> {
    const cur = this.view!.settings[o.key];
    const i = o.values.findIndex((v) => v === cur);
    const value = o.values[(i + 1) % o.values.length]!;
    const r = await this.authority.submit({ type: 'bios-set', key: o.key, value });
    if (!r.ok) this.onMessage(r.message, 'error');
    else this.update(r.output.bios);
  }

  private async exit(save: boolean): Promise<void> {
    const r = await this.authority.submit({ type: 'bios-exit', save });
    if (!r.ok) {
      this.onMessage(r.message, 'error');
      return;
    }
    this.view = null;
    if (r.output.message) this.onMessage(r.output.message, 'info');
    if (r.output.post) this.onPost(r.output.post);
  }

  private async runTest(tool: 'memtest' | 'storage-test'): Promise<void> {
    const r = await this.authority.submit({ type: 'run-diagnostic', tool });
    if (!r.ok) this.onMessage(r.message, 'error');
    else this.update(r.output.bios);
  }

  private rows(): Row[] {
    const v = this.view!;
    const info = (text: string, color?: string): Row =>
      color ? { kind: 'info', text, color } : { kind: 'info', text };
    const opt = (key: BiosKey): Row => ({ kind: 'option', option: BIOS_OPTIONS.find((o) => o.key === key)! });
    const tools = this.authority.view.rules.tools;
    switch (PAGES[this.page]) {
      case 'Main':
        return [
          info(pad('Firmware', v.firmware)),
          info(pad('Processor', v.cpu.model)),
          info(pad('Total memory', `${v.memory.totalGb} GB`)),
          info(pad('Memory frequency', v.memory.mtps ? `DDR5-${v.memory.mtps}` : '—')),
          info(pad('Memory mode', v.memory.channelMode)),
          ...v.memory.dimms.map((d) =>
            info(pad(`  ${d.label}`, d.sizeGb ? `${d.sizeGb} GB` : 'Not present')),
          ),
          info(pad('Graphics (PCIe)', v.gpu ?? 'Not detected')),
          info(pad('Storage', v.storage.map((s) => `${s.port}: ${s.model}`).join(', ') || 'No devices')),
        ];
      case 'Ai Tweaker':
        return [
          opt('memoryProfile'),
          opt('manualMtps'),
          opt('dramVoltage'),
          info(''),
          info(
            pad(
              'Current memory speed',
              v.memory.mtps ? `${v.memory.mtps} MT/s @ ${v.memory.voltage.toFixed(2)} V` : '—',
            ),
            '#9fc5ff',
          ),
        ];
      case 'Monitor': {
        const t = v.cpu.tempC;
        const tColor = t >= 90 ? '#ff6b6b' : t >= 70 ? '#ffd166' : '#d8d8d8';
        const rpm = (n: number | null) => (n == null ? 'N/A' : `${n} RPM`);
        return [
          info(pad('CPU temperature', `${t.toFixed(1)} °C`), tColor),
          info(pad('CPU_FAN speed', rpm(v.fans.cpuFanRpm)), v.fans.cpuFanRpm == null ? '#ff6b6b' : undefined),
          info(pad('SYS_FAN1 speed', rpm(v.fans.sysFan1Rpm))),
          info(''),
          info(pad('+12V', `${v.voltages.v12.toFixed(3)} V`)),
          info(pad('+5V', `${v.voltages.v5.toFixed(3)} V`)),
          info(pad('+3.3V', `${v.voltages.v3_3.toFixed(3)} V`)),
          info(pad('CPU core voltage', `${v.voltages.vcore.toFixed(3)} V`)),
        ];
      }
      case 'Boot':
        return [
          opt('bootMode'),
          opt('boot1'),
          opt('boot2'),
          opt('boot3'),
          info(''),
          info(
            pad(
              'Detected boot devices',
              v.storage.length ? v.storage.map((s) => s.model).join(', ') : 'None',
            ),
          ),
        ];
      case 'Tools': {
        const out: Row[] = [];
        if (tools.includes('memtest')) {
          out.push({ kind: 'action', text: 'Run memory test', run: () => this.runTest('memtest') });
          const m = v.memtest;
          if (m?.status === 'running')
            out.push(info(`  Testing… ${Math.round(m.progress * 100)}%`, '#ffd166'));
          else if (m?.result)
            for (const d of m.result.dimms)
              out.push(
                info(
                  pad(`  ${d.label}`, d.errors ? `${d.errors} errors` : 'PASS'),
                  d.errors ? '#ff6b6b' : '#7bed9f',
                ),
              );
        } else out.push(info('Memory test: not available on this bench', '#888'));
        out.push(info(''));
        if (tools.includes('storage-test')) {
          out.push({
            kind: 'action',
            text: 'Run storage self-test',
            run: () => this.runTest('storage-test'),
          });
          const s = v.storageTest;
          if (s?.status === 'running')
            out.push(info(`  Testing… ${Math.round(s.progress * 100)}%`, '#ffd166'));
          else if (s?.result)
            out.push(
              info(
                pad(
                  `  ${s.result.model}`,
                  s.result.passed ? 'SMART OK' : `SMART WARNING · ${s.result.mediaErrors} media errors`,
                ),
                s.result.passed ? '#7bed9f' : '#ff6b6b',
              ),
            );
        }
        return out;
      }
      case 'Exit':
        return [
          { kind: 'action', text: 'Save changes and reset', run: () => this.exit(true) },
          { kind: 'action', text: 'Discard changes and exit', run: () => this.exit(false) },
          info(''),
          info(v.dirty ? 'You have unsaved changes.' : 'No changes.', v.dirty ? '#ffd166' : '#888'),
        ];
    }
    return [];
  }

  private render(): void {
    if (!this.view) return;
    const rows = this.rows();
    const selectable = rows.map((r, i) => (r.kind === 'info' ? -1 : i)).filter((i) => i >= 0);
    const cur = this.currentRow(selectable);
    const tabs = PAGES.map((p, i) => (i === this.page ? `[${p}]` : ` ${p} `)).join(' ');
    const lines: ScreenLine[] = [
      { text: 'VORTEX UEFI BIOS UTILITY — ADVANCED MODE', color: '#ffffff', bg: '#2d2d8f', bold: true },
      { text: tabs, color: '#ffd166' },
      { text: '' },
    ];
    rows.forEach((r, i) => {
      const sel = selectable.length > 0 && i === cur;
      if (r.kind === 'info') lines.push({ text: r.text, color: r.color ?? '#d8d8d8' });
      else if (r.kind === 'action')
        lines.push({
          text: `› ${r.text}`,
          color: sel ? '#00007a' : '#ffffff',
          bg: sel ? '#d8d8d8' : undefined,
        });
      else {
        const o = r.option;
        const locked = o.enabledWhen && this.view!.settings[o.enabledWhen.key] !== o.enabledWhen.equals;
        const value = o.format(this.view!.settings[o.key]);
        lines.push({
          text: pad(o.label, `[${value}]`),
          color: sel ? '#00007a' : locked ? '#7a7ab8' : '#ffffff',
          bg: sel ? '#d8d8d8' : undefined,
        });
      }
    });
    while (lines.length < 16) lines.push({ text: '' });
    lines.length = 16;
    lines.push({
      text: '◀▶ Page  ▲▼ Select  Enter Change/Run  F1 Help  F10 Save & Exit  Esc Exit',
      color: '#9fc5ff',
      bg: '#2d2d8f',
    });
    this.monitor.setLines(lines);
  }
}
