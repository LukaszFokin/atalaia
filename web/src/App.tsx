import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { BranchesResponse, ModelAgent, FileChange, FileDiff, FilesResponse, FolderInfo, PastSession, PullInfo, PullsStatus, SessionInfo, TimelineEvent, UpdateInfo, Workspace } from '../../shared/src/protocol.ts';
import { api, OPEN_UPDATE, useNow, useSessions, type NotifyPermission, type TreeSource } from './api.ts';
import { actionFor, IN_APP, shortcuts, type Action } from './keys.ts';
import { Terminal, termCommand } from './Terminal.tsx';
import { SettingsDialog, type Section } from './Settings.tsx';
import { getSettings, useSettings } from './prefs.ts';
import { ContextChip, ContextMeter, PlanBrief, UsageChip, UsageView } from './Usage.tsx';
import { NO_TRAIL, step as trailStep, visit, type Place, type Trail } from './history.ts';
import { PromptPicker, QueuePrompts } from './Prompts.tsx';
import { byUrgency, needsYou, searchPast, searchSessions } from './search.ts';
import { addComment, discardReview, editComment, placeOf, removeComment, reviewMessage, useReview, type ReviewComment } from './review.ts';
import { dividers, leaves, MAX_PANES, movePane, neighbour, rects, setRatio, sideAt, spotAt, type Dir, type Divider, type Layout, type Spot } from './layout.ts';
import { activeTab, canMerge, closePane, closeTab, dropSession, loadTabs, mergeTab, moveTab, openFile, openPage, openProject, openSession, prune, saveTabs, withLayout, type FileTab, type Page, type Tab, type Tabs } from './tabs.ts';
import { Icon, type IconName } from './Icons.tsx';
import { AgentLogo, hasLogo } from './AgentLogo.tsx';
import { FileTree, FileView, marksOf } from './FileTree.tsx';
import { pickSession, prunePicked } from './picking.ts';

/** What the right panel shows. */
type PanelMode = 'tree' | 'changes' | 'timeline' | 'queue';
const PANEL_MODES: PanelMode[] = ['tree', 'changes', 'timeline', 'queue'];
const NO_LAYOUT: Layout = { root: null, focus: null };

/** The modifier Atalaia's shortcuts use here: ⌘ in the app, ⌥ in a browser tab. */
const MOD = IN_APP ? '⌘' : '⌥';

const LAST_COMMAND = 'torre.lastCommand';
/** What Nova sessão last started: ⌘⇧N starts it again. */
function lastCommand(): string {
  return localStorage.getItem(LAST_COMMAND) ?? 'claude';
}
function rememberCommand(command: string): void {
  try {
    localStorage.setItem(LAST_COMMAND, command.trim());
  } catch {
    // Private mode: ⌘⇧N keeps the default.
  }
}

const PRESETS = [
  { label: 'Claude Code', command: 'claude' },
  { label: 'Codex', command: 'codex' },
  { label: 'Antigravity', command: 'agy' },
  { label: 'Shell', command: '' },
];

/** Aliases que o próprio agente resolve para o modelo mais novo da família. Outros nomes vão no campo de texto. */
const MODEL_PRESETS: Record<ModelAgent, { label: string; model: string }[]> = {
  claude: [
    { label: 'Fable', model: 'fable' },
    { label: 'Opus', model: 'opus' },
    { label: 'Sonnet', model: 'sonnet' },
    { label: 'Haiku', model: 'haiku' },
  ],
  codex: [],
};

export function App() {
  const [tabs, setTabs] = useState<Tabs>(loadTabs);
  useEffect(() => {
    saveTabs(tabs);
  }, [tabs]);
  const tab = activeTab(tabs);
  const layout: Layout = tab?.kind === 'session' ? tab.layout : NO_LAYOUT;
  /** Change the split of the active session tab. */
  const setLayout = (f: (l: Layout) => Layout) => setTabs((t) => (t.active ? withLayout(t, t.active, f) : t));
  const setView = (v: { kind: Page }) => setTabs((t) => openPage(t, v.kind));
  /** The project the launcher starts in, when opened from a project. */
  const [newIn, setNewIn] = useState<string | null>(null);
  const newTab = (project: string | null) => {
    setNewIn(project);
    setView({ kind: 'new' });
  };
  const [panel, setPanel] = useState<PanelMode>(() => {
    const p = localStorage.getItem('torre.panel') as PanelMode;
    return PANEL_MODES.includes(p) ? p : 'tree';
  });
  const [panelOpen, setPanelOpen] = useState(() => localStorage.getItem('torre.panelOpen') !== 'closed');
  useEffect(() => {
    localStorage.setItem('torre.panel', panel);
    localStorage.setItem('torre.panelOpen', panelOpen ? 'open' : 'closed');
  }, [panel, panelOpen]);
  /** The session tab whose name is being edited. */
  const [renaming, setRenaming] = useState<string | null>(null);
  const [help, setHelp] = useState(false);
  const [searching, setSearching] = useState(false);
  const [prompting, setPrompting] = useState(false);
  const [settingsAt, setSettingsAt] = useState<Section | null>(null);
  const [sideOpen, setSideOpen] = useState(() => localStorage.getItem('torre.sidebar') !== 'closed');
  useEffect(() => {
    localStorage.setItem('torre.sidebar', sideOpen ? 'open' : 'closed');
  }, [sideOpen]);
  const [sideWidth, setSideWidth] = useState(() => clampSide(Number(localStorage.getItem('torre.sideWidth')) || SIDE_DEFAULT));
  useEffect(() => {
    localStorage.setItem('torre.sideWidth', String(sideWidth));
  }, [sideWidth]);
  /** Sessions just created here, kept on screen until the list catches up with them. */
  const fresh = useRef(new Map<string, number>());
  const [closing, setClosing] = useState<SessionInfo | null>(null);
  /** The pane filling the screen (⌘Enter); the others stay open behind it. */
  const [zoomed, setZoomed] = useState<string | null>(null);
  const open = (id: string, split: Dir | null = null) => setTabs((t) => openSession(t, id, split));
  const { sessions: all, workspaces, recentFolders, past, connection, permission, askPermission, update, setUpdate } = useSessions(open);
  const now = useNow();
  /** Workspace shown in the overview; null shows every session. */
  const [filter, setFilter] = useState<string | null>(null);
  const filterWs = workspaces.find((w) => w.id === filter) ?? null;
  /** The project of the tab you are on: a project tab's, or the one of the session or file shown. */
  const tabProject = tab?.kind === 'project' ? workspaces.find((w) => w.id === tab.project) ?? null : null;
  const sessions = filterWs ? all.filter((s) => s.workspaceId === filterWs.id) : all;
  /** Bring back a removed session and open it (beside the focused pane, if asked and there is one). */
  const restore = (id: string, beside = false) =>
    api.restore(id).then((s) => open(s.id, beside && effective.kind === 'session' ? 'v' : null));

  const byId = new Map(all.map((s) => [s.id, s]));
  const paneIds = leaves(layout.root);
  const panes = paneIds.map((id) => byId.get(id)).filter((s): s is SessionInfo => !!s);
  const current = layout.focus ? byId.get(layout.focus) : undefined;
  const effective: { kind: Tab['kind'] | 'none' } = !tab || (tab.kind === 'session' && !current && connection === 'open') ? { kind: 'none' } : { kind: tab.kind };
  const onScreen = new Set(effective.kind === 'session' ? paneIds : []);

  // Where you have been, for ⌘[ and ⌘]: each tab, and the terminal with the keyboard in a session tab.
  const trail = useRef<Trail>(NO_TRAIL);
  useEffect(() => {
    if (tabs.active) trail.current = visit(trail.current, { tab: tabs.active, pane: tab?.kind === 'session' ? tab.layout.focus : null });
  }, [tabs.active, layout.focus]); // eslint-disable-line react-hooks/exhaustive-deps
  const goTrail = (dir: -1 | 1) => {
    const exists = (p: Place) => {
      const t = tabs.list.find((x) => x.id === p.tab);
      return !!t && (t.kind !== 'session' || !p.pane || leaves(t.layout.root).includes(p.pane));
    };
    const next = trailStep(trail.current, dir, exists);
    if (!next) return;
    trail.current = next.trail;
    setZoomed(null);
    setTabs((t) => {
      const moved = { ...t, active: next.place.tab };
      return next.place.pane ? withLayout(moved, next.place.tab, (l) => ({ ...l, focus: next.place.pane })) : moved;
    });
  };

  // Any change to the panes (split, close, another session) shows the split again.
  const shape = paneIds.join(' ');
  useEffect(() => {
    setZoomed(null);
  }, [shape]);
  const zoom = zoomed && zoomed === layout.focus && paneIds.length > 1 ? zoomed : null;

  // Sessions that ended or were removed leave the screen (a shell you exit closes its pane).
  useEffect(() => {
    if (connection !== 'open') return;
    const now = Date.now();
    for (const [id, at] of fresh.current) if (byId.has(id) || now - at > 10_000) fresh.current.delete(id);
    const alive = new Set([...byId.keys(), ...fresh.current.keys()]);
    // Projects arrive in their own message: until there is one, project tabs are left alone.
    setTabs((t) => prune(t, alive, workspaces.length ? new Set(workspaces.map((w) => w.id)) : null));
  }, [all, workspaces, connection]);

  /** A new shell where the focused session is now (or in the workspace you are looking at). */
  const newShell = (split: Dir | null) => {
    const from = effective.kind === 'session' ? current : undefined;
    const ws = tabProject ?? filterWs;
    const req = from ? { cwd: '', beside: from.id } : { cwd: ws?.root ?? '~', workspaceId: ws?.id ?? null };
    api
      .create(req)
      .then((s) => {
        fresh.current.set(s.id, Date.now());
        open(s.id, from ? split : null);
      })
      .catch((err: Error) => toast(err.message, 'error'));
  };

  /**
   * ⌘⇧N: a session at once, without the launcher, running what you last started there (Claude Code
   * if nothing yet) with that agent's favorite model. Beside the session you are in: its folder and
   * project; else in the project you are looking at, else in your last folder.
   */
  const quickSession = () => {
    const command = lastCommand();
    const agent = (/^\s*(claude|codex)(\s|$)/.exec(command)?.[1] ?? null) as ModelAgent | null;
    const model = agent ? getSettings().models[agent] ?? '' : '';
    const from = effective.kind === 'session' ? current : undefined;
    const ws = tabProject ?? filterWs;
    const where = from ? { cwd: '', beside: from.id } : { cwd: ws?.root ?? recentFolders[0] ?? '~', workspaceId: ws?.id ?? null };
    api
      .create({ ...where, command, model })
      .then((s) => {
        fresh.current.set(s.id, Date.now());
        open(s.id);
      })
      .catch((err: Error) => toast(err.message, 'error'));
  };

  const order = groupSessions(all, workspaces).flatMap((g) => g.items);

  /** The session being dragged in the sidebar, and where it would land: before `before`, or at the group's end. */
  const [dragging, setDragging] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<{ group: string; before: string | null } | null>(null);
  /** Put a session in a group (its workspace) before another one, or at the end; saves the whole order. */
  const moveSession = (id: string, group: string, before: string | null) => {
    const groups = groupSessions(all, workspaces, true);
    const from = groups.find((g) => g.items.some((s) => s.id === id));
    const to = groups.find((g) => (g.ws?.id ?? '') === group);
    if (!from || !to || before === id) return;
    const lists = groups.map((g) => g.items.map((s) => s.id).filter((x) => x !== id));
    const list = lists[groups.indexOf(to)]!;
    const at = before ? list.indexOf(before) : -1;
    list.splice(at < 0 ? list.length : at, 0, id);
    const ids = lists.flat();
    if (from === to && ids.join(' ') === order.map((s) => s.id).join(' ')) return;
    const save = async () => {
      if (from !== to) await api.update(id, { workspaceId: to.ws?.id ?? null });
      await api.reorder(ids);
    };
    save().catch((err: Error) => toast(err.message, 'error'));
  };
  /** Sessions picked in the sidebar (⌘ click) to be ended together; `anchor` is where ⇧ click ranges from. */
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
  const pickAnchor = useRef<string | null>(null);
  const [endingPicked, setEndingPicked] = useState(false);
  const pick = (id: string, range: boolean) => {
    const anchor = pickAnchor.current;
    setPicked((p) => pickSession(p, order.map((s) => s.id), id, anchor, range));
    pickAnchor.current = id;
  };
  const clearPicked = () => {
    setPicked(new Set());
    pickAnchor.current = null;
  };
  // A session that went away (ended elsewhere, removed) leaves the selection.
  useEffect(() => {
    if (picked.size) setPicked((p) => prunePicked(p, all.map((s) => s.id)));
  }, [all]); // eslint-disable-line react-hooks/exhaustive-deps
  // Esc lets go of the selection, unless something else (a dialog, a field) is using the key.
  useEffect(() => {
    if (!picked.size || endingPicked) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const el = e.target as HTMLElement | null;
      if (el?.closest('input, textarea, .xterm, [role="dialog"], [role="alertdialog"], .menu')) return;
      clearPicked();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [picked, endingPicked]);
  const pickedSessions = order.filter((s) => picked.has(s.id));
  const [creatingProject, setCreatingProject] = useState(false);
  /** A session from the sidebar is over a page that is not a terminal: dropping opens it. */
  const [dropOpen, setDropOpen] = useState(false);
  /** The tab being dragged in the tab bar (onto a terminal, a session tab joins that split). */
  const [tabDrag, setTabDrag] = useState<string | null>(null);
  const dragEnd = () => {
    setDragging(null);
    setDropAt(null);
    setDropOpen(false);
  };
  /** A session moved with ⌥↑↓ keeps the keyboard, even when it lands in another workspace's list. */
  const keepFocus = useRef<{ id: string; until: number } | null>(null);
  useEffect(() => {
    const k = keepFocus.current;
    if (!k) return;
    // Only while the move is being saved: afterwards, a list update never takes the keyboard.
    if (Date.now() > k.until) {
      keepFocus.current = null;
      return;
    }
    const el = document.querySelector<HTMLElement>(`.session-item[data-session="${k.id}"]`);
    if (el && el !== document.activeElement) el.focus();
  }, [all]);
  /** Drag handlers for a group's list and head: dropping there puts the session at the group's end. */
  const groupDrop = (group: string) =>
    dragging
      ? {
          onDragOver: (e: React.DragEvent) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            if (dropAt?.group !== group || dropAt.before !== null) setDropAt({ group, before: null });
          },
          onDrop: (e: React.DragEvent) => {
            e.preventDefault();
            moveSession(dragging, group, null);
            dragEnd();
          },
        }
      : {};
  const run = (a: Action): boolean => {
    const inSession = effective.kind === 'session' && !!current;
    switch (a.kind) {
      case 'shell':
        newShell(null);
        return true;
      case 'split':
        if (inSession && paneIds.length >= MAX_PANES) toast(`No máximo ${MAX_PANES} terminais na tela.`);
        else newShell(a.dir);
        return true;
      case 'closePane':
        // Asks first: end the session, or only take it off the screen. Other tabs just close.
        if (inSession && current) setClosing(current);
        else if (tab) setTabs((t) => closeTab(t, tab.id));
        return true;
      case 'paneDir': {
        if (!inSession) return false;
        const next = neighbour(layout, layout.focus!, a.dir);
        if (next) {
          setZoomed(null);
          setLayout((l) => ({ ...l, focus: next }));
        }
        return true;
      }
      case 'zoom':
        // Em Nova sessão, ⌘Enter inicia: no app o menu Maximizar pega a tecla antes do formulário.
        if (effective.kind === 'new') {
          document.querySelector<HTMLFormElement>('form.launcher')?.requestSubmit();
          return true;
        }
        {
          // A box that sends with ⌘Enter (a review comment) gets the key instead of the panes.
          const box = (document.activeElement as HTMLElement | null)?.closest('[data-cmd-enter]');
          if (box) {
            box.querySelector<HTMLButtonElement>('[data-cmd-enter-submit]:not(:disabled)')?.click();
            return true;
          }
        }
        if (!inSession) return false;
        if (paneIds.length > 1) setZoomed((z) => (z ? null : layout.focus));
        return true;
      case 'pane': {
        if (!inSession || paneIds.length < 2) return true;
        setZoomed(null);
        const i = paneIds.indexOf(layout.focus!);
        const next = paneIds[(i + a.step + paneIds.length) % paneIds.length]!;
        setLayout((l) => ({ ...l, focus: next }));
        return true;
      }
      case 'goto':
        if (a.index === 0) setView({ kind: 'overview' });
        else if (order[a.index - 1]) open(order[a.index - 1]!.id);
        return true;
      case 'new':
        newTab(tabProject?.id ?? null);
        return true;
      case 'search':
        setHelp(false);
        setSearching((on) => !on);
        return true;
      case 'prompts':
        setHelp(false);
        setSearching(false);
        setPrompting((on) => !on);
        return true;
      case 'clear':
      case 'find':
        if (!inSession) return false; // outside a terminal ⌘F is the browser's
        termCommand(a.kind);
        return true;
      case 'help':
        setHelp((h) => !h);
        return true;
      case 'sidebar':
        setSideOpen((o) => !o);
        return true;
      case 'quick':
        quickSession();
        return true;
      case 'appZoom':
        // The app's window zooms everything, terminals included; a browser has its own ⌘+ ⌘-.
        if (!IN_APP) return false;
        (window as PickerWindow).webkit?.messageHandlers?.atalaia?.postMessage({ t: 'zoom', step: a.step });
        return true;
      case 'panel':
        setPanelOpen((o) => !o);
        return true;
      case 'tab': {
        if (tabs.list.length < 2) return true;
        const i = tabs.list.findIndex((x) => x.id === tabs.active);
        const next = tabs.list[(i + a.step + tabs.list.length) % tabs.list.length]!;
        setTabs((t) => ({ ...t, active: next.id }));
        return true;
      }
      case 'history':
        goTrail(a.step);
        return true;
      case 'update':
        window.dispatchEvent(new Event(OPEN_UPDATE));
        return true;
      case 'settings':
        setHelp(false);
        setSettingsAt((at) => (at ? null : 'look'));
        return true;
    }
  };
  const runRef = useRef(run);
  runRef.current = run;
  const openRef = useRef(open);
  openRef.current = open;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const a = actionFor(e);
      if (!a || !runRef.current(a)) return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    // The Atalaia app's menus (⌘T, ⌘D…) and its menu bar icon call in here.
    const bridge = window as { atalaia?: { run: (a: Action) => void; open: (id: string) => void } };
    bridge.atalaia = { run: (a) => void runRef.current(a), open: (id) => openRef.current(id) };
    return () => {
      window.removeEventListener('keydown', onKey, true);
      delete bridge.atalaia;
    };
  }, []);
  const needs = all.filter(needsYou);
  const pullsWaiting = all.reduce((n, s) => n + s.pulls.filter((p) => p.review === 'waiting').length, 0);
  const wsById = new Map(workspaces.map((w) => [w.id, w]));

  useEffect(() => {
    document.title = needs.length ? `(${needs.length}) Atalaia` : 'Atalaia';
  }, [needs.length]);

  // A link like /#s=<id> (from the menu bar app) opens that session once the list has arrived.
  const [wanted, setWanted] = useState(() => /^#s=([a-z0-9]+)$/.exec(location.hash)?.[1] ?? null);
  useEffect(() => {
    if (!wanted) return;
    const done = () => {
      history.replaceState(null, '', location.pathname);
      setWanted(null);
    };
    if (all.some((s) => s.id === wanted)) {
      open(wanted);
      done();
      return;
    }
    // The list arrives just after the connection opens; give up if the session never shows up.
    const t = setTimeout(done, 5000);
    return () => clearTimeout(t);
  }, [wanted, all]);

  /** The session the right panel and a file tab are about: the focused terminal, or the one a file is read through. */
  const panelSession = effective.kind === 'session' ? current ?? null : tab?.kind === 'file' && tab.session ? byId.get(tab.session) ?? null : null;
  const panelProject =
    tabProject ??
    (tab?.kind === 'file' && tab.project ? wsById.get(tab.project) ?? null : null) ??
    (panelSession?.workspaceId ? wsById.get(panelSession.workspaceId) ?? null : null);
  const changes = useChanges(panelSession?.id ?? null, panelSession?.state);

  if (connection === 'unauthorized') {
    return (
      <div className="center-note">
        <h1>Sem acesso</h1>
        <p>
          Abra o app Atalaia, ou rode <code>npm run open</code> na pasta dele. Isso abre um link de login que vale uma vez.
        </p>
      </div>
    );
  }

  return (
    <div className="app">
      {!sideOpen && (
        <Rail
          groups={groupSessions(all, workspaces)}
          needs={needs.length}
          overview={effective.kind === 'overview'}
          pullsView={effective.kind === 'pulls'}
          usageView={effective.kind === 'usage'}
          pullsWaiting={pullsWaiting}
          onPulls={() => setView({ kind: 'pulls' })}
          onUsage={() => setView({ kind: 'usage' })}
          focus={effective.kind === 'session' ? layout.focus : null}
          onExpand={() => setSideOpen(true)}
          onOverview={() => setView({ kind: 'overview' })}
          onOpen={(id) => open(id)}
        />
      )}
      <nav className="sidebar" aria-label="Navegação" hidden={!sideOpen} style={{ width: sideWidth }}>
        <div className="side-top">
          <span className="brand">Atalaia</span>
          <IconButton icon="search" label={`Buscar sessão (${MOD}K)`} onClick={() => setSearching(true)} />
          <IconButton icon="plus" label={`Nova sessão (${MOD}N)`} onClick={() => newTab(null)} />
          <IconButton icon="sidebar" label={`Esconder a barra lateral (${IN_APP ? '⌘B' : '⌘B ou ⌥B'})`} onClick={() => setSideOpen(false)} />
        </div>
        <button className={'nav-item' + (effective.kind === 'overview' ? ' active' : '')} onClick={() => setView({ kind: 'overview' })}>
          <Icon name="overview" />
          <span className="grow">Visão geral</span>
          {needs.length > 0 && <span className="badge wait" aria-label={`${needs.length} precisam de você`}>{needs.length}</span>}
        </button>
        <button className={'nav-item pulls-nav' + (effective.kind === 'pulls' ? ' active' : '')} onClick={() => setView({ kind: 'pulls' })} title="Pull requests abertos pelas suas sessões">
          <Icon name="pr" />
          <span className="grow">Pull requests</span>
          {pullsWaiting > 0 && <span className="badge review" aria-label={`${pullsWaiting} aguardando review`}>{pullsWaiting}</span>}
        </button>
        <button className={'nav-item' + (effective.kind === 'usage' ? ' active' : '')} onClick={() => setView({ kind: 'usage' })} title="Tokens e custo estimado das conversas do Claude">
          <Icon name="usage" />
          <span className="grow">Uso</span>
          <PlanBrief />
        </button>
        <div className="side-section">
          <span>Projetos</span>
          <IconButton icon="plus" label="Novo projeto" onClick={() => setCreatingProject((c) => !c)} />
          {creatingProject && <NewProject start={tabProject?.root ?? current?.folder ?? recentFolders[0] ?? '~'} onClose={() => setCreatingProject(false)} />}
        </div>
        {groupSessions(all, workspaces, !!dragging).map((g, gi, groups) => {
          const key = g.ws?.id ?? '';
          const into = dropAt?.group === key && dropAt.before === null;
          return (
          <div
            key={g.ws?.id ?? 'none'}
            className={'sidebar-group' + (g.ws ? ' ws' : '') + (into ? ' drop-end' : '')}
            style={g.ws ? ({ '--ws': g.ws.color } as CSSProperties) : undefined}
            {...groupDrop(key)}
          >
            <WorkspaceHead
              ws={g.ws}
              label={workspaces.length ? 'Sem projeto' : 'Sessões'}
              count={g.items.length}
              active={tab?.kind === 'project' && !!g.ws && tab.project === g.ws.id}
              onPick={() => {
                if (g.ws) setTabs((t) => openProject(t, g.ws!.id));
              }}
              onNew={g.ws ? () => newTab(g.ws!.id) : undefined}
              onRemoved={() => setFilter(null)}
            />
            <ul className={'session-list' + (dragging && !g.items.length ? ' drop-zone' : '')}>
              {g.items.map((s, i) => (
                <SessionItem
                  key={s.id}
                  session={s}
                  className={(effective.kind === 'session' && layout.focus === s.id ? ' active' : onScreen.has(s.id) ? ' shown' : '') + (s.unseen && s.kind !== 'shell' ? ' unseen' : '') + (picked.has(s.id) ? ' picked' : '')}
                  hint={
                    picked.size
                      ? 'Clique marca ou desmarca · ⇧ clique marca um intervalo · Esc desfaz a seleção'
                      : (order.indexOf(s) < 9 ? `${MOD}${order.indexOf(s) + 1} · ` : '') + '⇧ clique abre ao lado · ⌘ clique seleciona várias · duplo clique renomeia · arraste ou ⌥↑↓ para mudar de lugar · clique direito para mais'
                  }
                  workspaces={workspaces}
                  onMoveTo={(ws) => moveSession(s.id, ws, null)}
                  picked={picked.has(s.id)}
                  picking={picked.size > 0}
                  onPick={(range) => pick(s.id, range)}
                  onOpen={(beside) => open(s.id, beside ? 'v' : null)}
                  dragging={dragging === s.id}
                  dropBefore={!!dragging && dropAt?.group === key && dropAt.before === s.id}
                  onDragStart={() => setDragging(s.id)}
                  onDragEnd={dragEnd}
                  onDragOver={(after) => {
                    if (!dragging) return;
                    // Below an item's middle means before the next one (or the group's end).
                    const before = after ? (g.items[i + 1]?.id ?? null) : s.id;
                    if (dropAt?.group !== key || dropAt.before !== before) setDropAt({ group: key, before });
                  }}
                  onDrop={() => {
                    if (dragging && dropAt) moveSession(dragging, dropAt.group, dropAt.before);
                    dragEnd();
                  }}
                  onMove={(step) => {
                    keepFocus.current = { id: s.id, until: Date.now() + 2000 };
                    // ⌥↑/⌥↓: one place up or down; past the group's edge, into the next project.
                    if (step < 0 && i > 0) moveSession(s.id, key, g.items[i - 1]!.id);
                    else if (step > 0 && i < g.items.length - 1) moveSession(s.id, key, g.items[i + 2]?.id ?? null);
                    else if (step < 0 && gi > 0) moveSession(s.id, groups[gi - 1]!.ws?.id ?? '', null);
                    else if (step > 0 && gi < groups.length - 1) moveSession(s.id, groups[gi + 1]!.ws?.id ?? '', groups[gi + 1]!.items[0]?.id ?? null);
                    else if (step > 0 && g.ws) moveSession(s.id, '', null); // out of the last project
                  }}
                />
              ))}
            </ul>
          </div>
          );
        })}
        {/* The empty space below the lists: dropping there takes a session out of its project. */}
        <div className="sidebar-rest" {...groupDrop('')} />
        {pickedSessions.length > 0 && (
          <div className="pick-bar" role="toolbar" aria-label="Sessões selecionadas">
            <span className="pick-count">
              {pickedSessions.length} {pickedSessions.length === 1 ? 'selecionada' : 'selecionadas'}
            </span>
            {pickedSessions.length < order.length && (
              <button className="btn quiet" onClick={() => setPicked(new Set(order.map((s) => s.id)))} title="Seleciona todas as sessões da lista">
                Marcar todas
              </button>
            )}
            <span className="pick-actions">
              <button className="btn quiet" onClick={clearPicked} title="Desfaz a seleção (Esc)">Cancelar</button>
              <button className="btn danger" onClick={() => setEndingPicked(true)}>Encerrar</button>
            </span>
          </div>
        )}
        {connection !== 'open' && <div className="conn-note">{connection === 'closed' ? 'Sem conexão com o daemon. Tentando de novo…' : 'Conectando…'}</div>}
        <div className="sidebar-foot">
          <IconButton icon="gear" label="Configurações: tema, fonte, avisos e atalhos" onClick={() => setSettingsAt('look')} />
          <IconButton icon="keys" label={`Atalhos (${MOD}/)`} onClick={() => setHelp(true)} />
          {!IN_APP && <IconButton icon="logout" label="Sair deste navegador" onClick={() => void api.logout().then(() => location.reload())} />}
          <UpdateButton info={update} setInfo={setUpdate} />
        </div>
      </nav>
      {sideOpen && <SideResizer width={sideWidth} onWidth={setSideWidth} />}

      <main className="main">
        <TabBar
          tabs={tabs}
          byId={byId}
          wsById={wsById}
          renaming={renaming}
          setRenaming={setRenaming}
          onPick={(id) => setTabs((t) => ({ ...t, active: id }))}
          onClose={(id) => setTabs((t) => closeTab(t, id))}
          onMove={(id, before) => setTabs((t) => moveTab(t, id, before))}
          onNew={() => newTab(tabProject?.id ?? null)}
          drag={tabDrag}
          setDrag={setTabDrag}
          actions={
            <>
              {effective.kind === 'session' && current && (
                <SessionActions
                  session={current}
                  workspace={current.workspaceId ? wsById.get(current.workspaceId) ?? null : null}
                  workspaces={workspaces}
                  canSplit={paneIds.length < MAX_PANES}
                  onSplit={(dir) => run({ kind: 'split', dir })}
                  onRename={() => tab && setRenaming(tab.id)}
                />
              )}
              {tab?.kind === 'file' && <FileActions tab={tab} changes={changes} onDiff={(diff) => setTabs((t) => openFile(t, { ...tab, diff }))} />}
              {!panelOpen && <IconButton icon="panel" label={`Mostrar o painel do projeto (${MOD}E)`} onClick={() => setPanelOpen(true)} />}
            </>
          }
        />
        <div className="work-area">
          <div
            className={'content' + (dragging && effective.kind !== 'session' && dropOpen ? ' drop-open' : '')}
            {...(dragging && effective.kind !== 'session'
              ? {
                  onDragOver: (e: React.DragEvent) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    setDropOpen(true);
                  },
                  onDragLeave: (e: React.DragEvent) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropOpen(false);
                  },
                  onDrop: (e: React.DragEvent) => {
                    e.preventDefault();
                    open(dragging);
                    dragEnd();
                  },
                }
              : {})}
          >
            {effective.kind === 'overview' && (
              <Overview
                sessions={sessions}
                now={now}
                onOpen={open}
                onNew={() => newTab(filterWs?.id ?? null)}
                permission={permission}
                askPermission={askPermission}
                workspaces={workspaces}
                filter={filterWs}
                setFilter={setFilter}
                past={filterWs ? past.filter((p) => p.workspaceId === filterWs.id) : past}
                onRestore={(id) => restore(id)}
                onSearch={() => setSearching(true)}
              />
            )}
            {effective.kind === 'project' && tabProject && (
              <Overview
                projectTab
                sessions={all.filter((s) => s.workspaceId === tabProject.id)}
                now={now}
                onOpen={open}
                onNew={() => newTab(tabProject.id)}
                permission={permission}
                askPermission={askPermission}
                workspaces={workspaces}
                filter={tabProject}
                setFilter={() => tab && setTabs((t) => closeTab(t, tab.id))}
                past={past.filter((p) => p.workspaceId === tabProject.id)}
                onRestore={(id) => restore(id)}
                onSearch={() => setSearching(true)}
              />
            )}
            {effective.kind === 'project' && !tabProject && <div className="center-note"><h1>Carregando o projeto…</h1></div>}
            {effective.kind === 'pulls' && <PullsView sessions={all} workspaces={workspaces} now={now} onOpen={open} />}
            {effective.kind === 'usage' && <UsageView onOpen={open} onSettings={() => setSettingsAt('plan')} />}
            {effective.kind === 'new' && (
              <NewSession
                key={newIn ?? ''}
                workspaces={workspaces}
                recentFolders={recentFolders}
                initialWorkspace={workspaces.find((w) => w.id === newIn) ?? filterWs}
                onCreated={(s) => setTabs((t) => openSession(closeTab(t, 'new'), s.id))}
                onCancel={() => setTabs((t) => closeTab(t, 'new'))}
              />
            )}
            {effective.kind === 'file' && tab?.kind === 'file' && <FileTabView tab={tab} session={tab.session ? byId.get(tab.session) ?? null : null} changes={changes} />}
            {effective.kind === 'session' && current && (
              <SessionView
                panes={panes}
                session={current}
                onFocus={(id) => setLayout((l) => (l.focus === id ? l : { ...l, focus: id }))}
                rects={rects(layout.root)}
                splits={dividers(layout.root)}
                onRatio={(path, r) => setLayout((l) => setRatio(l, path, r))}
                zoomed={zoom}
                onZoom={(id) => {
                  setLayout((l) => ({ ...l, focus: id }));
                  setZoomed((z) => (z === id ? null : id));
                }}
                onClosePane={(id) => tab && setTabs((t) => closePane(t, tab.id, id))}
                onMovePane={(id, target, spot) => setLayout((l) => movePane(l, id, target, spot))}
                incoming={dragging}
                onDropSession={(id, target, spot) => {
                  if (tab) setTabs((t) => dropSession(t, tab.id, id, target, spot));
                  dragEnd();
                }}
                incomingTab={tab && tabDrag && tabDrag !== tab.id && tabs.list.find((x) => x.id === tabDrag)?.kind === 'session' ? { fits: canMerge(tabs, tabDrag, tab.id) } : null}
                onDropTab={(target, spot) => {
                  if (tab && tabDrag) setTabs((t) => mergeTab(t, tabDrag, tab.id, target, spot));
                  setTabDrag(null);
                }}
              />
            )}
            {effective.kind === 'none' && (
              <div className="center-note">
                <h1>Nenhuma aba aberta</h1>
                <p>Abra uma sessão na barra lateral, ou comece uma com {MOD}N.</p>
              </div>
            )}
          </div>
          {panelOpen && (
            <ProjectPanel
              mode={panel}
              setMode={setPanel}
              onHide={() => setPanelOpen(false)}
              session={panelSession}
              project={panelProject}
              changes={changes}
              selected={tab?.kind === 'file' ? tab.path : null}
              onOpenFile={(path, diff) =>
                setTabs((t) => openFile(t, { session: panelSession?.id ?? null, project: panelSession ? null : panelProject?.id ?? null, path, diff }))
              }
            />
          )}
        </div>
      </main>
      {searching && (
        <SessionSearch
          sessions={order}
          past={past}
          workspaces={workspaces}
          onRestore={(id, beside) =>
            restore(id, beside).then(() => setSearching(false))
          }
          onClose={() => setSearching(false)}
          onOpen={(id, beside) => {
            setSearching(false);
            open(id, beside && effective.kind === 'session' ? 'v' : null);
          }}
        />
      )}
      {prompting && (
        <PromptPicker
          session={effective.kind === 'session' ? current ?? null : null}
          toast={toast}
          onClose={() => setPrompting(false)}
          onManage={() => {
            setPrompting(false);
            setSettingsAt('prompts');
          }}
        />
      )}
      {help && (
        <Shortcuts
          onClose={() => setHelp(false)}
          onChange={() => {
            setHelp(false);
            setSettingsAt('keys');
          }}
        />
      )}
      {settingsAt && <SettingsDialog start={settingsAt} onClose={() => setSettingsAt(null)} permission={permission} askPermission={askPermission} />}
      {closing && (
        <CloseTerminal
          session={closing}
          onScreen={paneIds.length}
          onHide={() => tab && setTabs((t) => closePane(t, tab.id, closing.id))}
          onClose={() => setClosing(null)}
        />
      )}
      {endingPicked && pickedSessions.length > 0 && (
        <EndSessions
          sessions={pickedSessions}
          onDone={clearPicked}
          onClose={() => setEndingPicked(false)}
        />
      )}
      <Toasts />
    </div>
  );
}

