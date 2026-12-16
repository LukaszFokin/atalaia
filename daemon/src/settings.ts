import { EventEmitter } from 'node:events';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { DEFAULT_SETTINGS, type Settings } from '../../shared/src/protocol.ts';

const THEMES = ['dark', 'light', 'system'] as const;
const COMBO = /^(ctrl\+)?(alt\+)?(shift\+)?(meta\+)?[A-Za-z0-9]{1,20}$/;

const clamp = (v: unknown, min: number, max: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

/** Keep what is valid in what came in (a file, a page), and the default for the rest. */
export function cleanSettings(raw: unknown, base: Settings = DEFAULT_SETTINGS): Settings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof Settings, unknown>>;
  const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
  const notices = (r.notices && typeof r.notices === 'object' ? r.notices : {}) as Record<string, unknown>;
  const keys: Record<string, string> = {};
  const rawKeys = r.keys && typeof r.keys === 'object' ? (r.keys as Record<string, unknown>) : base.keys;
  for (const [id, combo] of Object.entries(rawKeys)) {
    // "" means the action has no shortcut.
    if (/^[a-z0-9-]{1,30}$/i.test(id) && typeof combo === 'string' && (combo === '' || COMBO.test(combo))) keys[id] = combo;
  }
  const font = typeof r.fontFamily === 'string' ? r.fontFamily.replace(/[;{}<>\\]/g, '').trim().slice(0, 200) : '';
  return {
    theme: THEMES.includes(r.theme as Settings['theme']) ? (r.theme as Settings['theme']) : base.theme,
    fontSize: Math.round(clamp(r.fontSize, 9, 28, base.fontSize)),
    fontFamily: font || base.fontFamily,
    lineHeight: Math.round(clamp(r.lineHeight, 1, 2, base.lineHeight) * 100) / 100,
    cursorBlink: bool(r.cursorBlink, base.cursorBlink),
    scrollback: Math.round(clamp(r.scrollback, 500, 100_000, base.scrollback)),
    sound: bool(r.sound, base.sound),
    notices: {
      waiting: bool(notices.waiting, base.notices.waiting),
      turn: bool(notices.turn, base.notices.turn),
      done: bool(notices.done, base.notices.done),
      failed: bool(notices.failed, base.notices.failed),
      pull: bool(notices.pull, base.notices.pull),
    },
    keys,
  };
}

/** Preferences in a JSON file. Emits 'changed' with the new settings. */
export class SettingsStore extends EventEmitter {
  private current: Settings;
  private readonly file: string;

  constructor(file: string) {
    super();
    this.file = file;
    let raw: unknown = {};
    try {
      raw = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      // No file yet, or a broken one: defaults.
    }
    this.current = cleanSettings(raw);
  }

  get(): Settings {
    return this.current;
  }

  /** Change some of them; what is not given stays. */
  update(patch: unknown): Settings {
    const p = (patch && typeof patch === 'object' ? patch : {}) as Record<string, unknown>;
    const merged = { ...this.current, ...p, notices: { ...this.current.notices, ...((p.notices as object) ?? {}) } };
    this.current = cleanSettings(merged, this.current);
    const tmp = this.file + '.tmp';
    writeFileSync(tmp, JSON.stringify(this.current, null, 2) + '\n', { mode: 0o600 });
    renameSync(tmp, this.file);
    this.emit('changed', this.current);
    return this.current;
  }
}
