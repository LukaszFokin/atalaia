import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync, statSync } from 'node:fs';
import { realpath, rm, stat } from 'node:fs/promises';
import { homedir, hostname } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import type { AgentTask, Conversation, PullInfo, PullsStatus, CreateSessionRequest, UpdateSessionRequest, UpdateWorkspaceRequest, FileDiff, FilesResponse, Notice, PastSession, ReplyRequest, SessionInfo, TermServerMessage, TimelineEvent, UsageReport, Workspace, BranchesResponse, QueuedMessage, PlanStatus, Settings } from '../../shared/src/protocol.ts';
import { MODEL_NAME } from '../../shared/src/protocol.ts';
import { Changes, fallbackBaseline, takeBaseline, type Baseline, type Media } from './changes.ts';
import { addWorktree, branches, CheckedOutError, GitError, removeWorktree, repoInfo, slug } from './git.ts';
import type { Store } from './store.ts';
import { commandToRun } from './adapters.ts';
import { assign, readClaudeAgents } from './claude-agents.ts';
import { gitPlace, listPulls, matchPulls, pullNews, remoteRepo, repoOfPull } from './pulls.ts';
import { buildReport, UsageIndex } from './usage.ts';
import { limitResetsAt, planStatus, readLimits } from './plan.ts';
import { Transcripts } from './claude-transcripts.ts';
import { Activity, findPrompt, lastMeaningfulLine, type ActivityEvent, type ActivityTiming, type ScreenPrompt } from './activity.ts';
import { ControlClient } from './tmux/control.ts';
import { quoteArg, toHexKeys } from './tmux/escape.ts';
import { isNoServer, tmux, type TmuxOptions } from './tmux/server.ts';

/** One browser terminal watching a session. */
export interface Subscriber {
  sendBytes(bytes: Buffer): void;
  sendMessage(msg: TermServerMessage): void;
}

/** Timeline notes for the "continue" after a usage limit; CONTINUE_OFF is also how a refusal is remembered. */
const CONTINUE_OFF = 'Não vai continuar sozinho depois do limite';
const CONTINUE_ON = 'Vai continuar quando o limite renovar';
/** A limit that renewed longer ago than this when Atalaia first saw it gets no "continue" on its own. */
const CONTINUE_LATE = 3600_000;

/** The fixed facts about a session; state comes from Live. */
type BaseInfo = Pick<SessionInfo, 'id' | 'name' | 'cwd' | 'folder' | 'command' | 'createdAt' | 'status' | 'exitCode'>;

interface Live {
  info: BaseInfo;
  paneId: string | null;
  client: ControlClient | null;
  /** visible: the person can see this terminal now. */
  subs: Map<Subscriber, { ready: boolean; visible: boolean }>;
  activity: Activity;
  exitedAt: number;
  /** You did not name it: its name follows the agent's title, or the folder it is in, like a terminal tab. */
  autoName: boolean;
  /** The agent running in it now (foreground program, or the command it started with). */
  agent: string | null;
  /** The agent's own title for the conversation, from the terminal title it sets. */
  title: string | null;
  /** What `ps` said runs in the foreground, for a program tmux names only as node, env…: asked again when that changes. */
  fg: { current: string; agent: string | null; at: number } | null;
  /** Claude's name for the conversation in this pane (`claude agents`): better than the terminal title. */
  claudeTitle: string | null;
  conversations: Conversation[];
  /** GitHub branches this session's terminal has been on, as owner/name + "\n" + branch. */
  places: Set<string>;
  /** Ids of Claude conversations that ran here (kept in tmux, so they survive a daemon restart). */
  claudeIds: string[];
  /** The conversation its claude's hooks last spoke for (when `claude agents` does not list that claude). */
  hookClaude: string | null;
  /** The conversation of its own claude (not a background one), to resume after it ends. Kept in tmux. */
  resumeId: string | null;
  runs: number;
  usage: { tokens: number; cost: number } | null;
  /** The context's size, from the status line Atalaia gives Claude (raw @torre_status, and read). */
  statusRaw: string;
  context: SessionInfo['context'];
  /** When it joined the list here: a poll that asked tmux before then cannot see it yet. */
  addedAt: number;
  /** Messages for the agent, sent one per finished turn. */
  queue: QueuedMessage[];
  /** When the last queued message went: the agent has it, and the next waits for its turn to end. */
  queueSentAt: number;
  /** Subagents and background commands running now, in its Claude conversations. */
  tasks: AgentTask[];
  /** What was last said in its Claude conversation (SessionInfo.said). */
  said: SessionInfo['said'];
  /** A usage limit its Claude stopped at, and when "continue" goes on its own (SessionInfo.limit). */
  limit: { text: string; at: number; resetsAt: number | null } | null;
  continueAt: number | null;
  /** Your open pull requests from those branches. */
  pulls: PullInfo[];
  panePid: number | null;
  unseen: boolean;
  lastLine: string;
  /** Text of the screen (plus a little history) as of the last capture. Kept in memory only. */
  screen: string[];
  /** Question and choices on screen, if any. */
  prompt: ScreenPrompt | null;
  /** Time of the last agent hook applied (see adapters.ts). */
  hookAt: number;
  /** Output arrived since lastLine was read. */
  dirty: boolean;
  meta: { workspaceId: string | null; worktree: string | null; worktreeRoot: string | null; branch: string | null };
  /** Its place in the list: its creation time until you drag it somewhere else. */
  position: number;
  /** Last state written to the timeline. */
  recorded: string;
  /** What changed in its folder; made when first asked for (or at creation). */
  changes: Changes | null;
}

export const COLORS = ['#8b7cf6', '#38bdf8', '#fb7185', '#f59e0b', '#34d399', '#e879f9', '#a3e635', '#94a3b8'];

/** Programs that are AI agents: a session running one of them is followed (state, notices). */
const AGENTS = ['claude', 'codex', 'agy', 'gemini', 'aider', 'opencode', 'cursor-agent', 'amp', 'goose'];

/** The agent a command line starts, if any. */
export function agentOf(command: string): string | null {
  const word = /^\s*(?:\S*\/)?([\w.-]+)/.exec(command)?.[1] ?? '';
  return AGENTS.includes(word) ? word : null;
}

/** npm packages of agents whose name is not the agent's. */
const AGENT_PACKAGES: Record<string, string> = { 'claude-code': 'claude', 'gemini-cli': 'gemini', 'opencode-ai': 'opencode' };
/** Programs that run another one: the agent is in the words after them. */
const RUNNERS = /^(node|nodejs|bun|bunx|deno|npx|pnpx|pnpm|npm|yarn|env|python[\d.]*|uv|uvx|pipx|exec|x|dlx|run)$/;
/** Shells: nothing runs in the foreground, so there is no need to ask `ps`. */
export const SHELLS = new Set(['zsh', 'bash', 'sh', 'fish', 'dash', 'ksh', 'tcsh', 'csh', 'nu', 'login', 'tmux']);

/**
 * The agent a full command line runs, as `ps` shows it. tmux only knows the program's name, which
 * for an agent installed with npm is `node` (or `env`, from its #! line): the agent is in the script's path.
 */
export function agentInArgs(args: string): string | null {
  const words = args.trim().split(/\s+/).slice(0, 6);
  for (const w of words) {
    if (w.startsWith('-') || /^[A-Z_]+=/.test(w)) continue;
    const parts = w.split('/');
    const name = parts.at(-1)!.replace(/\.(c|m)?js$/, '');
    if (AGENTS.includes(name)) return name;
    // A package, run by npx or from node_modules: @anthropic-ai/claude-code, …/node_modules/@openai/codex/bin/codex.js
    for (let i = 0; i < parts.length; i++) {
      const pkg = parts[i]!.startsWith('@') ? parts[i + 1] : parts[i - 1] === 'node_modules' || i === 0 ? parts[i] : undefined;
      if (!pkg) continue;
      const bare = pkg.replace(/@.*$/, ''); // claude-code@latest
      if (AGENTS.includes(bare)) return bare;
      if (AGENT_PACKAGES[bare]) return AGENT_PACKAGES[bare]!;
    }
    if (!RUNNERS.test(name)) return null;
  }
  return null;
}

/** The foreground program's command line, from `ps -o pid=,pgid=,tpgid=,args=` on the pane's terminal. */
export function foregroundArgs(ps: string): string | null {
  let any: string | null = null;
  for (const line of ps.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if (!m || m[2] !== m[3]) continue;
    // The group's leader is the program you ran; the others are its children.
    if (m[1] === m[2]) return m[4]!;
    any ??= m[4]!;
  }
  return any;
}

/**
 * The agent's title for the conversation, from the terminal title it sets (OSC 0/2), cleaned: no
 * spinner or status glyphs. Null when the title is a shell's default (user@host:path, the host name).
 */
export function agentTitle(raw: string, agent: string): string | null {
  const t = raw
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (t.length < 2) return null;
  const host = hostname().replace(/\.local$/, '');
  if (t === hostname() || t === host || /^[^\s@]+@[^\s:]+:/.test(t)) return null;
  if (t.toLowerCase() === agent || /^claude code$/i.test(t)) return null;
  return t.slice(0, 80);
}

const SEP = '\u001f';
const FG_RECHECK_MS = 5000;

function run(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: 3000 }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
  });
}
const UUID = /^[0-9a-f-]{36}$/i;
/** Flags with which a claude command already picks its conversation. */
const RESUME_FLAGS = /(^|\s)(--resume|-r|--continue|-c|--session-id)(\s|=|$)/;
const INPUT_CHUNK = 512;

/** A command that reopens this Claude conversation: the same command (its model, its flags), or claude for one run in a shell. */
function resumeCommand(command: string, resumeId: string): string {
  return `${agentOf(command) === 'claude' && !RESUME_FLAGS.test(command) ? command : 'claude'} --resume ${resumeId}`;
}

