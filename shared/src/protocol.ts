// Types shared by the daemon and the web app. Type-only: nothing here exists at runtime.

export type SessionStatus = 'running' | 'exited';

/**
 * What a session is doing, as the overview shows it.
 * working: output is coming. idle: quiet. waiting: the program asked for you (bell or notification).
 * done / failed: the program ended (failed = non-zero exit code).
 */
export type SessionState = 'working' | 'idle' | 'waiting' | 'done' | 'failed';

export interface SessionInfo {
  id: string;
  /** What to call it: the name you gave it, else the agent's own title for the conversation, else the folder. */
  name: string;
  /** The name follows the agent's title or the folder (you never named it, or cleared the name). */
  autoName: boolean;
  /**
   * agent: an AI agent runs in it now (started as one, or you ran it in a shell).
   * command: it runs a command you gave (a build, a server); it ends, and how it ended matters.
   * shell: a plain terminal you work in; no state to follow, no notices.
   */
  kind: 'agent' | 'command' | 'shell';
  /** Which agent, when kind is agent: 'claude', 'codex'… */
  agent: string | null;
  /** Claude conversations sent to the background from this session (← or /bg in Claude Code). */
  conversations: Conversation[];
  /** Subagents and background commands its Claude has running now. */
  tasks: AgentTask[];
  /** Its Claude conversation's last message from you and the last text Claude wrote after it. Null without one. */
  said: { ask: Said | null; reply: Said | null } | null;
  /**
   * Its Claude hit a usage limit and stopped there: Claude Code's message, when the limit renews (null:
   * unknown), and when Atalaia sends "continue" on its own (null: it will not).
   */
  limit: { text: string; resetsAt: number | null; continueAt: number | null } | null;
  /** Messages for its agent, sent one at a time each time it finishes answering. */
  queue: QueuedMessage[];
  /** What its Claude conversations used: tokens and estimated cost at API prices. Null without any. */
  usage: { tokens: number; cost: number } | null;
  /** How full Claude's context is, as its status line last said (sessions Atalaia started Claude in). */
  context: { percent: number; used: number | null; size: number | null; at: number } | null;
  /** Ended, with a Claude conversation it can reopen where it stopped (claude --resume). */
  resumable: boolean;
  /** Times its program was started here (1, then 2 after a resume…): a new run means a new terminal. */
  runs: number;
  /** Your open pull requests from branches this session was on. */
  pulls: PullInfo[];
  /** The folder it started in (what "Arquivos" compares against). */
  cwd: string;
  /** The folder its program is in now: follows cd. */
  folder: string;
  command: string;
  createdAt: number;
  status: SessionStatus;
  exitCode: number | null;
  state: SessionState;
  /** When the session entered its current state (ms since epoch). */
  stateSince: number;
  /** Something happened (asked for you, stopped after work, ended) that you have not looked at yet. */
  unseen: boolean;
  /** Last line with words on the screen. */
  lastLine: string;
  /** What the program said when it asked for you, if anything. */
  notice: string | null;
  /** When waiting: 'ask' (a question or permission) or 'turn' (an agent finished and it is your move). */
  waitReason: 'ask' | 'turn' | null;
  /** When waiting on a question shown on screen: the question and the choices it offers. */
  prompt: { question: string; options: { label: string }[] } | null;
  workspaceId: string | null;
  /** Set when the session runs in its own git worktree. */
  worktree: { path: string; branch: string } | null;
}

/** A session you removed, that can be brought back (GET /api/sessions/past, POST /api/sessions/:id/restore). */
export interface PastSession {
  id: string;
  /** The name it showed when it went. */
  name: string;
  cwd: string;
  command: string;
  /** The agent that ran in it, if any. */
  agent: string | null;
  workspaceId: string | null;
  /** The worktree's branch, when it ran in one. */
  branch: string | null;
  createdAt: number;
  removedAt: number;
  /** It had a Claude conversation: bringing it back reopens it where it stopped (claude --resume). */
  resumable: boolean;
}

/** A version's part of CHANGELOG.md. */
export interface ReleaseNote {
  version: string;
  date: string | null;
  /** Markdown: "- " items and "### " headings. */
  body: string;
}

/** Whether a newer release exists (GET /api/update). */
export interface UpdateInfo {
  current: string;
  /** The newest release, when newer than current. */
  latest: string | null;
  /** What changed since current, newest first. */
  notes: ReleaseNote[];
  checkedAt: number | null;
  error: string | null;
}