interface Toast { id: number; text: string; kind: 'info' | 'error' }
const toastBus = new EventTarget();
let toastSeq = 0;

/** A message in the corner that stays until closed: for things worth reading after the screen changed. */
function toast(text: string, kind: Toast['kind'] = 'info') {
  toastBus.dispatchEvent(new CustomEvent<Toast>('toast', { detail: { id: ++toastSeq, text, kind } }));
}

function Toasts() {
  const [list, setList] = useState<Toast[]>([]);
  useEffect(() => {
    const on = (e: Event) => {
      const t = (e as CustomEvent<Toast>).detail;
      setList((l) => [...l, t]);
      // Errors stay until you close them; plain news goes away by itself.
      if (t.kind === 'info') setTimeout(() => setList((l) => l.filter((x) => x.id !== t.id)), 4000);
    };
    toastBus.addEventListener('toast', on);
    return () => toastBus.removeEventListener('toast', on);
  }, []);
  if (!list.length) return null;
  return (
    <div className="toasts" role="status" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={'toast ' + t.kind}>
          <span>{t.text}</span>
          <button className="btn quiet" aria-label="Fechar aviso" onClick={() => setList((l) => l.filter((x) => x.id !== t.id))}>
            Fechar
          </button>
        </div>
      ))}
    </div>
  );
}

interface AskAction { label: string; className?: string; run: () => Promise<void> | void }