/**
 * Owns the sessions in Torre's tmux server.
 * Events: 'changed' (the list or a state changed), 'notice' (Notice: something worth interrupting
 * you for, only when you are not already looking at that session), 'error'.
 */
/** How often to see which branch each session is on, and to ask GitHub for pull requests. */
const PULLS_LOOK_MS = 15_000;
const PULLS_ASK_MS = 2 * 60_000;

export class SessionManager extends EventEmitter {
  private sessions = new Map<string, Live>();
  private timer: NodeJS.Timeout | null = null;
  private polling = false;
  private loaded = false;
  private readonly tmuxOpts: TmuxOptions;
  private readonly timing: ActivityTiming | undefined;
  private readonly claudeSettings: string | null;
  private readonly store: Store | null;
  private readonly worktreesDir: string | null;
  private readonly baselinesDir: string | null;
  private readonly gh: string | null;
  private readonly transcripts: Transcripts;
  /** owner/name of folders Claude worked in (null: not on GitHub), so git is asked once per folder. */
  private repoOfDir = new Map<string, string | null>();

  constructor(
    tmuxOpts: TmuxOptions,
    opts: {
      timing?: ActivityTiming;
      claudeSettings?: string | null;
      store?: Store | null;
      worktreesDir?: string | null;
      baselinesDir?: string | null;
      /** The gh command for pull requests; null turns them off. */
      gh?: string | null;
      /** Where Claude Code keeps its conversations (default ~/.claude/projects). */
      claudeProjects?: string;
      /** Where Atalaia's status line writes the plan's limits. */
      limitsFile?: string | null;
    } = {},
  ) {
    super();
    this.tmuxOpts = tmuxOpts;
    this.timing = opts.timing;
    this.claudeSettings = opts.claudeSettings ?? null;
    this.store = opts.store ?? null;
    this.worktreesDir = opts.worktreesDir ?? null;
    this.baselinesDir = opts.baselinesDir ?? null;
    this.gh = opts.gh === undefined ? 'gh' : opts.gh;
    this.transcripts = new Transcripts(opts.claudeProjects);
    this.usage = new UsageIndex(opts.claudeProjects);
    this.limitsFile = opts.limitsFile ?? null;
  }

  // ---- the plan's limits (emit 'plan' when they change)

  private readonly limitsFile: string | null;
  private limitsMtime = 0;
  private quota: Settings['quota'] = { usd: null, day: 1 };
  private autoContinue = true;

  /** Settings: send "continue" on its own when a usage limit renews. Turning it off drops what was planned. */
  setAutoContinue(on: boolean): void {
    if (on === this.autoContinue) return;
    this.autoContinue = on;
    let changed = false;
    for (const live of this.sessions.values()) {
      if (!live.limit) continue;
      const next = on ? this.plannedContinue(live, live.limit) : null;
      if (next !== live.continueAt) {
        live.continueAt = next;
        changed = true;
      }
    }
    if (changed) this.emit('changed');
  }
  private planNow: PlanStatus | null = null;
  private planKey = '';

  /** The monthly quota you set (Settings), counted against the estimated cost. */
  setQuota(quota: Settings['quota']): void {
    this.quota = quota;
    this.updatePlan();
  }

  plan(): PlanStatus {
    return this.planNow ?? this.updatePlan();
  }

  private updatePlan(): PlanStatus {
    const raw = this.limitsFile ? readLimits(this.limitsFile) : null;
    const plan = planStatus(raw, this.quota, (from) => this.usage.since(from));
    this.planNow = plan;
    const key = JSON.stringify(plan);
    if (key !== this.planKey) {
      this.planKey = key;
      this.emit('plan', plan);
    }
    return plan;
  }

  /** Read the limits again when the status line wrote new ones, or a window renewed. */
  private checkPlan(): void {
    let mtime = 0;
    try {
      mtime = this.limitsFile ? statSync(this.limitsFile).mtimeMs : 0;
    } catch {}
    const p = this.planNow;
    const renewed = !!p && [p.fiveHour, p.week].some((w) => w?.resetsAt && w.resetsAt <= Date.now());
    if (mtime !== this.limitsMtime || renewed || !p) {
      this.limitsMtime = mtime;
      this.updatePlan();
    }
  }

  /** What Claude Code used, from its transcripts (refreshed by refreshUsage). */
  readonly usage: UsageIndex;
  private usageTimer: NodeJS.Timeout | null = null;

  /** Read new replies in the transcripts and update each session's total. Every 20 s while running. */
  async refreshUsage(): Promise<void> {
    await this.usage.refresh();
    let changed = false;
    for (const live of this.sessions.values()) {
      const u = live.claudeIds.length ? this.usage.total(live.claudeIds) : null;
      if (u?.tokens !== live.usage?.tokens) {
        live.usage = u && u.tokens ? u : null;
        changed = true;
      }
    }
    if (changed) this.emit('changed');
    this.updatePlan();
  }

  /** The last 30 days of use, with each session's conversations. */
  async usageReport(): Promise<UsageReport> {
    await this.refreshUsage();
    const sessions = [...this.sessions.values()].map((l) => ({ id: l.info.id, name: l.info.name, workspaceId: l.meta.workspaceId, conversations: l.claudeIds }));
    return buildReport(this.usage, sessions, this.workspaces(), this.plan());
  }

  // ---- workspaces (emit 'workspaces' when they change)

  workspaces(): Workspace[] {
    return this.store?.workspaces() ?? [];
  }

  recentFolders(): string[] {
    return this.store?.recentFolders() ?? [];
  }

  async addWorkspace(name: string, root: string): Promise<Workspace> {
    if (!this.store) throw new UserError('Projetos precisam do banco');
    const clean = String(name ?? '').trim().slice(0, 60);
    if (!clean) throw new UserError('Dê um nome ao projeto');
    const given = expandHome(String(root ?? '').trim() || '~');
    if (!(await stat(given).catch(() => null))?.isDirectory()) throw new UserError(`Pasta não encontrada: ${given}`);
    const dir = await realpath(given);
    const used = this.store.workspaces().map((w) => w.color);
    const color = COLORS.find((c) => !used.includes(c)) ?? COLORS[used.length % COLORS.length]!;
    const w: Workspace = { id: 'w' + randomBytes(4).toString('hex'), name: clean, root: dir, color, createdAt: Date.now() };
    this.store.addWorkspace(w);
    this.emit('workspaces');
    return w;
  }

  updateWorkspace(id: string, req: UpdateWorkspaceRequest): Workspace {
    const w = this.workspaces().find((x) => x.id === id);
    if (!w || !this.store) throw new UserError('Projeto não existe');
    if (req.name !== undefined) {
      const name = String(req.name).replace(/\s+/g, ' ').trim().slice(0, 60);
      if (!name) throw new UserError('Dê um nome ao projeto');
      w.name = name;
    }
    if (req.color !== undefined) {
      if (!/^#[0-9a-f]{6}$/i.test(String(req.color))) throw new UserError('Cor inválida');
      w.color = String(req.color).toLowerCase();
    }
    this.store.updateWorkspace(w);
    this.emit('workspaces');
    return w;
  }

  removeWorkspace(id: string): void {
    this.store?.removeWorkspace(id);
    for (const live of this.sessions.values()) if (live.meta.workspaceId === id) live.meta.workspaceId = null;
    this.emit('workspaces');
    this.emit('changed');
  }

  timeline(id: string): TimelineEvent[] {
    return this.store?.events(id) ?? [];
  }

  /** Pick up sessions a previous run left in our tmux server, then start polling. */
  async start(pollMs = 1000): Promise<void> {
    // tmux reads its config only when the server starts; re-apply it to a server that is already up.
    await tmux(this.tmuxOpts, ['source-file', this.tmuxOpts.configPath]).catch(() => {});
    let out = '';
    try {
      out = await tmux(this.tmuxOpts, ['list-sessions', '-F', ['#{session_name}', '#{@torre_name}', '#{@torre_cwd}', '#{@torre_cmd}', '#{@torre_created}', '#{@torre_autoname}'].join(SEP)]);
    } catch (err) {
      if (!isNoServer(err)) throw err;
    }
    for (const line of out.split('\n')) {
      if (!line) continue;
      const [id, name, cwd, command, created, autoName] = line.split(SEP);
      if (!id || !created) continue;
      const live = this.track({ id, name: name || id, cwd: cwd ?? '', folder: cwd ?? '', command: command ?? '', createdAt: Number(created), status: 'running', exitCode: null });
      // Sessions started with a command used to get its first word as a fixed name; let those follow too.
      live.autoName = autoName === '1' || (!!command && name === command.trim().split(/\s+/)[0]);
      const rec = this.store?.session(id);
      if (rec) {
        live.unseen = rec.unseen;
        live.meta = { workspaceId: rec.workspaceId, worktree: rec.worktree, worktreeRoot: rec.worktreeRoot, branch: rec.branch };
        live.queue = this.store?.queued(id) ?? [];
        if (typeof rec.position === 'number') live.position = rec.position;
      }
    }
    await this.reopenLost();
    await this.poll();
    this.loaded = true;
    this.timer = setInterval(() => {
      void this.poll();
      this.checkPlan();
    }, pollMs);
    if (this.gh) {
      this.pullsTimer = setInterval(() => void this.readPulls(false), PULLS_LOOK_MS);
      void this.readPulls(false);
    }
    this.usageTimer = setInterval(() => void this.refreshUsage().catch((err) => this.emit('error', err)), 20_000);
    this.usageTimer.unref(); // never what keeps the process alive
    void this.refreshUsage().catch((err) => this.emit('error', err));
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.pullsTimer) clearInterval(this.pullsTimer);
    if (this.usageTimer) clearInterval(this.usageTimer);
    for (const s of this.sessions.values()) {
      s.client?.close();
      s.changes?.close();
    }
  }

