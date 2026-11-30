export interface GraphicsSettings {
  quality: 'low' | 'medium' | 'high';
  shadows: 0 | 1024 | 2048;
  renderScale: number; // 0.6 – 1
  reflections: boolean;
  slotHints: boolean;
  volume: number; // 0 – 1
}

export const PRESETS: Record<
  GraphicsSettings['quality'],
  Pick<GraphicsSettings, 'shadows' | 'renderScale' | 'reflections'>
> = {
  low: { shadows: 0, renderScale: 0.75, reflections: false },
  medium: { shadows: 1024, renderScale: 0.9, reflections: true },
  high: { shadows: 2048, renderScale: 1, reflections: true },
};

const KEY = 'itvr.settings.v1';

export const DEFAULT_SETTINGS: GraphicsSettings = {
  quality: 'medium',
  ...PRESETS.medium,
  slotHints: true,
  volume: 0.8,
};

export function loadSettings(): GraphicsSettings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<GraphicsSettings>) };
  } catch {
    // storage unavailable (private mode, sandboxed iframe) — use defaults
  }
  return { ...DEFAULT_SETTINGS };
}

export function saveSettings(s: GraphicsSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // ignore
  }
}
