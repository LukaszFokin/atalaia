import { FitAddon } from '@xterm/addon-fit';
import { clearsScrollback } from './scrollback.ts';
import { SearchAddon } from '@xterm/addon-search';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Terminal as XTerm } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { useEffect, useRef, useState } from 'react';
import type { TermClientMessage, TermServerMessage } from '../../shared/src/protocol.ts';
import { api, wsUrl } from './api.ts';
import { editingInput } from './editing.ts';
import { isAppShortcut } from './keys.ts';
import { effectiveTheme, getSettings, subscribeSettings } from './prefs.ts';
import type { ILink, ITheme } from '@xterm/xterm';
import type { Settings } from '../../shared/src/protocol.ts';
import { m } from '../../shared/src/i18n/index.ts';

// Dark: a matte palette, softer than xterm's own (pure white, saturated red and green glare on black).
const DARK: ITheme = {
  background: '#131519',
  foreground: '#bcc1c9',
  cursor: '#c9ced6',
  selectionBackground: '#253045',
  black: '#2a2e35',
  red: '#d07d7d',
  green: '#8fbe94',
  yellow: '#cfb06d',
  blue: '#7f9ecf',
  magenta: '#b294c9',
  cyan: '#7fb4ba',
  white: '#b4b9c1',
  brightBlack: '#5f6570',
  brightRed: '#de9393',
  brightGreen: '#a4cda8',
  brightYellow: '#dcc184',
  brightBlue: '#96b0da',
  brightMagenta: '#c3a8d7',
  brightCyan: '#96c5ca',
  brightWhite: '#d5d8dd',
};

// Light: the 16 colors too, since the usual ones (yellow, white) vanish on white.
const LIGHT: ITheme = {
  background: '#ffffff',
  foreground: '#1f2329',
  cursor: '#1f2329',
  cursorAccent: '#ffffff',
  selectionBackground: '#cfdcf6',
  black: '#1f2329',
  red: '#c42b2b',
  green: '#1f7a3a',
  yellow: '#8a6400',
  blue: '#2457c5',
  magenta: '#8a3fa8',
  cyan: '#0f7480',
  white: '#6b717b',
  brightBlack: '#5b616b',
  brightRed: '#d9473f',
  brightGreen: '#2a8f49',
  brightYellow: '#9c7300',
  brightBlue: '#3a6fe0',
  brightMagenta: '#9d52bd',
  brightCyan: '#178894',
  brightWhite: '#8a9099',
};

/**
 * Fonts with the icons prompts and tools draw (Nerd Fonts: folder, branch, language icons), tried
 * for any character the chosen font lacks. Whichever is installed on this Mac is used.
 */
const ICON_FONTS = '"Symbols Nerd Font Mono", "Symbols Nerd Font", "MesloLGS NF", "MesloLGS Nerd Font Mono", "JetBrainsMono Nerd Font Mono", "JetBrainsMono Nerd Font", "FiraCode Nerd Font Mono", "Hack Nerd Font Mono", "SauceCodePro Nerd Font Mono"';

function termOptions(s: Settings) {
  return {
    fontFamily: `${s.fontFamily.replace(/,?\s*monospace\s*$/, '')}, ${ICON_FONTS}, monospace`,
    fontSize: s.fontSize,
    lineHeight: s.lineHeight,
    cursorBlink: s.cursorBlink,
    scrollback: s.scrollback,
    theme: effectiveTheme(s) === 'light' ? LIGHT : DARK,
  };
}

interface Props {
  sessionId: string;
  /** The pane that gets the keyboard; only it answers clear and find. */
  focused: boolean;
  /** You clicked or tabbed into this terminal. */
  onFocus?: () => void;
  onExited?: (code: number | null) => void;
}

/** Ask the focused terminal to clear or to open its search (sent by the shortcuts in App). */
/** `paste`: types text into the focused terminal as a paste (bracketed when the program asks for it), without Enter. */
export type TermCommand = 'clear' | 'find' | 'focus' | { paste: string };
export function termCommand(cmd: TermCommand): void {
  window.dispatchEvent(new CustomEvent<TermCommand>('torre:term', { detail: cmd }));
}