  /** Files changed in a session's folder since it started. */
  async files(id: string): Promise<FilesResponse> {
    return (await this.changesOf(id)).list();
  }

  /** One changed file: its diff, or its content when there is no earlier version. */
  async fileDiff(id: string, path: string): Promise<FileDiff> {
    const changes = await this.changesOf(id);
    try {
      return await changes.diff(path);
    } catch (err) {
      throw new UserError((err as Error).message);
    }
  }

  /** A changed image, audio or video file: now, or (git) as it was at the start. */
  async fileMedia(id: string, path: string, before: boolean): Promise<Media> {
    const changes = await this.changesOf(id);
    try {
      return await changes.media(path, before);
    } catch (err) {
      throw new UserError((err as Error).message);
    }
  }

  /**
   * What "Abrir no editor" opens: the session's project (the folder "Arquivos" compares, a repository's
   * root) and, when asked, one of its changed files.
   */
  async editorTarget(id: string, path: string | null): Promise<{ folder: string; file: string | null }> {
    const changes = await this.changesOf(id);
    if (!path) return { folder: changes.baseline.root, file: null };
    try {
      return { folder: changes.baseline.root, file: await changes.located(path) };
    } catch (err) {
      throw new UserError((err as Error).message);
    }
  }

  /**
   * The folder the page's file tree shows: for a session, the one "Arquivos" compares (a repository's
   * root, or its worktree); for a workspace, its root.
   */
  async treeRoot(of: { session: string } | { workspace: string }): Promise<string> {
    if ('session' in of) return (await this.changesOf(of.session)).baseline.root;
    const w = this.workspaces().find((x) => x.id === of.workspace);
    if (!w) throw new UserError('Projeto não existe');
    return w.root;
  }

  /** The folder a session's terminal is in now (where its relative paths start). */
  folderOf(id: string): string {
    const live = this.sessions.get(id);
    if (!live) throw new UserError('Sessão não existe');
    return live.info.folder;
  }

  private async changesOf(id: string): Promise<Changes> {
    const live = this.sessions.get(id);
    if (!live) throw new UserError('Sessão não existe');
    if (!live.changes) {
      const b = this.store?.baseline<Baseline>(id) ?? (await fallbackBaseline(live.info.cwd, live.info.createdAt));
      live.changes ??= new Changes(b);
    }
    return live.changes;
  }

  list(): SessionInfo[] {
    return [...this.sessions.values()]
      .sort((a, b) => a.position - b.position || a.info.createdAt - b.info.createdAt)
      .map((s) => this.view(s));
  }

  /**
   * Put these sessions in this order (dragged in the sidebar). They trade places among themselves:
   * the others, and sessions created later (which go to the end), keep where they are.
   */
  reorder(ids: unknown): void {
    if (!Array.isArray(ids) || ids.length > 1000 || !ids.every((id) => typeof id === 'string')) throw new UserError('Ordem inválida');
    if (new Set(ids).size !== ids.length) throw new UserError('Ordem inválida');
    const lives = ids.map((id) => this.sessions.get(id));
    if (lives.some((l) => !l)) throw new UserError('Sessão não existe');
    const slots = lives.map((l) => l!.position).sort((a, b) => a - b);
    // Equal slots (never moved, created the same millisecond) would not keep the order: spread them.
    for (let i = 1; i < slots.length; i++) if (slots[i]! <= slots[i - 1]!) slots[i] = slots[i - 1]! + 0.001;
    lives.forEach((l, i) => (l!.position = slots[i]!));
    this.store?.setPositions(lives.map((l) => ({ id: l!.info.id, position: l!.position })));
    this.emit('changed');
  }

  has(id: string): boolean {
    return this.sessions.has(id);
  }

  /** Start a session's pane in our tmux server, with what a later run needs to pick it up again. */
  private async spawn(id: string, cwd: string, run: string[], o: { name: string; command: string; createdAt: number; autoName: boolean }): Promise<void> {
    await tmux(this.tmuxOpts, [
      'new-session', '-d', '-s', id, '-c', cwd, '-x', '120', '-y', '32', '--', ...run,
      ';', 'set-option', '-t', '=' + id + ':', '@torre_name', o.name,
      ';', 'set-option', '-t', '=' + id + ':', '@torre_cwd', cwd,
      ';', 'set-option', '-t', '=' + id + ':', '@torre_cmd', o.command,
      ';', 'set-option', '-t', '=' + id + ':', '@torre_created', String(o.createdAt),
      ';', 'set-option', '-t', '=' + id + ':', '@torre_autoname', o.autoName ? '1' : '0',
    ]);
  }

  /**
   * Sessions that were open when the Mac restarted: the tmux server that ran them went with it, but
   * the database still has them. Each opens again in its folder, a Claude one back in its conversation,
   * with the same id, so its name, project, place in the list and history stay. One whose command had
   * already ended, or whose folder is gone, goes to "Anteriores" instead.
   */
  private async reopenLost(): Promise<void> {
    if (!this.store) return;
    const positions: { id: string; position: number }[] = [];
    for (const r of this.store.open()) {
      if (this.sessions.has(r.id)) continue;
      const resumeId = r.resumeId && UUID.test(r.resumeId) ? r.resumeId : null;
      const st = await stat(r.cwd).catch(() => null);
      if (r.ended || !st?.isDirectory()) {
        this.store.setRemoved(r.id, Date.now(), { name: r.name, autoName: r.autoName, agent: r.agent ?? agentOf(r.command), resumeId });
        continue;
      }
      const full = resumeId ? resumeCommand(r.command, resumeId) : r.command;
      const shell = this.tmuxOpts.env.SHELL || '/bin/zsh';
      const run = full ? [shell, '-l', '-i', '-c', commandToRun(full, this.claudeSettings)] : [shell, '-l', '-i'];
      const createdAt = Date.now(); // when its process started, which is what finding its claude goes by
      try {
        await this.spawn(r.id, r.cwd, run, { name: r.name, command: r.command, createdAt, autoName: r.autoName });
      } catch (err) {
        this.emit('error', err);
        continue;
      }
      const live = this.track({ id: r.id, name: r.name, cwd: r.cwd, folder: r.cwd, command: r.command, createdAt, status: 'running', exitCode: null });
      live.autoName = r.autoName;
      live.unseen = r.unseen;
      live.meta = { workspaceId: r.workspaceId, worktree: r.worktree, worktreeRoot: r.worktreeRoot, branch: r.branch };
      // Same place in the list as before, kept for later runs (they would otherwise sort it by the new start).
      live.position = typeof r.position === 'number' ? r.position : r.createdAt;
      positions.push({ id: r.id, position: live.position });
      if (resumeId) this.setResumeId(live, resumeId);
      this.store.addEvent(r.id, createdAt, 'message', resumeId ? 'Reaberta depois de um reinício, na mesma conversa do Claude' : 'Reaberta depois de um reinício');
    }
    if (positions.length) this.store.setPositions(positions);
  }

  /**
   * `restore` is for bringing back a removed session (see restore): the Claude conversation to reopen,
   * and the worktree it ran in, which already exists.
   */
  async create(
    req: CreateSessionRequest,
    restore: { resumeId: string | null; worktree: { path: string; root: string; branch: string } | null } | null = null,
  ): Promise<SessionInfo> {
    const beside = req.beside ? this.sessions.get(req.beside) : undefined;
    if (req.beside && !beside) throw new UserError('Sessão não existe');
    let cwd = expandHome((beside ? await this.currentFolder(beside) : req.cwd ?? '').trim() || '~');
    const st = await stat(cwd).catch(() => null);
    if (!st?.isDirectory()) throw new UserError(`Pasta não encontrada: ${cwd}`);
    cwd = await realpath(cwd); // git reports real paths (/private/var, not /var)
    const command = withModel((req.command ?? '').trim(), req.model);
    const id = 's' + randomBytes(4).toString('hex');
    const autoName = !(req.name ?? '').trim();
    const name = (req.name ?? '').trim() || (command ? command.split(/\s+/)[0]! : folderName(cwd));
    const wantedWs = beside && req.workspaceId === undefined ? beside.meta.workspaceId : req.workspaceId;
    const workspaceId = wantedWs && this.workspaces().some((w) => w.id === wantedWs) ? wantedWs : null;
    const meta: Live['meta'] = { workspaceId, worktree: null, worktreeRoot: null, branch: null };
    if (restore?.worktree) Object.assign(meta, { worktree: restore.worktree.path, worktreeRoot: restore.worktree.root, branch: restore.worktree.branch });
    else if (req.worktree) {
      const repo = await repoInfo(cwd);
      if (!repo) throw new UserError('Essa pasta não é um repositório git; não dá pra isolar em worktree.');
      if (!this.worktreesDir) throw new UserError('Worktrees não configuradas');
      const branch = (req.worktree.branch ?? '').trim() || `torre/${slug(name)}-${id.slice(1, 5)}`;
      try {
        const pull = Number.isInteger(req.worktree.pull) && req.worktree.pull! > 0 ? req.worktree.pull : undefined;
        const wt = await addWorktree(repo.root, this.worktreesDir, name, branch, pull);
        // Keep the same subfolder inside the new checkout.
        cwd = join(wt.path, relative(repo.root, cwd));
        Object.assign(meta, { worktree: wt.path, worktreeRoot: repo.root, branch: wt.branch });
      } catch (err) {
        // Already open in another folder (your checkout, or another worktree): start there, on it.
        if (err instanceof CheckedOutError && existsSync(err.path)) cwd = err.path;
        else if (err instanceof GitError) throw new UserError(err.message);
        else throw err;
      }
    }
    const message = (req.message ?? '').trim();
    const agent = /^\s*(claude|codex)(\s|$)/.test(command);
    const resumeId = restore?.resumeId ?? null;
    // Brought back with its conversation: the same command (its model, its flags), or claude for one run in a shell.
    const base = resumeId ? resumeCommand(command, resumeId) : command;
    const full = base && message && agent ? `${base} ${shellQuote(message)}` : base;
    const shell = this.tmuxOpts.env.SHELL || '/bin/zsh';
    const run = full ? [shell, '-l', '-i', '-c', commandToRun(full, this.claudeSettings)] : [shell, '-l', '-i'];
    const createdAt = Date.now();
    // How the folder is now, to show later what the session changed. Never blocks the start.
    const baseline = this.baselinesDir
      ? await takeBaseline(cwd, createdAt, join(this.baselinesDir, id + '.gz')).catch((err: Error) => {
          this.emit('error', err);
          return null;
        })
      : null;
    await this.spawn(id, cwd, run, { name, command, createdAt, autoName });
    const live = this.track({ id, name, cwd, folder: cwd, command, createdAt, status: 'running', exitCode: null });
    live.meta = meta;
    live.autoName = autoName;
    if (resumeId) this.setResumeId(live, resumeId);
    if (baseline) {
      live.changes = new Changes(baseline);
      this.store?.saveBaseline(id, baseline);
    }
    this.store?.saveSession({ id, name, cwd, command, createdAt, ...meta, unseen: false, autoName });
    this.store?.addEvent(id, createdAt, 'created', meta.worktree ? `${command || 'shell'} (worktree ${meta.branch})` : command || 'shell');
    if (resumeId) this.store?.addEvent(id, createdAt, 'message', 'Conversa do Claude retomada');
    if (message && full !== base) this.store?.addEvent(id, createdAt, 'message', 'Primeira mensagem enviada');
    await this.refreshPane(live);
    this.emit('changed');
    if (meta.worktree) this.emit('workspaces'); // recent folders
    return this.view(live);
  }

