// The tabs across the top of the page. A session tab holds its own split of terminals (see layout.ts);
// the others show one screen each: the overview, a project, a file, pull requests, usage, the launcher.
// Kept in localStorage across reloads.

import { insertPane, insertTree, leaves, MAX_PANES, movePane, parseLayout, place, unplace, type Dir, type Layout, type Spot } from './layout.ts';

export type Page = 'overview' | 'pulls' | 'usage' | 'new';

export type Tab =
  | { id: string; kind: Page }
  | { id: string; kind: 'session'; layout: Layout }
  | { id: string; kind: 'project'; project: string }
  /** A project file: read through a session (its folder) or a project (its root). `diff` shows what the session changed. */
  | { id: string; kind: 'file'; session: string | null; project: string | null; path: string; diff: boolean };

export type FileTab = Extract<Tab, { kind: 'file' }>;
export type SessionTab = Extract<Tab, { kind: 'session' }>;

export interface Tabs {
  list: Tab[];
  active: string | null;
}

const KEY = 'torre.tabs';
const OLD_LAYOUT = 'torre.layout';
const MAX_TABS = 30;

export const EMPTY: Tabs = { list: [], active: null };

export function activeTab(t: Tabs): Tab | null {
  return t.list.find((x) => x.id === t.active) ?? null;
}

/** Add a tab just after the active one (or bring it forward if one with its id is open). */
function add(t: Tabs, tab: Tab): Tabs {
  if (t.list.some((x) => x.id === tab.id)) return { ...t, active: tab.id };
  const at = t.list.findIndex((x) => x.id === t.active);
  const list = [...t.list];
  list.splice(at < 0 ? list.length : at + 1, 0, tab);
  // Past the limit, the oldest tabs that are not the new one go.
  while (list.length > MAX_TABS) list.splice(list[0]!.id === tab.id ? 1 : 0, 1);
  return { list, active: tab.id };
}

export function openPage(t: Tabs, kind: Page): Tabs {
  return add(t, { id: kind, kind });
}

export function openProject(t: Tabs, project: string): Tabs {
  return add(t, { id: 'p:' + project, kind: 'project', project });
}

export function fileTabId(session: string | null, project: string | null, path: string): string {
  return 'f:' + (session ? 's' + session : 'p' + project) + ':' + path;
}

/** A file in a tab of its own; an open one switches to the asked view (file or changes). */
export function openFile(t: Tabs, f: { session: string | null; project: string | null; path: string; diff: boolean }): Tabs {
  const id = fileTabId(f.session, f.project, f.path);
  const next = add(t, { id, kind: 'file', ...f });
  return { ...next, list: next.list.map((x) => (x.id === id && x.kind === 'file' ? { ...x, diff: f.diff } : x)) };
}

/** The session tab showing this session, if any. */
export function tabOf(t: Tabs, session: string): SessionTab | null {
  return (t.list.find((x) => x.kind === 'session' && leaves(x.layout.root).includes(session)) as SessionTab | undefined) ?? null;
}

/**
 * Show a session. With `split`, inside the active session tab, beside the focused terminal.
 * Otherwise its own tab: the one it is already in (focused there), or a new one.
 */
export function openSession(t: Tabs, session: string, split: Dir | null = null): Tabs {
  const cur = activeTab(t);
  if (split && cur?.kind === 'session') {
    const old = tabOf(t, session);
    // Moving it here from another tab: it leaves that one first.
    const base = old && old.id !== cur.id ? closePane(t, old.id, session) : t;
    return { list: base.list.map((x) => (x.id === cur.id && x.kind === 'session' ? { ...x, layout: place(x.layout, session, split) } : x)), active: cur.id };
  }
  const there = tabOf(t, session);
  if (there) return { list: t.list.map((x) => (x.id === there.id ? { ...there, layout: { ...there.layout, focus: session } } : x)), active: there.id };
  let id = 't:' + session;
  while (t.list.some((x) => x.id === id)) id += '+';
  return add(t, { id, kind: 'session', layout: { root: { t: 'pane', id: session }, focus: session } });
}

/**
 * A session dragged from the sidebar onto a pane of session tab `tabId`. On screen there already:
 * it moves, as if dragged by its title bar. In another tab: it leaves that one.
 */
export function dropSession(t: Tabs, tabId: string, session: string, target: string, spot: Spot): Tabs {
  const tab = t.list.find((x) => x.id === tabId);
  if (tab?.kind !== 'session' || session === target) return t;
  if (leaves(tab.layout.root).includes(session)) return { ...withLayout(t, tabId, (l) => movePane(l, session, target, spot)), active: tabId };
  const old = tabOf(t, session);
  const base = old ? closePane(t, old.id, session) : t;
  return { ...withLayout(base, tabId, (l) => insertPane(l, session, target, spot)), active: tabId };
}

/** Whether session tab `from` can join session tab `to`: two different ones, and room on screen for all. */
export function canMerge(t: Tabs, from: string, to: string): boolean {
  const a = t.list.find((x) => x.id === from);
  const b = t.list.find((x) => x.id === to);
  return from !== to && a?.kind === 'session' && b?.kind === 'session' && leaves(a.layout.root).length + leaves(b.layout.root).length <= MAX_PANES;
}