/** Web links leave for the browser (in the app, for the Mac's default browser); file links open on the Mac. */
function openLink(uri: string): void {
  if (/^file:\/\//i.test(uri)) {
    try {
      const url = new URL(uri);
      if (!url.hostname || url.hostname === 'localhost') void api.openPath(decodeURIComponent(url.pathname)).catch(() => {});
    } catch {
      // Not a URL after all.
    }
    return;
  }
  if (!/^https?:\/\//i.test(uri)) return;
  window.open(uri, '_blank', 'noopener,noreferrer');
}

/** Paths the daemon found in a line's text (only ones that exist), kept so hovering asks once. */
const pathCache = new Map<string, Promise<{ start: number; end: number; path: string }[]>>();
function pathsIn(sessionId: string, text: string) {
  const key = sessionId + '\n' + text;
  let p = pathCache.get(key);
  if (!p) {
    p = api.paths(sessionId, text).catch(() => []);
    pathCache.set(key, p);
    if (pathCache.size > 300) pathCache.delete(pathCache.keys().next().value!);
    // A file made later becomes a link when you hover again.
    window.setTimeout(() => pathCache.delete(key), 30_000);
  }
  return p;
}

/**
 * File paths in the terminal's text open with a click, like web links: absolute ones (with spaces and
 * accents too) and ones relative to the session's folder. A line wrapped on screen is read whole.
 */
function pathLinks(term: XTerm, sessionId: string) {
  return {
    provideLinks(y: number, callback: (links: ILink[] | undefined) => void) {
      const buf = term.buffer.active;
      let first = y - 1;
      while (first > 0 && buf.getLine(first)?.isWrapped) first--;
      let last = y - 1;
      while (buf.getLine(last + 1)?.isWrapped) last++;
      let text = '';
      const at: { x: number; y: number }[] = [];
      for (let row = first; row <= last; row++) {
        const line = buf.getLine(row);
        if (!line) break;
        for (let x = 0; x < line.length; x++) {
          const cell = line.getCell(x);
          if (!cell || cell.getWidth() === 0) continue;
          const chars = (cell.getChars() || ' ').normalize('NFC');
          for (let k = 0; k < chars.length; k++) at.push({ x: x + 1, y: row + 1 });
          text += chars;
        }
      }
      const trimmed = text.trimEnd();
      if (!/[/.]/.test(trimmed)) return callback(undefined);
      void pathsIn(sessionId, trimmed).then((found) => {
        const links: ILink[] = [];
        for (const f of found) {
          const start = at[f.start];
          const end = at[f.end - 1];
          if (!start || !end || end.y < y || start.y > y) continue;
          links.push({ range: { start, end }, text: trimmed.slice(f.start, f.end), activate: () => void api.openPath(f.path).catch(() => {}) });
        }
        callback(links.length ? links : undefined);
      });
    },
  };
}

const SEARCH_DARK = {
  matchBackground: '#3a3216',
  matchOverviewRuler: '#d29922',
  activeMatchBackground: '#7a5a12',
  activeMatchColorOverviewRuler: '#f0b429',
};
const SEARCH_LIGHT = {
  matchBackground: '#fbe7a6',
  matchOverviewRuler: '#d29922',
  activeMatchBackground: '#f5c542',
  activeMatchColorOverviewRuler: '#c98a00',
};
const searchColors = () => (effectiveTheme() === 'light' ? SEARCH_LIGHT : SEARCH_DARK);

/** A live terminal bound to one session. Remount (key) to switch sessions. */
export function Terminal({ sessionId, focused, onFocus, onExited }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const exitedRef = useRef(onExited);
  exitedRef.current = onExited;
  const focusRef = useRef(onFocus);
  focusRef.current = onFocus;
  const focusedRef = useRef(focused);
  focusedRef.current = focused;
  const termRef = useRef<XTerm | null>(null);
  const searchRef = useRef<SearchAddon | null>(null);
  const sendRef = useRef<(msg: TermClientMessage) => void>(() => {});
  const [finding, setFinding] = useState(false);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const term = new XTerm({
      ...termOptions(getSettings()),
      allowProposedApi: true, // search highlights use decorations
      // Links a program marks itself (OSC 8, as Claude Code does) open with a click, like plain URLs.
      linkHandler: { activate: (_e, uri) => openLink(uri), allowNonHttpProtocols: true },
    });
    const fit = new FitAddon();
    const search = new SearchAddon();
    term.loadAddon(fit);
    term.loadAddon(search);
    term.loadAddon(new WebLinksAddon((_e, uri) => openLink(uri)));
    term.registerLinkProvider(pathLinks(term, sessionId));
    term.open(el);
    fit.fit();
    // Torre's own shortcuts (⌥T, ⌘K…) are handled by the page; the terminal must not type them.
    term.attachCustomKeyEventHandler((e) => {
      if (isAppShortcut(e)) return false;
      const edit = editingInput(e);
      if (edit !== null) {
        // preventDefault: no navegador, ⌘← volta a página e ⌘⌫ apagaria o textarea escondido.
        if (e.type === 'keydown') {
          e.preventDefault();
          sendRef.current({ t: 'input', data: edit });
        }
        return false;
      }
      // Shift+Enter: a new line in the prompt instead of sending it. Claude Code (and other agents)
      // read Ctrl+J as "new line" in any terminal; a shell reads it as Enter, as Terminal does.
      if (e.key === 'Enter' && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (e.type === 'keydown') sendRef.current({ t: 'input', data: '\n' });
        return false;
      }
      return true;
    });
    termRef.current = term;
    searchRef.current = search;

    const ws = new WebSocket(wsUrl(`/ws/term/${sessionId}`));
    ws.binaryType = 'arraybuffer';
    // Keys typed before the connection opens (right after ⌥T, say) wait for it instead of being lost.
    let early: string[] = [];
    const send = (msg: TermClientMessage) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
      else if (msg.t === 'input' && ws.readyState === WebSocket.CONNECTING) early.push(msg.data);
    };
    sendRef.current = send;
    // Tell the daemon whether you can see this terminal: it only notifies about sessions you are not watching.
    const visible = () => document.visibilityState === 'visible' && document.hasFocus();
    let lastVisible: boolean | null = null;
    const reportVisible = () => {
      const v = visible();
      if (v === lastVisible) return;
      lastVisible = v;
      send({ t: 'visible', value: v });
    };
    ws.onopen = () => {
      send({ t: 'resize', cols: term.cols, rows: term.rows });
      if (early.length) send({ t: 'input', data: early.join('') });
      early = [];
      if (focusedRef.current) term.focus();
      reportVisible();
    };
    document.addEventListener('visibilitychange', reportVisible);
    window.addEventListener('focus', reportVisible);
    window.addEventListener('blur', reportVisible);
    const atEnd = () => term.buffer.active.viewportY >= term.buffer.active.baseY;
    // A program that redraws everything on a resize (Antigravity, Claude Code: ⌘Enter, a split) clears the
    // scrollback with ESC[3J and prints it all again, sometimes in pieces and a moment later.
    // xterm.js leaves the view at the top after that. If you were following the end when the size
    // changed, the view sticks to the end for a while; scrolling yourself lets go.
    let stickUntil = 0;
    const sticking = () => Date.now() < stickUntil;
    const toEnd = () => {
      if (!atEnd()) term.scrollToBottom();
    };
    /** Fit the pane; a new size goes to the program, which may redraw. */
    const fitNow = () => {
      const before = `${term.cols}x${term.rows}`;
      const follow = atEnd() || sticking();
      fit.fit();
      if (`${term.cols}x${term.rows}` === before) return;
      if (follow) {
        stickUntil = Date.now() + 3000;
        toEnd();
      }
      send({ t: 'resize', cols: term.cols, rows: term.rows });
    };
    const letGo = () => {
      stickUntil = 0;
    };
    el.addEventListener('wheel', letGo, { capture: true, passive: true });
    el.addEventListener('mousedown', letGo, { capture: true });
    // The view moved off the end while sticking: back. Two ways it moves: xterm's own scroll (a
    // redraw), and the scroll event the browser fires when ESC[3J shrinks the scroll area, which
    // xterm takes for you scrolling and follows without telling onScroll (and only after this
    // listener runs, so the check waits for the next frame).
    const backToEnd = () => {
      if (sticking()) requestAnimationFrame(toEnd);
    };
    const scrollSub = term.onScroll(backToEnd);
    const viewport = el.querySelector('.xterm-viewport');
    viewport?.addEventListener('scroll', backToEnd);
    ws.onmessage = (ev) => {
      if (ev.data instanceof ArrayBuffer) {
        const bytes = new Uint8Array(ev.data);
        // Outside a resize, a full redraw (ESC[3J) still keeps you at the end if you were there.
        if (atEnd() && clearsScrollback(bytes)) stickUntil = Math.max(stickUntil, Date.now() + 1000);
        if (sticking()) {
          term.write(bytes, () => {
            toEnd();
            requestAnimationFrame(toEnd);
          });
        } else term.write(bytes);
        return;
      }
      const msg = JSON.parse(String(ev.data)) as TermServerMessage;
      if (msg.t === 'exited') exitedRef.current?.(msg.code);
      if (msg.t === 'error') term.write(`\r\n\x1b[31m${msg.message}\x1b[0m\r\n`);
    };
    ws.onclose = () => term.write(`\r\n\x1b[90m${m.terminal.closed}\x1b[0m\r\n`);

    const dataSub = term.onData((data) => send({ t: 'input', data }));
    const onTextareaFocus = () => focusRef.current?.();
    term.textarea?.addEventListener('focus', onTextareaFocus);

    let pending: number | undefined;
    const observer = new ResizeObserver(() => {
      window.clearTimeout(pending);
      pending = window.setTimeout(() => {
        fitNow();
      }, 60);
    });
    observer.observe(el);
    // Settings changed (here or on another page): the terminal follows at once, and fits again.
    const unsubscribe = subscribeSettings(() => {
      Object.assign(term.options, termOptions(getSettings()));
      fitNow();
    });

    // A font that arrives after the first fit changes the cell's size: without fitting again the
    // last rows would fall below the pane's edge.
    let alive = true;
    const refit = () => {
      if (!alive) return;
      fitNow();
    };
    document.fonts?.addEventListener('loadingdone', refit);
    void document.fonts?.ready.then(refit);

    return () => {
      alive = false;
      unsubscribe();
      document.fonts?.removeEventListener('loadingdone', refit);
      document.removeEventListener('visibilitychange', reportVisible);
      window.removeEventListener('focus', reportVisible);
      window.removeEventListener('blur', reportVisible);
      term.textarea?.removeEventListener('focus', onTextareaFocus);
      observer.disconnect();
      scrollSub.dispose();
      viewport?.removeEventListener('scroll', backToEnd);
      el.removeEventListener('wheel', letGo, { capture: true });
      el.removeEventListener('mousedown', letGo, { capture: true });
      window.clearTimeout(pending);
      dataSub.dispose();
      ws.onclose = null;
      ws.close();
      term.dispose();
      termRef.current = null;
      searchRef.current = null;
      sendRef.current = () => {};
    };
  }, [sessionId]);

  // The focused pane takes the keyboard.
  useEffect(() => {
    if (focused && !finding) termRef.current?.focus();
  }, [focused, finding]);

  // Clear and find go to the focused terminal only.
  useEffect(() => {
    if (!focused) return;
    const onCommand = (e: Event) => {
      const cmd = (e as CustomEvent<TermCommand>).detail;
      if (typeof cmd === 'object') {
        termRef.current?.paste(cmd.paste);
        termRef.current?.focus();
      } else if (cmd === 'clear') {
        termRef.current?.clear();
        sendRef.current({ t: 'clear' });
      } else if (cmd === 'find') {
        setFinding(true);
      } else if (cmd === 'focus') {
        termRef.current?.focus();
      }
    };
    window.addEventListener('torre:term', onCommand);
    return () => window.removeEventListener('torre:term', onCommand);
  }, [focused]);

  return (
    <div className="term-box">
      <div ref={host} className="term-host" />
      {finding && searchRef.current && (
        <FindBar
          search={searchRef.current}
          onClose={() => {
            searchRef.current?.clearDecorations();
            termRef.current?.clearSelection();
            setFinding(false);
          }}
        />
      )}
    </div>
  );
}

