// What Claude Code itself says about its conversations: `claude agents --json` lists the active
// ones, interactive (a claude running in a terminal) and background (sent there with ← or /bg),
// each with the title Claude gave it and whether it is busy. Atalaia uses it to name sessions after
// their conversation and to show the background ones under the session they came from.

import { execFile } from 'node:child_process';
import type { Conversation, SessionState } from '../../shared/src/protocol.ts';
import { m } from '../../shared/src/i18n/index.ts';

export interface ClaudeAgent {
  pid: number | null;
  cwd: string;
  kind: string;
  sessionId: string;
  name: string;
  status: string | null;
  state: string | null;
  /** When its process started (ms). */
  startedAt: number | null;
}

/** Parse `claude agents --json`; anything unexpected is dropped, never thrown. */
export function parseAgents(text: string): ClaudeAgent[] {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  return raw
    .filter((a): a is Record<string, unknown> => !!a && typeof a === 'object')
    .map((a) => ({
      pid: typeof a.pid === 'number' ? a.pid : null,
      cwd: str(a.cwd),
      kind: str(a.kind),
      sessionId: str(a.sessionId),
      name: str(a.name).replace(/\s+/g, ' ').trim().slice(0, 80),
      status: str(a.status) || null,
      state: str(a.state) || null,
      startedAt: typeof a.startedAt === 'number' ? a.startedAt : null,
    }))
    .filter((a) => a.sessionId);
}

/** The state Atalaia shows for one of Claude's conversations. */
export function conversationState(a: Pick<ClaudeAgent, 'status' | 'state'>): SessionState {
  switch (a.state) {
    case 'blocked':
      return 'waiting';
    case 'failed':
      return 'failed';
    case 'done':
    case 'stopped':
      return 'done';
    case 'working':
      return 'working';
  }
  switch (a.status) {
    case 'busy':
      return 'working';
    case 'waiting':
      return 'waiting';
  }
  return 'idle';
}

/** Process tree as child → parent, from `ps`. */
export function parsePs(text: string): Map<number, number> {
  const parent = new Map<number, number>();
  for (const line of text.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)/.exec(line);
    if (m) parent.set(Number(m[1]), Number(m[2]));
  }
  return parent;
}

/** Is `pid` the process `root` or runs under it? */
export function under(pid: number, root: number, parent: Map<number, number>): boolean {
  for (let p: number | undefined = pid, i = 0; p && i < 64; p = parent.get(p), i++) if (p === root) return true;
  return false;
}

export interface PaneAgents {
  /** Title of the conversation in this pane's own claude. */
  title: string | null;
  /** Its id (also the name of its transcript file). */
  sessionId: string | null;
  /** Background conversations started from here. */
  conversations: Conversation[];
  /** The conversations whose claude runs now (this pane's and the background ones), with when it started. */
  running: { id: string; since: number | null }[];
}

/**
 * Match Claude's conversations to sessions. The interactive one whose process runs in a session's
 * pane names that session. Background ones carry no link to where they came from, only their folder:
 * they go under the claude session in that folder (the newest, when there are several).
 */
export function assign(
  agents: ClaudeAgent[],
  sessions: { id: string; panePid: number | null; folder: string; createdAt: number; claude: boolean }[],
  parent: Map<number, number>,
): Map<string, PaneAgents> {
  const out = new Map<string, PaneAgents>();
  for (const s of sessions) if (s.claude) out.set(s.id, { title: null, sessionId: null, conversations: [], running: [] });
  const claudeSessions = sessions.filter((s) => s.claude).sort((a, b) => b.createdAt - a.createdAt);
  for (const a of agents) {
    if (a.kind === 'background') {
      const home = claudeSessions.find((s) => s.folder === a.cwd);
      if (home) {
        out.get(home.id)!.conversations.push({ id: a.sessionId, name: a.name || m.daemon.untitled, state: conversationState(a) });
        out.get(home.id)!.running.push({ id: a.sessionId, since: a.startedAt });
      }
      continue;
    }
    if (a.pid === null) continue;
    const home = claudeSessions.find((s) => s.panePid !== null && under(a.pid!, s.panePid, parent));
    if (!home) continue;
    const mine = out.get(home.id)!;
    mine.sessionId = a.sessionId;
    mine.running.unshift({ id: a.sessionId, since: a.startedAt });
    if (a.name) mine.title = a.name;
  }
  return out;
}

function run(cmd: string, args: string[], env: NodeJS.ProcessEnv): Promise<string> {
  return new Promise((resolve) => {
    execFile(cmd, args, { env, timeout: 5000, maxBuffer: 4 << 20 }, (err, stdout) => resolve(err ? '' : stdout));
  });
}

/** Ask Claude Code and `ps`; empty when claude is not installed or fails. */
export async function readClaudeAgents(env: NodeJS.ProcessEnv): Promise<{ agents: ClaudeAgent[]; parent: Map<number, number> }> {
  const [json, ps] = await Promise.all([run('claude', ['agents', '--json'], env), run('/bin/ps', ['-A', '-o', 'pid=,ppid='], env)]);
  return { agents: parseAgents(json), parent: parsePs(ps) };
}