/** Where a pull request's review stands: draft, waiting for review, approved or changes asked. */
export type PullReview = 'draft' | 'waiting' | 'approved' | 'changes';
/** Its checks (CI) as one: passing, failing, running, or none. */
export type PullChecks = 'pass' | 'fail' | 'pending' | null;

/** An open pull request of yours whose branch a session was on (from `gh pr list`). */
export interface PullInfo {
  number: number;
  title: string;
  url: string;
  /** owner/name */
  repo: string;
  branch: string;
  review: PullReview;
  checks: PullChecks;
  /** People or teams asked to review. */
  reviewers: string[];
  updatedAt: number;
}

/** GET /api/pulls: when pull requests were last looked up, and why not, if it failed. */
export interface PullsStatus {
  checkedAt: number | null;
  error: string | null;
}

/** One of Claude Code's own conversations, as `claude agents` reports it. */
/** Something Claude started that is still running: a subagent, or a command it left in the background. */
export interface AgentTask {
  id: string;
  kind: 'agent' | 'command';
  /** What it is doing, in Claude's words (the description it gave). */
  label: string;
  /** An agent's type (general-purpose, Explore…); a command's command line. */
  detail: string;
  startedAt: number;
  /** In the background (Claude goes on meanwhile), or the turn waits for it. */
  background: boolean;
}

export interface Conversation {
  id: string;
  name: string;
  state: SessionState;
}

/** A named group of sessions with a home folder, e.g. "Fábrica" or "Pagamentos". */
export interface Workspace {
  id: string;
  name: string;
  root: string;
  color: string;
  createdAt: number;
}

export interface CreateWorkspaceRequest {
  name: string;
  root: string;
}

export interface UpdateWorkspaceRequest {
  name?: string;
  /** #rrggbb */
  color?: string;
}

/** One line of a session's history. Terminal contents are never kept, only what happened. */
export interface TimelineEvent {
  at: number;
  kind: 'created' | 'working' | 'waiting' | 'turn' | 'answered' | 'message' | 'exited' | 'removed';
  text: string | null;
}

/** A file that changed since the session started. Paths are relative to FilesResponse.root. */
export interface FileChange {
  path: string;
  /** For a rename, the path it had before. */
  oldPath: string | null;
  op: 'added' | 'modified' | 'deleted' | 'renamed';
  /** Lines added and removed; null when unknown (binary, or a folder without git). */
  added: number | null;
  removed: number | null;
  /** Size now in bytes; null when deleted. */
  size: number | null;
  binary: boolean;
  /** Already changed (not committed) when the session started, so not necessarily the session's work. */
  before: boolean;
}

/**
 * What changed in a session's folder since it started.
 * git: compared with the commit checked out at the start (committed work included).
 * folder (no git): compared with the list of files at the start, and modification times.
 */
export interface FilesResponse {
  mode: 'git' | 'folder';
  root: string;
  since: number;
  /** git: short id of the commit compared with. */
  base: string | null;
  branch: string | null;
  files: FileChange[];
  /** The folder was too big to look at whole; the list may miss files. */
  truncated: boolean;
}

/** One file's change. diff: unified diff. text: content now (no earlier version to compare with). */
export interface FileDiff {
  path: string;
  kind: 'diff' | 'text' | 'binary' | 'deleted' | 'empty';
  text: string;
  /** Cut to the first part because it is big. */
  truncated: boolean;
  /** What the whole file was when read, to save it back; null when it cannot be edited here. */
  version?: string | null;
}

/** Saving a file edited in the page. */
export interface SaveFileRequest {
  path: string;
  text: string;
  /** The version it was read at: the save fails (409) if the file changed since. */
  version: string;
}

/** One entry of a project folder, for the file tree. */
export interface DirEntry {
  name: string;
  dir: boolean;
}

/** A folder of a project (a session's or a workspace's), one level. */
export interface DirListing {
  /** Relative to the project's root; '' is the root. */
  path: string;
  entries: DirEntry[];
  /** More entries than are listed. */
  truncated: boolean;
}

/** A project file to read in the page. */
export interface FileText {
  path: string;
  kind: 'text' | 'binary' | 'empty';
  text: string;
  /** Cut to the first part because it is big. */
  truncated: boolean;
  /** What the whole file was when read, to save it back; null when it cannot be edited here. */
  version?: string | null;
}

/** Saving a file edited in the page. */
export interface SaveFileRequest {
  path: string;
  text: string;
  /** The version it was read at: the save fails (409) if the file changed since. */
  version: string;
}

/** Answer to "is this folder in a git repository?", for the launcher's worktree option. */
export interface FolderInfo {
  exists: boolean;
  repo: { root: string; branch: string } | null;
}

