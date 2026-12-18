// Torre's keyboard shortcuts. In a browser tab ⌘T, ⌘W and ⌘1–9 belong to the browser and a page
// cannot take them, so Torre uses ⌥ (Option) for its own actions. ⌘K and ⌘F a page can take.
// Keys are matched by physical position (e.code), so they work on any keyboard layout.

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
  | { kind: 'search' } // busca de sessão por nome, pasta, branch…
  | { kind: 'prompts' } // prompts salvos, para inserir no terminal ou pôr na Fila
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

/** A shortcut you can change in Configurações: its default in the app (⌘) and in a browser (⌥). */
export interface KeyDef {
  id: string;
  label: string;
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

export const KEY_DEFS: KeyDef[] = [
  { id: 'shell', label: 'Shell novo na pasta da sessão aberta', action: { kind: 'shell' }, app: 'meta+KeyT', web: 'alt+KeyT' },
  { id: 'split-v', label: 'Dividir lado a lado', action: { kind: 'split', dir: 'v' }, app: 'meta+KeyD', web: 'alt+KeyD' },
  { id: 'split-h', label: 'Dividir em cima e embaixo', action: { kind: 'split', dir: 'h' }, app: 'shift+meta+KeyD', web: 'alt+shift+KeyD' },
  { id: 'close', label: 'Fechar o terminal (pergunta antes) ou a aba', action: { kind: 'closePane' }, app: 'meta+KeyW', web: 'alt+KeyW' },
  { id: 'back', label: 'Voltar para onde você estava', action: { kind: 'history', step: -1 }, app: 'meta+BracketLeft', web: 'alt+BracketLeft' },
  { id: 'forward', label: 'Avançar', action: { kind: 'history', step: 1 }, app: 'meta+BracketRight', web: 'alt+BracketRight' },
  { id: 'pane-prev', label: 'Painel anterior', action: { kind: 'pane', step: -1 }, app: 'alt+meta+BracketLeft', web: 'ctrl+alt+BracketLeft' },
  { id: 'pane-next', label: 'Próximo painel', action: { kind: 'pane', step: 1 }, app: 'alt+meta+BracketRight', web: 'ctrl+alt+BracketRight' },
  { id: 'zoom', label: 'Maximizar o painel / voltar à divisão', action: { kind: 'zoom' }, app: 'meta+Enter', web: 'meta+Enter', also: ['meta+NumpadEnter'] },
  { id: 'tab-prev', label: 'Aba anterior', action: { kind: 'tab', step: -1 }, app: 'shift+meta+BracketLeft', web: 'alt+shift+BracketLeft' },
  { id: 'tab-next', label: 'Próxima aba', action: { kind: 'tab', step: 1 }, app: 'shift+meta+BracketRight', web: 'alt+shift+BracketRight' },
  { id: 'overview', label: 'Visão geral', action: { kind: 'goto', index: 0 }, app: 'meta+Digit0', web: 'alt+Digit0' },
  { id: 'new', label: 'Nova sessão (lançador)', action: { kind: 'new' }, app: 'meta+KeyN', web: 'alt+KeyN' },
  { id: 'quick', label: 'Sessão rápida, com o último agente escolhido', action: { kind: 'quick' }, app: 'shift+meta+KeyN', web: 'alt+shift+KeyN' },
  { id: 'sidebar', label: 'Esconder / mostrar a barra lateral', action: { kind: 'sidebar' }, app: 'meta+Backslash', web: 'meta+Backslash', also: ['meta+KeyB', 'alt+KeyB'] },
  { id: 'panel', label: 'Esconder / mostrar o painel do projeto', action: { kind: 'panel' }, app: 'meta+KeyE', web: 'alt+KeyE' },
  { id: 'search', label: 'Buscar sessão', action: { kind: 'search' }, app: 'meta+KeyK', web: 'meta+KeyK', also: ['alt+KeyK'] },
  { id: 'prompts', label: 'Prompts salvos', action: { kind: 'prompts' }, app: 'meta+KeyP', web: 'alt+KeyP' },
  { id: 'clear', label: 'Limpar a tela e o histórico do terminal', action: { kind: 'clear' }, app: 'shift+meta+KeyK', web: 'shift+meta+KeyK', also: ['alt+shift+KeyK'] },
  { id: 'find', label: 'Buscar no terminal', action: { kind: 'find' }, app: 'meta+KeyF', web: 'meta+KeyF', also: ['alt+KeyF'] },
  { id: 'settings', label: 'Configurações', action: { kind: 'settings' }, app: 'meta+Comma', web: 'alt+Comma' },
  { id: 'help', label: 'Lista de atalhos', action: { kind: 'help' }, app: 'meta+Slash', web: 'alt+Slash' },
  // In a browser its own zoom (⌘+ ⌘-) already does this.
  { id: 'zoom-in', appOnly: true, label: 'Aumentar o zoom do app', action: { kind: 'appZoom', step: 1 }, app: 'shift+meta+Equal', web: '' },
  { id: 'zoom-out', appOnly: true, label: 'Diminuir o zoom do app', action: { kind: 'appZoom', step: -1 }, app: 'shift+meta+Minus', web: '' },
  { id: 'zoom-reset', appOnly: true, label: 'Zoom do app em 100%', action: { kind: 'appZoom', step: 0 }, app: 'shift+meta+Digit0', web: '' },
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

const KEY_LABEL: Record<string, string> = {
  BracketLeft: '[', BracketRight: ']', Slash: '/', Backslash: '\\', Comma: ',', Period: '.', Semicolon: ';', Quote: "'",
  Backquote: '`', Minus: '-', Equal: '=', Enter: 'Enter', NumpadEnter: 'Enter', Space: 'Espaço', Tab: 'Tab', Backspace: '⌫',
  ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Escape: 'Esc',
};

/** "⌥⇧D" for "alt+shift+KeyD". */
export function comboLabel(combo: string): string {
  if (!combo) return '';
  const parts = combo.split('+');
  const code = parts.pop()!;
  const mods = parts.map((m) => ({ ctrl: '⌃', alt: '⌥', shift: '⇧', meta: '⌘' })[m] ?? '').join('');
  const key = KEY_LABEL[code] ?? code.replace(/^Key|^Digit|^Numpad/, '');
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
  const mine = keyDefsHere().map((d) => [comboLabel(comboFor(d, keys)) || '—', d.label] as [string, string]);
  return [
    ...mine,
    ['⌃⌘ ←↑↓→', 'Ir pro painel daquele lado'],
    ['↑↓  Enter', 'Na busca de sessão: escolher e abrir; ⇧Enter abre ao lado'],
    ['⌘Enter', 'Em Nova sessão: iniciar a sessão com a mensagem escrita'],
    [k('⌥1 … ⌥9', '⌘1 … ⌘9'), 'Ir para a sessão nº 1 a 9 da barra lateral'],
    ['⇧ + clique', 'Na barra lateral: abrir a sessão ao lado'],
    ['Duplo clique', 'Na barra lateral: renomear a sessão'],
    ['Arrastar', 'Na barra lateral: mudar a sessão de lugar ou de projeto'],
    ['⌥↑  ⌥↓', 'Na barra lateral: subir / descer a sessão'],
    ['Arrastar o título', 'Terminal dividido: no meio de outro, trocam de lugar; perto da borda, vai para aquele lado'],
    ['⇧Enter', 'Nova linha no prompt do agente'],
    ['⌘⌫  ⌥⌫', 'Apagar até o começo da linha / a palavra anterior'],
    ['⌘← ⌘→  ⌥← ⌥→', 'Ir ao começo ou fim da linha / pular palavra'],
    ['Clique no link', 'Abrir no navegador'],
    ['⌘C  ⌘V', 'Copiar a seleção / colar'],
  ];
}
