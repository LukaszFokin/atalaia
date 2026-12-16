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
  | { kind: 'clear' }
  | { kind: 'find' }
  | { kind: 'help' }
  | { kind: 'sidebar' } // hide or show the sidebar (⌘B)
  | { kind: 'update' }; // show the new version's notes (the app's menu)

/** What a key press means to Torre, or null when it belongs to the terminal or the page. */
export function actionFor(e: KeyboardEvent): Action | null {
  if (e.type !== 'keydown') return null;
  const opt = e.altKey && !e.metaKey && !e.ctrlKey;
  const cmd = e.metaKey && !e.altKey && !e.ctrlKey && !e.shiftKey;
  const code = e.code || codeOf(e.key);
  if (cmd && code === 'KeyK') return { kind: 'clear' };
  if (cmd && code === 'KeyF') return { kind: 'find' };
  if (cmd && (code === 'Enter' || code === 'NumpadEnter')) return { kind: 'zoom' };
  if (cmd && code === 'KeyB') return { kind: 'sidebar' };
  // ⌃⌘ arrows: neither the browser nor macOS use them.
  if (e.metaKey && e.ctrlKey && !e.altKey && !e.shiftKey) {
    const arrow = /^Arrow(Left|Right|Up|Down)$/.exec(code);
    if (arrow) return { kind: 'paneDir', dir: arrow[1]!.toLowerCase() as 'left' | 'right' | 'up' | 'down' };
  }
  if (!opt) return null;
  if (e.shiftKey) return code === 'KeyD' ? { kind: 'split', dir: 'h' } : null;
  switch (code) {
    case 'KeyT':
      return { kind: 'shell' };
    case 'KeyD':
      return { kind: 'split', dir: 'v' };
    case 'KeyW':
      return { kind: 'closePane' };
    case 'BracketRight':
      return { kind: 'pane', step: 1 };
    case 'BracketLeft':
      return { kind: 'pane', step: -1 };
    case 'KeyN':
      return { kind: 'new' };
    case 'KeyK':
      return { kind: 'clear' };
    case 'KeyF':
      return { kind: 'find' };
    case 'Slash':
      return { kind: 'help' };
    case 'KeyB':
      return { kind: 'sidebar' };
  }
  const digit = /^Digit([0-9])$/.exec(code);
  if (digit) return { kind: 'goto', index: Number(digit[1]) };
  return null;
}

/** Some keyboards and tools leave e.code empty; read the plain key instead. */
function codeOf(key: string): string {
  if (/^[a-z]$/i.test(key)) return 'Key' + key.toUpperCase();
  if (/^[0-9]$/.test(key)) return 'Digit' + key;
  return ({ '[': 'BracketLeft', ']': 'BracketRight', '/': 'Slash', Enter: 'Enter', ArrowLeft: 'ArrowLeft', ArrowRight: 'ArrowRight', ArrowUp: 'ArrowUp', ArrowDown: 'ArrowDown' } as Record<string, string>)[key] ?? '';
}

export function isAppShortcut(e: KeyboardEvent): boolean {
  return actionFor(e) !== null;
}

/** True inside the Atalaia app (its window sets this before the page loads). */
export const IN_APP = (window as { atalaiaApp?: boolean }).atalaiaApp === true;

/** The list shown by ⌥/ (and the Atalhos button). In the app, ⌘ does what ⌥ does in a browser. */
export function shortcuts(): [string, string][] {
  const k = (opt: string, cmd: string) => (IN_APP ? cmd : opt);
  return [
    [k('⌥T', '⌘T'), 'Shell novo na pasta da sessão aberta'],
    [k('⌥D', '⌘D'), 'Dividir lado a lado: shell novo à direita'],
    [k('⌥⇧D', '⌘⇧D'), 'Dividir em cima e embaixo: shell novo embaixo'],
    [k('⌥W', '⌘W'), 'Fechar o terminal (pergunta antes)'],
    ['⌃⌘ ←↑↓→', 'Ir pro painel daquele lado'],
    ['⌘Enter', 'Maximizar o painel / voltar à divisão'],
    [k('⌥[  ⌥]', '⌘[  ⌘]'), 'Painel anterior / próximo'],
    [k('⌥1 … ⌥9', '⌘1 … ⌘9'), 'Ir para a sessão nº 1 a 9 da barra lateral'],
    [k('⌥0', '⌘0'), 'Visão geral'],
    [k('⌥N', '⌘N'), 'Nova sessão (lançador)'],
    [k('⌘B  ⌥B', '⌘B'), 'Esconder / mostrar a barra lateral'],
    ['⌘K', 'Limpar a tela e o histórico do terminal'],
    ['⌘F', 'Buscar no terminal'],
    ['⇧ + clique', 'Na barra lateral: abrir a sessão ao lado'],
    ['Duplo clique', 'Na barra lateral: renomear a sessão'],
    ['Arrastar', 'Na barra lateral: mudar a sessão de lugar ou de workspace'],
    ['⌥↑  ⌥↓', 'Na barra lateral: subir / descer a sessão'],
    ['Arrastar o título', 'Terminal dividido: no meio de outro, trocam de lugar; perto da borda, vai para aquele lado'],
    ['⇧Enter', 'Nova linha no prompt do agente'],
    ['Clique no link', 'Abrir no navegador'],
    ['⌘C  ⌘V', 'Copiar a seleção / colar'],
    [k('⌥/', '⌘/'), 'Mostrar esta lista'],
  ];
}