/** A button that asks first, in a small panel under it, instead of the browser's own dialog. */
function AskButton({ label, className, question, actions, ariaLabel }: {
  label: string;
  className: string;
  question: ReactNode;
  actions: AskAction[];
  ariaLabel: string;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  const run = async (a: AskAction) => {
    setBusy(true);
    try {
      await a.run();
      setOpen(false);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Não deu certo', 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="remove-wrap">
      {open && (
        <span className="inline-ask" role="group" aria-label={ariaLabel}>
          <span className="ask-text">{question}</span>
          <span className="ask-actions">
            <button className="btn quiet" disabled={busy} onClick={() => setOpen(false)} autoFocus>Cancelar</button>
            {actions.map((a) => (
              <button key={a.label} className={a.className ?? 'btn'} disabled={busy} onClick={() => void run(a)}>
                {a.label}
              </button>
            ))}
          </span>
        </span>
      )}
      <button className={className} disabled={busy} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {label}
      </button>
    </span>
  );
}

interface OverviewProps {
  sessions: SessionInfo[];
  now: number;
  onOpen: (id: string) => void;
  onNew: () => void;
  permission: NotifyPermission;
  askPermission: () => void;
  workspaces: Workspace[];
  filter: Workspace | null;
  setFilter: (id: string | null) => void;
  /** Sessions you removed, newest first (of the workspace shown). */
  past: PastSession[];
  onRestore: (id: string) => Promise<void>;
  onSearch: () => void;
  /** Shown as a project's own tab: its name as the title, no filter to change. */
  projectTab?: boolean;
}

/** How many removed sessions the overview lists; ⌘K finds the rest. */
const PAST_SHOWN = 5;

function Overview({ sessions, now, onOpen, onNew, permission, askPermission, workspaces, filter, setFilter, past, onRestore, onSearch, projectTab = false }: OverviewProps) {
  const needs = sessions.filter(needsYou).sort(byUrgency);
  const rest = sessions.filter((s) => !needsYou(s));
  const wsOf = (s: SessionInfo) => workspaces.find((w) => w.id === s.workspaceId) ?? null;
  const pastSection = past.length > 0 && <PastSection past={past} now={now} workspaces={filter ? [] : workspaces} onRestore={onRestore} onSearch={onSearch} />;

  return (
    <div className="overview">
      <header className="toolbar">
        {projectTab && filter ? (
          <h1 className="project-title">
            <span className="ws-mark" style={{ background: filter.color }} aria-hidden="true" />
            {filter.name}
            <span className="muted mono">{shortPath(filter.root)}</span>
          </h1>
        ) : (
          <h1 className="no-shrink">Visão geral</h1>
        )}
        {!projectTab && workspaces.length > 0 && (
          <div className="chips" role="group" aria-label="Filtrar por projeto">
            <button className={'chip' + (!filter ? ' on' : '')} aria-pressed={!filter} onClick={() => setFilter(null)}>
              Todas
            </button>
            {workspaces.map((w) => (
              <button key={w.id} className={'chip' + (filter?.id === w.id ? ' on' : '')} aria-pressed={filter?.id === w.id} onClick={() => setFilter(w.id)}>
                <span className="ws-mark" style={{ background: w.color }} aria-hidden="true" />
                {w.name}
              </button>
            ))}
          </div>
        )}
        <span className="spacer" />
        {filter && (
          <AskButton
            label="Apagar projeto"
            className="btn quiet"
            ariaLabel={`Apagar o projeto ${filter.name}`}
            question={<>Apagar o projeto <b>{filter.name}</b>? As sessões dele continuam rodando, só ficam sem projeto. A pasta não é apagada.</>}
            actions={[{ label: 'Apagar', className: 'btn danger', run: () => api.removeWorkspace(filter.id).then(() => setFilter(null)) }]}
          />
        )}
        {permission === 'default' && !IN_APP && (
          <button className="btn" onClick={askPermission}>
            Avisar pelo navegador
          </button>
        )}
        {IN_APP && (permission === 'default' || permission === 'denied') && (
          <button className="btn warn" onClick={askPermission} title={permission === 'denied' ? 'Os avisos do Atalaia estão desligados nos Ajustes do Mac; abre o lugar onde ligar' : 'Pede ao Mac para o Atalaia mostrar avisos'}>
            Ligar avisos do Mac
          </button>
        )}
        <button className="btn primary" onClick={onNew}>
          Nova sessão
        </button>
      </header>

      {filter && !projectTab && (
        <div className="filter-note">
          <span className="ws-mark" style={{ background: filter.color }} aria-hidden="true" />
          <span>
            Só <b>{filter.name}</b>
          </span>
          <span className="muted mono">{shortPath(filter.root)}</span>
          <span className="muted">· {sessions.length} {sessions.length === 1 ? 'sessão' : 'sessões'}</span>
          <button className="link" onClick={() => setFilter(null)}>
            Ver todas
          </button>
        </div>
      )}
      {sessions.length === 0 ? (
        <div className="center-note">
          <h1>{filter ? `Nada em ${filter.name}` : 'Nenhuma sessão ainda'}</h1>
          <p>Comece uma com Nova sessão. Ela aparece aqui com o que está fazendo.</p>
        </div>
      ) : (
        <div className="overview-body">
          <section aria-labelledby="sec-needs">
            <h2 id="sec-needs" className="section-title">
              Precisa de você <span className="count">{needs.length}</span>
            </h2>
            {needs.length === 0 ? (
              <p className="muted empty-line">Nada esperando por você.</p>
            ) : (
              <ul className="cards">
                {needs.map((s) => (
                  <li key={s.id} className={'card row-link ' + s.state} onClick={(e) => rowClick(e, () => onOpen(s.id))}>
                    <div className="card-head">
                      <span className={'dot ' + s.state} aria-hidden="true" />
                      <span className="card-title">{s.name}</span>
                      {wsOf(s) && !filter && <WsTag ws={wsOf(s)!} />}
                      <span className="muted card-meta">{where(s)}</span>
                      <span className="spacer" />
                      <span className={'pill ' + s.state}>{stateLabel(s)}</span>
                      <span className="muted time">{ago(now, s.stateSince)}</span>
                    </div>
                    <AwaySummary s={s} />
                    {s.state === 'waiting' ? (
                      <QuickReply session={s} onOpen={() => onOpen(s.id)} />
                    ) : (
                      <div className="card-actions">
                        <button className="btn primary" onClick={() => onOpen(s.id)}>
                          Abrir
                        </button>
                        {s.resumable && <ResumeButton session={s} onResumed={() => onOpen(s.id)} />}
                        {s.status === 'exited' && <RemoveButton session={s} />}
                        <span className="spacer" />
                        <DismissButton session={s} />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {groupSessions(rest, filter ? [filter] : workspaces)
            .filter((g) => g.items.length)
            .map((g) => (
              <WorkspaceSection key={g.ws?.id ?? 'none'} ws={g.ws} label={workspaces.length ? 'Sem projeto' : 'Sessões'} items={g.items} now={now} onOpen={onOpen} />
            ))}
          {pastSection}
        </div>
      )}
      {sessions.length === 0 && past.length > 0 && <div className="past-alone">{pastSection}</div>}
    </div>
  );
}

/** The sessions you removed last, to bring one back: its folder, command and Claude conversation. */
function PastSection({ past, now, workspaces, onRestore, onSearch }: {
  past: PastSession[];
  now: number;
  workspaces: Workspace[];
  onRestore: (id: string) => Promise<void>;
  onSearch: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const wsById = new Map(workspaces.map((w) => [w.id, w]));
  const restore = (id: string) => {
    setBusy(id);
    onRestore(id).catch((err: Error) => {
      setBusy(null);
      toast(err.message, 'error');
    });
  };
  return (
    <section className="past" aria-labelledby="sec-past">
      <h2 id="sec-past" className="section-title">
        Anteriores <span className="count">{past.length}</span>
        <span className="spacer" />
        {past.length > PAST_SHOWN && (
          <button className="link" onClick={onSearch} title="⌘K">
            Buscar entre todas
          </button>
        )}
      </h2>
      <ul className="past-list">
        {past.slice(0, PAST_SHOWN).map((p) => {
          const ws = p.workspaceId ? wsById.get(p.workspaceId) : undefined;
          return (
            <li key={p.id} className="past-row">
              <span className="past-name">{p.name}</span>
              {ws && <WsTag ws={ws} />}
              <span className="muted past-where">{pastWhere(p)}</span>
              <span className="muted time">removida {ago(now, p.removedAt)}</span>
              <button
                className="btn"
                disabled={busy !== null}
                onClick={() => restore(p.id)}
                title={p.resumable ? 'Abre de novo na mesma pasta, com a conversa do Claude de onde parou (claude --resume)' : 'Abre de novo na mesma pasta, com o mesmo comando'}
              >
                {busy === p.id ? 'Recuperando…' : 'Recuperar'}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const WS_COLORS = ['#8b7cf6', '#38bdf8', '#fb7185', '#f59e0b', '#34d399', '#e879f9', '#a3e635', '#94a3b8'];

function WsTag({ ws }: { ws: Workspace }) {
  return (
    <span className="ws-tag">
      <span className="ws-mark" style={{ background: ws.color }} aria-hidden="true" />
      {ws.name}
    </span>
  );
}

/** A workspace's heading in the sidebar: its color and name, how many sessions, and an editor. */
function WorkspaceHead({ ws, label, count, active, onPick, onNew, onRemoved }: {
  ws: Workspace | null;
  label: string;
  count: number;
  active: boolean;
  onPick: () => void;
  onNew?: () => void;
  onRemoved: () => void;
}) {
  const [editing, setEditing] = useState(false);
  if (!ws) {
    return (
      <div className="group-head none">
        <span className="group-name">{label}</span>
        <span className="group-count">{count}</span>
      </div>
    );
  }
  return (
    <div className="group-head">
      <button className={'group-pick' + (active ? ' active' : '')} onClick={onPick} title={`Abrir ${ws.name} numa aba (${shortPath(ws.root)})`}>
        <span className="ws-mark" style={{ background: ws.color }} aria-hidden="true" />
        <span className="group-name">{ws.name}</span>
      </button>
      <span className="group-count">{count}</span>
      {onNew && <IconButton icon="plus" label={`Nova sessão em ${ws.name}`} className="group-add" onClick={onNew} />}
      <button className="group-edit" onClick={() => setEditing((e) => !e)} aria-label={`Editar o projeto ${ws.name}`} aria-expanded={editing} title="Nome e cor">
        <Icon name="more" />
      </button>
      {editing && <WorkspaceEditor ws={ws} onClose={() => setEditing(false)} onRemoved={onRemoved} />}
    </div>
  );
}

/** Rename a workspace, pick its color, or delete it. Saves as you go; Esc or a click outside closes. */
function WorkspaceEditor({ ws, onClose, onRemoved }: { ws: Workspace; onClose: () => void; onRemoved: () => void }) {
  const [name, setName] = useState(ws.name);
  const box = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node) && !(e.target as Element).closest?.('.group-edit')) closeRef.current();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRef.current();
    };
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', down);
      document.removeEventListener('keydown', key);
    };
  }, []);
  const save = (req: { name?: string; color?: string }) => api.updateWorkspace(ws.id, req).catch((err: Error) => toast(err.message, 'error'));
  const saveName = () => {
    const clean = name.replace(/\s+/g, ' ').trim();
    if (clean && clean !== ws.name) void save({ name: clean });
  };
  return (
    <div className="popover" ref={box} role="dialog" aria-label={`Editar o projeto ${ws.name}`}>
      <form
        className="field"
        onSubmit={(e) => {
          e.preventDefault();
          saveName();
          onClose();
        }}
      >
        <label className="label" htmlFor={'ws-name-' + ws.id}>Nome</label>
        <input id={'ws-name-' + ws.id} className="input" value={name} maxLength={60} autoFocus onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} onBlur={saveName} />
      </form>
      <div className="field">
        <span className="label" id={'ws-color-' + ws.id}>Cor</span>
        <div className="swatches" role="radiogroup" aria-labelledby={'ws-color-' + ws.id}>
          {WS_COLORS.map((c) => (
            <button
              key={c}
              role="radio"
              aria-checked={c === ws.color}
              aria-label={`Cor ${c}`}
              className={'swatch' + (c === ws.color ? ' on' : '')}
              style={{ background: c }}
              onClick={() => void save({ color: c })}
            />
          ))}
        </div>
      </div>
      <div className="popover-actions">
        <AskButton
          label="Apagar projeto"
          className="btn quiet danger-text"
          ariaLabel={`Apagar o projeto ${ws.name}`}
          question={<>Apagar o projeto <b>{ws.name}</b>? As sessões dele continuam rodando, só ficam sem projeto. A pasta não é apagada.</>}
          actions={[{ label: 'Apagar', className: 'btn danger', run: () => api.removeWorkspace(ws.id).then(onRemoved) }]}
        />
        <span className="spacer" />
        <button
          className="btn primary"
          onClick={() => {
            saveName();
            onClose();
          }}
        >
          Pronto
        </button>
      </div>
    </div>
  );
}

/** A session's right-click menu in the sidebar: pick it to end with others, and the projects it can go to. */
function MoveMenu({ at, label, current, workspaces, onPick, picked, onSelect, onClose }: {
  at: { x: number; y: number };
  label: string;
  current: string;
  workspaces: Workspace[];
  onPick: (ws: string) => void;
  picked: boolean;
  onSelect: () => void;
  onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    box.current?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus();
    const down = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) closeRef.current();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRef.current();
    };
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', down);
      document.removeEventListener('keydown', key);
    };
  }, []);
  const items = workspaces.length ? [...workspaces.map((w) => ({ id: w.id, name: w.name, color: w.color })), { id: '', name: 'Sem projeto', color: null }] : [];
  return (
    <div className="menu context" ref={box} role="menu" aria-label={label} style={{ left: Math.min(at.x, window.innerWidth - 230), top: Math.min(at.y, window.innerHeight - 80 - items.length * 28) }}>
      <button
        role="menuitem"
        className="menu-item"
        onClick={() => {
          onSelect();
          onClose();
        }}
      >
        {picked ? 'Desmarcar' : 'Selecionar para encerrar'}
        <span className="menu-key">⌘ clique</span>
      </button>
      {items.length > 0 && <div className="menu-sep" />}
      {items.length > 0 && <div className="menu-info muted">Mover para</div>}
      {items.map((w) => (
        <button
          key={w.id || 'none'}
          role="menuitem"
          className="menu-item"
          disabled={w.id === current}
          onClick={() => {
            onPick(w.id);
            onClose();
          }}
        >
          <span className="menu-ws">
            <span className="ws-mark" style={{ background: w.color ?? 'transparent', borderColor: w.color ? 'transparent' : undefined }} aria-hidden="true" />
            {w.name}
          </span>
          {w.id === current && <span className="menu-key">aqui</span>}
        </button>
      ))}
    </div>
  );
}

/** A project made from the sidebar, without starting a session: a folder, and a name (the folder's, if left empty). */
function NewProject({ start, onClose }: { start: string; onClose: () => void }) {
  const [root, setRoot] = useState(shortPath(start));
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const box = useRef<HTMLFormElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) closeRef.current();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRef.current();
    };
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', down);
      document.removeEventListener('keydown', key);
    };
  }, []);
  // Wider than the sidebar, whose edge would cut it: placed on the page, under the section's title.
  const [place, setPlace] = useState<CSSProperties>({ visibility: 'hidden' });
  useLayoutEffect(() => {
    const r = box.current?.parentElement?.getBoundingClientRect();
    if (r) setPlace({ left: r.left + 4, top: r.bottom + 4 });
  }, []);
  const folderName = root.replace(/\/+$/, '').split('/').pop() || '';
  return (
    <form
      className="popover new-project"
      ref={box}
      style={place}
      aria-label="Novo projeto"
      onSubmit={(e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        setError('');
        const n = name.trim() || folderName;
        api.createWorkspace(n, root).then(
          (w) => {
            toast(`Projeto ${w.name} criado. Arraste sessões para ele.`);
            onClose();
          },
          (err: Error) => {
            setError(err.message);
            setBusy(false);
          },
        );
      }}
    >
      <div className="field">
        <label className="label" htmlFor="np-root">Pasta</label>
        <FolderInput id="np-root" value={root} onChange={setRoot} autoFocus />
      </div>
      <div className="field">
        <label className="label" htmlFor="np-name">Nome</label>
        <input id="np-name" className="input" value={name} maxLength={60} placeholder={folderName || 'Ex.: Pagamentos'} onChange={(e) => setName(e.target.value)} />
      </div>
      {error && <span className="hint warn">{error}</span>}
      <div className="popover-actions">
        <span className="spacer" />
        <button type="button" className="btn quiet" onClick={onClose}>
          Cancelar
        </button>
        <button className="btn primary" disabled={busy || !root.trim()}>
          {busy ? 'Criando…' : 'Criar projeto'}
        </button>
      </div>
    </form>
  );
}

/** A session in the sidebar; double-click renames it (empty name: back to the automatic one). */
const SIDE_DEFAULT = 232;
const clampSide = (w: number) => Math.round(Math.min(Math.max(w, 200), Math.min(560, window.innerWidth * 0.6)));

/** The sidebar's right edge: drag to widen or narrow it, double-click for the usual width; ← → with focus. */
function SideResizer({ width, onWidth }: { width: number; onWidth: (w: number) => void }) {
  const [dragging, setDragging] = useState(false);
  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startW = width;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    setDragging(true);
    const move = (ev: PointerEvent) => onWidth(clampSide(startW + ev.clientX - startX));
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      setDragging(false);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };
  return (
    <div
      className={'side-resize' + (dragging ? ' dragging' : '')}
      role="separator"
      aria-orientation="vertical"
      aria-label="Largura da barra lateral"
      aria-valuenow={width}
      aria-valuemin={200}
      aria-valuemax={560}
      tabIndex={0}
      title="Arraste para mudar a largura · duplo clique volta ao normal"
      onPointerDown={down}
      onDoubleClick={() => onWidth(SIDE_DEFAULT)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          onWidth(clampSide(width + (e.key === 'ArrowLeft' ? -20 : 20)));
        }
      }}
    />
  );
}