/**
 * A quick answer from the overview. `option` picks a choice of the prompt; `label` must still match
 * it, so an answer meant for an old question is never typed into a new one.
 */
export type ReplyRequest = { text: string } | { option: number; label: string };

export interface CreateSessionRequest {
  name?: string;
  cwd: string;
  /** Empty means an interactive login shell. */
  command?: string;
  workspaceId?: string | null;
  /**
   * Run in a new git worktree of the folder's repository, on this branch (default torre/<name>).
   * A branch only on origin is fetched; `pull` is the pull request to fetch it from otherwise.
   * When the branch is already open in another folder, the session starts there instead.
   */
  worktree?: { branch?: string; pull?: number } | null;
  /** First message for an agent (claude, codex), passed on its command line. */
  message?: string;
  /** Modelo do agente (claude, codex), passado como --model. Vazio: o padrão do próprio agente. Ignorado se o comando já tem --model. */
  model?: string;
  /** Open beside this session: in the folder it is in now, and in its workspace. Overrides cwd. */
  beside?: string;
}

/** A message waiting to go to an agent when it finishes its turn. */
export interface QueuedMessage {
  id: number;
  text: string;
  at: number;
}

/** GET /api/branches?path=: a repository's branches, newest first, and your open pull requests there. */
export interface BranchesResponse {
  branches: { name: string; remote: boolean }[];
  pulls: { number: number; title: string; branch: string; url: string }[];
}

/** Rename a session (empty: follow the agent's title or the folder again) or move it to another workspace (null: no workspace). */
/** POST /api/sessions/order: these sessions, in the order you want them. */
export interface ReorderSessionsRequest {
  ids: string[];
}

export interface UpdateSessionRequest {
  name?: string;
  workspaceId?: string | null;
}

/** Messages the browser sends on /ws/term/:id (text frames). */
export type TermClientMessage =
  | { t: 'input'; data: string }
  | { t: 'resize'; cols: number; rows: number }
  /** Whether the person can see this terminal right now (tab visible and window focused). */
  | { t: 'visible'; value: boolean }
  /** Clear the screen and the scrollback, like ⌘K in Terminal. */
  | { t: 'clear' };

/**
 * Messages the daemon sends on /ws/term/:id.
 * Terminal output travels as binary frames (raw bytes); these are the text frames.
 */
export type TermServerMessage =
  | { t: 'exited'; code: number | null }
  | { t: 'error'; message: string };

/** Something worth interrupting you for. */
export interface Notice {
  /** Empty for a notice about Atalaia itself (a new version). */
  sessionId: string;
  title: string;
  body: string;
  kind: 'waiting' | 'turn' | 'stopped' | 'done' | 'failed' | 'update' | 'pull';
  /** For a pull request notice: its page on GitHub. */
  link?: string;
  /** The question's options, to answer from the notice itself (the app's notices). */
  options?: string[];
  /** It takes a typed reply: an agent finished its turn, or asks something without options. */
  canReply?: boolean;
}

/** Tokens and estimated cost (dollars, at API prices) of one thing: a day, a model, a session. */
export interface UsageRow {
  key: string;
  label: string;
  tokens: number;
  cost: number;
}

/** What Claude Code used in the last 30 days, from its transcripts. */
export interface UsageReport {
  totals: Record<'today' | 'week' | 'month', { tokens: number; cost: number }>;
  /** Oldest first, one per day, days with nothing included. */
  days: UsageRow[];
  models: UsageRow[];
  sessions: UsageRow[];
  workspaces: UsageRow[];
  /** Conversations that ran outside Atalaia, by project folder. */
  outside: UsageRow[];
  /** Tokens of models with no known price (left out of the cost). */
  unpricedTokens: number;
  /** The last usage limit Claude Code reported, if any in these days. */
  limit: { at: number; text: string } | null;
  plan: PlanStatus;
  updatedAt: number | null;
}

/** One of the plan's usage windows (5 hours, 7 days), as Claude Code last reported it. */
export interface PlanWindow {
  /** 0–100. */
  percent: number;
  /** When it renews (ms); null once that time has passed and Claude has not reported the new window yet. */
  resetsAt: number | null;
  /** What Claude used on this Mac since the window began (all conversations, estimated at API prices). */
  tokens: number;
  cost: number;
}

/** Where you stand against your plan's limits. Each Mac has its own: its own account and plan. */
export interface PlanStatus {
  /** When Claude Code last reported the limits, in a session Atalaia started; null if never. */
  at: number | null;
  /** Pro and Max plans: the 5-hour and weekly windows. */
  fiveHour: PlanWindow | null;
  week: PlanWindow | null;
  /** A spend limit your company's Claude gateway sets. */
  spend: { percent: number; resetsAt: number | null; usedUsd: number | null; limitUsd: number | null; period: string | null } | null;
  /** The monthly quota you set in Settings, against the estimated cost since it renewed. */
  quota: { usd: number; spent: number; tokens: number; since: number; renews: number } | null;
}