  /**
   * Ends and forgets a session. With removeWorktree, also removes its worktree; git refuses when it
   * has uncommitted changes, and then the worktree is kept and the reason returned.
   */
  async kill(id: string, opts: { removeWorktree?: boolean } = {}): Promise<{ worktreeKept: string | null }> {
    const live = this.sessions.get(id);
    if (!live) throw new UserError('Sessão não existe');
    live.client?.close();
    this.sessions.delete(id);
    await tmux(this.tmuxOpts, ['kill-session', '-t', '=' + id]).catch(() => {});
    for (const sub of live.subs.keys()) sub.sendMessage({ t: 'exited', code: live.info.exitCode });
    this.store?.addEvent(id, Date.now(), 'removed');
    const resumeId = live.resumeId && UUID.test(live.resumeId) ? live.resumeId : null;
    this.store?.setRemoved(id, Date.now(), { name: live.info.name, autoName: live.autoName, agent: live.agent ?? agentOf(live.info.command), resumeId });
    if (live.changes) await live.changes.discard();
    else {
      const b = this.store?.baseline<Baseline>(id);
      if (b?.manifest) await rm(b.manifest, { force: true });
    }
    this.store?.removeBaseline(id);
    this.emit('changed');
    this.emit('past');
    let worktreeKept: string | null = null;
    if (opts.removeWorktree && live.meta.worktree && live.meta.worktreeRoot) {
      await removeWorktree(live.meta.worktreeRoot, live.meta.worktree).catch((err: Error) => {
        worktreeKept = `A pasta da worktree ficou em ${tildePath(live.meta.worktree!)}: ${err.message}.`;
      });
    }
    return { worktreeKept };
  }

  /** Rename a session (it stops following its folder) or move it to another workspace. */
  async update(id: string, req: UpdateSessionRequest): Promise<SessionInfo> {
    const live = this.sessions.get(id);
    if (!live) throw new UserError('Sessão não existe');
    const opts: string[] = [];
    if (req.name !== undefined) {
      const name = String(req.name).replace(/\s+/g, ' ').trim();
      if (name.length > 80) throw new UserError('Nome longo demais (até 80 letras).');
      if (name) {
        live.info.name = name;
        live.autoName = false;
        opts.push('@torre_name', name, '@torre_autoname', '0');
      } else {
        // An empty name gives it back to the agent's title, or the folder.
        live.autoName = true;
        live.info.name = this.autoNameOf(live);
        opts.push('@torre_name', live.info.name, '@torre_autoname', '1');
      }
    }
    if (req.workspaceId !== undefined) {
      const ws = req.workspaceId;
      if (ws !== null && !this.workspaces().some((w) => w.id === ws)) throw new UserError('Projeto não existe');
      live.meta.workspaceId = ws;
    }
    for (let i = 0; i < opts.length; i += 2) {
      await tmux(this.tmuxOpts, ['set-option', '-t', '=' + id + ':', opts[i]!, opts[i + 1]!]).catch(() => {});
    }
    this.store?.updateSession(id, { name: live.info.name, workspaceId: live.meta.workspaceId, autoName: live.autoName });
    this.emit('changed');
    return this.view(live);
  }

  /** The folder a session's program is in now (it may have cd'd since it started). */
  private async currentFolder(live: Live): Promise<string> {
    if (live.info.status !== 'running' || !live.paneId) return live.info.cwd;
    const out = await tmux(this.tmuxOpts, ['display-message', '-p', '-t', live.paneId, '#{pane_current_path}']).catch(() => '');
    return out.trim() || live.info.cwd;
  }

  /** Clear the screen and the scrollback, like ⌘K in Terminal: the program redraws (Ctrl-L), then the history goes. */
  async clear(id: string): Promise<void> {
    const live = this.sessions.get(id);
    if (!live?.paneId || live.info.status !== 'running') return;
    await this.input(id, '\x0c');
    // After the redraw: tmux keeps what a clear pushed off the screen, so drop the history last.
    await new Promise((r) => setTimeout(r, 150));
    await this.ensureClient(live).command(`clear-history -t ${live.paneId}`);
  }

  /** Attach a browser terminal: resize to its size, send a snapshot of the screen, then stream. */
  async subscribe(id: string, sub: Subscriber, cols: number, rows: number): Promise<void> {
    const live = this.sessions.get(id);
    if (!live) throw new UserError('Sessão não existe');
    live.subs.set(sub, { ready: false, visible: true });
    const client = this.ensureClient(live);
    await this.resize(id, cols, rows);
    if (!live.paneId) await this.refreshPane(live);
    const pane = live.paneId;
    if (!pane) throw new UserError('Sessão sem terminal');
    const [state] = await client.command(`display-message -p -t ${pane} ${quoteArg('#{alternate_on} #{cursor_x} #{cursor_y}')}`);
    const [alt, cx, cy] = (state ?? '0 0 0').split(' ').map(Number);
    // With a full-screen app open (alternate screen), tmux's -a capture is the saved *normal*
    // screen. Replay that first, then switch to the alternate screen and draw what is visible.
    let snapshot: string;
    if (alt) {
      const normal = await client.command(`capture-pane -p -e -a -t ${pane}`);
      const visible = await client.command(`capture-pane -p -e -t ${pane}`);
      snapshot = normal.join('\r\n') + '\x1b[0m\x1b[?1049h\x1b[H\x1b[2J' + visible.join('\r\n');
    } else {
      // Wrapped lines joined (-J): the terminal wraps them again at the same width, and knows they are
      // one line, so a long path or URL split on screen is still one link.
      snapshot = (await client.command(`capture-pane -p -e -J -S -2000 -t ${pane}`)).join('\r\n');
    }
    snapshot += '\x1b[0m' + `\x1b[${(cy ?? 0) + 1};${(cx ?? 0) + 1}H`;
    const entry = live.subs.get(sub);
    if (!entry) return;
    sub.sendBytes(Buffer.from(snapshot, 'utf8'));
    entry.ready = true;
    this.markSeen(live);
    if (live.info.status === 'exited') sub.sendMessage({ t: 'exited', code: live.info.exitCode });
  }

  unsubscribe(id: string, sub: Subscriber): void {
    this.sessions.get(id)?.subs.delete(sub);
  }

  /** The browser says whether this terminal is on screen; looking at it clears its "unseen" mark. */
  setVisible(id: string, sub: Subscriber, visible: boolean): void {
    const live = this.sessions.get(id);
    const entry = live?.subs.get(sub);
    if (!live || !entry) return;
    entry.visible = visible;
    if (visible && entry.ready) this.markSeen(live);
  }

  async resize(id: string, cols: number, rows: number): Promise<void> {
    const live = this.sessions.get(id);
    if (!live) return;
    const c = clamp(Math.floor(cols), 10, 500);
    const r = clamp(Math.floor(rows), 4, 300);
    live.activity.resized(Date.now());
    await this.ensureClient(live).command(`refresh-client -C ${c}x${r}`);
  }

  async input(id: string, data: string): Promise<void> {
    const live = this.sessions.get(id);
    if (!live?.paneId || live.info.status !== 'running') return;
    const client = this.ensureClient(live);
    const before = live.activity.state;
    live.activity.input(Date.now());
    if (live.activity.state !== before) this.emit('changed');
    this.markSeen(live);
    const bytes = Buffer.from(data, 'utf8');
    for (let i = 0; i < bytes.length; i += INPUT_CHUNK) {
      await client.command(`send-keys -t ${live.paneId} -H ${toHexKeys(bytes.subarray(i, i + INPUT_CHUNK))}`);
    }
  }