function SessionItem({ session: s, className, hint, onOpen, dragging, dropBefore, onDragStart, onDragEnd, onDragOver, onDrop, onMove, workspaces, onMoveTo, picked, picking, onPick }: {
  session: SessionInfo;
  workspaces: Workspace[];
  /** Into a project ("" for none), at the end of its list. */
  onMoveTo: (ws: string) => void;
  /** Part of the sidebar's selection, to be ended with the others. */
  picked: boolean;
  /** Some session is picked: a click picks instead of opening. */
  picking: boolean;
  /** Pick or unpick this one; `range` picks everything from the last one picked. */
  onPick: (range: boolean) => void;
  className: string;
  hint: string;
  onOpen: (beside: boolean) => void;
  dragging: boolean;
  /** A dragged session would land just above this one. */
  dropBefore: boolean;
  onDragStart: () => void;
  onDragEnd: () => void;
  /** The pointer is over this item: in its lower half (`after`) or upper. */
  onDragOver: (after: boolean) => void;
  onDrop: () => void;
  onMove: (step: -1 | 1) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  /** Right click: where the "move to a project" menu opens. */
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const cancelled = useRef(false);
  const save = () => {
    setEditing(false);
    if (cancelled.current) return;
    const name = value.replace(/\s+/g, ' ').trim();
    if (name === (s.autoName ? '' : s.name)) return;
    api.update(s.id, { name }).catch((err: Error) => toast(err.message, 'error'));
  };
  return (
    <li
      className={(dragging ? 'dragging' : '') + (dropBefore ? ' drop-before' : '')}
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'move';
        const r = e.currentTarget.getBoundingClientRect();
        onDragOver(e.clientY > r.top + r.height / 2);
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onDrop();
      }}
    >
      {editing ? (
        <form
          className="session-item editing"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <KindMark s={s} />
          <label className="sr-only" htmlFor={'name-' + s.id}>Nome da sessão</label>
          <input
            id={'name-' + s.id}
            className="input side-rename"
            value={value}
            maxLength={80}
            autoFocus
            placeholder={s.kind === 'agent' ? 'Vazio: nome da conversa' : 'Vazio: nome da pasta'}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                cancelled.current = true;
                setEditing(false);
              }
            }}
            onBlur={save}
          />
        </form>
      ) : (
        <button
          className={'session-item ' + s.kind + className}
          data-session={s.id}
          draggable
          onDragStart={(e) => {
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', s.name);
            onDragStart();
          }}
          onDragEnd={onDragEnd}
          onKeyDown={(e) => {
            if (e.altKey && !e.metaKey && !e.ctrlKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
              e.preventDefault();
              e.stopPropagation();
              onMove(e.key === 'ArrowUp' ? -1 : 1);
            }
          }}
          aria-pressed={picking ? picked : undefined}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey) onPick(false);
            else if (picking) onPick(e.shiftKey);
            else onOpen(e.shiftKey);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            setMenuAt({ x: e.clientX, y: e.clientY });
          }}
          onDoubleClick={() => {
            if (picking) return;
            setValue(s.autoName ? '' : s.name);
            cancelled.current = false;
            setEditing(true);
          }}
          title={hint}
        >
          <KindMark s={s} />
          <span className="session-text">
            <span className="session-name">{s.name}</span>
            <span className="session-sub">
              {s.kind !== 'shell' && <span className="session-prog">{programLabel(s)} · </span>}
              {s.worktree ? `⎇ ${s.worktree.branch}` : shortPath(s.folder)}
            </span>
          </span>
          {s.kind !== 'shell' && <span className={'session-state ' + s.state}>{stateLabel(s)}</span>}
        </button>
      )}
      {menuAt && (
        <MoveMenu
          at={menuAt}
          label={`Mover ${s.name} para`}
          current={s.workspaceId ?? ''}
          workspaces={workspaces}
          onPick={onMoveTo}
          picked={picked}
          onSelect={() => onPick(false)}
          onClose={() => setMenuAt(null)}
        />
      )}
      {s.tasks.length > 0 && <TaskList session={s} onOpen={() => onOpen(false)} />}
      {s.pulls.length > 0 && (
        <ul className="convs pulls" aria-label={`Pull requests de ${s.name}`}>
          {s.pulls.map((p) => (
            <li key={p.url}>
              <a className="conv" href={p.url} target="_blank" rel="noopener noreferrer" title={`${p.repo} · ${p.branch}\n${p.title}\nAbre no GitHub`}>
                <span className="pr-num">#{p.number}</span>
                <span className="conv-name">{p.title}</span>
                <span className={'pr-review ' + p.review}>{reviewLabel(p.review, true)}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
      {s.conversations.length > 0 && (
        <ul className="convs" aria-label={`Conversas em segundo plano de ${s.name}`}>
          {s.conversations.map((c) => (
            <li key={c.id}>
              <button className="conv" onClick={() => onOpen(false)} title="Conversa do Claude em segundo plano (← no Claude Code). Abre a sessão.">
                <span className={'dot ' + c.state} aria-hidden="true" />
                <span className="conv-name">{c.name}</span>
                <span className={'session-state ' + c.state}>{convLabel(c.state)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/** What the session's Claude has running: subagents and commands it left in the background. */
function TaskList({ session: s, onOpen }: { session: SessionInfo; onOpen: () => void }) {
  const now = useNow(5000);
  return (
    <ul className="convs tasks" aria-label={`Em execução em ${s.name}`}>
      {s.tasks.map((t) => {
        const since = ago(now, t.startedAt, false);
        const tip =
          t.kind === 'agent'
            ? `Subagente${t.detail ? ` ${t.detail}` : ''}${t.background ? ', em segundo plano' : ''}, rodando há ${since}\n${t.label}\nAbre a sessão.`
            : `Comando em segundo plano, rodando há ${since}\n${t.detail}\nAbre a sessão.`;
        return (
          <li key={t.id}>
            <button className="conv task" onClick={onOpen} title={tip}>
              <span className="task-spin" aria-hidden="true" />
              <span className="task-text">
                <span className="conv-name">{t.label}</span>
                <span className="task-sub">
                  {t.kind === 'agent' ? (
                    <span className="task-kind">{agentType(t.detail)}</span>
                  ) : (
                    <span className="task-cmd">$ {t.detail}</span>
                  )}
                  <span className="task-time">{since}</span>
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** A subagent's type, short: "general-purpose" says nothing, a named one does. */
function agentType(type: string): string {
  if (!type || type === 'general-purpose') return 'agente';
  return type.includes(':') ? type.split(':').pop()! : type;
}

/** Reopen an ended Claude session in its conversation (claude --resume), in the same place. */
function ResumeButton({ session, className = 'btn', onResumed }: { session: SessionInfo; className?: string; onResumed?: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      className={className}
      disabled={busy}
      title="Abre o Claude de novo nesta sessão, na mesma conversa, de onde parou (claude --resume)"
      onClick={() => {
        setBusy(true);
        api
          .resume(session.id)
          .then(() => onResumed?.(), (err: Error) => toast(err.message, 'error'))
          .finally(() => setBusy(false));
      }}
    >
      {busy ? 'Retomando…' : 'Retomar'}
    </button>
  );
}

const REVIEW_ORDER: PullInfo['review'][] = ['waiting', 'changes', 'approved', 'draft'];

function reviewLabel(r: PullInfo['review'], short = false): string {
  if (r === 'waiting') return short ? 'Review' : 'Aguardando review';
  if (r === 'changes') return short ? 'Mudanças' : 'Mudanças pedidas';
  if (r === 'approved') return 'Aprovado';
  return 'Rascunho';
}

function checksLabel(c: PullInfo['checks']): string {
  return c === 'pass' ? 'Checks passando' : c === 'fail' ? 'Checks falhando' : c === 'pending' ? 'Checks rodando' : 'Sem checks';
}

/**
 * Every open pull request your sessions opened, in one place: waiting for review first. Each row says
 * which session it came from (click to open it) and links to GitHub.
 */
function PullsView({ sessions, workspaces, now, onOpen }: { sessions: SessionInfo[]; workspaces: Workspace[]; now: number; onOpen: (id: string) => void }) {
  const [status, setStatus] = useState<PullsStatus | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void api.pullsStatus().then(setStatus, () => {});
  }, []);
  const refresh = () => {
    setBusy(true);
    api
      .refreshPulls()
      .then(setStatus, (err: Error) => toast(err.message, 'error'))
      .finally(() => setBusy(false));
  };
  const ws = new Map(workspaces.map((w) => [w.id, w]));
  const rows = sessions.flatMap((s) => s.pulls.map((p) => ({ p, s })));
  return (
    <div className="overview pulls-view">
      <header className="toolbar">
        <h1 className="no-shrink">Pull requests</h1>
        <span className="muted pulls-checked">{status?.checkedAt ? `Visto no GitHub ${ago(now, status.checkedAt)}` : 'Ainda não olhei no GitHub'}</span>
        <button className="btn" onClick={refresh} disabled={busy}>
          {busy ? 'Olhando…' : 'Atualizar'}
        </button>
      </header>
      <div className="overview-body">
        {status?.error && <p className="pulls-error">{status.error}</p>}
        {rows.length === 0 ? (
          <div className="empty-note">
            <p>Nenhum pull request aberto pelas suas sessões.</p>
            <p className="muted">
              Aparecem aqui os PRs abertos que o Claude de uma sessão criou ou ligou à conversa (o mesmo link que ele mostra no rodapé), e os dos branches em que a sessão esteve. Cada um com quem foi pedido para revisar, o estado da review e dos checks. O Atalaia usa o seu <code>gh</code> e olha a cada 2 minutos.
            </p>
          </div>
        ) : (
          REVIEW_ORDER.map((review) => {
            const group = rows.filter((r) => r.p.review === review).sort((a, b) => b.p.updatedAt - a.p.updatedAt);
            if (!group.length) return null;
            const id = 'pr-' + review;
            return (
              <section key={review} aria-labelledby={id}>
                <h2 id={id} className="section-title">
                  {reviewLabel(review)} <span className="count">{group.length}</span>
                </h2>
                <ul className="pr-list">
                  {group.map(({ p, s }) => {
                    const w = s.workspaceId ? ws.get(s.workspaceId) : undefined;
                    return (
                      <li key={p.url} className="pr-row">
                        <span className={'pr-checks ' + (p.checks ?? 'none')} title={checksLabel(p.checks)} aria-label={checksLabel(p.checks)} />
                        <a className="pr-main" href={p.url} target="_blank" rel="noopener noreferrer" title="Abre no GitHub">
                          <span className="pr-title">
                            <span className="pr-num">#{p.number}</span> {p.title}
                          </span>
                          <span className="pr-sub mono">
                            {p.repo} · {p.branch}
                            {p.reviewers.length > 0 && <span className="pr-reviewers"> · pedido a {p.reviewers.join(', ')}</span>}
                          </span>
                        </a>
                        <button className="pr-session" onClick={() => onOpen(s.id)} title="Abrir a sessão que abriu este PR" style={w ? ({ '--ws': w.color } as CSSProperties) : undefined}>
                          {w && <span className="ws-mark" style={{ background: w.color }} aria-hidden="true" />}
                          {s.name}
                        </button>
                        <PullWorkButton pull={p} session={s} onCreated={(made) => onOpen(made.id)} />
                        <span className="muted pr-when">{ago(now, p.updatedAt)}</span>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })
        )}
      </div>
    </div>
  );
}

/** A new Claude session on the pull request's branch, in a worktree of its own. */
function PullWorkButton({ pull, session, onCreated }: { pull: PullInfo; session: SessionInfo; onCreated: (s: SessionInfo) => void }) {
  const [busy, setBusy] = useState(false);
  const start = () => {
    setBusy(true);
    api
      .create({
        command: 'claude',
        cwd: session.folder,
        name: `PR #${pull.number} ${pull.title}`.slice(0, 60),
        workspaceId: session.workspaceId,
        worktree: { branch: pull.branch, pull: pull.number },
      })
      .then(onCreated, (err: Error) => toast(err.message, 'error'))
      .finally(() => setBusy(false));
  };
  return (
    <button className="btn pr-work" onClick={start} disabled={busy} title={`Claude novo numa worktree do branch ${pull.branch}`}>
      {busy ? 'Abrindo…' : 'Sessão nova'}
    </button>
  );
}

function convLabel(state: SessionInfo['state']): string {
  return state === 'working' ? 'Trabalhando' : state === 'waiting' ? 'Esperando' : state === 'done' ? 'Pronta' : state === 'failed' ? 'Falhou' : 'Parada';
}

/** The sidebar folded away (⌘B): a thin strip with the overview and one mark per session. */
function Rail({ groups, needs, overview, pullsView, usageView, pullsWaiting, onPulls, onUsage, focus, onExpand, onOverview, onOpen }: {
  groups: { ws: Workspace | null; items: SessionInfo[] }[];
  needs: number;
  overview: boolean;
  pullsView: boolean;
  usageView: boolean;
  pullsWaiting: number;
  onPulls: () => void;
  onUsage: () => void;
  focus: string | null;
  onExpand: () => void;
  onOverview: () => void;
  onOpen: (id: string) => void;
}) {
  return (
    <nav className="rail" aria-label="Navegação">
      <button className="rail-btn" onClick={onExpand} title={`Mostrar a barra lateral (${IN_APP ? '⌘B' : '⌘B ou ⌥B'})`} aria-label="Mostrar a barra lateral">
        <Icon name="sidebar" />
      </button>
      <button className={'rail-btn' + (overview ? ' active' : '')} onClick={onOverview} title="Visão geral" aria-label="Visão geral">
        <Icon name="overview" />
        {needs > 0 && <span className="rail-badge">{needs}</span>}
      </button>
      <button className={'rail-btn' + (pullsView ? ' active' : '')} onClick={onPulls} title="Pull requests" aria-label="Pull requests">
        <Icon name="pr" />
        {pullsWaiting > 0 && <span className="rail-badge review">{pullsWaiting}</span>}
      </button>
      <button className={'rail-btn' + (usageView ? ' active' : '')} onClick={onUsage} title="Uso" aria-label="Uso">
        <Icon name="usage" />
      </button>
      {groups.map((g) => (
        <div key={g.ws?.id ?? 'none'} className="rail-group" style={g.ws ? ({ '--ws': g.ws.color } as CSSProperties) : undefined}>
          {g.items.map((s) => (
            <button key={s.id} className={'rail-btn' + (focus === s.id ? ' active' : '')} onClick={() => onOpen(s.id)} title={`${s.name}${s.kind !== 'shell' ? ' · ' + stateLabel(s) : ''}`} aria-label={s.name}>
              <KindMark s={s} />
            </button>
          ))}
        </div>
      ))}
    </nav>
  );
}


/**
 * A click anywhere on a row or card opens it, except on or around its own controls (buttons, the
 * reply box, the inline confirm, so a near miss doesn't navigate away) and
 * when the click ended a text selection, so copying a line from the table still works.
 */
function rowClick(e: ReactMouseEvent, open: () => void) {
  if ((e.target as Element).closest('button, a, input, textarea, select, label, form, .inline-ask, .card-actions')) return;
  if (window.getSelection()?.toString()) return;
  open();
}

/** A workspace's sessions in the overview: agents and commands with their state, then terminals, then ended ones. */
function WorkspaceSection({ ws, label, items, now, onOpen }: { ws: Workspace | null; label: string; items: SessionInfo[]; now: number; onOpen: (id: string) => void }) {
  const order = (s: SessionInfo) => (s.status === 'exited' ? 2 : s.kind === 'shell' ? 1 : 0);
  // Running sessions first, then shells, then ended ones; within each, your order from the sidebar.
  const rows = [...items].sort((a, b) => order(a) - order(b));
  const id = 'sec-' + (ws?.id ?? 'none');
  return (
    <section aria-labelledby={id} className="ws-section" style={ws ? ({ '--ws': ws.color } as CSSProperties) : undefined}>
      <h2 id={id} className="section-title">
        {ws && <span className="ws-mark" style={{ background: ws.color }} aria-hidden="true" />}
        {ws ? ws.name : label} <span className="count">{items.length}</span>
        {ws && <span className="muted mono section-path">{shortPath(ws.root)}</span>}
      </h2>
      <table className="table">
        <thead>
          <tr>
            <th scope="col">Sessão</th>
            <th scope="col">Estado</th>
            <th scope="col">Agora</th>
            <th scope="col" className="num">Tempo</th>
            <th scope="col" className="col-act2"><span className="sr-only">Ações</span></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((s) => (
            <tr key={s.id} className={s.kind + ' row-link'} onClick={(e) => rowClick(e, () => onOpen(s.id))}>
              <th scope="row">
                <span className="cell-name">
                  <KindMark s={s} /> {s.name}
                </span>
                <span className="cell-sub">{where(s)}</span>
              </th>
              <td>{s.kind === 'shell' && s.status !== 'exited' ? <span className="muted">Terminal</span> : <span className={'pill ' + s.state}>{stateLabel(s)}</span>}</td>
              <td className="mono cell-line" title={s.lastLine}>{s.lastLine}</td>
              <td className="num muted">{s.kind === 'shell' && s.status !== 'exited' ? '' : ago(now, s.stateSince, false)}</td>
              <td className="row-actions">
                <button className="btn" onClick={() => onOpen(s.id)}>Abrir</button>
                {s.resumable && <ResumeButton session={s} onResumed={() => onOpen(s.id)} />}
                {s.status === 'exited' && <RemoveButton session={s} />}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/**
 * The version in the sidebar's foot. When a newer release exists it says so; a click shows what
 * changed and, in the app, updates (in a browser: the command to run). A click on the plain version
 * checks now.
 */
function UpdateButton({ info, setInfo }: { info: UpdateInfo | null; setInfo: (i: UpdateInfo) => void }) {
  const [open, setOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  // A click on the "new version" notice, or the app's menu: the notes, or a look on GitHub now.
  const latest = useRef(info?.latest ?? null);
  latest.current = info?.latest ?? null;
  useEffect(() => {
    const show = () => (latest.current ? setOpen(true) : check());
    window.addEventListener(OPEN_UPDATE, show);
    return () => window.removeEventListener(OPEN_UPDATE, show);
  }, []);
  const check = () => {
    setChecking(true);
    api
      .checkUpdate()
      .then((i) => {
        setInfo(i);
        setOpen(true);
      }, (err: Error) => toast(err.message, 'error'))
      .finally(() => setChecking(false));
  };
  if (info?.latest) {
    return (
      <>
        <button className="update-pill" onClick={() => setOpen(true)} title={`Você está na v${info.current}`}>
          v{info.latest} disponível
        </button>
        {open && <UpdateDialog info={info} onClose={() => setOpen(false)} />}
      </>
    );
  }
  return (
    <>
      <button className="version muted" onClick={check} disabled={checking} title="Versão do Atalaia. Clique para procurar uma nova.">
        {checking ? 'Procurando…' : `v${__VERSION__}`}
      </button>
      {open && info && <UpdateDialog info={info} onClose={() => setOpen(false)} />}
    </>
  );
}

function UpdateDialog({ info, onClose }: { info: UpdateInfo; onClose: () => void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  const update = () => {
    (window as { webkit?: { messageHandlers: { atalaia: { postMessage: (m: unknown) => void } } } }).webkit?.messageHandlers.atalaia.postMessage({ t: 'update', version: `v${info.latest}` });
  };
  // On the body, not in the sidebar's foot where its button lives: that foot's styles (small, muted
  // buttons) would leak into the dialog's own.
  return createPortal(
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog update-dialog" role="dialog" aria-modal="true" aria-labelledby="upd-title">
        {info.latest ? (
          <>
            <h2 id="upd-title">Atalaia {info.latest}</h2>
            <p className="muted">Você está na {info.current}. As sessões continuam rodando durante a atualização.</p>
            <div className="notes">
              {info.notes.length ? (
                info.notes.map((n) => (
                  <section key={n.version}>
                    <h3>
                      {n.version} {n.date && <span className="muted">· {n.date}</span>}
                    </h3>
                    <Markdown text={n.body} />
                  </section>
                ))
              ) : (
                <p className="muted">Esta versão não trouxe notas.</p>
              )}
            </div>
            <div className="actions">
              <button className="btn" onClick={onClose}>Agora não</button>
              {IN_APP ? (
                <button className="btn primary" autoFocus onClick={update}>
                  Atualizar agora
                </button>
              ) : (
                <span className="update-cmd">
                  No Terminal, na pasta do Atalaia: <code>npm run update</code>
                </span>
              )}
            </div>
          </>
        ) : (
          <>
            <h2 id="upd-title">Você está na versão mais nova</h2>
            <p className="muted">{info.error ?? `Atalaia ${info.current}.`}</p>
            <div className="actions">
              <button className="btn primary" autoFocus onClick={onClose}>OK</button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** The little Markdown release notes use: "### " headings, "- " items, **bold** and `code`. */
function Markdown({ text }: { text: string }) {
  const inline = (t: string) =>
    t.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((part, i) =>
      part.startsWith('**') ? <b key={i}>{part.slice(2, -2)}</b> : part.startsWith('`') ? <code key={i}>{part.slice(1, -1)}</code> : part,
    );
  const out: ReactNode[] = [];
  let items: string[] = [];
  const flush = () => {
    if (items.length) out.push(<ul key={out.length}>{items.map((it, i) => <li key={i}>{inline(it)}</li>)}</ul>);
    items = [];
  };
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (t.startsWith('- ')) items.push(t.slice(2));
    else {
      flush();
      if (t.startsWith('### ')) out.push(<h4 key={out.length}>{inline(t.slice(4))}</h4>);
      else if (t) out.push(<p key={out.length}>{inline(t)}</p>);
    }
  }
  flush();
  return <>{out}</>;
}

/** Answer without opening the terminal: the menu's choices as buttons, or a line of text. */
function QuickReply({ session, onOpen }: { session: SessionInfo; onOpen: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const options = session.prompt?.options ?? [];

  const send = async (req: Parameters<typeof api.reply>[1]) => {
    setBusy(true);
    setError('');
    try {
      await api.reply(session.id, req);
      setText('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao responder');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="quick">
      {options.length > 0 ? (
        <div className="card-actions" role="group" aria-label="Respostas">
          {options.map((o, i) => (
            <button key={i} className={'btn' + (i === 0 ? ' primary' : '')} disabled={busy} onClick={() => send({ option: i, label: o.label })}>
              {o.label}
            </button>
          ))}
          <span className="spacer" />
          <DismissButton session={session} />
          <button className="btn quiet" onClick={onOpen}>Abrir</button>
        </div>
      ) : (
        <form
          className="card-actions"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) void send({ text });
          }}
        >
          <label className="sr-only" htmlFor={'reply-' + session.id}>Responder a {session.name}</label>
          <input
            id={'reply-' + session.id}
            className="input reply-input"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={session.waitReason === 'turn' ? 'Próxima instrução…' : 'Responder…'}
            disabled={busy}
          />
          <button type="submit" className="btn primary" disabled={!text.trim()}>Enviar</button>
          <button type="button" className="btn" onClick={onOpen}>Abrir</button>
          <DismissButton session={session} />
        </form>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}

/** Takes a session out of "Precisa de você" when what it reported does not really need you. */
function DismissButton({ session }: { session: SessionInfo }) {
  const [busy, setBusy] = useState(false);
  const dismiss = () => {
    setBusy(true);
    api
      .dismiss(session.id)
      .catch((err: Error) => toast(err.message, 'error'))
      .finally(() => setBusy(false));
  };
  return (
    <button type="button" className="btn quiet" disabled={busy} onClick={dismiss} title="Não precisa de você: sai daqui até a sessão avisar algo novo">
      Dispensar
    </button>
  );
}

/** What a card shows: the question asked, or the latest line. */
/**
 * What a "Precisa de você" card says happened: the question on screen, or what you last asked the
 * agent and the last thing it wrote back, then what it changed and its pull requests. Enough to decide
 * without opening the terminal.
 */
function AwaySummary({ s }: { s: SessionInfo }) {
  const [files, setFiles] = useState<{ n: number; added: number; removed: number } | null>(null);
  const [whole, setWhole] = useState(false);
  useEffect(() => {
    let live = true;
    api.files(s.id).then(
      (r) => {
        if (!live) return;
        const mine = r.files.filter((f) => !f.before);
        setFiles({ n: mine.length, added: mine.reduce((n, f) => n + (f.added ?? 0), 0), removed: mine.reduce((n, f) => n + (f.removed ?? 0), 0) });
      },
      () => live && setFiles(null),
    );
    return () => {
      live = false;
    };
  }, [s.id, s.stateSince]);
  const reply = !s.prompt && s.said?.reply ? plainReply(s.said.reply.text) : '';
  const long = reply.length > 320 || reply.split('\n').length > 4;
  return (
    <>
      <LimitNote s={s} />
      {reply ? (
        <div className="away">
          {s.said?.ask && (
            <p className="away-ask" title={s.said.ask.text}>
              <span className="muted">Você pediu:</span> {s.said.ask.text.replace(/\s+/g, ' ')}
            </p>
          )}
          <p className={'away-reply' + (long && !whole ? ' clamped' : '')}>{reply}</p>
          {long && (
            <button className="link away-more" onClick={() => setWhole(!whole)}>
              {whole ? 'Ver menos' : 'Ver a resposta toda'}
            </button>
          )}
        </div>
      ) : (
        cardText(s) && <p className="card-line mono">{cardText(s)}</p>
      )}
      {(!!files?.n || s.pulls.length > 0) && (
        <p className="away-facts muted">
          {!!files?.n && (
            <span>
              {files.n} {files.n === 1 ? 'arquivo alterado' : 'arquivos alterados'}
              {(files.added > 0 || files.removed > 0) && (
                <>
                  {' '}
                  <span className="plus">+{files.added}</span> <span className="minus">−{files.removed}</span>
                </>
              )}
            </span>
          )}
          {s.pulls.map((p) => (
            <a key={p.url} className="away-pr" href={p.url} target="_blank" rel="noopener noreferrer" title={`${p.repo} · ${p.branch}\nAbre no GitHub`}>
              <span className="pr-num">#{p.number}</span> {p.title} <span className={'pr-review ' + p.review}>{reviewLabel(p.review, true)}</span>
            </a>
          ))}
        </p>
      )}
    </>
  );
}

/** When, said in a sentence: "às 15:01", "amanhã às 02:00", "seg. às 09:00". */
function atLabel(at: number, now = Date.now()): string {
  const d = new Date(at);
  const time = `às ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
  const day = (t: number) => new Date(t).toDateString();
  if (day(at) === day(now)) return time;
  if (day(at) === day(now + 86_400_000)) return `amanhã ${time}`;
  return `${d.toLocaleDateString('pt-BR', { weekday: 'short' })} ${time}`;
}

/**
 * A Claude stopped at a usage limit: when it renews, and whether Atalaia sends "continue" then, with
 * the button to change that. `compact` is the session's toolbar.
 */
function LimitNote({ s, compact = false }: { s: SessionInfo; compact?: boolean }) {
  const [busy, setBusy] = useState(false);
  const limit = s.limit;
  if (!limit) return null;
  const set = (on: boolean) => {
    setBusy(true);
    api
      .setContinue(s.id, on)
      .catch((err: Error) => toast(err.message, 'error'))
      .finally(() => setBusy(false));
  };
  const renews = limit.resetsAt ? atLabel(limit.resetsAt) : null;
  const text = limit.continueAt
    ? `Continua sozinho ${atLabel(limit.continueAt)}`
    : renews
      ? `Limite renova ${renews}`
      : 'Limite de uso atingido';
  const button = limit.continueAt ? (
    <button className="link" disabled={busy} onClick={() => set(false)}>Não continuar</button>
  ) : (
    <button className="link" disabled={busy} onClick={() => set(true)}>{limit.resetsAt && limit.resetsAt > Date.now() ? 'Continuar quando renovar' : 'Continuar agora'}</button>
  );
  if (compact) {
    return (
      <span className="limit-chip" title={limit.text}>
        {text} · {button}
      </span>
    );
  }
  return (
    <p className="limit-note" title={limit.text}>
      <span className="pill waiting">Limite de uso</span>
      <span>{limit.continueAt ? `Renova ${renews ?? 'em breve'}. ${text}.` : renews ? `${text}.` : 'O Claude não disse quando renova.'}</span>
      {button}
    </p>
  );
}

/**
 * The line under a session tab's terminals: how full the focused session's context is, what it has
 * cost, and the plan's limits. A usage limit turns it into a notice with its button.
 */
function StatusStrip({ session }: { session: SessionInfo }) {
  const has = session.context || session.usage || session.limit;
  return (
    <div className={'status-strip' + (session.limit ? ' limit' : '')} aria-label={`Uso de ${session.name}`}>
      {session.limit ? (
        <LimitNote s={session} compact />
      ) : (
        <>
          <ContextChip session={session} />
          <UsageChip session={session} />
          {!has && <span className="muted mono">{programLabel(session)}</span>}
        </>
      )}
      <span className="spacer" />
      <PlanBrief />
    </div>
  );
}

/** Claude writes Markdown; on a card, the words matter more than the marks. */
function plainReply(md: string): string {
  return md
    .replace(/```[\w-]*\n?/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function cardText(s: SessionInfo): string {
  return s.prompt?.question || s.notice || s.lastLine;
}

/**
 * Removes a session. A running one is ended, so it asks first; one in a worktree also asks whether
 * the folder goes too. An ended session with no worktree is removed at once.
 */
function RemoveButton({ session, label = 'Remover', className = 'btn quiet', onRemoved }: {
  session: SessionInfo;
  label?: string;
  className?: string;
  onRemoved?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const running = session.status !== 'exited';
  const remove = async (removeWorktree: boolean) => {
    const r = await api.kill(session.id, removeWorktree);
    if (r?.worktreeKept) toast(r.worktreeKept);
    onRemoved?.();
  };
  if (!running && !session.worktree) {
    return (
      <button
        className={className}
        disabled={busy}
        onClick={() => {
          setBusy(true);
          remove(false).catch((err: Error) => {
            toast(err.message || 'Falha ao remover', 'error');
            setBusy(false);
          });
        }}
      >
        {label}
      </button>
    );
  }
  const ending = running ? <>Encerrar <b>{session.name}</b>? O processo é finalizado. </> : null;
  return (
    <AskButton
      label={label}
      className={className}
      ariaLabel={`${running ? 'Encerrar' : 'Remover'} ${session.name}`}
      question={
        session.worktree ? (
          <>
            {ending}A pasta da worktree <span className="mono">{session.worktree.branch}</span> também sai? Com mudança não commitada, ela fica.
          </>
        ) : (
          ending
        )
      }
      actions={
        session.worktree
          ? [
              { label: 'Manter pasta', run: () => remove(false) },
              { label: 'Apagar pasta', className: 'btn danger', run: () => remove(true) },
            ]
          : [{ label: 'Encerrar', className: 'btn danger', run: () => remove(false) }]
      }
    />
  );
}

/** The line between two halves of a split: drag it to give one more room; double click evens them out. */
function PaneDivider({ d, onRatio }: { d: Divider; onRatio: (path: string, r: number | null) => void }) {
  const [moving, setMoving] = useState(false);
  const v = d.dir === 'v';
  const style: CSSProperties = v
    ? { left: `${d.area.x + d.area.w * d.at}%`, top: `${d.area.y}%`, height: `${d.area.h}%` }
    : { top: `${d.area.y + d.area.h * d.at}%`, left: `${d.area.x}%`, width: `${d.area.w}%` };
  const at = (e: React.PointerEvent<HTMLDivElement>): number => {
    const box = e.currentTarget.parentElement!.getBoundingClientRect();
    return v
      ? ((e.clientX - box.left) / box.width * 100 - d.area.x) / d.area.w
      : ((e.clientY - box.top) / box.height * 100 - d.area.y) / d.area.h;
  };
  return (
    <div
      className={'pane-divider ' + d.dir + (moving ? ' moving' : '')}
      style={style}
      role="separator"
      aria-orientation={v ? 'vertical' : 'horizontal'}
      title="Arraste para mudar o tamanho; duplo clique deixa iguais"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        setMoving(true);
      }}
      onPointerMove={(e) => moving && onRatio(d.path, at(e))}
      onPointerUp={(e) => {
        e.currentTarget.releasePointerCapture(e.pointerId);
        setMoving(false);
      }}
      onPointerCancel={() => setMoving(false)}
      onDoubleClick={() => onRatio(d.path, null)}
    />
  );
}

function SessionView({ panes, rects, splits, onRatio, zoomed, onZoom, session, onFocus, onClosePane, onMovePane, incoming, onDropSession, incomingTab, onDropTab }: {
  /** A session being dragged from the sidebar: it can land on a terminal, beside it or in its place. */
  incoming: string | null;
  onDropSession: (id: string, target: string, spot: Spot) => void;
  /** Another session tab being dragged from the tab bar: its terminals go beside one of these, if they fit. */
  incomingTab: { fits: boolean } | null;
  onDropTab: (target: string, spot: Exclude<Spot, 'swap'>) => void;
  /** A pane dragged by its title bar onto another: they trade places, or it goes to that side. */
  onMovePane: (id: string, target: string, spot: Spot) => void;
  /** The pane filling the screen, if any. */
  zoomed: string | null;
  onZoom: (id: string) => void;
  panes: SessionInfo[];
  /** Where each pane goes, in percent. */
  rects: Map<string, { x: number; y: number; w: number; h: number }>;
  /** The lines between panes: drag to resize, double click to even out. */
  splits: Divider[];
  onRatio: (path: string, r: number | null) => void;
  /** The focused session. */
  session: SessionInfo;
  onFocus: (id: string) => void;
  onClosePane: (id: string) => void;
}) {
  const split = panes.length > 1;
  /** The pane being dragged by its title bar, and where it would land. */
  const [paneDrag, setPaneDrag] = useState<string | null>(null);
  const [over, setOver] = useState<{ id: string; spot: Spot } | null>(null);
  const endPaneDrag = () => {
    setPaneDrag(null);
    setOver(null);
  };
  // A title bar dragged here, or a session from the sidebar.
  const dragged = paneDrag ?? incoming;
  // From the sidebar and not on screen yet: it opens here. With the screen full, only in a place.
  const bringing = !paneDrag && !!incoming && !panes.some((p) => p.id === incoming);
  const spotOf = (spot: Spot): Spot => (bringing && panes.length >= MAX_PANES ? 'swap' : spot);
  const spotHere = (e: React.DragEvent<HTMLElement>): Spot => {
    const r = e.currentTarget.getBoundingClientRect();
    const [x, y] = [e.clientX - r.left, e.clientY - r.top];
    return incomingTab && !paneDrag ? sideAt(x, y, r.width, r.height) : spotOf(spotAt(x, y, r.width, r.height));
  };
  // The sidebar's drag ended somewhere else: no hint left behind.
  useEffect(() => {
    if (!incoming && !incomingTab) setOver(null);
  }, [incoming, incomingTab]);
  return (
    <div className="session-view">
      <div className="session-body">
        <div className={'panes' + (split ? ' split' : '')}>
          {panes.map((s) => {
            const focused = s.id === session.id;
            const full = { x: 0, y: 0, w: 100, h: 100 };
            const r = s.id === zoomed ? full : rects.get(s.id) ?? full;
            // Behind a zoomed pane the others keep their size (no resize reaches their programs).
            const hidden = !!zoomed && s.id !== zoomed;
            // Flat list, placed by the split tree: a pane keeps its terminal when the layout changes.
            return (
              <div
                key={s.id}
                className={'pane-slot' + (hidden ? ' behind' : '') + (s.id === zoomed ? ' zoomed' : '')}
                aria-hidden={hidden || undefined}
                style={{ left: `${r.x}%`, top: `${r.y}%`, width: `${r.w}%`, height: `${r.h}%` }}
              >
              <section
                className={'pane' + (focused && split ? ' focused' : '') + (!focused && split && !zoomed ? ' dim' : '')}
                aria-label={`Terminal de ${s.name}`}
                onMouseDown={() => onFocus(s.id)}
              >
                {split && (
                  <div
                    className={'pane-head' + (paneDrag === s.id ? ' dragging' : '')}
                    draggable={!zoomed}
                    title={zoomed ? undefined : 'Arraste para outro terminal: no meio, eles trocam de lugar; perto de uma borda, vai para aquele lado'}
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', s.name);
                      setPaneDrag(s.id);
                    }}
                    onDragEnd={endPaneDrag}
                  >
                    <KindMark s={s} />
                    <span className="pane-name">{s.name}</span>
                    {s.kind !== 'shell' && <span className={'session-state ' + s.state}>{stateLabel(s)}</span>}
                    <span className="muted pane-path">{shortPath(s.folder)}</span>
                    <ContextMeter session={s} />
                    <button
                      className={'btn quiet small' + (s.id === zoomed ? ' on' : '')}
                      title={s.id === zoomed ? 'Voltar à divisão (⌘Enter)' : 'Maximizar (⌘Enter)'}
                      aria-label={s.id === zoomed ? `Voltar ${s.name} à divisão` : `Maximizar ${s.name}`}
                      aria-pressed={s.id === zoomed}
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={() => onZoom(s.id)}
                    >
                      {s.id === zoomed ? '⤡' : '⤢'}
                    </button>
                    <button
                      className="btn quiet small"
                      title={`Tirar da tela (${MOD}W). A sessão continua rodando.`}
                      aria-label={`Tirar ${s.name} da tela`}
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={() => onClosePane(s.id)}
                    >
                      ✕
                    </button>
                  </div>
                )}
                {((dragged && dragged !== s.id) || (incomingTab && !paneDrag)) && (
                  // Over the terminal while a pane is dragged, so the drop lands here and not in xterm.
                  <div
                    className="pane-drop"
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = incomingTab && !paneDrag && !incomingTab.fits ? 'none' : 'move';
                      const spot = spotHere(e);
                      if (over?.id !== s.id || over.spot !== spot) setOver({ id: s.id, spot });
                    }}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((o) => (o?.id === s.id ? null : o));
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const spot = spotHere(e);
                      if (paneDrag) onMovePane(paneDrag, s.id, spot);
                      else if (incoming) onDropSession(incoming, s.id, spot);
                      else if (incomingTab?.fits && spot !== 'swap') onDropTab(s.id, spot);
                      endPaneDrag();
                    }}
                  >
                    {over?.id === s.id && (
                      <div className={'pane-drop-hint ' + over.spot + (incomingTab && !paneDrag && !incomingTab.fits ? ' full' : '')}>
                        {incomingTab && !paneDrag
                          ? incomingTab.fits ? 'Juntar deste lado' : `No máximo ${MAX_PANES} terminais na tela`
                          : over.spot !== 'swap' ? (bringing ? 'Abrir deste lado' : 'Pôr deste lado') : bringing ? 'Abrir no lugar' : 'Trocar de lugar'}
                      </div>
                    )}
                  </div>
                )}
                <div className="term-wrap">
                  {/* A resumed session is a new run: a fresh terminal, reconnected. */}
                  <Terminal key={s.runs} sessionId={s.id} focused={focused} onFocus={() => onFocus(s.id)} />
                </div>
              </section>
              </div>
            );
          })}
          {split && !zoomed && splits.map((d) => <PaneDivider key={d.path} d={d} onRatio={onRatio} />)}
        </div>
      </div>
      <StatusStrip session={session} />
    </div>
  );
}

/** The session's name; click to rename (Enter saves, Esc cancels). */
function SessionName({ session }: { session: SessionInfo }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(session.name);
  const [saving, setSaving] = useState(false);
  const cancelled = useRef(false);
  if (!editing) {
    return (
      <h1>
        <button
          className="name-button"
          title="Renomear"
          aria-label={`${session.name} (renomear)`}
          onClick={() => {
            setValue(session.autoName ? '' : session.name);
            cancelled.current = false;
            setEditing(true);
          }}
        >
          {session.name}
        </button>
      </h1>
    );
  }
  const done = () => setEditing(false);
  const save = () => {
    if (cancelled.current) return;
    const name = value.replace(/\s+/g, ' ').trim();
    if (name === session.name || (!name && session.autoName)) return done();
    setSaving(true);
    api
      .update(session.id, { name })
      .then(() => {
        done();
        termCommand('focus');
      }, (err: Error) => toast(err.message, 'error'))
      .finally(() => setSaving(false));
  };
  return (
    <form
      className="rename"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <label className="sr-only" htmlFor="rename">Nome da sessão</label>
      <input
        id="rename"
        className="input"
        value={value}
        maxLength={80}
        autoFocus
        placeholder={session.kind === 'agent' ? 'Vazio: nome da conversa' : 'Vazio: nome da pasta'}
        disabled={saving}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            cancelled.current = true;
            done();
            termCommand('focus');
          }
        }}
        onBlur={save}
      />
    </form>
  );
}

/** Which workspace the session is in; changing it moves the session. */
function WorkspacePicker({ session, workspace, workspaces }: { session: SessionInfo; workspace: Workspace | null; workspaces: Workspace[] }) {
  if (!workspaces.length) return null;
  return (
    <label className="ws-picker" title="Mover para outro projeto">
      <span className="ws-mark" style={{ background: workspace?.color ?? 'transparent', borderColor: workspace ? 'transparent' : undefined }} aria-hidden="true" />
      <span className="sr-only">Projeto</span>
      <select
        value={session.workspaceId ?? ''}
        onChange={(e) => {
          const id = e.target.value || null;
          const to = workspaces.find((w) => w.id === id);
          api.update(session.id, { workspaceId: id }).then(
            () => {
              toast(to ? `${session.name} foi para ${to.name}.` : `${session.name} ficou sem projeto.`);
              termCommand('focus');
            },
            (err: Error) => toast(err.message, 'error'),
          );
        }}
      >
        <option value="">Sem projeto</option>
        {workspaces.map((w) => (
          <option key={w.id} value={w.id}>
            {w.name}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * A folder's path: suggests the subfolders that complete what is typed (Tab completes, like a
 * shell), and "Escolher…" opens a folder dialog.
 */
function FolderInput({ id, value, onChange, autoFocus = false }: { id: string; value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  const [suggested, setSuggested] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    const t = window.setTimeout(() => {
      api.folders(value).then(
        (f) => live && setSuggested(f),
        () => live && setSuggested([]),
      );
    }, 120);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [value]);
  return (
    <div className="input-row">
      <input
        id={id}
        className="input mono"
        value={value}
        list={id + '-list'}
        autoComplete="off"
        spellCheck={false}
        autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Tab' || e.shiftKey || !suggested.length) return;
          // The one folder that fits, or as far as they all agree.
          const next = suggested.length === 1 ? suggested[0]! + '/' : commonPrefix(suggested);
          if (next.length <= value.length) return;
          e.preventDefault();
          onChange(next);
        }}
        required
      />
      <datalist id={id + '-list'}>
        {suggested.map((f) => (
          <option key={f} value={f} />
        ))}
      </datalist>
      <PickFolderButton start={value} onPicked={(p) => onChange(shortPath(p))} />
    </div>
  );
}

function commonPrefix(list: string[]): string {
  let p = list[0] ?? '';
  for (const s of list) while (!s.startsWith(p)) p = p.slice(0, -1);
  return p;
}

type PickerWindow = {
  atalaiaPicker?: boolean;
  __atalaiaPicked?: (id: string, path: string | null) => void;
  webkit?: { messageHandlers?: { atalaia?: { postMessage: (m: unknown) => void } } };
};
const picks = new Map<string, (path: string | null) => void>();

/**
 * In the app, its own folder panel: it opens at once, over the window. Null in a browser (or an
 * older app), where the daemon opens the Mac's dialog instead.
 */
function appPickFolder(start: string): Promise<string | null> | null {
  const w = window as PickerWindow;
  const app = w.webkit?.messageHandlers?.atalaia;
  if (!w.atalaiaPicker || !app) return null;
  w.__atalaiaPicked ??= (id, path) => {
    picks.get(id)?.(path);
    picks.delete(id);
  };
  return new Promise((resolve) => {
    const id = 'p' + Date.now().toString(36);
    picks.set(id, resolve);
    app.postMessage({ t: 'pickFolder', id, start });
  });
}

/** Opens a folder dialog: the app's own, or the Mac's through the daemon (maybe behind the browser). */
function PickFolderButton({ start, onPicked }: { start: string; onPicked: (path: string) => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="btn"
      disabled={busy}
      title="Abre o seletor de pastas do Mac"
      onClick={() => {
        setBusy(true);
        (appPickFolder(start) ?? api.pickFolder(start))
          .then((p) => p && onPicked(p), (err: Error) => toast(err.message, 'error'))
          .finally(() => setBusy(false));
      }}
    >
      {busy ? 'Escolhendo…' : 'Escolher…'}
    </button>
  );
}

/**
 * ⌘W (⌥W in a browser): asks before closing a terminal. Enter ends the session; it can also only
 * leave the screen and keep running. Esc cancels.
 */
function CloseTerminal({ session, onScreen, onHide, onClose }: {
  session: SessionInfo;
  onScreen: number;
  onHide: () => void;
  onClose: () => void;
}) {
  const primary = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const close = useRef(onClose);
  close.current = onClose;
  const running = session.status !== 'exited';
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    primary.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      close.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      before?.focus();
    };
  }, []);
  const end = () => {
    setBusy(true);
    // A worktree folder is kept; the session's own Encerrar button can remove it.
    api
      .kill(session.id, false)
      .then((r) => {
        if (r?.worktreeKept) toast(r.worktreeKept);
        onClose();
      })
      .catch((err: Error) => {
        toast(err.message || 'Falha ao encerrar', 'error');
        setBusy(false);
      });
  };
  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="confirm" role="alertdialog" aria-modal="true" aria-labelledby="close-title" aria-describedby="close-text" onMouseDown={(e) => e.stopPropagation()}>
        <h2 id="close-title">Fechar {session.name}?</h2>
        <p id="close-text" className="muted">
          {running
            ? <>Encerrar finaliza o que está rodando nele{session.command ? <> (<span className="mono">{session.command}</span>)</> : null}.</>
            : 'A sessão já terminou; fechar tira ela da lista.'}
          {' '}Para deixar rodando, use “Só tirar da tela”.
        </p>
        <div className="confirm-actions">
          <button className="btn quiet" onClick={onClose}>Cancelar</button>
          <button
            className="btn"
            onClick={() => {
              onHide();
              onClose();
            }}
            title={onScreen > 1 ? 'O painel sai; a sessão continua na barra lateral.' : 'Volta para a visão geral; a sessão continua na barra lateral.'}
          >
            Só tirar da tela
          </button>
          <button ref={primary} className="btn danger" disabled={busy} onClick={end}>
            {running ? 'Encerrar' : 'Fechar'}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Ends the sessions picked in the sidebar, all at once, after asking. Running ones are finished and
 * ended ones leave the list; worktree folders stay (each session's own button can remove one).
 */
function EndSessions({ sessions, onDone, onClose }: {
  sessions: SessionInfo[];
  onDone: () => void;
  onClose: () => void;
}) {
  const primary = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    primary.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      close.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      before?.focus();
    };
  }, []);
  const running = sessions.filter((s) => s.status !== 'exited').length;
  const worktrees = sessions.filter((s) => s.worktree).length;
  const n = sessions.length;
  const end = async () => {
    setBusy(true);
    const results = await Promise.allSettled(sessions.map((s) => api.kill(s.id, false)));
    const failed = results.filter((r) => r.status === 'rejected').length;
    if (failed) toast(`${failed} de ${n} não ${failed === 1 ? 'encerrou' : 'encerraram'}. Tente de novo.`, 'error');
    else toast(`${n} ${n === 1 ? 'sessão encerrada' : 'sessões encerradas'}`);
    onDone();
    onClose();
  };
  return (
    <div className="overlay" onMouseDown={() => !busy && onClose()}>
      <div className="confirm" role="alertdialog" aria-modal="true" aria-labelledby="end-title" aria-describedby="end-text" onMouseDown={(e) => e.stopPropagation()}>
        <h2 id="end-title">Encerrar {n === 1 ? '1 sessão' : `${n} sessões`}?</h2>
        <ul className="end-list" aria-label="Sessões que serão encerradas">
          {sessions.map((s) => (
            <li key={s.id}>
              <KindMark s={s} />
              <span className="end-name">{s.name}</span>
              <span className="muted">{s.status === 'exited' ? 'já terminou' : s.kind === 'shell' ? 'shell' : programLabel(s)}</span>
            </li>
          ))}
        </ul>
        <p id="end-text" className="muted">
          {running > 0
            ? <>{running === n ? 'O processo de cada uma é finalizado.' : `${running} ainda ${running === 1 ? 'roda e é finalizada' : 'rodam e são finalizadas'}; as outras saem da lista.`}</>
            : 'Todas já terminaram; elas saem da lista.'}
          {worktrees > 0 && <> {worktrees === 1 ? 'A pasta da worktree fica.' : 'As pastas das worktrees ficam.'}</>}
          {' '}Elas continuam na busca ({MOD}K) para abrir de novo.
        </p>
        <div className="confirm-actions">
          <button className="btn quiet" disabled={busy} onClick={onClose}>Cancelar</button>
          <button ref={primary} className="btn danger" disabled={busy} onClick={() => void end()}>
            {busy ? 'Encerrando…' : 'Encerrar'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Busca de sessão (⌘K): as abertas e as que você removeu. Enter abre, ou recupera uma anterior. */
function SessionSearch({ sessions, past, workspaces, onOpen, onRestore, onClose }: {
  sessions: SessionInfo[];
  past: PastSession[];
  workspaces: Workspace[];
  onOpen: (id: string, beside: boolean) => void;
  onRestore: (id: string, beside: boolean) => Promise<void>;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  /** The past session being brought back, and why it could not be. */
  const [restoring, setRestoring] = useState<string | null>(null);
  const [error, setError] = useState('');
  const now = useNow();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const opened = useRef(false);
  const live = searchSessions(sessions, workspaces, query);
  const old = searchPast(past, workspaces, query);
  const hits: ({ past: false; s: SessionInfo } | { past: true; p: PastSession })[] = [
    ...live.map((s) => ({ past: false as const, s })),
    ...old.map((p) => ({ past: true as const, p })),
  ];
  const hitId = (h: (typeof hits)[number]) => (h.past ? `past-${h.p.id}` : `hit-${h.s.id}`);
  const pick = Math.min(at, Math.max(0, hits.length - 1));
  const wsById = new Map(workspaces.map((w) => [w.id, w]));
  const choose = (h: (typeof hits)[number], beside: boolean) => {
    if (restoring) return;
    opened.current = true;
    if (!h.past) return onOpen(h.s.id, beside);
    setError('');
    setRestoring(h.p.id);
    onRestore(h.p.id, beside).catch((err: Error) => {
      opened.current = false;
      setRestoring(null);
      setError(err.message);
    });
  };
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    input.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      close.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      // Abriu uma sessão: o terminal dela pega o teclado (depois de a tela trocar). Senão, volta para onde estava.
      if (opened.current) requestAnimationFrame(() => termCommand('focus'));
      else if (before?.isConnected) before.focus();
    };
  }, []);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [pick, query]);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (hits.length) setAt((pick + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length);
    } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault();
      const h = hits[pick];
      if (h) choose(h, e.shiftKey);
    }
  };
  return (
    <div className="overlay search-overlay" onMouseDown={onClose}>
      <div className="session-search" role="dialog" aria-modal="true" aria-label="Buscar sessão" onMouseDown={(e) => e.stopPropagation()}>
        <input
          ref={input}
          className="input search-input"
          role="combobox"
          aria-expanded="true"
          aria-controls="search-hits"
          aria-activedescendant={hits[pick] ? hitId(hits[pick]!) : undefined}
          aria-label="Buscar sessão"
          placeholder="Buscar sessão por nome, pasta, branch ou projeto"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setAt(0);
            setError('');
          }}
          onKeyDown={onKeyDown}
          spellCheck={false}
          autoComplete="off"
        />
        {error && <p className="error search-error" role="alert">{error}</p>}
        {hits.length ? (
          <ul ref={list} id="search-hits" className="search-hits" role="listbox" aria-label="Sessões">
            {hits.map((h, i) => {
              const ws = h.past ? (h.p.workspaceId ? wsById.get(h.p.workspaceId) : undefined) : h.s.workspaceId ? wsById.get(h.s.workspaceId) : undefined;
              const first = h.past && i === live.length;
              return (
                <Fragment key={hitId(h)}>
                  {first && (
                    <li role="presentation" className="search-group muted">
                      Anteriores
                    </li>
                  )}
                  <li
                    id={hitId(h)}
                    role="option"
                    aria-selected={i === pick}
                    className={'search-hit' + (i === pick ? ' on' : '') + (h.past ? ' past' : '')}
                    onMouseMove={() => i !== pick && setAt(i)}
                    onClick={(e) => choose(h, e.shiftKey)}
                  >
                    {h.past ? (
                      <>
                        <span className="kind-past" aria-hidden="true">↺</span>
                        <span className="search-name">{h.p.name}</span>
                        <span className="search-where muted">{pastWhere(h.p)}</span>
                        {ws && <WsTag ws={ws} />}
                        <span className="search-state muted">
                          {restoring === h.p.id ? 'Recuperando…' : `Removida ${ago(now, h.p.removedAt)}`}
                        </span>
                      </>
                    ) : (
                      <>
                        <KindMark s={h.s} />
                        <span className="search-name">{h.s.name}</span>
                        <span className="search-where muted">{where(h.s)}</span>
                        {ws && <WsTag ws={ws} />}
                        {needsYou(h.s) ? (
                          <span className="search-state">
                            <span className={'pill ' + h.s.state}>{stateLabel(h.s)}</span>
                            <span className="muted time">{ago(now, h.s.stateSince)}</span>
                          </span>
                        ) : (
                          <span className="search-state muted">{h.s.kind === 'shell' ? '' : stateLabel(h.s)}</span>
                        )}
                      </>
                    )}
                  </li>
                </Fragment>
              );
            })}
          </ul>
        ) : (
          <p className="search-empty muted">{sessions.length || past.length ? 'Nenhuma sessão com esses termos.' : 'Nenhuma sessão ainda.'}</p>
        )}
      </div>
    </div>
  );
}

/** The list of shortcuts (⌥/). */
function Shortcuts({ onClose, onChange }: { onClose: () => void; onChange: () => void }) {
  const prefs = useSettings();
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    // Take the keyboard from the terminal behind, and give it back on close.
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      close.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      before?.focus();
    };
  }, []);
  return (
    <div className="overlay" onMouseDown={onClose}>
      <div ref={box} tabIndex={-1} className="shortcuts" role="dialog" aria-modal="true" aria-labelledby="shortcuts-title" onMouseDown={(e) => e.stopPropagation()}>
        <div className="shortcuts-head">
          <h2 id="shortcuts-title">Atalhos</h2>
          <button className="btn quiet small" onClick={onClose} aria-label="Fechar">✕</button>
        </div>
        <dl>
          {shortcuts(prefs.keys).map(([k, what]) => (
            <div key={k + what} className="shortcut">
              <dt><kbd>{k}</kbd></dt>
              <dd>{what}</dd>
            </div>
          ))}
        </dl>
        <p className="muted small-note">
          {IN_APP
            ? 'Os atalhos com ⌥ (Option) também funcionam, como no navegador.'
            : 'No navegador ⌘T, ⌘W e ⌘1–9 são do navegador, por isso aqui os atalhos usam ⌥ (Option). No app Atalaia eles usam ⌘.'}{' '}
          <button className="link-button" onClick={onChange}>Mudar atalhos</button>
        </p>
      </div>
    </div>
  );
}

const OP_LABEL: Record<FileChange['op'], string> = { added: 'Novo', modified: 'Alterado', deleted: 'Removido', renamed: 'Renomeado' };

function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
  return `${(bytes / 1024 ** 3).toFixed(1).replace('.', ',')} GB`;
}

/** "+4 −2" when lines are known, else the size. */
function fileMeta(f: FileChange): string {
  if (f.binary) return f.size !== null ? sizeLabel(f.size) : 'binário';
  if (f.added !== null && f.removed !== null) return [f.added ? `+${f.added}` : '', f.removed ? `−${f.removed}` : ''].filter(Boolean).join(' ') || '0';
  return f.size !== null ? sizeLabel(f.size) : '';
}

/** Files the session changed. Refreshes every few seconds while open, and when the state changes. */
/** What a session changed, kept fresh while it is shown (the numbers move as the agent works). */
export interface Changes {
  res: FilesResponse | null;
  error: string;
}

function useChanges(sessionId: string | null, state: string | undefined): Changes {
  const [got, setGot] = useState<Changes & { id: string | null }>({ id: null, res: null, error: '' });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 4000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (!sessionId) return;
    let live = true;
    api.files(sessionId).then(
      (res) => live && setGot({ id: sessionId, res, error: '' }),
      (err: Error) => live && setGot({ id: sessionId, res: null, error: err.message }),
    );
    return () => {
      live = false;
    };
  }, [sessionId, state, tick]);
  return got.id === sessionId ? got : { res: null, error: '' };
}

function FilesPanel({ session, changes, selected, onSelect }: { session: SessionInfo; changes: Changes; selected: string | null; onSelect: (f: FileChange) => void }) {
  const { res, error } = changes;
  const mine = res?.files.filter((f) => !f.before) ?? [];
  const before = res?.files.filter((f) => f.before) ?? [];
  const row = (f: FileChange) => {
    const slash = f.path.lastIndexOf('/');
    return (
      <li key={f.path}>
        <button className={'file-row' + (selected === f.path ? ' on' : '')} aria-current={selected === f.path} onClick={() => onSelect(f)} title={f.oldPath ? `${f.oldPath} → ${f.path}` : f.path}>
          <span className={'op ' + f.op}>{OP_LABEL[f.op]}</span>
          <span className="file-path mono">
            {slash >= 0 && <span className="file-dir">{f.path.slice(0, slash + 1)}</span>}
            <span className="file-base">{f.path.slice(slash + 1)}</span>
          </span>
          <span className="file-meta mono">{fileMeta(f)}</span>
        </button>
      </li>
    );
  };
  return (
    <div className="files-panel">
      {session.kind === 'agent' && <ReviewNote session={session} />}
      {res && (
        <p className="muted files-sub">
          {res.mode === 'git' ? (
            <>
              Comparado com <span className="mono">{res.base ?? 'o início'}</span>, o commit do início da sessão{res.branch && res.branch !== 'HEAD' ? <>, em <span className="mono">{res.branch}</span></> : null}. Inclui o que foi commitado depois.
            </>
          ) : (
            <>Pasta sem git: comparada com como estava quando a sessão começou. Mudanças feitas por outros programas nessa pasta também aparecem.</>
          )}
        </p>
      )}
      {error && <p className="error">{error}</p>}
      {!res && !error && <p className="muted">Procurando…</p>}
      {res && mine.length === 0 && <p className="muted">Nada mudou ainda.</p>}
      {mine.length > 0 && <ul className="file-list">{mine.map(row)}</ul>}
      {before.length > 0 && (
        <details className="before">
          <summary>
            Já estavam alterados antes <span className="count">{before.length}</span>
          </summary>
          <p className="muted files-sub">Mudanças não commitadas que já existiam quando a sessão começou e que ela não mexeu.</p>
          <ul className="file-list">{before.map(row)}</ul>
        </details>
      )}
      {res?.truncated && <p className="muted files-sub">A pasta é grande demais pra olhar inteira; a lista pode estar incompleta.</p>}
    </div>
  );
}

interface DiffRow { kind: 'add' | 'del' | 'ctx' | 'hunk' | 'note'; old: number | null; new: number | null; text: string }

/** Unified diff to rows with line numbers; git's header lines are dropped. */
function diffRows(text: string): DiffRow[] {
  const rows: DiffRow[] = [];
  let o = 0;
  let n = 0;
  let inHunk = false;
  for (const line of text.split('\n')) {
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(line);
    if (h) {
      o = Number(h[1]);
      n = Number(h[2]);
      inHunk = true;
      const at = `linha ${n || o}`;
      rows.push({ kind: 'hunk', old: null, new: null, text: h[3]!.trim() ? `${at} · ${h[3]!.trim()}` : at });
      continue;
    }
    if (!inHunk) continue;
    if (line.startsWith('+')) rows.push({ kind: 'add', old: null, new: n++, text: line.slice(1) });
    else if (line.startsWith('-')) rows.push({ kind: 'del', old: o++, new: null, text: line.slice(1) });
    else if (line.startsWith('\\')) rows.push({ kind: 'note', old: null, new: null, text: 'sem quebra de linha no fim do arquivo' });
    else if (line.startsWith(' ')) rows.push({ kind: 'ctx', old: o++, new: n++, text: line.slice(1) });
    // An empty line is only the end of the text: context lines always start with a space.
  }
  return rows;
}

const MEDIA_EXT: Record<string, 'image' | 'audio' | 'video'> = {
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', avif: 'image', bmp: 'image',
  mp3: 'audio', wav: 'audio', m4a: 'audio', aac: 'audio', ogg: 'audio', oga: 'audio', flac: 'audio', opus: 'audio',
  mp4: 'video', m4v: 'video', mov: 'video', webm: 'video',
};

function mediaKind(path: string): 'image' | 'audio' | 'video' | null {
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase();
  return (ext && MEDIA_EXT[ext]) || null;
}

/** Image, audio or video: as it is now and, for an image changed in git, as it was at the start. */
function MediaPreview({ sessionId, file, kind }: { sessionId: string; file: FileChange; kind: 'image' | 'audio' | 'video' }) {
  const [beforeFailed, setBeforeFailed] = useState(false);
  const [nowFailed, setNowFailed] = useState(false);
  // The size in the URL makes the browser fetch again when the file changes.
  const src = (before: boolean) =>
    `/api/sessions/${sessionId}/media?path=${encodeURIComponent(file.path)}${before ? '&version=before' : `&v=${file.size ?? 0}-${file.added ?? ''}`}`;
  const hasNow = file.op !== 'deleted';
  const tryBefore = file.op !== 'added' && !beforeFailed;
  const el = (before: boolean) =>
    kind === 'image' ? (
      <img src={src(before)} alt={before ? 'Antes' : 'Agora'} onError={() => (before ? setBeforeFailed(true) : setNowFailed(true))} />
    ) : kind === 'audio' ? (
      <audio controls preload="metadata" src={src(before)} onError={() => (before ? setBeforeFailed(true) : setNowFailed(true))} />
    ) : (
      <video controls preload="metadata" src={src(before)} onError={() => (before ? setBeforeFailed(true) : setNowFailed(true))} />
    );
  const both = hasNow && tryBefore && kind === 'image';
  return (
    <div className={'media ' + kind + (both ? ' two' : '')}>
      {(both || (!hasNow && tryBefore)) && (
        <figure>
          <figcaption>Antes</figcaption>
          {el(true)}
        </figure>
      )}
      {hasNow && (
        <figure>
          {both && <figcaption>Agora</figcaption>}
          {nowFailed ? <p className="muted">O navegador não conseguiu abrir este arquivo.</p> : el(false)}
        </figure>
      )}
      {!hasNow && !tryBefore && <p className="muted">Arquivo removido. Numa pasta sem git não há cópia do conteúdo que ele tinha.</p>}
    </div>
  );
}

/** One file's diff (or its content, when there is nothing to compare with), over the terminal. */
/** Writing a review comment: ⌘Enter saves, Esc gives up. */
function CommentBox({ initial, label, onSave, onCancel }: { initial: string; label: string; onSave: (text: string) => void; onCancel: () => void }) {
  const [text, setText] = useState(initial);
  const save = () => text.trim() && onSave(text.trim());
  return (
    <div className="comment-box" data-cmd-enter>
      <textarea
        className="input"
        autoFocus
        rows={3}
        placeholder="O que mudar aqui"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          // ⌘Enter saves through the shortcut for panes (see 'zoom'), which takes the key first.
          if (e.key === 'Enter' && e.ctrlKey) {
            e.preventDefault();
            save();
          } else if (e.key === 'Escape') {
            // Not the diff's Esc (back to the terminal): only this box closes.
            e.preventDefault();
            e.stopPropagation();
            onCancel();
          }
        }}
      />
      <div className="comment-actions">
        <span className="muted">⌘Enter</span>
        <span className="spacer" />
        <button className="btn quiet" onClick={onCancel}>Cancelar</button>
        <button className="btn primary" data-cmd-enter-submit disabled={!text.trim()} onClick={save}>{label}</button>
      </div>
    </div>
  );
}

function PendingComment({ comment, onEdit, onRemove }: { comment: ReviewComment; onEdit: () => void; onRemove: () => void }) {
  const lines = comment.start === comment.end ? `Linha ${comment.start}` : `Linhas ${comment.start} a ${comment.end}`;
  return (
    <div className="pending-comment">
      <div className="pending-head">
        <span className="pill pending">Pendente</span>
        <span className="muted">{lines}{comment.side === 'old' ? ' (removidas)' : ''}</span>
        <span className="spacer" />
        <button className="link" onClick={onEdit}>Editar</button>
        <button className="link danger-link" onClick={onRemove}>Remover</button>
      </div>
      <p className="pending-text">{comment.text}</p>
    </div>
  );
}

/** "Enviar review": shows when the session's review has comments; opens the dialog that sends them. */
function ReviewButton({ session }: { session: SessionInfo }) {
  const comments = useReview(session.id);
  const [open, setOpen] = useState(false);
  if (!comments.length && !open) return null;
  return (
    <>
      <button className="btn primary" onClick={() => setOpen(true)} title="Manda os comentários pendentes ao agente numa mensagem só">
        Enviar review <span className="count">{comments.length}</span>
      </button>
      {/* On the page itself: inside a pane, the terminal's own mouse handling would get its clicks. */}
      {open && createPortal(<ReviewDialog session={session} comments={comments} onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}

function ReviewDialog({ session, comments, onClose }: { session: SessionInfo; comments: ReviewComment[]; onClose: () => void }) {
  const [general, setGeneral] = useState('');
  const [busy, setBusy] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [error, setError] = useState('');
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      close.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  const busyAgent = session.state === 'working' || (session.state === 'waiting' && session.waitReason === 'ask');
  const send = () => {
    setBusy(true);
    setError('');
    api.enqueue(session.id, reviewMessage(comments, general)).then(
      () => {
        discardReview(session.id);
        toast(busyAgent ? 'Review na fila: vai quando o agente terminar de responder.' : 'Review enviado ao agente.');
        onClose();
      },
      (err: Error) => {
        setBusy(false);
        setError(err.message);
      },
    );
  };
  const files = new Set(comments.map((c) => c.path)).size;
  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="confirm review-dialog" data-cmd-enter role="dialog" aria-modal="true" aria-labelledby="review-title" onMouseDown={(e) => e.stopPropagation()}>
        <h2 id="review-title">Enviar review</h2>
        <p className="muted">
          {comments.length} {comments.length === 1 ? 'comentário' : 'comentários'} em {files} {files === 1 ? 'arquivo' : 'arquivos'}, numa mensagem só para {session.name}.{' '}
          {busyAgent ? 'O agente está trabalhando: a mensagem entra na Fila e vai quando ele terminar.' : 'Vai agora.'}
        </p>
        <ul className="review-list">
          {comments.map((c) => (
            <li key={c.id}>
              <span className="mono review-place">{placeOf(c).replace(/ \(.*\)$/, '')}</span>
              <span className="review-text">{c.text}</span>
              <button className="link danger-link" onClick={() => removeComment(session.id, c.id)} aria-label={`Remover o comentário em ${placeOf(c)}`}>Remover</button>
            </li>
          ))}
        </ul>
        <textarea
          className="input"
          rows={3}
          placeholder="Comentário geral (opcional)"
          value={general}
          onChange={(e) => setGeneral(e.target.value)}
        />
        {error && <p className="error">{error}</p>}
        <div className="confirm-actions">
          {discarding ? (
            <button className="btn danger" onClick={() => { discardReview(session.id); onClose(); }}>{comments.length === 1 ? 'Apagar o comentário' : `Apagar os ${comments.length} comentários`}</button>
          ) : (
            <button className="btn quiet" onClick={() => setDiscarding(true)}>Descartar review</button>
          )}
          <span className="spacer" />
          <button className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn primary" data-cmd-enter-submit disabled={busy || !comments.length} onClick={send}>{busy ? 'Enviando…' : 'Enviar review'}</button>
        </div>
      </div>
    </div>
  );
}

/** In the files list: how the review works, or the pending one and the button to send it. */
function ReviewNote({ session }: { session: SessionInfo }) {
  const comments = useReview(session.id);
  if (!comments.length) return <p className="muted files-sub">Abra um arquivo e clique no + de uma linha para comentar. Os comentários ficam pendentes e vão juntos ao agente.</p>;
  return (
    <div className="review-note">
      <span>Review pendente</span>
      <span className="spacer" />
      <ReviewButton session={session} />
    </div>
  );
}

/** Opens the session's folder in the code editor, or one of its changed files at a line. */
function openInEditor(sessionId: string, path?: string, line?: number) {
  api.openInEditor(sessionId, path, line).catch((err: Error) => toast(err.message, 'error'));
}

function DiffView({ session, file }: { session: SessionInfo; file: FileChange }) {
  const sessionId = session.id;
  const reviewable = session.kind === 'agent';
  const comments = useReview(sessionId).filter((c) => c.path === file.path);
  /** The lines being commented on, before the comment is added. `anchor` is where a ⇧ click extends from. */
  const [draft, setDraft] = useState<{ side: 'new' | 'old'; start: number; end: number; anchor: number } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  useEffect(() => {
    setDraft(null);
    setEditing(null);
  }, [file.path]);
  const [diff, setDiff] = useState<FileDiff | null>(null);
  const [error, setError] = useState('');
  const media = mediaKind(file.path);
  useEffect(() => {
    if (media) return;
    let live = true;
    api.diff(sessionId, file.path).then(
      (d) => {
        if (!live) return;
        setDiff(d);
        setError('');
      },
      (err: Error) => live && setError(err.message),
    );
    return () => {
      live = false;
    };
  }, [sessionId, file, media]);
  const rows = diff?.kind === 'diff' ? diffRows(diff.text) : diff?.kind === 'text' ? diff.text.replace(/\n$/, '').split('\n').map((t, i): DiffRow => ({ kind: 'ctx', old: null, new: i + 1, text: t })) : [];
  const lineOf = (r: DiffRow): { side: 'new' | 'old'; n: number } => (r.kind === 'del' ? { side: 'old', n: r.old! } : { side: 'new', n: r.new! });
  const inRange = (r: DiffRow, c: { side: 'new' | 'old'; start: number; end: number }) =>
    c.side === 'new' ? r.kind !== 'del' && r.new !== null && r.new >= c.start && r.new <= c.end : r.kind !== 'add' && r.old !== null && r.old >= c.start && r.old <= c.end;
  const endsAt = (r: DiffRow, c: { side: 'new' | 'old'; end: number }) => (c.side === 'new' ? r.kind !== 'del' && r.new === c.end : r.kind === 'del' && r.old === c.end);
  const pick = (r: DiffRow, extend: boolean) => {
    const { side, n } = lineOf(r);
    setEditing(null);
    if (extend && draft && draft.side === side) setDraft({ ...draft, start: Math.min(draft.anchor, n), end: Math.max(draft.anchor, n) });
    else setDraft({ side, start: n, end: n, anchor: n });
  };
  const saveDraft = (text: string) => {
    if (!draft) return;
    const quote = rows.filter((r) => (r.kind === 'add' || r.kind === 'del' || r.kind === 'ctx') && inRange(r, draft)).map((r) => r.text);
    addComment(sessionId, { path: file.path, side: draft.side, start: draft.start, end: draft.end, quote, text });
    setDraft(null);
  };
  return (
    <section className="diff-view" aria-label={`Mudanças em ${file.path}`}>
      <header className="diff-head">
        <span className={'op ' + file.op}>{OP_LABEL[file.op]}</span>
        <span className="mono diff-path" title={file.path}>
          {file.oldPath && <span className="file-dir">{file.oldPath} → </span>}
          {file.path}
        </span>
        <span className="mono muted">{fileMeta(file)}</span>
        <span className="spacer" />
        {reviewable && <ReviewButton session={session} />}
      </header>
      <div className="diff-body">
        {media && <MediaPreview key={file.path} sessionId={sessionId} file={file} kind={media} />}
        {error && <p className="error diff-msg">{error}</p>}
        {!media && !diff && !error && <p className="muted diff-msg">Carregando…</p>}
        {diff?.kind === 'binary' && <p className="muted diff-msg">Arquivo binário{file.size !== null ? ` (${sizeLabel(file.size)})` : ''}: sem prévia.</p>}
        {diff?.kind === 'deleted' && <p className="muted diff-msg">Arquivo removido. Numa pasta sem git não há cópia do conteúdo que ele tinha.</p>}
        {diff?.kind === 'empty' && <p className="muted diff-msg">Arquivo vazio.</p>}
        {diff?.kind === 'text' && <p className="muted diff-msg">Pasta sem git: não há versão anterior pra comparar. Este é o conteúdo atual.</p>}
        {rows.length > 0 && (
          <table className="diff-table mono">
            <tbody>
              {rows.map((r, i) =>
                r.kind === 'hunk' || r.kind === 'note' ? (
                  <tr key={i} className={r.kind}>
                    <td colSpan={3}>{r.text}</td>
                  </tr>
                ) : (
                  <Fragment key={i}>
                  <tr className={r.kind + (draft && inRange(r, draft) ? ' picked' : '') + (comments.some((c) => inRange(r, c)) ? ' commented' : '')}>
                    <td className="ln">{r.old ?? ''}</td>
                    {r.new !== null && file.op !== 'deleted' ? (
                      <td className="ln go" title="Abrir no editor nesta linha" onClick={() => openInEditor(sessionId, file.path, r.new!)}>
                        {r.new}
                      </td>
                    ) : (
                      <td className="ln">{r.new ?? ''}</td>
                    )}
                    <td className="code">
                      {reviewable && (
                        <button
                          className="add-comment"
                          title="Comentar esta linha. ⇧ clique em outra estende o trecho."
                          aria-label={`Comentar a linha ${lineOf(r).n}`}
                          onClick={(e) => pick(r, e.shiftKey)}
                        >
                          +
                        </button>
                      )}
                      <span className="sign" aria-hidden="true">{r.kind === 'add' ? '+' : r.kind === 'del' ? '−' : ' '}</span>
                      {r.text}
                    </td>
                  </tr>
                  {comments.filter((c) => endsAt(r, c)).map((c) => (
                    <tr key={c.id} className="review-row">
                      <td colSpan={3}>
                        {editing === c.id ? (
                          <CommentBox
                            initial={c.text}
                            label="Salvar"
                            onSave={(text) => {
                              editComment(sessionId, c.id, text);
                              setEditing(null);
                            }}
                            onCancel={() => setEditing(null)}
                          />
                        ) : (
                          <PendingComment comment={c} onEdit={() => setEditing(c.id)} onRemove={() => removeComment(sessionId, c.id)} />
                        )}
                      </td>
                    </tr>
                  ))}
                  {draft && endsAt(r, draft) && (
                    <tr className="review-row">
                      <td colSpan={3}>
                        <p className="review-where muted">{placeOf({ path: file.path, ...draft })}</p>
                        <CommentBox initial="" label="Adicionar ao review" onSave={saveDraft} onCancel={() => setDraft(null)} />
                      </td>
                    </tr>
                  )}
                  </Fragment>
                ),
              )}
            </tbody>
          </table>
        )}
        {diff?.truncated && <p className="muted diff-msg">Mostrando só o começo: o arquivo é grande.</p>}
      </div>
    </section>
  );
}

/** What happened in a session, newest first. Refreshes when its state changes. */
/** Messages for the agent: each goes when it finishes answering, one per turn. */
function QueuePanel({ session }: { session: SessionInfo }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const busyAgent = session.state === 'working' || (session.state === 'waiting' && session.waitReason === 'ask');
  const add = (e?: FormEvent) => {
    e?.preventDefault();
    const sent = text;
    if (!sent.trim()) return;
    // Cleared at once, so the next message can be typed; put back if it fails.
    setText('');
    setBusy(true);
    api
      .enqueue(session.id, sent)
      .catch((err: Error) => {
        setText((t) => t || sent);
        toast(err.message, 'error');
      })
      .finally(() => setBusy(false));
  };
  return (
    <aside className="side-panel queue" aria-label="Fila de mensagens">
      <h2 className="section-title">Fila</h2>
      <p className="muted queue-note">
        {busyAgent
          ? 'Cada mensagem vai quando o agente terminar de responder, uma por vez.'
          : 'O agente está livre: uma mensagem nova vai na hora. As outras esperam ele terminar.'}
      </p>
      {session.queue.length > 0 && (
        <ol className="queue-list">
          {session.queue.map((m, i) => (
            <li key={m.id} className="queue-item">
              <span className="queue-pos mono">{i + 1}</span>
              <span className="queue-text">{m.text}</span>
              <button className="btn quiet small" onClick={() => api.dequeue(session.id, m.id).catch((err: Error) => toast(err.message, 'error'))} title="Tirar da fila" aria-label="Tirar da fila">
                ✕
              </button>
            </li>
          ))}
        </ol>
      )}
      <form className="queue-form" onSubmit={add}>
        <label className="sr-only" htmlFor="queue-text">Mensagem para a fila</label>
        <textarea
          id="queue-text"
          className="input"
          rows={3}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) add(e as unknown as FormEvent);
          }}
          placeholder="Ex.: agora roda os testes e corrige o que quebrar"
        />
        <div className="queue-actions">
          <span className="muted">Enter põe na fila · ⇧Enter quebra linha</span>
          <button type="submit" className="btn primary" disabled={busy || !text.trim()}>
            {busyAgent || session.queue.length ? 'Pôr na fila' : 'Enviar'}
          </button>
        </div>
      </form>
      <QueuePrompts session={session} toast={toast} />
    </aside>
  );
}

function Timeline({ session }: { session: SessionInfo }) {
  const [events, setEvents] = useState<TimelineEvent[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    api.timeline(session.id).then(
      (e) => live && setEvents(e),
      (err: Error) => live && setError(err.message),
    );
    return () => {
      live = false;
    };
  }, [session.id, session.state, session.stateSince, session.prompt?.question]);
  const items = (events ?? []).slice().reverse();
  return (
    <aside className="side-panel timeline" aria-label="Linha do tempo">
      <h2 className="section-title">Linha do tempo</h2>
      {error && <p className="error">{error}</p>}
      {events && items.length === 0 && <p className="muted">Nada registrado ainda.</p>}
      <ol className="tl-list">
        {items.map((e, i) => (
          <li key={i} className={'tl-item ' + e.kind}>
            <span className="tl-time mono">{clock(e.at)}</span>
            <span className="tl-dot" aria-hidden="true" />
            <span className="tl-text">
              <span className="tl-what">{eventLabel(e)}</span>
              {/* A message's and an exit's text is already in the label. */}
              {e.text && e.kind !== 'created' && e.kind !== 'message' && e.kind !== 'exited' && <span className="tl-detail">{e.text}</span>}
              {e.kind === 'created' && e.text && <span className="tl-detail mono">{e.text}</span>}
            </span>
          </li>
        ))}
      </ol>
      <p className="muted tl-note">O conteúdo do terminal não é guardado, só os acontecimentos.</p>
    </aside>
  );
}

function eventLabel(e: TimelineEvent): string {
  switch (e.kind) {
    case 'created':
      return 'Sessão iniciada';
    case 'working':
      return 'Trabalhando';
    case 'waiting':
      return 'Esperou você';
    case 'turn':
      return 'Terminou de responder';
    case 'answered':
      return 'Você respondeu';
    case 'message':
      return e.text ?? 'Mensagem';
    case 'exited':
      return e.text ? `Terminou (${e.text})` : 'Terminou';
    case 'removed':
      return 'Removida';
  }
}

function clock(at: number): string {
  const d = new Date(at);
  const today = new Date().toDateString() === d.toDateString();
  const hm = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return today ? hm : `${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} ${hm}`;
}

const NEW_WS = '__new__';

interface NewSessionProps {
  workspaces: Workspace[];
  recentFolders: string[];
  initialWorkspace: Workspace | null;
  onCreated: (s: SessionInfo) => void;
  onCancel: () => void;
}

function NewSession({ workspaces, recentFolders, initialWorkspace, onCreated, onCancel }: NewSessionProps) {
  const [command, setCommand] = useState('claude');
  const [cwd, setCwd] = useState(initialWorkspace ? shortPath(initialWorkspace.root) : '~');
  const [workspaceId, setWorkspaceId] = useState(initialWorkspace?.id ?? '');
  const [newWsName, setNewWsName] = useState('');
  const [name, setName] = useState('');
  const [isolate, setIsolate] = useState(false);
  const [branch, setBranch] = useState('');
  const [pull, setPull] = useState<number | null>(null);
  const [known, setKnown] = useState<BranchesResponse | null>(null);
  const [message, setMessage] = useState('');
  const [folder, setFolder] = useState<FolderInfo | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const settings = useSettings();
  const modelAgent = (/^\s*(claude|codex)(\s|$)/.exec(command)?.[1] ?? null) as ModelAgent | null;
  // null: você ainda não escolheu, vale o favorito do agente.
  const [picked, setPicked] = useState<string | null>(null);
  const favorite = modelAgent ? settings.models[modelAgent] : '';
  const model = modelAgent ? (picked ?? favorite) : '';
  const modelInCommand = /(^|\s)(--model|-m)(\s|=|$)/.test(command);
  // Outro agente, outro favorito.
  useEffect(() => setPicked(null), [modelAgent]);
  const toggleFavorite = () => {
    if (!modelAgent) return;
    const next = model.trim() === favorite ? '' : model.trim();
    // Desmarcar o favorito não troca o modelo desta sessão.
    setPicked(model);
    api.saveSettings({ models: { ...settings.models, [modelAgent]: next } }).catch((err: Error) => setError(err.message));
  };

  // Is the folder there, and in a git repository? Decides whether a worktree is possible.
  useEffect(() => {
    let live = true;
    const t = window.setTimeout(() => {
      api.folder(cwd).then(
        (f) => live && setFolder(f),
        () => live && setFolder(null),
      );
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [cwd]);

  const canIsolate = !!folder?.repo;
  const repoRoot = folder?.repo?.root ?? null;

  // Branches and open pull requests of the repository, to start on one of them.
  useEffect(() => {
    setKnown(null);
    if (!isolate || !repoRoot) return;
    let live = true;
    api.branches(repoRoot).then(
      (b) => live && setKnown(b),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [isolate, repoRoot]);

  const pickPull = (p: BranchesResponse['pulls'][number]) => {
    setBranch(p.branch);
    setPull(p.number);
    if (!name.trim()) setName(`PR #${p.number} ${p.title}`.slice(0, 60));
  };
  const agent = /^\s*(claude|codex)(\s|$)/.test(command);
  const program = command.trim() ? command.trim().split(/\s+/)[0]! : 'shell';
  const ws = workspaces.find((w) => w.id === workspaceId) ?? null;

  const pickWorkspace = (id: string) => {
    setWorkspaceId(id);
    const w = workspaces.find((x) => x.id === id);
    if (w) setCwd(shortPath(w.root));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      let wsId: string | null = workspaceId || null;
      if (workspaceId === NEW_WS) {
        if (!newWsName.trim()) throw new Error('Dê um nome ao projeto novo');
        wsId = (await api.createWorkspace(newWsName, cwd)).id;
      }
      rememberCommand(command);
      onCreated(
        await api.create({
          command,
          cwd,
          name,
          workspaceId: wsId,
          worktree: isolate && canIsolate ? { branch, ...(pull && known?.pulls.some((p) => p.number === pull && p.branch === branch.trim()) ? { pull } : {}) } : null,
          message: agent ? message : '',
          model: model.trim(),
        }),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao criar');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="session-view">
      <header className="toolbar">
        <h1>Nova sessão</h1>
      </header>
      <form
        className="launcher"
        onSubmit={submit}
        onKeyDown={(e) => {
          // ⌘Enter inicia de qualquer campo, inclusive da mensagem (onde Enter quebra a linha).
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
            e.preventDefault();
            e.currentTarget.requestSubmit();
          }
        }}
      >
        <div className="form">
          <div className="field">
            <span className="label">O que rodar</span>
            <div className="chips" role="group" aria-label="Atalhos de programa">
              {PRESETS.map((p) => (
                <button type="button" key={p.label} className={'chip' + (command === p.command ? ' on' : '')} aria-pressed={command === p.command} onClick={() => setCommand(p.command)}>
                  {p.label}
                </button>
              ))}
            </div>
            <label className="sr-only" htmlFor="cmd">Comando</label>
            <input id="cmd" className="input mono" value={command} onChange={(e) => setCommand(e.target.value)} placeholder="Vazio abre um shell" />
          </div>

          <div className="field">
            <label className="label" htmlFor="cwd">Pasta</label>
            <FolderInput id="cwd" value={cwd} onChange={setCwd} />
            {folder && !folder.exists && <span className="hint warn">Pasta não encontrada.</span>}
            {recentFolders.length > 0 && (
              <div className="recent">
                <span className="muted">Recentes:</span>
                {recentFolders.map((f) => (
                  <button type="button" key={f} className="link mono" onClick={() => setCwd(shortPath(f))}>
                    {shortPath(f)}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="row2">
            <div className="field">
              <label className="label" htmlFor="ws">Projeto</label>
              <select id="ws" className="input" value={workspaceId} onChange={(e) => pickWorkspace(e.target.value)}>
                <option value="">Nenhum</option>
                {workspaces.map((w) => (
                  <option key={w.id} value={w.id}>{w.name}</option>
                ))}
                <option value={NEW_WS}>Novo projeto…</option>
              </select>
              {workspaceId === NEW_WS && (
                <>
                  <label className="sr-only" htmlFor="wsname">Nome do projeto novo</label>
                  <input id="wsname" className="input" value={newWsName} onChange={(e) => setNewWsName(e.target.value)} placeholder="Ex.: Pagamentos" autoFocus />
                  <span className="hint">A pasta acima vira a pasta do projeto.</span>
                </>
              )}
            </div>
            <div className="field">
              <label className="label" htmlFor="name">Nome <span className="muted">(opcional)</span></label>
              <input id="name" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Retry do webhook" />
            </div>
          </div>

          <div className="field">
            <label className={'check' + (canIsolate ? '' : ' disabled')}>
              <input type="checkbox" checked={isolate && canIsolate} disabled={!canIsolate} onChange={(e) => setIsolate(e.target.checked)} />
              <span>
                Isolar em worktree
                <span className="hint">
                  {canIsolate
                    ? `Cópia de trabalho separada do repositório. Seu checkout não muda. Um branch novo sai de ${folder!.repo!.branch || 'HEAD'}; um que já existe (aqui ou no origin) abre nele.`
                    : 'Só para pastas dentro de um repositório git.'}
                </span>
              </span>
            </label>
            {isolate && canIsolate && (
              <>
                <label className="sr-only" htmlFor="branch">Branch</label>
                <input id="branch" className="input mono" list="branch-list" value={branch} onChange={(e) => setBranch(e.target.value)} placeholder="Branch (vazio: torre/<nome>)" />
                <datalist id="branch-list">
                  {known?.branches.map((b) => (
                    <option key={b.name} value={b.name}>{b.remote ? 'no origin' : ''}</option>
                  ))}
                </datalist>
                {!!known?.pulls.length && (
                  <div className="recent">
                    <span className="muted">Seus PRs abertos:</span>
                    {known.pulls.map((p) => (
                      <button type="button" key={p.url} className={'link' + (pull === p.number && branch === p.branch ? ' on' : '')} onClick={() => pickPull(p)} title={p.branch}>
                        #{p.number} {p.title.length > 40 ? p.title.slice(0, 39) + '…' : p.title}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>

          {modelAgent && (
            <div className="field">
              <span className="label">Modelo</span>
              <div className="chips" role="group" aria-label="Modelos">
                {[{ label: 'Padrão do shell', model: '' }, ...MODEL_PRESETS[modelAgent]].map((m) => (
                  <button type="button" key={m.label} className={'chip' + (model.trim() === m.model ? ' on' : '')} aria-pressed={model.trim() === m.model} onClick={() => setPicked(m.model)}>
                    {m.label}
                  </button>
                ))}
              </div>
              <div className="input-row">
                <label className="sr-only" htmlFor="model">Nome do modelo</label>
                <input id="model" className="input mono" value={model} onChange={(e) => setPicked(e.target.value)} placeholder={modelAgent === 'claude' ? 'Outro: nome completo, ex.: claude-opus-5-5' : 'Nome do modelo, ex.: gpt-5-codex'} />
                <button type="button" className={'btn' + (model.trim() === favorite ? ' on' : '')} aria-pressed={model.trim() === favorite} onClick={toggleFavorite} disabled={model.trim() === favorite && !favorite}>
                  {model.trim() === favorite && favorite ? 'Favorito' : 'Tornar favorito'}
                </button>
              </div>
              <span className={'hint' + (modelInCommand && model.trim() ? ' warn' : '')}>
                {modelInCommand && model.trim()
                  ? 'O comando já tem --model; ele vale mais que este campo.'
                  : favorite
                    ? `Favorito: ${favorite}. Já vem escolhido nas próximas sessões.`
                    : 'Sem favorito: as sessões usam o modelo que o agente já usa no seu shell.'}
              </span>
            </div>
          )}

          {agent && (
            <div className="field">
              <label className="label" htmlFor="msg">Primeira mensagem <span className="muted">(opcional)</span></label>
              <textarea id="msg" className="input" rows={3} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="O que você quer que ele faça" />
            </div>
          )}

          {error && <p className="error" role="alert">{error}</p>}
          <div className="actions">
            <button type="button" className="btn" onClick={onCancel}>Cancelar</button>
            <button type="submit" className="btn primary" disabled={busy} title="⌘Enter">{busy ? 'Iniciando…' : 'Iniciar sessão'}</button>
          </div>
        </div>

        <aside className="summary" aria-label="Resumo">
          <h2 className="section-title">Resumo</h2>
          <dl>
            <dt>Programa</dt>
            <dd className="mono">{program}</dd>
            {modelAgent && (
              <>
                <dt>Modelo</dt>
                <dd className={model.trim() && !modelInCommand ? 'mono' : ''}>{modelInCommand ? 'o do comando' : model.trim() || 'padrão do shell'}</dd>
              </>
            )}
            <dt>Pasta</dt>
            <dd className="mono">{isolate && canIsolate ? `worktree de ${shortPath(folder!.repo!.root)}` : cwd}</dd>
            <dt>Projeto</dt>
            <dd>{workspaceId === NEW_WS ? newWsName || 'novo' : ws?.name ?? 'nenhum'}</dd>
            <dt>Estado detectado por</dt>
            <dd>{/^\s*claude(\s|$)/.test(command) ? 'hooks do Claude e tela' : 'sinais do terminal e tela'}</dd>
            <dt>Sobrevive a reinício</dt>
            <dd>Sim, via tmux</dd>
          </dl>
        </aside>
      </form>
    </div>
  );
}

const AGENT_NAMES: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', agy: 'Antigravity', gemini: 'Gemini', aider: 'Aider', opencode: 'opencode', 'cursor-agent': 'Cursor', amp: 'Amp', goose: 'Goose' };

function stateLabel(s: SessionInfo): string {
  switch (s.state) {
    case 'working':
      return 'Trabalhando';
    case 'waiting':
      return s.waitReason === 'turn' ? 'Sua vez' : 'Esperando você';
    case 'idle':
      return 'Parada';
    case 'done':
      return s.exitCode === 0 ? 'Pronta' : 'Encerrada';
    case 'failed':
      return `Falhou (${s.exitCode})`;
  }
}

function programLabel(s: SessionInfo): string {
  if (s.agent) return AGENT_NAMES[s.agent] ?? s.agent;
  return s.command || 'Terminal';
}

function pastWhere(p: PastSession): string {
  const program = p.agent ? AGENT_NAMES[p.agent] ?? p.agent : p.command || 'Terminal';
  return `${program}, ${p.branch ? `⎇ ${p.branch}` : shortPath(p.cwd)}`;
}

function where(s: SessionInfo): string {
  return `${programLabel(s)}, ${s.worktree ? `⎇ ${s.worktree.branch}` : shortPath(s.cwd)}`;
}

/** What marks a session in lists: an agent's or command's state dot, a prompt sign for a plain terminal. */
function KindMark({ s }: { s: SessionInfo }) {
  if (s.kind === 'shell') {
    return (
      <span className="kind-shell" aria-hidden="true">
        ›_
      </span>
    );
  }
  // A known agent shows its mark, with its state as a small dot on the corner.
  if (s.kind === 'agent' && hasLogo(s.agent)) {
    return (
      <span className="agent-mark" aria-hidden="true">
        <AgentLogo agent={s.agent!} />
        <span className={'dot ' + s.state} />
      </span>
    );
  }
  return <span className={'dot ' + s.state + (s.kind === 'agent' ? ' agent' : '')} aria-hidden="true" />;
}

/** Sessions by workspace, in workspace order; those without one last. */
/** Sessions by workspace, then those in none. `keepNone` shows that last group even when empty (a place to drop). */
function groupSessions(sessions: SessionInfo[], workspaces: Workspace[], keepNone = false): { ws: Workspace | null; items: SessionInfo[] }[] {
  const groups: { ws: Workspace | null; items: SessionInfo[] }[] = workspaces.map((ws) => ({ ws, items: sessions.filter((s) => s.workspaceId === ws.id) }));
  const known = new Set(workspaces.map((w) => w.id));
  const rest = sessions.filter((s) => !s.workspaceId || !known.has(s.workspaceId));
  if (rest.length || !workspaces.length || keepNone) groups.push({ ws: null, items: rest });
  return groups;
}

function ago(now: number, then: number, suffix = true): string {
  const s = Math.max(0, Math.round((now - then) / 1000));
  if (s < 10) return 'agora';
  const v = s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min` : s < 86400 ? `${Math.floor(s / 3600)} h` : `${Math.floor(s / 86400)} d`;
  return suffix ? `há ${v}` : v;
}

function shortPath(p: string): string {
  const home = /^\/Users\/[^/]+/.exec(p)?.[0];
  return home ? '~' + p.slice(home.length) : p;
}

function IconButton({ icon, label, onClick, on, disabled, badge, className }: {
  icon: IconName;
  label: string;
  onClick: () => void;
  on?: boolean;
  disabled?: boolean;
  badge?: number;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={'icon-btn' + (on ? ' on' : '') + (className ? ' ' + className : '')}
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      aria-pressed={on === undefined ? undefined : on}
    >
      <Icon name={icon} />
      {badge ? <span className="icon-badge">{badge}</span> : null}
    </button>
  );
}

/** What a tab shows: its mark, name and a hint on hover. */
function tabInfo(t: Tab, byId: Map<string, SessionInfo>, wsById: Map<string, Workspace>): { label: string; title: string; mark: ReactNode; extra: string } {
  switch (t.kind) {
    case 'overview':
      return { label: 'Visão geral', title: 'Visão geral', mark: <Icon name="overview" />, extra: '' };
    case 'pulls':
      return { label: 'Pull requests', title: 'Pull requests', mark: <Icon name="pr" />, extra: '' };
    case 'usage':
      return { label: 'Uso', title: 'Uso', mark: <Icon name="usage" />, extra: '' };
    case 'new':
      return { label: 'Nova sessão', title: 'Nova sessão', mark: <Icon name="plus" />, extra: '' };
    case 'project': {
      const ws = wsById.get(t.project);
      return { label: ws?.name ?? 'Projeto', title: ws ? `${ws.name} · ${shortPath(ws.root)}` : 'Projeto', mark: <span className="ws-mark" style={{ background: ws?.color ?? 'transparent' }} aria-hidden="true" />, extra: '' };
    }
    case 'file': {
      const name = t.path.slice(t.path.lastIndexOf('/') + 1);
      return { label: name, title: t.path + (t.diff ? ' · alterações' : ''), mark: <Icon name="file" />, extra: '' };
    }
    case 'session': {
      // Named after the session it was opened for (the first terminal), not the shell split beside it.
      const ids = leaves(t.layout.root);
      const n = ids.length;
      const s = byId.get(ids[0] ?? '');
      if (!s) return { label: '…', title: 'Sessão', mark: null, extra: '' };
      return { label: s.name, title: `${s.name}${s.kind !== 'shell' ? ' · ' + stateLabel(s) : ''} · ${where(s)} · duplo clique renomeia`, mark: <KindMark s={s} />, extra: n > 1 ? `+${n - 1}` : '' };
    }
  }
}

/**
 * The tabs across the top, with the active tab's actions on the right. Drag to reorder, or onto a
 * terminal to join it (held over a session tab, that tab opens); middle click closes.
 */
function TabBar({ tabs, byId, wsById, renaming, setRenaming, onPick, onClose, onMove, onNew, actions, drag, setDrag }: {
  tabs: Tabs;
  byId: Map<string, SessionInfo>;
  wsById: Map<string, Workspace>;
  renaming: string | null;
  setRenaming: (id: string | null) => void;
  onPick: (id: string) => void;
  onClose: (id: string) => void;
  onMove: (id: string, before: string | null) => void;
  onNew: () => void;
  actions: ReactNode;
  /** The tab being dragged: onto another tab to reorder, or onto a terminal to join it. */
  drag: string | null;
  setDrag: (id: string | null) => void;
}) {
  /** Where the dragged tab would land: before this tab, or after it (the pointer's half). */
  const [dropAt, setDropAt] = useState<{ id: string; after: boolean } | null>(null);
  // Held over a session tab while dragging a session tab: that tab opens, to drop onto its terminals.
  const hover = useRef<{ id: string; timer: number } | null>(null);
  const stopHover = () => {
    if (hover.current) clearTimeout(hover.current.timer);
    hover.current = null;
  };
  const end = () => {
    stopHover();
    setDrag(null);
    setDropAt(null);
  };
  useEffect(() => stopHover, []);
  const ids = tabs.list.map((t) => t.id);
  const dragKind = tabs.list.find((t) => t.id === drag)?.kind;
  return (
    <div className="tabbar">
      <div className="tabs" role="tablist" aria-label="Abas">
        {tabs.list.map((t) => {
          const info = tabInfo(t, byId, wsById);
          const on = t.id === tabs.active;
          const session = t.kind === 'session' ? byId.get(leaves(t.layout.root)[0] ?? '') : undefined;
          return (
            <div
              key={t.id}
              className={
                'tab' + (on ? ' on' : '') + (drag === t.id ? ' dragging' : '') +
                (dropAt?.id === t.id && drag !== t.id ? (dropAt.after ? ' drop-after' : ' drop-before') : '')
              }
              draggable={renaming !== t.id}
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', info.label);
                setDrag(t.id);
              }}
              onDragEnd={end}
              onDragOver={(e) => {
                if (!drag) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                const r = e.currentTarget.getBoundingClientRect();
                const after = e.clientX > r.left + r.width / 2;
                if (dropAt?.id !== t.id || dropAt.after !== after) setDropAt({ id: t.id, after });
                if (dragKind === 'session' && t.kind === 'session' && !on && drag !== t.id && hover.current?.id !== t.id) {
                  stopHover();
                  hover.current = { id: t.id, timer: window.setTimeout(() => onPick(t.id), 600) };
                }
              }}
              onDragLeave={(e) => {
                if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                if (hover.current?.id === t.id) stopHover();
                setDropAt((d) => (d?.id === t.id ? null : d));
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (drag && drag !== t.id) {
                  const r = e.currentTarget.getBoundingClientRect();
                  const after = e.clientX > r.left + r.width / 2;
                  const i = ids.indexOf(t.id);
                  const before = after ? ids.slice(i + 1).find((x) => x !== drag) ?? null : t.id;
                  onMove(drag, before);
                }
                end();
              }}
              onAuxClick={(e) => {
                if (e.button === 1) onClose(t.id);
              }}
            >
              {renaming === t.id && session ? (
                <TabRename session={session} onDone={() => setRenaming(null)} />
              ) : (
                <button className="tab-btn" role="tab" aria-selected={on} draggable={renaming !== t.id} title={info.title} onClick={() => onPick(t.id)} onDoubleClick={() => session && setRenaming(t.id)}>
                  {info.mark}
                  <span className="tab-label">{info.label}</span>
                  {info.extra && <span className="tab-extra">{info.extra}</span>}
                </button>
              )}
              <button className="tab-x" title={`Fechar aba (${MOD}W)`} aria-label={`Fechar ${info.label}`} onClick={() => onClose(t.id)}>
                <Icon name="close" size={12} />
              </button>
            </div>
          );
        })}
      </div>
      <IconButton icon="plus" label={`Nova sessão (${MOD}N)`} onClick={onNew} />
      <span className="spacer" />
      <div className="tabbar-actions">{actions}</div>
    </div>
  );
}

/** Renaming a session in its tab: Enter saves, Esc cancels, empty follows the agent or the folder again. */
function TabRename({ session: s, onDone }: { session: SessionInfo; onDone: () => void }) {
  const [value, setValue] = useState(s.autoName ? '' : s.name);
  const cancelled = useRef(false);
  const save = () => {
    onDone();
    if (cancelled.current) return;
    const name = value.replace(/\s+/g, ' ').trim();
    if (name === (s.autoName ? '' : s.name)) return;
    api.update(s.id, { name }).catch((err: Error) => toast(err.message, 'error'));
  };
  return (
    <form
      className="tab-rename"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <label className="sr-only" htmlFor={'tab-name-' + s.id}>Nome da sessão</label>
      <input
        id={'tab-name-' + s.id}
        className="input"
        value={value}
        maxLength={80}
        autoFocus
        placeholder={s.kind === 'agent' ? 'Vazio: nome da conversa' : 'Vazio: nome da pasta'}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            cancelled.current = true;
            onDone();
          }
        }}
        onBlur={save}
      />
    </form>
  );
}

/** A session tab's actions: split, editor, and the rest in a menu with what the session is running. */
function SessionActions({ session, workspace, workspaces, canSplit, onSplit, onRename }: {
  session: SessionInfo;
  workspace: Workspace | null;
  workspaces: Workspace[];
  canSplit: boolean;
  onSplit: (dir: Dir) => void;
  onRename: () => void;
}) {
  const [menu, setMenu] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const exited = session.status === 'exited';
  useEffect(() => setMenu(false), [session.id]);
  useEffect(() => {
    if (!menu) return;
    const down = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setMenu(false);
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(false);
    window.addEventListener('mousedown', down);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('mousedown', down);
      window.removeEventListener('keydown', key);
    };
  }, [menu]);
  return (
    <>
      {session.resumable && <ResumeButton session={session} className="btn small primary" />}
      <IconButton icon="splitV" label={`Shell novo ao lado (${MOD}D)`} disabled={!canSplit} onClick={() => onSplit('v')} />
      <IconButton icon="splitH" label={`Shell novo embaixo (${MOD}⇧D)`} disabled={!canSplit} onClick={() => onSplit('h')} />
      <IconButton icon="code" label="Abrir a pasta no editor de código (escolha qual em Configurações › Mac)" onClick={() => openInEditor(session.id)} />
      <div className="menu-wrap" ref={box}>
        <IconButton icon="more" label="Mais" on={menu} onClick={() => setMenu((m) => !m)} />
        {menu && (
          <div className="menu" role="menu" aria-label={`Sessão ${session.name}`}>
            <div className="menu-info">
              {session.kind !== 'shell' && <span className={'pill ' + session.state}>{stateLabel(session)}</span>}
              <span className="mono muted" title={session.command}>{programLabel(session)}</span>
              <UsageChip session={session} />
              <ContextChip session={session} />
            </div>
            <div className="menu-info">
              {session.worktree ? (
                <span className="mono muted" title={`Worktree em ${session.cwd}`}>⎇ {session.worktree.branch}</span>
              ) : (
                <span className="mono muted" title={session.folder}>{shortPath(session.folder)}</span>
              )}
            </div>
            <LimitNote s={session} compact />
            <div className="menu-sep" />
            <button
              className="menu-item"
              role="menuitem"
              onClick={() => {
                setMenu(false);
                onRename();
              }}
            >
              Renomear <span className="menu-key">duplo clique na aba</span>
            </button>
            {workspaces.length > 0 && (
              <div className="menu-item static">
                Projeto
                <WorkspacePicker session={session} workspace={workspace} workspaces={workspaces} />
              </div>
            )}
            <div className="menu-sep" />
            <RemoveButton session={session} label={exited ? 'Remover sessão' : 'Encerrar sessão'} className={'menu-item' + (exited ? '' : ' danger')} />
          </div>
        )}
      </div>
    </>
  );
}

/** A file tab's actions: the file or what the session changed in it, and the editor. */
function FileActions({ tab, changes, onDiff }: { tab: FileTab; changes: Changes; onDiff: (diff: boolean) => void }) {
  const changed = tab.session ? changes.res?.files.find((f) => f.path === tab.path) : undefined;
  return (
    <>
      {changed && (
        <div className="seg" role="group" aria-label="Mostrar">
          <button className={tab.diff ? '' : 'on'} aria-pressed={!tab.diff} onClick={() => onDiff(false)}>Arquivo</button>
          <button className={tab.diff ? 'on' : ''} aria-pressed={tab.diff} onClick={() => onDiff(true)}>Alterações</button>
        </div>
      )}
      {tab.session && <IconButton icon="code" label="Abrir no editor de código" onClick={() => openInEditor(tab.session!, changed && changed.op !== 'deleted' ? tab.path : undefined)} />}
    </>
  );
}

function FileTabView({ tab, session, changes }: { tab: FileTab; session: SessionInfo | null; changes: Changes }) {
  const changed = session ? changes.res?.files.find((f) => f.path === tab.path) : undefined;
  const src: TreeSource = tab.session ? { session: tab.session } : { project: tab.project ?? '' };
  return (
    <div className="file-tab">
      {tab.diff && changed && session ? (
        <DiffView session={session} file={changed} />
      ) : changed?.op === 'deleted' ? (
        <p className="muted file-msg">Arquivo removido. Veja em Alterações o que ele tinha.</p>
      ) : (
        <FileView src={src} path={tab.path} />
      )}
    </div>
  );
}

/** The panel on the right: the project's files, what the session changed, its timeline and its queue. */
function ProjectPanel({ mode, setMode, onHide, session, project, changes, selected, onOpenFile }: {
  mode: PanelMode;
  setMode: (m: PanelMode) => void;
  onHide: () => void;
  session: SessionInfo | null;
  project: Workspace | null;
  changes: Changes;
  selected: string | null;
  onOpenFile: (path: string, diff: boolean) => void;
}) {
  const agent = session?.kind === 'agent' && session.status !== 'exited';
  const m: PanelMode = (mode !== 'tree' && !session) || (mode === 'queue' && !agent) ? 'tree' : mode;
  const src: TreeSource | null = session ? { session: session.id } : project ? { project: project.id } : null;
  const mine = changes.res?.files.filter((f) => !f.before) ?? [];
  const marks = useMemo(() => marksOf(changes.res?.files ?? []), [changes.res]);
  const branch = session?.worktree?.branch ?? (changes.res?.branch && changes.res.branch !== 'HEAD' ? changes.res.branch : null);
  const where = branch ? '⎇ ' + branch : session ? shortPath(session.folder) : project ? shortPath(project.root) : '';
  return (
    <aside className="project-panel" aria-label="Painel do projeto">
      <div className="panel-head">
        <IconButton icon="folder" label="Arquivos do projeto" on={m === 'tree'} onClick={() => setMode('tree')} />
        {session && <IconButton icon="changes" label="O que a sessão mudou" on={m === 'changes'} badge={mine.length || undefined} onClick={() => setMode('changes')} />}
        {session && <IconButton icon="clock" label="Linha do tempo" on={m === 'timeline'} onClick={() => setMode('timeline')} />}
        {agent && <IconButton icon="queue" label="Fila: mensagens para mandar quando o agente terminar" on={m === 'queue'} badge={session.queue.length || undefined} onClick={() => setMode('queue')} />}
        <span className="spacer" />
        {where && (
          <span className="panel-where mono" title={project ? `${project.name} · ${where}` : where}>
            {project && <span className="ws-mark" style={{ background: project.color }} aria-hidden="true" />}
            {where}
          </span>
        )}
        <IconButton icon="panel" label={`Esconder o painel (${MOD}E)`} onClick={onHide} />
      </div>
      <div className="panel-body">
        {!src && <p className="muted panel-note">Abra uma sessão ou um projeto para ver os arquivos aqui.</p>}
        {src && m === 'tree' && <FileTree src={src} marks={marks} selected={selected} onOpen={(p) => onOpenFile(p, false)} />}
        {session && m === 'changes' && <FilesPanel session={session} changes={changes} selected={selected} onSelect={(f) => onOpenFile(f.path, true)} />}
        {session && m === 'timeline' && <Timeline session={session} />}
        {session && agent && m === 'queue' && <QueuePanel session={session} />}
      </div>
    </aside>
  );
}
