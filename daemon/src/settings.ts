import { EventEmitter } from 'node:events';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { DEFAULT_SETTINGS, MODEL_NAME, PROMPT_TEXT_MAX, PROMPTS_MAX, type SavedPrompt, type Settings } from '../../shared/src/protocol.ts';

const THEMES = ['dark', 'light', 'system'] as const;
const LANGUAGES = ['system', 'en', 'pt-BR'] as const;
const COMBO = /^(ctrl\+)?(alt\+)?(shift\+)?(meta\+)?[A-Za-z0-9]{1,20}$/;

const clamp = (v: unknown, min: number, max: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

/** Keep what is valid in what came in (a file, a page), and the default for the rest. */
export function cleanSettings(raw: unknown, base: Settings = DEFAULT_SETTINGS): Settings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof Settings, unknown>>;
  const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
  const models = (r.models && typeof r.models === 'object' ? r.models : {}) as Record<string, unknown>;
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
    language: LANGUAGES.includes(r.language as Settings['language']) ? (r.language as Settings['language']) : base.language,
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
    quota: {
      usd: r.quota && typeof r.quota === 'object' && 'usd' in r.quota ? quotaUsd((r.quota as { usd: unknown }).usd, base.quota.usd) : base.quota.usd,
      day: Math.round(clamp((r.quota as { day?: unknown } | undefined)?.day, 1, 28, base.quota.day)),
    },
    keys,
    models: {
      claude: modelName(models.claude, base.models.claude),
      codex: modelName(models.codex, base.models.codex),
    },
    keepAwake: bool(r.keepAwake, base.keepAwake),
    autoContinue: bool(r.autoContinue, base.autoContinue),
    prompts: Array.isArray(r.prompts) ? cleanPrompts(r.prompts) : base.prompts,
    editor: typeof r.editor === 'string' && (r.editor === '' || /^\/[^\0]{1,500}\.app$/.test(r.editor)) ? r.editor : base.editor,
  };
}

/** The prompts that are whole: an id, a name and a text, each within its size; one per id. */
function cleanPrompts(raw: unknown[]): SavedPrompt[] {
  const out: SavedPrompt[] = [];
  const ids = new Set<string>();
  for (const p of raw) {
    if (!p || typeof p !== 'object') continue;
    const { id, name, text } = p as Record<string, unknown>;
    if (typeof id !== 'string' || !/^[a-z0-9]{1,24}$/.test(id) || ids.has(id)) continue;
    if (typeof name !== 'string' || typeof text !== 'string') continue;
    const n = name.replace(/\s+/g, ' ').trim().slice(0, 60);
    const t = text.replace(/\r\n?/g, '\n').trim();
    if (!n || !t || t.length > PROMPT_TEXT_MAX) continue;
    ids.add(id);
    out.push({ id, name: n, text: t });
    if (out.length >= PROMPTS_MAX) break;
  }
  return out;
}

/** Um nome de modelo válido, "" para o padrão do agente, ou o que já estava. */
function modelName(v: unknown, d: string): string {
  if (typeof v !== 'string') return d;
  const m = v.trim();
  return m === '' || MODEL_NAME.test(m) ? m : d;
}

/** A quota in dollars; null or 0 means none. */
function quotaUsd(v: unknown, d: number | null): number | null {
  if (v === null || v === 0) return null;
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(Math.min(v, 1e7) * 100) / 100 : d;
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
    const merged = { ...this.current, ...p, notices: { ...this.current.notices, ...((p.notices as object) ?? {}) }, quota: { ...this.current.quota, ...((p.quota as object) ?? {}) }, models: { ...this.current.models, ...((p.models as object) ?? {}) } };
    this.current = cleanSettings(merged, this.current);
    const tmp = this.file + '.tmp';
    writeFileSync(tmp, JSON.stringify(this.current, null, 2) + '\n', { mode: 0o600 });
    renameSync(tmp, this.file);
    this.emit('changed', this.current);
    return this.current;
  }
}