/**
 * Session tab `from` dragged onto pane `target` of session tab `to`: its terminals (with their split)
 * go to that side of it, and its own tab closes. The joined tab is active, the moved terminal focused.
 */
export function mergeTab(t: Tabs, from: string, to: string, target: string, spot: Exclude<Spot, 'swap'>): Tabs {
  if (!canMerge(t, from, to)) return t;
  const a = t.list.find((x) => x.id === from) as SessionTab;
  const merged = withLayout(t, to, (l) => insertTree(l, a.layout.root!, target, spot, a.layout.focus));
  const after = merged.list.find((x) => x.id === to) as SessionTab;
  if (!leaves(after.layout.root).includes(leaves(a.layout.root)[0]!)) return t;
  return { list: merged.list.filter((x) => x.id !== from), active: to };
}

/** Close a tab; the one to its right (or left) becomes active. */
export function closeTab(t: Tabs, id: string): Tabs {
  const i = t.list.findIndex((x) => x.id === id);
  if (i < 0) return t;
  const list = t.list.filter((x) => x.id !== id);
  return { list, active: t.active === id ? (list[i] ?? list[i - 1])?.id ?? null : t.active };
}

/** Take a terminal off a session tab; the tab closes with its last one. */
export function closePane(t: Tabs, tabId: string, session: string): Tabs {
  const tab = t.list.find((x) => x.id === tabId);
  if (tab?.kind !== 'session') return t;
  const layout = unplace(tab.layout, session);
  if (!layout.root) return closeTab(t, tabId);
  return { ...t, list: t.list.map((x) => (x.id === tabId ? { ...tab, layout } : x)) };
}

/** Change the split of a session tab. */
export function withLayout(t: Tabs, tabId: string, f: (l: Layout) => Layout): Tabs {
  return { ...t, list: t.list.map((x) => (x.id === tabId && x.kind === 'session' ? { ...x, layout: f(x.layout) } : x)) };
}

/** Move a tab before another one (null: to the end). */
export function moveTab(t: Tabs, id: string, before: string | null): Tabs {
  const tab = t.list.find((x) => x.id === id);
  if (!tab || id === before) return t;
  const list = t.list.filter((x) => x.id !== id);
  const at = before ? list.findIndex((x) => x.id === before) : -1;
  list.splice(at < 0 ? list.length : at, 0, tab);
  return { ...t, list };
}

/**
 * Sessions that ended or were removed leave their tabs; tabs left empty close, and so do tabs of
 * files read through them and of projects that no longer exist (`projects` null: not known yet).
 */
export function prune(t: Tabs, alive: Set<string>, projects: Set<string> | null): Tabs {
  let next = t;
  for (const tab of t.list) {
    if (tab.kind === 'session') {
      for (const s of leaves(tab.layout.root)) if (!alive.has(s)) next = closePane(next, tab.id, s);
    } else if ((tab.kind === 'file' && tab.session && !alive.has(tab.session)) || (projects && tab.kind === 'file' && tab.project && !projects.has(tab.project)) || (projects && tab.kind === 'project' && !projects.has(tab.project))) {
      next = closeTab(next, tab.id);
    }
  }
  return next;
}

function validTab(x: unknown): x is Tab {
  if (!x || typeof x !== 'object') return false;
  const o = x as Record<string, unknown>;
  if (typeof o.id !== 'string') return false;
  switch (o.kind) {
    case 'overview':
    case 'pulls':
    case 'usage':
    case 'new':
      return o.id === o.kind;
    case 'session':
      return !!parseLayout(JSON.stringify(o.layout)).root;
    case 'project':
      return typeof o.project === 'string';
    case 'file':
      return typeof o.path === 'string' && typeof o.diff === 'boolean' && (typeof o.session === 'string' || typeof o.project === 'string');
    default:
      return false;
  }
}

/** Saved tabs; with none saved, the terminals of the old single screen become one session tab. */
export function parseTabs(text: string | null, oldLayout: string | null = null): Tabs {
  try {
    const raw = JSON.parse(text ?? '') as { list?: unknown; active?: unknown };
    if (Array.isArray(raw.list)) {
      const seen = new Set<string>();
      const list: Tab[] = [];
      for (const x of raw.list) {
        if (!validTab(x) || seen.has(x.id)) continue;
        seen.add(x.id);
        list.push(x.kind === 'session' ? { ...x, layout: parseLayout(JSON.stringify(x.layout)) } : x);
      }
      const active = typeof raw.active === 'string' && seen.has(raw.active) ? raw.active : list[0]?.id ?? null;
      return { list: list.slice(0, MAX_TABS), active };
    }
  } catch {
    // fall through to the old layout
  }
  const old = parseLayout(oldLayout);
  const overview: Tab = { id: 'overview', kind: 'overview' };
  if (!old.root) return { list: [overview], active: 'overview' };
  const first = leaves(old.root)[0]!;
  return { list: [overview, { id: 't:' + first, kind: 'session', layout: old }], active: 'overview' };
}

export const loadTabs = (): Tabs => parseTabs(localStorage.getItem(KEY), localStorage.getItem(OLD_LAYOUT));
export const saveTabs = (t: Tabs): void => localStorage.setItem(KEY, JSON.stringify(t));
