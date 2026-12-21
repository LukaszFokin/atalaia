// Your settings on this page: what the daemon keeps, a copy here so the page starts in your theme
// and language without a flash, and the theme and language applied to the page (and told to the app's window).
import { useSyncExternalStore } from 'react';
import { DEFAULT_SETTINGS, type Settings } from '../../shared/src/protocol.ts';
import { KEY_DEFS, setKeys } from './keys.ts';
import { lang, resolveLang, setLang } from '../../shared/src/i18n/index.ts';

const CACHE = 'atalaia:settings';
const subs = new Set<() => void>();
const dark = window.matchMedia('(prefers-color-scheme: dark)');

function cached(): Settings {
  try {
    const s = JSON.parse(localStorage.getItem(CACHE) ?? 'null') as Settings | null;
    if (s && typeof s === 'object') return { ...DEFAULT_SETTINGS, ...s, notices: { ...DEFAULT_SETTINGS.notices, ...s.notices } };
  } catch {
    // Broken copy: defaults until the daemon answers.
  }
  return DEFAULT_SETTINGS;
}

let current = cached();

export function getSettings(): Settings {
  return current;
}

/** The theme in effect: yours, or the Mac's when you chose to follow it. */
export function effectiveTheme(s: Settings = current): 'dark' | 'light' {
  return s.theme === 'system' ? (dark.matches ? 'dark' : 'light') : s.theme;
}

function applyTheme(): void {
  // The language first: what follows (the app's menus) and every render after it read the texts.
  setLang(resolveLang(current.language, navigator.languages));
  document.documentElement.lang = lang;
  const theme = effectiveTheme();
  document.documentElement.dataset.theme = theme;
  // The app's window follows: its title bar and the color behind the page.
  const app = (window as { webkit?: { messageHandlers?: { atalaia?: { postMessage: (m: unknown) => void } } } }).webkit?.messageHandlers?.atalaia;
  app?.postMessage({ t: 'theme', theme: current.theme });
  app?.postMessage({ t: 'lang', lang });
  // Its menus show your shortcuts: each one's combo in the app ("" for none).
  app?.postMessage({ t: 'keys', keys: Object.fromEntries(KEY_DEFS.map((d) => [d.id, current.keys[d.id] ?? d.app])) });
  setKeys(current.keys);
}

/** The daemon's settings arrived (on connect, or changed on another page). */
export function setSettings(s: Settings): void {
  current = s;
  try {
    localStorage.setItem(CACHE, JSON.stringify(s));
  } catch {
    // Private mode or full: only this visit.
  }
  applyTheme();
  for (const f of subs) f();
}

export function subscribeSettings(f: () => void): () => void {
  subs.add(f);
  return () => subs.delete(f);
}

export function useSettings(): Settings {
  return useSyncExternalStore(subscribeSettings, getSettings);
}

dark.addEventListener('change', () => {
  if (current.theme !== 'system') return;
  applyTheme();
  for (const f of subs) f();
});
applyTheme();
