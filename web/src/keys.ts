// Torre's keyboard shortcuts. In a browser tab ⌘T, ⌘W and ⌘1–9 belong to the browser and a page
// cannot take them, so Torre uses ⌥ (Option) for its own actions. ⌘K and ⌘F a page can take.
// Keys are matched by physical position (e.code), so they work on any keyboard layout.
import { m, type Messages } from '../../shared/src/i18n/index.ts';

export type Action =
  | { kind: 'shell' } // new shell where the focused session is, in its place
  | { kind: 'split'; dir: 'v' | 'h' } // new shell in a new pane: beside ('v') or below ('h')
  | { kind: 'closePane' } // asks whether to end the focused session or only take it off the screen
  | { kind: 'pane'; step: 1 | -1 } // focus the next or previous pane
  | { kind: 'paneDir'; dir: 'left' | 'right' | 'up' | 'down' } // focus the pane on that side (⌃⌘ arrows)
  | { kind: 'zoom' } // the focused pane fills the screen, or goes back (⌘Enter)
  | { kind: 'goto'; index: number } // 0: overview; 1–9: that session in the sidebar
  | { kind: 'new' } // the launcher
  | { kind: 'quick' } // a new session at once, with the last agent you chose, where you are
  | { kind: 'appZoom'; step: 1 | -1 | 0 } // the whole app bigger, smaller, or back to 100% (in the app)
  | { kind: 'search' } // find a session by name, folder, branch…
  | { kind: 'prompts' } // saved prompts, to type into the terminal or add to the queue
  | { kind: 'clear' }
  | { kind: 'find' }
  | { kind: 'help' }
  | { kind: 'sidebar' } // hide or show the sidebar (⌘B)
  | { kind: 'panel' } // hide or show the project panel on the right (⌘E)
  | { kind: 'tab'; step: 1 | -1 } // the next or previous tab
  | { kind: 'history'; step: 1 | -1 } // back or forward to where you were (⌘[ ⌘])
  | { kind: 'update' } // show the new version's notes (the app's menu)
  | { kind: 'settings' };

/** True inside the Atalaia app (its window sets this before the page loads). */
export const IN_APP = typeof window !== 'undefined' && (window as { atalaiaApp?: boolean }).atalaiaApp === true;

export type KeyId = keyof Messages['keys']['labels'];

/** A shortcut you can change in Configurações: its default in the app (⌘) and in a browser (⌥). */
export interface KeyDef {
  id: KeyId;
  /** In the language in effect. */
  readonly label: string;
  action: Action;
  app: string;
  web: string;
  /** Also works, unless you change it. */
  also?: string[];
  /** Only in the app: in a browser the browser does it. Not listed there. */
  appOnly?: boolean;
}

/** The shortcuts that mean something here. */
export const keyDefsHere = (): KeyDef[] => KEY_DEFS.filter((d) => IN_APP || !d.appOnly);

// The label is read when shown, so it follows a change of language.
const def = (d: Omit<KeyDef, 'label'>): KeyDef => ({ ...d, get label() { return m.keys.labels[d.id]; } });