/** Search the scrollback: Enter goes to older matches, Shift-Enter to newer ones, Esc closes. */
function FindBar({ search, onClose }: { search: SearchAddon; onClose: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<{ index: number; count: number } | null>(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
    // Again after the frame: the terminal may grab the keyboard back while the key is still down.
    const raf = requestAnimationFrame(() => input.current?.focus());
    const sub = search.onDidChangeResults(({ resultIndex, resultCount }) => setResult({ index: resultIndex, count: resultCount }));
    return () => {
      cancelAnimationFrame(raf);
      sub.dispose();
    };
  }, [search]);
  // Re-focus the field when ⌘F is pressed again while it is open.
  useEffect(() => {
    const again = (e: Event) => {
      if ((e as CustomEvent<TermCommand>).detail === 'find') input.current?.select();
    };
    window.addEventListener('torre:term', again);
    return () => window.removeEventListener('torre:term', again);
  }, []);
  const opts = { decorations: searchColors() };
  // Newest output is at the bottom, so searching starts there and Enter walks up to older lines.
  const find = (q: string, dir: 'up' | 'down') => {
    if (!q) {
      search.clearDecorations();
      setResult(null);
      return;
    }
    if (dir === 'up') search.findPrevious(q, opts);
    else search.findNext(q, opts);
  };
  const label = !query ? '' : !result || result.count === 0 ? m.terminal.nothing : result.index < 0 ? `${result.count}+` : m.terminal.nOfTotal(result.index + 1, result.count);
  return (
    <div className="find-bar" role="search">
      <input
        ref={input}
        value={query}
        placeholder={m.terminal.find}
        aria-label={m.terminal.find}
        spellCheck={false}
        onChange={(e) => {
          setQuery(e.target.value);
          find(e.target.value, 'up');
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            onClose();
          } else if (e.key === 'Enter') {
            e.preventDefault();
            find(query, e.shiftKey ? 'down' : 'up');
          }
        }}
      />
      <span className="find-count muted" aria-live="polite">{label}</span>
      <button className="btn quiet small" onClick={() => find(query, 'up')} title="Mais antigo (Enter)" aria-label="Mais antigo">↑</button>
      <button className="btn quiet small" onClick={() => find(query, 'down')} title="Mais novo (Shift-Enter)" aria-label="Mais novo">↓</button>
      <button className="btn quiet small" onClick={onClose} title="Fechar (Esc)" aria-label="Fechar busca">✕</button>
    </div>
  );
}
