import type { Mesh } from '@babylonjs/core';
import { AdvancedDynamicTexture, Control, Rectangle, StackPanel, TextBlock } from '@babylonjs/gui';

export type ScreenMode = 'off' | 'no-signal' | 'post' | 'os' | 'bsod' | 'ticket';

export interface ScreenLine {
  text: string;
  color?: string;
  /** Background of the row (selection bar, title bar). */
  bg?: string;
  bold?: boolean;
}

const ROWS = 17;
const MONO = 'Consolas, "Courier New", monospace';

/**
 * Diegetic UI: the bench monitor shows the PC's own video output (POST, UEFI
 * setup, OS, burn-in) and, while the PC is off, the bench ticket terminal. A
 * thin "bench assistant" strip at the bottom keeps the latest messages.
 * Nothing floats in front of the player's eyes.
 */
export class MonitorUI {
  private readonly tex: AdvancedDynamicTexture;
  private readonly screen: TextBlock;
  private readonly screenBg: Rectangle;
  private readonly rows: { bar: Rectangle; text: TextBlock }[] = [];
  private readonly rowPanel: StackPanel;
  private readonly log: TextBlock[] = [];
  private readonly header: TextBlock;
  private readonly lines: { text: string; color: string }[] = [];

  constructor(mesh: Mesh, title: string) {
    this.tex = AdvancedDynamicTexture.CreateForMesh(mesh, 1024, 580, false);
    this.tex.background = '#000000';

    this.screenBg = new Rectangle('screen-bg');
    this.screenBg.thickness = 0;
    this.screenBg.background = '#000000';
    this.screenBg.height = '470px';
    this.screenBg.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    this.tex.addControl(this.screenBg);

    this.screen = new TextBlock('screen-text', '');
    this.screen.fontFamily = MONO;
    this.screen.fontSize = 26;
    this.screen.color = '#d0d0d0';
    this.screen.textWrapping = true;
    this.screen.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    this.screen.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    this.screen.paddingLeft = '36px';
    this.screen.paddingTop = '30px';
    this.screenBg.addControl(this.screen);

    // Row mode (UEFI setup, burn-in): fixed rows with optional highlight bars.
    this.rowPanel = new StackPanel('rows');
    this.rowPanel.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    this.rowPanel.paddingTop = '10px';
    this.screenBg.addControl(this.rowPanel);
    for (let i = 0; i < ROWS; i++) {
      const bar = new Rectangle(`row-${i}`);
      bar.thickness = 0;
      bar.height = '26.5px';
      bar.width = '1000px';
      const t = new TextBlock(`row-t-${i}`, '');
      t.fontFamily = MONO;
      t.fontSize = 21;
      t.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
      t.paddingLeft = '18px';
      bar.addControl(t);
      this.rowPanel.addControl(bar);
      this.rows.push({ bar, text: t });
    }
    this.rowPanel.isVisible = false;

    const strip = new Rectangle('assistant');
    strip.thickness = 0;
    strip.background = '#0d1b2a';
    strip.height = '110px';
    strip.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
    this.tex.addControl(strip);
    const stack = new StackPanel();
    stack.paddingLeft = '20px';
    stack.paddingTop = '6px';
    stack.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    strip.addControl(stack);
    this.header = new TextBlock('hdr', title);
    this.header.height = '28px';
    this.header.fontSize = 20;
    this.header.color = '#5dade2';
    this.header.fontWeight = 'bold';
    this.header.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    stack.addControl(this.header);
    for (let i = 0; i < 3; i++) {
      const t = new TextBlock(`log${i}`, '');
      t.height = '25px';
      t.fontSize = 19;
      t.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
      stack.addControl(t);
      this.log.push(t);
    }
    this.setMode('off');
  }

  setTitle(title: string): void {
    this.header.text = title;
  }

  setMode(mode: ScreenMode, text = ''): void {
    this.rowPanel.isVisible = false;
    this.screen.isVisible = true;
    this.screen.fontSize = 26;
    this.screen.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    switch (mode) {
      case 'off':
        this.screenBg.background = '#000000';
        this.screen.text = '';
        break;
      case 'no-signal':
        this.screenBg.background = '#000000';
        this.screen.color = '#7f8c8d';
        this.screen.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
        this.screen.text = '\n\n\n\nNo signal\nCheck the display cable';
        break;
      case 'post':
        this.screenBg.background = '#000000';
        this.screen.color = '#d0d0d0';
        this.screen.text = text;
        break;
      case 'os':
        this.screenBg.background = '#0b3d6b';
        this.screen.color = '#ffffff';
        this.screen.text = text;
        break;
      case 'bsod':
        this.screenBg.background = '#1167b1';
        this.screen.color = '#ffffff';
        this.screen.fontSize = 24;
        this.screen.text = text;
        break;
      case 'ticket':
        this.screenBg.background = '#10151b';
        this.screen.color = '#cfd8dc';
        this.screen.fontSize = 22;
        this.screen.text = text;
        break;
    }
  }

  /** Row-based screen (setup, burn-in). Extra lines are ignored. */
  setLines(lines: ScreenLine[], background = '#00007a'): void {
    this.screen.isVisible = false;
    this.rowPanel.isVisible = true;
    this.screenBg.background = background;
    this.rows.forEach((r, i) => {
      const l = lines[i];
      r.text.text = l?.text ?? '';
      r.text.color = l?.color ?? '#d8d8d8';
      r.text.fontWeight = l?.bold ? 'bold' : 'normal';
      r.bar.background = l?.bg ?? 'transparent';
    });
  }

  push(text: string, kind: 'info' | 'success' | 'error'): void {
    const color = kind === 'error' ? '#ff7675' : kind === 'success' ? '#55efc4' : '#dfe6e9';
    this.lines.unshift({ text, color });
    this.lines.length = Math.min(this.lines.length, this.log.length);
    this.log.forEach((t, i) => {
      const l = this.lines[i];
      t.text = l ? `${i === 0 ? '›' : ' '} ${l.text}` : '';
      t.color = l?.color ?? '#fff';
      t.alpha = i === 0 ? 1 : 0.6;
    });
  }
}