export const KEY_DEFS: KeyDef[] = [
  def({ id: 'shell', action: { kind: 'shell' }, app: 'meta+KeyT', web: 'alt+KeyT' }),
  def({ id: 'split-v', action: { kind: 'split', dir: 'v' }, app: 'meta+KeyD', web: 'alt+KeyD' }),
  def({ id: 'split-h', action: { kind: 'split', dir: 'h' }, app: 'shift+meta+KeyD', web: 'alt+shift+KeyD' }),
  def({ id: 'close', action: { kind: 'closePane' }, app: 'meta+KeyW', web: 'alt+KeyW' }),
  def({ id: 'back', action: { kind: 'history', step: -1 }, app: 'meta+BracketLeft', web: 'alt+BracketLeft' }),
  def({ id: 'forward', action: { kind: 'history', step: 1 }, app: 'meta+BracketRight', web: 'alt+BracketRight' }),
  def({ id: 'pane-prev', action: { kind: 'pane', step: -1 }, app: 'alt+meta+BracketLeft', web: 'ctrl+alt+BracketLeft' }),
  def({ id: 'pane-next', action: { kind: 'pane', step: 1 }, app: 'alt+meta+BracketRight', web: 'ctrl+alt+BracketRight' }),
  def({ id: 'zoom', action: { kind: 'zoom' }, app: 'meta+Enter', web: 'meta+Enter', also: ['meta+NumpadEnter'] }),
  def({ id: 'tab-prev', action: { kind: 'tab', step: -1 }, app: 'shift+meta+BracketLeft', web: 'alt+shift+BracketLeft' }),
  def({ id: 'tab-next', action: { kind: 'tab', step: 1 }, app: 'shift+meta+BracketRight', web: 'alt+shift+BracketRight' }),
  def({ id: 'overview', action: { kind: 'goto', index: 0 }, app: 'meta+Digit0', web: 'alt+Digit0' }),
  def({ id: 'new', action: { kind: 'new' }, app: 'meta+KeyN', web: 'alt+KeyN' }),
  def({ id: 'quick', action: { kind: 'quick' }, app: 'shift+meta+KeyN', web: 'alt+shift+KeyN' }),
  def({ id: 'sidebar', action: { kind: 'sidebar' }, app: 'meta+Backslash', web: 'meta+Backslash', also: ['meta+KeyB', 'alt+KeyB'] }),
  def({ id: 'panel', action: { kind: 'panel' }, app: 'meta+KeyE', web: 'alt+KeyE' }),
  def({ id: 'search', action: { kind: 'search' }, app: 'meta+KeyK', web: 'meta+KeyK', also: ['alt+KeyK'] }),
  def({ id: 'prompts', action: { kind: 'prompts' }, app: 'meta+KeyP', web: 'alt+KeyP' }),
  def({ id: 'clear', action: { kind: 'clear' }, app: 'shift+meta+KeyK', web: 'shift+meta+KeyK', also: ['alt+shift+KeyK'] }),
  def({ id: 'find', action: { kind: 'find' }, app: 'meta+KeyF', web: 'meta+KeyF', also: ['alt+KeyF'] }),
  def({ id: 'settings', action: { kind: 'settings' }, app: 'meta+Comma', web: 'alt+Comma' }),
  def({ id: 'help', action: { kind: 'help' }, app: 'meta+Slash', web: 'alt+Slash' }),
  // In a browser its own zoom (⌘+ ⌘-) already does this.
  def({ id: 'zoom-in', appOnly: true, action: { kind: 'appZoom', step: 1 }, app: 'shift+meta+Equal', web: '' }),
  def({ id: 'zoom-out', appOnly: true, action: { kind: 'appZoom', step: -1 }, app: 'shift+meta+Minus', web: '' }),
  def({ id: 'zoom-reset', appOnly: true, action: { kind: 'appZoom', step: 0 }, app: 'shift+meta+Digit0', web: '' }),
];

/** The key combo of a key press: "ctrl+alt+shift+meta+KeyT", modifiers always in that order. */
export function comboOf(e: KeyboardEvent): string {
  const code = e.code || codeOf(e.key);
  return `${e.ctrlKey ? 'ctrl+' : ''}${e.altKey ? 'alt+' : ''}${e.shiftKey ? 'shift+' : ''}${e.metaKey ? 'meta+' : ''}${code}`;
}

/** The combos each shortcut answers to now: what you set, else its defaults here. "" is none. */
export function bindings(keys: Record<string, string>): Map<string, KeyDef> {
  const map = new Map<string, KeyDef>();
  for (const d of KEY_DEFS) {
    if (d.appOnly && !IN_APP) continue;
    const mine = keys[d.id];
    const combos = mine !== undefined ? [mine] : IN_APP ? [d.app, d.web, ...(d.also ?? [])] : [d.web, ...(d.also ?? [])];
    for (const c of combos) if (c && !map.has(c)) map.set(c, d);
  }
  return map;
}

/** The shortcut a combo shows as, in the app or in a browser: what you set, else the default. */
export function comboFor(d: KeyDef, keys: Record<string, string>): string {
  return keys[d.id] ?? (IN_APP ? d.app : d.web);
}

const KEY_LABEL: Record<string, string | (() => string)> = {
  BracketLeft: '[', BracketRight: ']', Slash: '/', Backslash: '\\', Comma: ',', Period: '.', Semicolon: ';', Quote: "'",
  Backquote: '`', Minus: '-', Equal: '=', Enter: 'Enter', NumpadEnter: 'Enter', Space: () => m.keys.space, Tab: 'Tab', Backspace: '⌫',
  ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Escape: 'Esc',
};

