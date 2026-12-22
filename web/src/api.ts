import { useEffect, useRef, useState } from 'react';
import { getSettings, setSettings } from './prefs.ts';
import { setPlan } from './plan.ts';
import type {
  BranchesResponse,
  DirListing,
  FileText,
  EditorsResponse,
  QueuedMessage,
  Settings,
  UsageReport,
  CreateSessionRequest,
  EventsClientMessage,
  EventsServerMessage,
  FileDiff,
  FilesResponse,
  FolderInfo,
  Notice,
  PastSession,
  ReplyRequest,
  UpdateSessionRequest,
  SessionInfo,
  TimelineEvent,
  PullsStatus, UpdateInfo, UpdateWorkspaceRequest, Workspace,
} from '../../shared/src/protocol.ts';
import { m } from '../../shared/src/i18n/index.ts';

/** Window event that opens the new version's notes (from a notice or the app's menu). */
export const OPEN_UPDATE = 'atalaia:update';

/** Where the file tree reads from: a session's folder or a project's root. */
export type TreeSource = { session: string } | { project: string };
const treeBase = (src: TreeSource) => ('session' in src ? `/api/sessions/${src.session}` : `/api/workspaces/${src.project}`);

export type Connection = 'connecting' | 'open' | 'closed' | 'unauthorized';