/** Your preferences, kept by the daemon so the app and every browser share them. */
export interface Settings {
  theme: 'dark' | 'light' | 'system';
  /** The language of the page, the daemon's texts and the app's menus. 'system': the Mac's (English unless it's Portuguese). */
  language: 'system' | 'en' | 'pt-BR';
  /** The terminal's text. */
  fontSize: number;
  fontFamily: string;
  lineHeight: number;
  cursorBlink: boolean;
  /** Lines a terminal keeps to scroll back through. */
  scrollback: number;
  /** Atalaia's own sounds on this Mac. */
  sound: boolean;
  /** Which notices to show: someone waits for you, a turn ended, a session stopped or ended, one failed. */
  notices: Record<'waiting' | 'turn' | 'done' | 'failed' | 'pull', boolean>;
  /** A monthly quota in dollars (Enterprise plans), renewing on that day of the month. null: none. */
  quota: { usd: number | null; day: number };
  /** Shortcuts you changed: action id → key combo ("alt+KeyT", "meta+shift+KeyD"). The rest keep their default. */
  keys: Record<string, string>;
  /** Modelo favorito de cada agente, já escolhido em Nova sessão. "": o padrão do agente no seu shell. */
  models: Record<ModelAgent, string>;
  /** Mantém o Mac acordado (caffeinate) enquanto o Atalaia roda. */
  keepAwake: boolean;
  /** O app do editor de código (caminho do .app). "": o primeiro instalado. */
  editor: string;
  /** Quando o Claude chega no limite de uso, manda "continue" sozinho depois que o limite renova. */
  autoContinue: boolean;
  /** Mensagens que você guardou para mandar aos agentes (⌘P). */
  prompts: SavedPrompt[];
}

export interface SavedPrompt {
  id: string;
  name: string;
  text: string;
}

/** How many prompts are kept, and how long each may be. */
export const PROMPTS_MAX = 100;
export const PROMPT_TEXT_MAX = 8000;

/** Something written in a conversation, and when (ms). */
export interface Said {
  text: string;
  at: number;
}

/** A code editor installed on this Mac. */
export interface EditorInfo {
  /** As the app is called: "Visual Studio Code", "Cursor", "Zed". */
  name: string;
  /** Where the app is (/Applications/Cursor.app). */
  app: string;
}

export interface EditorsResponse {
  editors: EditorInfo[];
  /** The one "Abrir no editor" uses now; null when none is installed. */
  current: EditorInfo | null;
}

export type ModelAgent = 'claude' | 'codex';

/** Nome de modelo aceito no --model: um alias (opus) ou um nome completo (claude-opus-5-5, sonnet[1m]). */
export const MODEL_NAME = /^[\w.:\/\[\]-]{1,80}$/;

export const DEFAULT_SETTINGS: Settings = {
  theme: 'dark',
  language: 'system',
  fontSize: 13,
  fontFamily: '"SF Mono", Menlo, Monaco, monospace',
  lineHeight: 1.2,
  cursorBlink: true,
  scrollback: 5000,
  sound: true,
  notices: { waiting: true, turn: true, done: true, failed: true, pull: true },
  quota: { usd: null, day: 1 },
  keys: {},
  models: { claude: '', codex: '' },
  keepAwake: false,
  editor: '',
  autoContinue: true,
  prompts: [],
};

/** Messages the daemon sends on /ws/events. */
export type EventsServerMessage =
  | { t: 'sessions'; sessions: SessionInfo[] }
  | { t: 'workspaces'; workspaces: Workspace[]; recentFolders: string[] }
  /** Sessions you removed, newest first; sent on connect and whenever one is removed or brought back. */
  | { t: 'past'; sessions: PastSession[] }
  | ({ t: 'notify' } & Notice)
  /** Whether a newer release exists; sent on connect and whenever that changes. */
  | { t: 'update'; update: UpdateInfo }
  /** Sent on connect and whenever they change (on this page or another). */
  | { t: 'settings'; settings: Settings }
  /** Sent on connect and whenever it changes. */
  | { t: 'plan'; plan: PlanStatus };

/** Messages the browser sends on /ws/events. */
export type EventsClientMessage =
  /** This page shows system notifications itself, so the daemon need not. */
  { t: 'notifications'; enabled: boolean };