/** "⌥⇧D" for "alt+shift+KeyD". */
export function comboLabel(combo: string): string {
  if (!combo) return '';
  const parts = combo.split('+');
  const code = parts.pop()!;
  const mods = parts.map((m) => ({ ctrl: '⌃', alt: '⌥', shift: '⇧', meta: '⌘' })[m] ?? '').join('');
  const known = KEY_LABEL[code];
  const key = typeof known === 'function' ? known() : (known ?? code.replace(/^Key|^Digit|^Numpad/, ''));
  return mods + key;
}

/** Combos a browser keeps for itself: a page never sees them. */
export function browserTakes(combo: string): boolean {
  return /^(shift\+)?meta\+(KeyT|KeyW|KeyN|KeyQ|KeyR|KeyL|KeyH|KeyM|Digit[1-9]|Tab|Comma)$/.test(combo);
}

let current = bindings({});
let recording = false;

/** While a shortcut is being recorded in Configurações, no key does anything else. */
export function setRecording(on: boolean): void {
  recording = on;
}

/** Use these shortcuts from now on (the settings arrived or changed). */
export function setKeys(keys: Record<string, string>): void {
  current = bindings(keys);
}

/** What a key press means to Atalaia, or null when it belongs to the terminal or the page. */
export function actionFor(e: KeyboardEvent): Action | null {
  if (e.type !== 'keydown' || recording) return null;
  const combo = comboOf(e);
  const mine = current.get(combo);
  if (mine) return mine.action;
  // ⌃⌘ arrows: neither the browser nor macOS use them.
  if (e.metaKey && e.ctrlKey && !e.altKey && !e.shiftKey) {
    const arrow = /^Arrow(Left|Right|Up|Down)$/.exec(e.code || codeOf(e.key));
    if (arrow) return { kind: 'paneDir', dir: arrow[1]!.toLowerCase() as 'left' | 'right' | 'up' | 'down' };
  }
  // ⌥1–9 (⌘1–9 in the app): that session in the sidebar.
  const digit = /^(?:alt|meta)\+Digit([1-9])$/.exec(combo);
  if (digit && (combo.startsWith('alt') || IN_APP)) return { kind: 'goto', index: Number(digit[1]) };
  return null;
}

/** Some keyboards and tools leave e.code empty; read the plain key instead. */
function codeOf(key: string): string {
  if (/^[a-z]$/i.test(key)) return 'Key' + key.toUpperCase();
  if (/^[0-9]$/.test(key)) return 'Digit' + key;
  return ({ '[': 'BracketLeft', ']': 'BracketRight', '/': 'Slash', '\\': 'Backslash', '=': 'Equal', '+': 'Equal', '-': 'Minus', _: 'Minus', ',': 'Comma', Enter: 'Enter', ArrowLeft: 'ArrowLeft', ArrowRight: 'ArrowRight', ArrowUp: 'ArrowUp', ArrowDown: 'ArrowDown' } as Record<string, string>)[key] ?? '';
}

export function isAppShortcut(e: KeyboardEvent): boolean {
  return actionFor(e) !== null;
}

/** The list shown by ⌥/ (and the Atalhos button). In the app, ⌘ does what ⌥ does in a browser. */
export function shortcuts(keys: Record<string, string>): [string, string][] {
  const k = (opt: string, cmd: string) => (IN_APP ? cmd : opt);
  const f = m.keys.fixed;
  const mine = keyDefsHere().map((d) => [comboLabel(comboFor(d, keys)) || '—', d.label] as [string, string]);
  return [
    ...mine,
    ['⌃⌘ ←↑↓→', f.paneDir],
    ['↑↓  Enter', f.searchPick],
    ['⌘Enter', f.launcherStart],
    [k('⌥1 … ⌥9', '⌘1 … ⌘9'), f.gotoN],
    [m.keys.clickLabel, f.openBeside],
    [m.keys.doubleClick, f.rename],
    [m.keys.drag, f.move],
    ['⌥↑  ⌥↓', f.upDown],
    [m.keys.dragTitle, f.dragPane],
    ['⇧Enter', f.newline],
    ['⌘⌫  ⌥⌫', f.deleteLine],
    ['⌘← ⌘→  ⌥← ⌥→', f.moveLine],
    [m.keys.clickLink, f.openLink],
    ['⌘C  ⌘V', f.copyPaste],
  ];
}