export function wsUrl(path: string): string {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}${path}`;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) throw Object.assign(new Error(data.error || m.api.error(res.status)), { status: res.status });
  return data;
}

export const api = {
  /** Change some settings; every open page gets the new ones on its events socket. */
  saveSettings: (patch: Partial<Settings>) => {
    // Shown at once; the daemon's answer (what it kept) follows.
    setSettings({ ...getSettings(), ...patch });
    return call<Settings>('PATCH', '/api/settings', patch).then((s) => (setSettings(s), s));
  },
  create: (req: CreateSessionRequest) => call<{ session: SessionInfo }>('POST', '/api/sessions', req).then((r) => r.session),
  kill: (id: string, removeWorktree = false) =>
    call<{ worktreeKept: string | null }>('DELETE', `/api/sessions/${id}${removeWorktree ? '?worktree=remove' : ''}`),
  /** These sessions, in this order (the others keep their places). */
  reorder: (ids: string[]) => call<void>('POST', '/api/sessions/order', { ids }),
  update: (id: string, req: UpdateSessionRequest) => call<{ session: SessionInfo }>('PATCH', `/api/sessions/${id}`, req).then((r) => r.session),
  /** Opens the Mac's folder dialog; null when you cancel. */
  pickFolder: (start: string) => call<{ path: string | null }>('POST', '/api/pick-folder', { start }).then((r) => r.path),
  usage: () => call<UsageReport>('GET', '/api/usage'),
  /** Start Claude again in an ended session, in its conversation. */
  dismiss: (id: string) => call<{ session: SessionInfo }>('POST', `/api/sessions/${id}/dismiss`).then((r) => r.session),
  /** Bring back a removed session as a new one (its Claude conversation reopened, if it had one). */
  restore: (id: string) => call<{ session: SessionInfo }>('POST', `/api/sessions/${id}/restore`).then((r) => r.session),
  resume: (id: string) => call<{ session: SessionInfo }>('POST', `/api/sessions/${id}/resume`).then((r) => r.session),
  reply: (id: string, req: ReplyRequest) => call<void>('POST', `/api/sessions/${id}/reply`, req),
  logout: () => call<void>('POST', '/api/logout'),
  files: (id: string) => call<FilesResponse>('GET', `/api/sessions/${id}/files`),
  diff: (id: string, path: string) => call<FileDiff>('GET', `/api/sessions/${id}/diff?path=${encodeURIComponent(path)}`),
  /** A project's folder or file, read through a session (its folder) or a project (its root). */
  tree: (src: TreeSource, path: string) => call<DirListing>('GET', `${treeBase(src)}/tree?path=${encodeURIComponent(path)}`),
  readFile: (src: TreeSource, path: string) => call<FileText>('GET', `${treeBase(src)}/file?path=${encodeURIComponent(path)}`),
  /** Save an edited file; fails with status 409 if it changed on disk since `version`. */
  saveFile: (src: TreeSource, path: string, text: string, version: string) => call<FileText>('PUT', `${treeBase(src)}/file`, { path, text, version }),
  timeline: (id: string) => call<{ events: TimelineEvent[] }>('GET', `/api/sessions/${id}/timeline`).then((r) => r.events),
  folder: (path: string) => call<FolderInfo>('GET', `/api/folder?path=${encodeURIComponent(path)}`),
  folders: (path: string) => call<{ folders: string[] }>('GET', `/api/folders?path=${encodeURIComponent(path)}`).then((r) => r.folders),
  paths: (id: string, text: string) => call<{ paths: { start: number; end: number; path: string }[] }>('POST', `/api/sessions/${id}/paths`, { text }).then((r) => r.paths),
  editors: () => call<EditorsResponse>('GET', '/api/editors'),
  setContinue: (id: string, on: boolean) => call<{ session: SessionInfo }>('POST', `/api/sessions/${id}/continue`, { on }),
  openInEditor: (id: string, path?: string, line?: number) => call<{ opened: string[] }>('POST', `/api/sessions/${id}/editor`, { path, line }),
  openPath: (path: string) => call<{ opened: string[] }>('POST', '/api/open', { path }),
  enqueue: (id: string, text: string) => call<{ queue: QueuedMessage[] }>('POST', `/api/sessions/${id}/queue`, { text }),
  dequeue: (id: string, messageId: number) => call<{ queue: QueuedMessage[] }>('DELETE', `/api/sessions/${id}/queue/${messageId}`),
  branches: (path: string) => call<BranchesResponse>('GET', `/api/branches?path=${encodeURIComponent(path)}`),
  createWorkspace: (name: string, root: string) => call<{ workspace: Workspace }>('POST', '/api/workspaces', { name, root }).then((r) => r.workspace),
  removeWorkspace: (id: string) => call<void>('DELETE', `/api/workspaces/${id}`),
  pullsStatus: () => call<PullsStatus>('GET', '/api/pulls'),
  refreshPulls: () => call<PullsStatus>('POST', '/api/pulls/refresh'),
  updateInfo: () => call<UpdateInfo>('GET', '/api/update'),
  checkUpdate: () => call<UpdateInfo>('POST', '/api/update/check'),
  updateWorkspace: (id: string, req: UpdateWorkspaceRequest) => call<{ workspace: Workspace }>('PATCH', `/api/workspaces/${id}`, req).then((r) => r.workspace),
};

/** Re-render every `ms` so relative times stay current. */
export function useNow(ms = 10_000): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(t);
  }, [ms]);
  return now;
}

export type NotifyPermission = NotificationPermission | 'unsupported';

/** The app's notices answer through here: an option picked, or a reply typed, in the notice itself. */
if (typeof window !== 'undefined') {
  (window as { __atalaiaAnswer?: (raw: string) => void }).__atalaiaAnswer = (raw) => {
    const a = JSON.parse(raw) as { session: string; option?: number; label?: string; text?: string };
    const req: ReplyRequest = a.text !== undefined ? { text: a.text } : { option: Number(a.option), label: String(a.label) };
    api.reply(a.session, req).catch((err: Error) => {
      // You are not looking at the page: say so where you are, in a notice that opens the session.
      if ('Notification' in window) new Notification(m.api.replyFailed, { body: err.message, tag: a.session });
    });
  };
}

const notifyPermission = (): NotifyPermission => ('Notification' in window ? Notification.permission : 'unsupported');

/**
 * Live session list over /ws/events, reconnecting while the daemon restarts.
 * When this page may show system notifications it tells the daemon, which then sends notices here
 * instead of showing them through macOS; clicking one opens the session.
 */
export function useSessions(onOpen: (id: string) => void): {
  sessions: SessionInfo[];
  workspaces: Workspace[];
  recentFolders: string[];
  /** Sessions you removed, newest first. */
  past: PastSession[];
  connection: Connection;
  permission: NotifyPermission;
  askPermission: () => void;
  update: UpdateInfo | null;
  setUpdate: (u: UpdateInfo) => void;
} {
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [recentFolders, setRecentFolders] = useState<string[]>([]);
  const [past, setPast] = useState<PastSession[]>([]);
  /** Whether a newer release exists, as the daemon last found (pushed when it changes). */
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [connection, setConnection] = useState<Connection>('connecting');
  const [permission, setPermission] = useState<NotifyPermission>(notifyPermission);
  const wsRef = useRef<WebSocket | null>(null);
  const openRef = useRef(onOpen);
  openRef.current = onOpen;

  const announce = () => {
    const ws = wsRef.current;
    const msg: EventsClientMessage = { t: 'notifications', enabled: notifyPermission() === 'granted' };
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  };

  const askPermission = () => {
    if (!('Notification' in window)) return;
    void Notification.requestPermission().then((p) => {
      setPermission(p);
      announce();
    });
  };

  const show = (n: Notice) => {
    // While you are looking at this page it already shows what changed.
    if (document.visibilityState === 'visible' && document.hasFocus()) return;
    if (notifyPermission() !== 'granted') return;
    // In the app the notice can carry the question's options and a reply field (data, read by its bridge).
    // A pull request notice: buttons to open its session or its page on GitHub.
    const answer =
      n.options?.length || n.canReply || n.link ? { session: n.sessionId, options: n.options ?? [], reply: !!n.canReply, ...(n.link ? { link: n.link } : {}) } : undefined;
    // One notice per session (the newest replaces the last); a pull request's has its own.
    const tag = n.link ? `${n.sessionId}:${n.link}` : n.sessionId;
    const note = new Notification(n.title, { body: n.body, tag, silent: true, data: answer }); // the daemon plays Torre's own sound
    note.onclick = () => {
      window.focus();
      // A notice about Atalaia itself (a new version) opens what changed; the others, their session.
      if (n.sessionId) openRef.current(n.sessionId);
      else window.dispatchEvent(new Event(OPEN_UPDATE));
      note.close();
    };
  };

  useEffect(() => {
    let ws: WebSocket | null = null;
    let retry: number | undefined;
    let delay = 500;
    let stopped = false;

    const connect = async () => {
      // A WebSocket refused at the door gives no status, so ask over HTTP first.
      const probe = await fetch('/api/sessions', { credentials: 'same-origin' }).catch(() => null);
      if (stopped) return;
      if (probe?.status === 401) {
        setConnection('unauthorized');
        return;
      }
      ws = new WebSocket(wsUrl('/ws/events'));
      wsRef.current = ws;
      ws.onopen = () => {
        delay = 500;
        announce();
      };
      ws.onmessage = (ev) => {
        const msg = JSON.parse(String(ev.data)) as EventsServerMessage;
        // "open" only once the list is here, so nothing reads an empty list as "every session is gone".
        if (msg.t === 'sessions') {
          setSessions(msg.sessions);
          setConnection('open');
        }
        else if (msg.t === 'workspaces') {
          setWorkspaces(msg.workspaces);
          setRecentFolders(msg.recentFolders);
        }
        else if (msg.t === 'past') setPast(msg.sessions);
        else if (msg.t === 'notify') show(msg);
        else if (msg.t === 'update') setUpdate(msg.update);
        else if (msg.t === 'settings') setSettings(msg.settings);
        else if (msg.t === 'plan') setPlan(msg.plan);
      };
      ws.onclose = () => {
        if (stopped) return;
        setConnection('closed');
        retry = window.setTimeout(connect, delay);
        delay = Math.min(delay * 2, 5000);
      };
    };
    void connect();
    return () => {
      stopped = true;
      window.clearTimeout(retry);
      ws?.close();
    };
  }, []);

  return { sessions, workspaces, recentFolders, past, connection, permission, askPermission, update, setUpdate };
}