  /** The name a session you did not name gets: the agent's title, else the program, else the folder. */
  private autoNameOf(l: Live): string {
    if (l.agent && (l.claudeTitle || l.title)) return (l.claudeTitle || l.title)!;
    if (l.info.command) return basename(l.info.command.trim().split(/\s+/)[0]!);
    return folderName(l.info.folder);
  }

  private view(l: Live): SessionInfo {
    const exited = l.info.status === 'exited';
    return {
      ...l.info,
      autoName: l.autoName,
      kind: l.agent ? 'agent' : l.info.command ? 'command' : 'shell',
      agent: l.agent,
      conversations: l.conversations,
      tasks: exited ? [] : l.tasks,
      said: l.said,
      limit: l.limit && !exited ? { text: l.limit.text, resetsAt: l.limit.resetsAt, continueAt: l.continueAt } : null,
      resumable: exited && !!l.resumeId,
      usage: l.usage,
      context: l.agent === 'claude' && !exited ? l.context : null,
      queue: l.queue,
      runs: l.runs,
      pulls: l.pulls,
      state: exited ? (l.info.exitCode ? 'failed' : 'done') : l.activity.state,
      stateSince: exited ? l.exitedAt : l.activity.since,
      unseen: l.unseen,
      lastLine: l.lastLine,
      notice: exited ? null : l.activity.notice,
      workspaceId: l.meta.workspaceId,
      worktree: l.meta.worktree && l.meta.branch ? { path: l.meta.worktree, branch: l.meta.branch } : null,
      waitReason: exited ? null : l.activity.waitReason,
      prompt:
        !exited && l.activity.state === 'waiting' && l.prompt
          ? { question: l.prompt.question, options: l.prompt.options.map((o) => ({ label: o.label })) }
          : null,
    };
  }

  private watched(live: Live): boolean {
    for (const s of live.subs.values()) if (s.ready && s.visible) return true;
    return false;
  }

  private markSeen(live: Live): void {
    if (!live.unseen) return;
    live.unseen = false;
    this.store?.setUnseen(live.info.id, false);
    this.emit('changed');
  }

  /** Something happened that you may want to know about: mark it and tell, unless you are looking. */
  private async attention(live: Live, kind: Notice['kind'], text: string | null = null): Promise<void> {
    if (this.watched(live)) return;
    // A plain shell has nothing to report: it is not working for you, you are working in it.
    if (!live.agent && !live.info.command && live.info.status === 'running') return;
    // Unseen before reading the screen: the new state is already visible, and must never show unmarked.
    live.unseen = true;
    this.store?.setUnseen(live.info.id, true);
    await this.capture(live);
    const name = live.info.name;
    const title =
      kind === 'waiting' ? `${name} está esperando você`
      : kind === 'turn' ? `${name} terminou de responder`
      : kind === 'stopped' ? `${name} parou`
      : kind === 'done' ? `${name} terminou`
      : `${name} falhou${live.info.exitCode !== null ? ` (código ${live.info.exitCode})` : ''}`;
    this.emit('changed');
    // Answerable from the notice: the options on screen now, or a typed reply to an agent that waits.
    const options = kind === 'waiting' && live.info.status === 'running' ? live.prompt?.options.map((o) => o.label) ?? [] : [];
    // "Your turn" only comes from an agent (its hooks); a question without options, from an agent you run.
    const canReply = live.info.status === 'running' && (kind === 'turn' || (kind === 'waiting' && !options.length && !!(live.agent || live.hookClaude)));
    this.emit('notice', { sessionId: live.info.id, title, body: text || live.lastLine, kind, ...(options.length ? { options } : {}), ...(canReply ? { canReply } : {}) } satisfies Notice);
  }

  /**
   * Read the screen to refresh lastLine. Returns true when it changed.
   * Includes some history: when a program ends, tmux scrolls its output up to show "Pane is dead".
   */
  private async capture(live: Live): Promise<boolean> {
    if (!live.paneId || !live.client || live.client.isClosed) return false;
    live.dirty = false;
    const lines = await live.client.command(`capture-pane -p -J -S -50 -t ${live.paneId}`).catch(() => null);
    if (!lines) return false;
    live.screen = lines;
    live.prompt = findPrompt(lines);
    const line = lastMeaningfulLine(lines);
    if (line === live.lastLine) return false;
    live.lastLine = line;
    return true;
  }

  /** Writes state changes to the timeline: working, waiting (with the question), your turn, ended. */
  private record(live: Live): void {
    if (!this.store) return;
    const v = this.view(live);
    const key = v.state === 'waiting' ? `waiting:${v.waitReason}:${v.prompt?.question ?? v.notice ?? ''}` : v.state;
    if (key === live.recorded) return;
    live.recorded = key;
    const at = v.stateSince || Date.now();
    if (v.state === 'working') this.store.addEvent(v.id, at, 'working');
    else if (v.state === 'waiting' && v.waitReason === 'turn') this.store.addEvent(v.id, at, 'turn');
    else if (v.state === 'waiting') this.store.addEvent(v.id, at, 'waiting', v.prompt?.question ?? v.notice);
    else if (v.state === 'done' || v.state === 'failed') this.store.addEvent(v.id, at, 'exited', v.exitCode === null ? null : `código ${v.exitCode}`);
  }

  /** Applies the latest agent hook, once. Returns true when the state changed. */
  private applyHook(live: Live, raw: string): boolean {
    let h: { e?: unknown; m?: unknown; k?: unknown; s?: unknown; t?: unknown };
    try {
      h = JSON.parse(raw);
    } catch {
      return false;
    }
    const t = Number(h.t);
    if (!Number.isFinite(t) || t <= live.hookAt) return false;
    live.hookAt = t;
    if (typeof h.s === 'string' && h.s) {
      if (!live.claudeIds.includes(h.s)) this.rememberClaude(live, [h.s]);
      live.hookClaude = h.s;
      this.setResumeId(live, h.s);
    }
    const before = live.activity.state;
    const ev = live.activity.hook(String(h.e ?? ''), String(h.m ?? ''), String(h.k ?? ''), Date.now());
    // Hooks found when the daemon starts set the state but are old news.
    if (this.loaded) this.onActivity(live, ev);
    return live.activity.state !== before;
  }

  /** A quick answer from the overview: free text plus Enter, or one of the prompt's choices. */
  // ---- the queue: "when it finishes, send this"

  /** Ready for a message now: running, and not busy nor asking something. */
  private readyForMessage(live: Live): boolean {
    if (live.info.status !== 'running') return false;
    // A message just went: the agent may not show it is working yet. A minute without a turn, it never took it.
    if (Date.now() - live.queueSentAt < 60_000) return false;
    const state = live.activity.state;
    return state !== 'working' && !(state === 'waiting' && live.activity.waitReason === 'ask');
  }

  /** Add a message for the agent; it goes now if the agent is not busy, else when it finishes. */
  async enqueue(id: string, raw: string): Promise<void> {
    const live = this.sessions.get(id);
    if (!live) throw new UserError('Sessão não existe');
    if (!live.agent && !live.hookClaude) throw new UserError('A fila é para sessões com um agente (Claude, Codex).');
    const text = String(raw ?? '').replace(/\r\n?/g, '\n').trim();
    if (!text) throw new UserError('Mensagem vazia');
    if (text.length > 8000) throw new UserError('Mensagem longa demais');
    if (live.queue.length >= 50) throw new UserError('A fila já tem 50 mensagens');
    const at = Date.now();
    if (this.store) {
      this.store.addQueued(id, text, at);
      live.queue = this.store.queued(id);
    } else live.queue = [...live.queue, { id: (live.queue.at(-1)?.id ?? 0) + 1, text, at }];
    this.emit('changed');
    if (this.readyForMessage(live)) await this.sendQueued(live);
  }

  queueOf(id: string): QueuedMessage[] {
    return this.sessions.get(id)?.queue ?? [];
  }

  dequeue(id: string, messageId: number): void {
    const live = this.sessions.get(id);
    if (!live) throw new UserError('Sessão não existe');
    this.store?.removeQueued(id, messageId);
    live.queue = live.queue.filter((m) => m.id !== messageId);
    this.emit('changed');
  }

  /** Send the oldest queued message. */
  private async sendQueued(live: Live): Promise<void> {
    const next = live.queue[0];
    if (!next || live.info.status !== 'running') return;
    this.store?.removeQueued(live.info.id, next.id);
    live.queue = live.queue.slice(1);
    live.queueSentAt = Date.now();
    this.store?.addEvent(live.info.id, Date.now(), 'message', `Enviada da fila: ${next.text}`);
    this.emit('changed');
    await this.typeMessage(live, next.text);
  }

  /** Type a message into the agent and press Enter. Several lines go as a paste. */
  private async typeMessage(live: Live, text: string): Promise<void> {
    this.record(live);
    await this.input(live.info.id, text.includes('\n') ? `\x1b[200~${text}\x1b[201~` : text);
    // Enter goes separately: some programs (Claude Code) read a burst ending in Enter as a paste.
    await new Promise((r) => setTimeout(r, 150));
    await this.input(live.info.id, '\r');
  }

