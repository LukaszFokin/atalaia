import { execFileSync } from 'node:child_process';
import type { Settings } from '../../shared/src/protocol.ts';
import { resolveLang, setLang } from '../../shared/src/i18n/index.ts';
import type { SettingsStore } from './settings.ts';

/**
 * The Mac's languages, most preferred first. Under launchd there is often no LANG, so they come from
 * the system's own list. TORRE_LANG stands in for it (tests, a daemon started by hand).
 */
export function systemLanguages(env: NodeJS.ProcessEnv = process.env): string[] {
  if (env.TORRE_LANG) return [env.TORRE_LANG];
  try {
    const out = execFileSync('defaults', ['read', '-g', 'AppleLanguages'], { encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] });
    const list = parseAppleLanguages(out);
    if (list.length) return list;
  } catch {
    // Not a Mac, or no list: the process's locale.
  }
  return [Intl.DateTimeFormat().resolvedOptions().locale];
}

/** `defaults read -g AppleLanguages` prints a plist array: `(\n    "pt-BR",\n    "en-BR"\n)`. */
export function parseAppleLanguages(out: string): string[] {
  return out
    .split('\n')
    .map((l) => l.trim().replace(/^"|",?$|,$/g, ''))
    .filter((l) => /^[a-z]{2,3}([-_][A-Za-z0-9]+)*$/i.test(l));
}

/** Speak the language the settings ask for, now and whenever they change. */
export function followLanguage(settings: SettingsStore, system: string[] = systemLanguages()): void {
  const apply = (s: Settings) => setLang(resolveLang(s.language, system));
  apply(settings.get());
  settings.on('changed', apply);
}