  async reply(id: string, req: ReplyRequest): Promise<void> {
    const live = this.sessions.get(id);
    if (!live) throw new UserError('Sessão não existe');
    if (live.info.status !== 'running') throw new UserError('A sessão já terminou');
    if ('text' in req) {
      const text = String(req.text ?? '').replace(/[\r\n]+/g, ' ').trim();
      if (!text) throw new UserError('Resposta vazia');
      if (text.length > 4000) throw new UserError('Resposta longa demais');
      this.record(live);
      this.store?.addEvent(id, Date.now(), 'message', 'Você enviou uma mensagem sem abrir a sessão');
      // Enter goes separately: some programs (Claude Code) read a burst ending in Enter as a paste.
      await this.input(id, text);
      await new Promise((r) => setTimeout(r, 150));
      return this.input(id, '\r');
    }
    // Read the screen now: the answer must match the question that is up at this moment.
    await this.capture(live);
    const option = live.prompt?.options[Number(req.option)];
    if (!option || option.label !== req.label) throw new UserError('A pergunta mudou. Abra a sessão para ver.');
    this.record(live);
    this.store?.addEvent(id, Date.now(), 'answered', option.label);
    // One key at a time, like a person: menus may read a burst of keys as a single one.
    const keys = option.keys.match(/\x1b\[[A-D]|[\s\S]/g) ?? [];
    for (const [i, key] of keys.entries()) {
      if (i) await new Promise((r) => setTimeout(r, 60));
      await this.input(id, key);
    }
  }

  private onActivity(live: Live, ev: ActivityEvent | null): void {
    if (!ev) return;
    // Its turn ended with messages waiting: the next one goes, and there is nothing to tell you.
    if (ev.kind === 'turn') live.queueSentAt = 0;
    if (ev.kind === 'turn' && live.queue.length) {
      void this.sendQueued(live).catch((err) => this.emit('error', err));
      return;
    }
    void this.attention(live, ev.kind, ev.kind === 'waiting' ? ev.text : null).catch((err) => this.emit('error', err));
  }

  private track(info: BaseInfo): Live {
    const live: Live = {
      info,
      paneId: null,
      client: null,
      subs: new Map(),
      activity: new Activity(Date.now(), this.timing),
      exitedAt: 0,
      autoName: false,
      agent: agentOf(info.command),
      title: null,
      fg: null,
      claudeTitle: null,
      conversations: [],
      places: new Set(),
      claudeIds: [],
      hookClaude: null,
      resumeId: null,
      runs: 1,
      usage: null,
      statusRaw: '',
      context: null,
      addedAt: 0,
      queue: this.store?.queued(info.id) ?? [],
      queueSentAt: 0,
      tasks: [],
      said: null,
      limit: null,
      continueAt: null,
      pulls: [],
      panePid: null,
      unseen: false,
      lastLine: '',
      meta: { workspaceId: null, worktree: null, worktreeRoot: null, branch: null },
      position: info.createdAt,
      recorded: '',
      changes: null,
      screen: [],
      prompt: null,
      hookAt: 0,
      dirty: true,
    };
    live.addedAt = Date.now();
    this.sessions.set(info.id, live);
    this.ensureClient(live);
    return live;
  }

  private ensureClient(live: Live): ControlClient {
    if (live.client && !live.client.isClosed) return live.client;
    const client = new ControlClient(this.tmuxOpts, live.info.id);
    client.on('output', (pane: string, bytes: Buffer) => {
      if (live.paneId && pane !== live.paneId) return;
      for (const [sub, st] of live.subs) if (st.ready) sub.sendBytes(bytes);
      live.dirty = true;
      const before = live.activity.state;
      const ev = live.activity.output(bytes, Date.now());
      if (live.activity.state !== before) this.emit('changed');
      this.onActivity(live, ev);
    });
    live.client = client;
    return client;
  }

  private pullsTimer: NodeJS.Timeout | null = null;
  private pullsAt = 0;
  private pullsBusy: Promise<PullsStatus> | null = null;
  private pullsStatus: PullsStatus = { checkedAt: null, error: null };
  private pullsLinked = 0;

  pullStatus(): PullsStatus {
    return this.pullsStatus;
  }

  /** For the launcher: a repository's branches, and your open pull requests there. */
  async branchesOf(path: string): Promise<BranchesResponse> {
    const repo = await repoInfo(path);
    if (!repo) return { branches: [], pulls: [] };
    const name = await remoteRepo(repo.root, this.tmuxOpts.env);
    let pulls: PullInfo[] = [];
    if (name && this.gh) pulls = await listPulls(name, this.gh, this.tmuxOpts.env).catch(() => []);
    if (name && !pulls.length) {
      // gh did not answer: the ones already known.
      for (const l of this.sessions.values()) for (const p of l.pulls) if (p.repo.toLowerCase() === name.toLowerCase() && !pulls.some((x) => x.url === p.url)) pulls.push(p);
    }
    return { branches: await branches(repo.root), pulls: pulls.map((p) => ({ number: p.number, title: p.title, branch: p.branch, url: p.url })) };
  }

  /** Look up pull requests now (the page's "Atualizar"). */
  refreshPulls(): Promise<PullsStatus> {
    return this.readPulls(true);
  }

  /**
   * Every few seconds: which branch each running session is on. Every couple of minutes, or as soon
   * as a session is on a branch not seen before: your open pull requests in those repositories.
   */
  private readPulls(force: boolean): Promise<PullsStatus> {
    if (!this.gh) return Promise.resolve(this.pullsStatus);
    this.pullsBusy ??= this.lookPulls(force).finally(() => (this.pullsBusy = null));
    return this.pullsBusy;
  }

  private async lookPulls(force: boolean): Promise<PullsStatus> {
    let fresh = false;
    const all = [...this.sessions.values()];
    const facts = new Map<string, { urls: string[]; places: { repo: string; branch: string }[] }>();
    for (const live of all) {
      // The terminal's own branch, while it runs.
      if (live.info.status === 'running') {
        const place = await gitPlace(live.info.folder, this.tmuxOpts.env);
        if (place.repo && place.branch && !live.places.has(place.repo + '\n' + place.branch)) {
          live.places.add(place.repo + '\n' + place.branch);
          fresh = true;
        }
      }
      // What its Claude conversations linked, and the branches they worked on.
      const urls = new Set<string>();
      for (const id of live.claudeIds) {
        const f = await this.transcripts.facts(id);
        for (const u of f.prUrls) urls.add(u);
        for (const key of f.places) {
          const [cwd, branch] = key.split('\n') as [string, string];
          if (!this.repoOfDir.has(cwd)) this.repoOfDir.set(cwd, await remoteRepo(cwd, this.tmuxOpts.env));
          const repo = this.repoOfDir.get(cwd);
          if (repo && !live.places.has(repo + '\n' + branch)) {
            live.places.add(repo + '\n' + branch);
            fresh = true;
          }
        }
      }
      facts.set(live.info.id, {
        urls: [...urls],
        places: [...live.places].map((k) => {
          const [repo, branch] = k.split('\n') as [string, string];
          return { repo, branch };
        }),
      });
    }
    // One question per repository: GitHub names are not case-sensitive, so neither is this.
    const repos = new Map<string, string>();
    const addRepo = (r: string) => {
      if (!repos.has(r.toLowerCase())) repos.set(r.toLowerCase(), r);
    };
    for (const f of facts.values()) {
      for (const p of f.places) addRepo(p.repo);
      for (const u of f.urls) {
        const r = repoOfPull(u);
        if (r) addRepo(r);
      }
    }
    const linked = [...facts.values()].reduce((n, f) => n + f.urls.length, 0);
    if (linked !== this.pullsLinked) fresh = true;
    this.pullsLinked = linked;
    if (!repos.size || (!force && !fresh && Date.now() - this.pullsAt < PULLS_ASK_MS)) {
      if (!repos.size && this.pullsStatus.checkedAt === null) this.pullsStatus = { checkedAt: Date.now(), error: null };
      return this.pullsStatus;
    }
    this.pullsAt = Date.now();
    const found: PullInfo[] = [];
    const asked = new Set<string>();
    const errors: string[] = [];
    for (const repo of repos.values()) {
      try {
        for (const p of await listPulls(repo, this.gh!, this.tmuxOpts.env)) if (!found.some((f) => f.url === p.url)) found.push(p);
        asked.add(repo.toLowerCase());
      } catch (err) {
        errors.push((err as Error).message);
      }
    }
    const matched = matchPulls(
      found,
      all.map((l) => ({ id: l.info.id, createdAt: l.info.createdAt, ...(facts.get(l.info.id) ?? { urls: [], places: [] }) })),
    );
    let changed = false;
    for (const l of all) {
      // A repository that could not be asked keeps what it had.
      const kept = l.pulls.filter((p) => !asked.has(p.repo.toLowerCase()));
      const next = [...(matched.get(l.info.id) ?? []), ...kept];
      for (const n of pullNews(l.pulls, next)) this.pullNotice(l, n.pull, n.what);
      if (JSON.stringify(next) !== JSON.stringify(l.pulls)) {
        l.pulls = next;
        changed = true;
      }
    }
    const error = errors.length
      ? /not found|ENOENT/i.test(errors[0]!)
        ? 'O gh (GitHub CLI) não está instalado. No Terminal: brew install gh && gh auth login'
        : /auth|login|token/i.test(errors[0]!)
          ? 'O gh não está logado no GitHub. No Terminal: gh auth login'
          : `Não consegui ver os pull requests: ${errors[0]}`
      : null;
    this.pullsStatus = { checkedAt: Date.now(), error };
    if (changed || error !== this.lastPullError) this.emit('changed');
    this.lastPullError = error;
    return this.pullsStatus;
  }

  private lastPullError: string | null = null;

  /** A pull request of this session was approved, got changes asked, or its checks failed. */
  private pullNotice(live: Live, pull: PullInfo, what: 'approved' | 'changes' | 'failed'): void {
    const title =
      what === 'approved' ? `PR #${pull.number} aprovado`
      : what === 'changes' ? `PR #${pull.number}: pediram mudanças`
      : `PR #${pull.number}: o CI falhou`;
    this.store?.addEvent(live.info.id, Date.now(), 'message', title);
    this.emit('notice', { sessionId: live.info.id, title, body: `${pull.title} · ${live.info.name}`, kind: 'pull', link: pull.url } satisfies Notice);
  }

  private claudeAt = 0;

  /** Every few seconds, while a claude runs: its conversations' names and the background ones. */
  private async readClaude(): Promise<boolean> {
    const claude = [...this.sessions.values()].filter((l) => l.agent === 'claude' && l.info.status === 'running');
    // An ended claude still shows what was said last, also after a daemon restart: read once from the conversation it can resume.
    let saidChanged = false;
    for (const live of this.sessions.values()) {
      if (live.agent === 'claude' && live.info.status === 'exited' && !live.said && live.resumeId) saidChanged = (await this.readSaid(live, live.resumeId)) || saidChanged;
    }
    if (!claude.length) {
      // A claude that ended leaves nothing running.
      let cleared = false;
      for (const live of this.sessions.values()) {
        if (live.tasks.length) {
          live.tasks = [];
          cleared = true;
        }
      }
      return cleared || saidChanged;
    }
    if (Date.now() - this.claudeAt < 3000) return saidChanged;
    this.claudeAt = Date.now();
    const { agents, parent } = await readClaudeAgents(this.tmuxOpts.env);
    const found = assign(
      agents,
      claude.map((l) => ({ id: l.info.id, panePid: l.panePid, folder: l.info.folder, createdAt: l.info.createdAt, claude: true })),
      parent,
    );
    let changed = saidChanged;
    for (const live of claude) {
      const f = found.get(live.info.id);
      const main = f?.sessionId ?? live.hookClaude ?? live.resumeId;
      if (main) changed = (await this.readSaid(live, main)) || changed;
      const ids = [f?.sessionId, ...(f?.conversations ?? []).map((c) => c.id)].filter((x): x is string => !!x && !live.claudeIds.includes(x));
      if (ids.length) this.rememberClaude(live, ids);
      if (f?.sessionId) this.setResumeId(live, f.sessionId);
      const title = f?.title ?? null;
      const convs = f?.conversations ?? [];
      if (title !== live.claudeTitle || JSON.stringify(convs) !== JSON.stringify(live.conversations)) {
        live.claudeTitle = title;
        live.conversations = convs;
        if (live.autoName) live.info.name = this.autoNameOf(live);
        changed = true;
      }
      // What those conversations have running. A claude that `claude agents` does not list is known by its
      // hooks only, without a start time: then the last 12 hours.
      const running = f?.running.length ? f.running : live.hookClaude ? [{ id: live.hookClaude, since: null }] : [];
      const tasks: AgentTask[] = [];
      for (const r of running) tasks.push(...(await this.transcripts.tasks(r.id, r.since ?? Date.now() - 12 * 3600_000)));
      if (JSON.stringify(tasks) !== JSON.stringify(live.tasks)) {
        live.tasks = tasks;
        changed = true;
      }
    }
    // A claude that ended leaves nothing running.
    for (const live of this.sessions.values()) {
      if (live.tasks.length && !claude.includes(live)) {
        live.tasks = [];
        changed = true;
      }
    }
    return changed;
  }

  /** The last ask and reply of the session's Claude conversation; true when they changed. */
  private async readSaid(live: Live, conversation: string): Promise<boolean> {
    const facts = await this.transcripts.facts(conversation);
    const said = facts.ask || facts.reply ? { ask: facts.ask, reply: facts.reply } : null;
    const limitChanged = this.noteLimit(live, facts.limit);
    if (JSON.stringify(said) === JSON.stringify(live.said)) return limitChanged;
    live.said = said;
    return true;
  }

  /**
   * A usage limit its Claude stopped at (or none any more). A new one gets "continue" planned for a
   * minute after it renews, unless that is off in Settings or you said not to.
   */
  private noteLimit(live: Live, hit: { text: string; at: number } | null): boolean {
    if (!hit) {
      if (!live.limit) return false;
      live.limit = null;
      live.continueAt = null;
      return true;
    }
    if (live.limit?.at === hit.at) return false;
    const limit = { text: hit.text, at: hit.at, resetsAt: limitResetsAt(hit.text, hit.at, this.plan()) };
    live.limit = limit;
    live.continueAt = this.autoContinue && !this.continueRefused(live.info.id, hit.at) ? this.plannedContinue(live, limit) : null;
    const when = limit.resetsAt ? new Date(limit.resetsAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : null;
    this.store?.addEvent(live.info.id, Date.now(), 'message', `Limite de uso atingido${when ? `, renova às ${when}` : ''}`);
    return true;
  }

  /**
   * When "continue" goes: a minute after the limit renews. Not when that is unknown, nor when it renewed
   * more than an hour before Atalaia saw it (the daemon was off): then it is yours to pick up.
   */
  private plannedContinue(live: Live, limit: { resetsAt: number | null }): number | null {
    if (live.agent !== 'claude' || !limit.resetsAt) return null;
    if (Date.now() - limit.resetsAt > CONTINUE_LATE) return null;
    return limit.resetsAt + 60_000;
  }

  /** "Não continuar" was pressed for this limit (kept in the timeline, so a daemon restart keeps it). */
  private continueRefused(id: string, limitAt: number): boolean {
    return (this.store?.events(id) ?? []).some((e) => e.kind === 'message' && e.text === CONTINUE_OFF && e.at >= limitAt);
  }

  /** "Continuar quando renovar" on, or "Não continuar". */
  setContinue(id: string, on: boolean): SessionInfo {
    const live = this.sessions.get(id);
    if (!live) throw new UserError('Sessão não existe');
    if (!live.limit) throw new UserError('Essa sessão não está parada num limite de uso.');
    if (on) {
      if (live.agent !== 'claude') throw new UserError('Só o Claude Code continua sozinho.');
      // Unknown renewal, or already past: try now; the queue waits for the agent to be free.
      live.continueAt = live.limit.resetsAt && live.limit.resetsAt > Date.now() ? live.limit.resetsAt + 60_000 : Date.now();
      this.store?.addEvent(id, Date.now(), 'message', CONTINUE_ON);
    } else {
      live.continueAt = null;
      this.store?.addEvent(id, Date.now(), 'message', CONTINUE_OFF);
    }
    this.emit('changed');
    return this.view(live);
  }

  /** The planned "continue" of sessions whose limit renewed, when their Claude waits for you. */
  private async continueAfterLimits(): Promise<boolean> {
    let changed = false;
    for (const live of this.sessions.values()) {
      if (!live.continueAt || Date.now() < live.continueAt || !this.readyForMessage(live)) continue;
      live.continueAt = null;
      changed = true;
      try {
        await this.enqueue(live.info.id, 'continue');
        this.store?.addEvent(live.info.id, Date.now(), 'message', 'Continuou depois do limite de uso');
      } catch (err) {
        this.emit('error', err);
      }
    }
    return changed;
  }

  /**
   * Note conversations that ran in this session, in a tmux option: its pull requests stay with it
   * after the conversation ends (or is cleared) and across daemon restarts. The newest 40 are kept.
   */
  private rememberClaude(live: Live, ids: string[]): void {
    live.claudeIds = [...live.claudeIds, ...ids].slice(-40);
    void tmux(this.tmuxOpts, ['set-option', '-t', '=' + live.info.id + ':', '@torre_claude', live.claudeIds.join(' ')]).catch(() => {});
  }

  private setResumeId(live: Live, id: string): void {
    if (live.resumeId === id) return;
    live.resumeId = id;
    if (UUID.test(id)) this.store?.setResumeId(live.info.id, id);
    void tmux(this.tmuxOpts, ['set-option', '-t', '=' + live.info.id + ':', '@torre_resume', id]).catch(() => {});
  }

  /**
   * "Dispensar": it does not need you after all. Clears what it reported (a question, your turn) and
   * the unseen mark, until it reports something new.
   */
  dismiss(id: string): SessionInfo {
    const live = this.sessions.get(id);
    if (!live) throw new UserError('Sessão não existe');
    live.activity.dismiss(Date.now());
    live.unseen = false;
    this.store?.setUnseen(id, false);
    this.record(live);
    this.emit('changed');
    return this.view(live);
  }

  /** Sessions you removed whose folder is still there, newest first. */
  past(): PastSession[] {
    return (this.store?.removed() ?? [])
      .filter((r) => existsSync(r.cwd))
      .map((r) => ({
        id: r.id,
        name: r.name,
        cwd: r.cwd,
        command: r.command,
        agent: r.agent ?? agentOf(r.command),
        workspaceId: r.workspaceId,
        branch: r.worktree ? r.branch : null,
        createdAt: r.createdAt,
        removedAt: r.removedAt,
        resumable: !!r.resumeId,
      }));
  }

  /**
   * Bring back a removed session as a new one: same folder, command, workspace and name (or following
   * the agent's title again, if it did), and its Claude conversation reopened where it stopped.
   */
  async restore(id: string): Promise<SessionInfo> {
    const r = this.store?.removedSession(id);
    if (!r) throw new UserError('Essa sessão não está entre as anteriores');
    if (!existsSync(r.cwd)) throw new UserError(`A pasta da sessão não existe mais: ${tildePath(r.cwd)}`);
    const worktree = r.worktree && r.worktreeRoot && r.branch && existsSync(r.worktree) ? { path: r.worktree, root: r.worktreeRoot, branch: r.branch } : null;
    const session = await this.create(
      { name: r.autoName ? '' : r.name, cwd: r.cwd, command: r.command, workspaceId: r.workspaceId },
      { resumeId: r.resumeId, worktree },
    );
    this.store?.setRestored(id, Date.now());
    this.emit('past');
    return session;
  }

  /**
   * Start Claude again in an ended session, in the conversation it had (claude --resume), in the same
   * pane: the session keeps its name, workspace, place in the list and history.
   */
  async resume(id: string): Promise<SessionInfo> {
    const live = this.sessions.get(id);
    if (!live) throw new UserError('Sessão não existe');
    if (live.info.status !== 'exited') throw new UserError('A sessão ainda está rodando');
    const conv = live.resumeId;
    if (!conv || !UUID.test(conv)) throw new UserError('Não há conversa do Claude para retomar nesta sessão');
    // The same command (its model, its flags), unless it already picked a conversation.
    const own = agentOf(live.info.command) === 'claude' && !RESUME_FLAGS.test(live.info.command);
    const full = `${own ? live.info.command : 'claude'} --resume ${conv}`;
    const st = await stat(live.info.folder).catch(() => null);
    const cwd = st?.isDirectory() ? live.info.folder : live.info.cwd;
    const shell = this.tmuxOpts.env.SHELL || '/bin/zsh';
    await tmux(this.tmuxOpts, ['respawn-pane', '-k', '-t', live.paneId ?? '=' + id + ':', '-c', cwd, '--', shell, '-l', '-i', '-c', commandToRun(full, this.claudeSettings)]);
    live.info.status = 'running';
    live.info.exitCode = null;
    live.exitedAt = 0;
    live.activity = new Activity(Date.now(), this.timing);
    live.prompt = null;
    live.runs += 1;
    live.dirty = true;
    this.store?.setEnded(id, null, null);
    this.store?.addEvent(id, Date.now(), 'message', 'Conversa do Claude retomada');
    this.emit('changed');
    return this.view(live);
  }

  /**
   * The agent running in the foreground when tmux only names its runner (node, env, python…). Asks
   * `ps` once per program change, and again every few seconds while the same runner stays.
   */
  private async foregroundAgent(live: Live, current: string, tty: string, now: number): Promise<string | null> {
    const name = current.replace(/^-/, '');
    if (!name || SHELLS.has(name) || !tty.startsWith('/dev/')) {
      live.fg = null;
      return null;
    }
    if (live.fg?.current === current && now - live.fg.at < FG_RECHECK_MS) return live.fg.agent;
    const out = await run('ps', ['-o', 'pid=,pgid=,tpgid=,args=', '-t', tty.slice(5)]).catch(() => '');
    const args = foregroundArgs(out);
    live.fg = { current, agent: args ? agentInArgs(args) : null, at: now };
    return live.fg.agent;
  }

  private async refreshPane(live: Live): Promise<void> {
    const out = await tmux(this.tmuxOpts, ['display-message', '-p', '-t', '=' + live.info.id + ':', '#{pane_id}']).catch(() => '');
    live.paneId = out.trim() || live.paneId;
  }

  /** Read pane state for all sessions: exit status, pane ids, sessions killed outside Torre. */
  private async poll(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      let out = '';
      const asked = Date.now();
      try {
        out = await tmux(this.tmuxOpts, ['list-panes', '-a', '-F', ['#{session_name}', '#{pane_id}', '#{pane_dead}', '#{pane_dead_status}', '#{pane_dead_time}', '#{pane_current_path}', '#{pane_current_command}', '#{pane_title}', '#{pane_pid}', '#{@torre_hook}', '#{@torre_claude}', '#{@torre_resume}', '#{@torre_status}', '#{pane_tty}'].join(SEP)]);
      } catch (err) {
        if (!isNoServer(err)) throw err;
      }
      const seen = new Set<string>();
      const ended: Live[] = [];
      const closed: Live[] = [];
      const now = Date.now();
      let changed = false;
      for (const line of out.split('\n')) {
        const [id, pane, dead, code, deadTime, path, current, paneTitle, panePid, hook, claudeIds, resumeId, status, tty] = line.split(SEP);
        const live = id ? this.sessions.get(id) : undefined;
        if (!live || seen.has(live.info.id)) continue;
        seen.add(live.info.id);
        live.paneId = pane || live.paneId;
        live.panePid = Number(panePid) || null;
        // What tmux keeps, plus any just noted whose saving has not landed yet.
        const kept = claudeIds ? claudeIds.split(' ').filter(Boolean) : [];
        live.claudeIds = [...kept, ...live.claudeIds.filter((x) => !kept.includes(x))].slice(-40);
        // Read back after a daemon restart; also kept in the database, for sessions opened by an older version.
        if (resumeId && !live.resumeId) {
          live.resumeId = resumeId;
          if (UUID.test(resumeId)) this.store?.setResumeId(live.info.id, resumeId);
        }
        if ((status ?? '') !== live.statusRaw) {
          live.statusRaw = status ?? '';
          live.context = contextOf(live.statusRaw);
          changed = true;
        }
        if (hook && live.info.status === 'running' && this.applyHook(live, hook)) changed = true;
        // Right after it starts, tmux can report the folder of the process that started it (on Linux,
        // before the shell has moved to its own): trust where it is only after a moment.
        if (path && dead !== '1' && path !== live.info.folder && now - live.addedAt > 1500) {
          live.info.folder = path;
          changed = true;
        }
        if (dead !== '1') {
          // An agent you run in a shell makes it an agent session while it runs.
          const agent = agentOf(live.info.command) ?? (AGENTS.includes(current ?? '') ? current! : await this.foregroundAgent(live, current ?? '', tty ?? '', now));
          const title = agent ? agentTitle(paneTitle ?? '', agent) : null;
          if (agent !== live.agent || title !== live.title) {
            live.agent = agent;
            live.title = title;
            changed = true;
          }
        }
        if (live.agent !== 'claude' && (live.claudeTitle || live.conversations.length)) {
          live.claudeTitle = null;
          live.conversations = [];
          changed = true;
        }
        if (live.autoName) {
          const name = this.autoNameOf(live);
          if (name !== live.info.name) {
            live.info.name = name;
            changed = true;
          }
        }
        if (dead === '1' && live.info.status !== 'exited') {
          live.info.status = 'exited';
          live.info.exitCode = code === '' || code === undefined ? null : Number(code);
          live.exitedAt = Number(deadTime) ? Number(deadTime) * 1000 : now;
          this.store?.setEnded(live.info.id, live.exitedAt, live.info.exitCode);
          for (const sub of live.subs.keys()) sub.sendMessage({ t: 'exited', code: live.info.exitCode });
          // A plain shell that ended was closed by you (exit, Ctrl-D): it goes, like a terminal tab.
          // Worktree shells stay, so you choose what happens to the folder.
          if (!live.info.command && !live.meta.worktree) closed.push(live);
          else if (this.loaded) ended.push(live);
          changed = true;
        }
      }
      for (const [id, live] of this.sessions) {
        // Not listed because it was made after tmux was asked: it is new, not gone.
        if (seen.has(id) || live.addedAt >= asked) continue;
        live.client?.close();
        for (const sub of live.subs.keys()) sub.sendMessage({ t: 'exited', code: live.info.exitCode });
        this.sessions.delete(id);
        changed = true;
      }
      for (const live of this.sessions.values()) {
        if (live.info.status === 'running') {
          const before = live.activity.state;
          const ev = live.activity.tick(now);
          if (live.activity.state !== before) changed = true;
          this.onActivity(live, ev);
        }
        if (live.dirty && (await this.capture(live))) changed = true;
        if (live.info.status === 'running') {
          // A menu or confirmation left on screen means it waits for you, even without a bell.
          const before = live.activity.state;
          const ev = live.activity.screen(live.prompt?.question ?? null, Date.now());
          if (live.activity.state !== before) changed = true;
          this.onActivity(live, ev);
        }
        this.record(live);
      }
      if (await this.readClaude()) changed = true;
      if (await this.continueAfterLimits()) changed = true;
      for (const live of ended) void this.attention(live, live.info.exitCode ? 'failed' : 'done').catch((err) => this.emit('error', err));
      for (const live of closed) void this.kill(live.info.id).catch((err) => this.emit('error', err));
      if (changed) this.emit('changed');
    } catch (err) {
      this.emit('error', err);
    } finally {
      this.polling = false;
    }
  }
}

/** A shell's name for its folder, like a terminal tab: "~" at home, else the folder's own name. */
function folderName(path: string): string {
  return path === homedir() ? '~' : basename(path) || '/';
}

/** An error whose message is safe and useful to show the person. */
export class UserError extends Error {}

/**
 * O comando com --model, para claude e codex. Fica no comando guardado, então retomar a conversa usa o mesmo modelo.
 * Um --model (ou -m) já escrito no comando vale mais.
 */
export function withModel(command: string, model: string | undefined): string {
  const m = (model ?? '').trim();
  if (!m || !command) return command;
  const agent = agentOf(command);
  if (agent !== 'claude' && agent !== 'codex') return command;
  if (!MODEL_NAME.test(m)) throw new UserError(`Nome de modelo inválido: ${m}`);
  if (/(^|\s)(--model|-m)(\s|=|$)/.test(command)) return command;
  return `${command} --model ${shellQuote(m)}`;
}

function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/** `/Users/you/x` as `~/x`, for messages. */
export function tildePath(p: string): string {
  const home = homedir();
  return p === home || p.startsWith(home + '/') ? '~' + p.slice(home.length) : p;
}

export function expandHome(p: string): string {
  if (p === '~') return homedir();
  if (p.startsWith('~/')) return resolve(homedir(), p.slice(2));
  return resolve(p);
}

function clamp(n: number, lo: number, hi: number): number {
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo;
}

/** How full Claude's context is, from what Atalaia's status line noted ({p, u, w, t}). */
export function contextOf(raw: string): SessionInfo['context'] {
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as { p?: unknown; u?: unknown; w?: unknown; t?: unknown };
    const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
    const used = n(s.u);
    const size = n(s.w);
    const percent = n(s.p) ?? (used !== null && size ? (used * 100) / size : null);
    if (percent === null) return null;
    return { percent: Math.min(100, percent), used, size, at: n(s.t) ?? Date.now() };
  } catch {
    return null;
  }
}
